import type { AssetInfo, Intent, OrderPlan, Position, Side } from "./types.ts";
import { fmtPx } from "./format.ts";

/** Hyperliquid rejects orders worth less than this (USD notional). */
export const MIN_ORDER_USD = 10;

export interface BuildOptions {
  /** Worst-price buffer for the IOC limit, as a fraction of mark. Default 5%. */
  slippage?: number;
  /** Refuse opens above this notional. Default 1,000 USD. */
  maxNotionalUsd?: number;
}

function stripZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Truncates a size to the asset's lot size (szDecimals). Never rounds up. */
export function formatSize(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) throw new Error("Size must be a positive number");
  const f = 10 ** szDecimals;
  const truncated = Math.floor(size * f + 1e-9) / f;
  return stripZeros(truncated.toFixed(szDecimals));
}

/**
 * Formats a perp price per Hyperliquid tick rules: at most 5 significant
 * figures and at most (6 - szDecimals) decimals; integers are always valid.
 */
export function formatPrice(price: number, szDecimals: number): string {
  if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be a positive number");
  if (price >= 100_000) return String(Math.round(price));
  const maxDecimals = Math.max(0, 6 - szDecimals);
  const sig = Number(price.toPrecision(5));
  const out = stripZeros(sig.toFixed(maxDecimals));
  if (Number(out) <= 0) throw new Error("Price rounds to zero");
  return out;
}

function limitFor(isBuy: boolean, markPx: number, slippage: number, szDecimals: number): string {
  return formatPrice(isBuy ? markPx * (1 + slippage) : markPx * (1 - slippage), szDecimals);
}

const pctLabel = (f: number) => (f === 1 ? "100%" : `${Math.round(f * 1000) / 10}%`);

export function buildClosePlan(
  position: Position,
  asset: AssetInfo,
  fraction: number,
  opts: BuildOptions = {},
): OrderPlan {
  if (!(fraction > 0 && fraction <= 1)) throw new Error("Close fraction must be in (0, 1]");
  if (asset.name !== position.coin) throw new Error(`Asset ${asset.name} does not match ${position.coin}`);
  const slippage = opts.slippage ?? 0.05;
  const markPx = asset.markPx || position.markPx;
  const size = fraction === 1 ? stripZeros(position.sizeRaw) : formatSize(position.size * fraction, asset.szDecimals);
  if (Number(size) <= 0) throw new Error(`${pctLabel(fraction)} of ${position.coin} is below the lot size`);
  const isBuy = position.side === "short";
  const limitPx = limitFor(isBuy, markPx, slippage, asset.szDecimals);
  const notionalUsd = Number(size) * markPx;
  return {
    kind: "close",
    coin: position.coin,
    side: position.side,
    isBuy,
    size,
    limitPx,
    markPx,
    notionalUsd,
    fraction,
    reduceOnly: true,
    wire: { a: asset.index, b: isBuy, p: limitPx, s: size, r: true, t: { limit: { tif: "Ioc" } } },
    triggers: [],
    stopPx: null,
    takePx: null,
    headline: `Close ${pctLabel(fraction)} of ${position.coin} ${position.side}`,
    detail: `${isBuy ? "BUY" : "SELL"} ${size} ${position.coin} · reduce-only · worst ${fmtPx(Number(limitPx))}`,
  };
}

export function buildOpenPlan(
  coin: string,
  side: Side,
  amount: { usd: number | null; size: number | null },
  asset: AssetInfo,
  opts: BuildOptions = {},
): OrderPlan {
  if (asset.name !== coin) throw new Error(`Asset ${asset.name} does not match ${coin}`);
  const slippage = opts.slippage ?? 0.05;
  const maxNotional = opts.maxNotionalUsd ?? 1000;
  const markPx = asset.markPx;
  if (!(markPx > 0)) throw new Error(`No mark price for ${coin}`);
  const rawSize = amount.size ?? (amount.usd !== null ? amount.usd / markPx : NaN);
  if (!(rawSize > 0)) throw new Error("Say an amount, e.g. 50 dollars");
  const size = formatSize(rawSize, asset.szDecimals);
  const notionalUsd = Number(size) * markPx;
  if (notionalUsd < MIN_ORDER_USD) throw new Error(`Hyperliquid minimum order is $${MIN_ORDER_USD}`);
  if (notionalUsd > maxNotional) throw new Error(`Above the $${maxNotional} Helios cap`);
  const isBuy = side === "long";
  const limitPx = limitFor(isBuy, markPx, slippage, asset.szDecimals);
  return {
    kind: "open",
    coin,
    side,
    isBuy,
    size,
    limitPx,
    markPx,
    notionalUsd,
    fraction: null,
    reduceOnly: false,
    wire: { a: asset.index, b: isBuy, p: limitPx, s: size, r: false, t: { limit: { tif: "Ioc" } } },
    triggers: [],
    stopPx: null,
    takePx: null,
    headline: `Open ${coin} ${side} · $${Math.round(notionalUsd)}`,
    detail: `${isBuy ? "BUY" : "SELL"} ${size} ${coin} · IOC · worst ${fmtPx(Number(limitPx))}`,
  };
}

export type PlanResult = { ok: true; plan: OrderPlan } | { ok: false; reason: string };

/** Turns a trade intent into an order plan against live positions and asset data. */
export function planFromIntent(
  intent: Intent,
  positions: readonly Position[],
  assets: ReadonlyMap<string, AssetInfo>,
  selectedCoin: string | null,
  resolve: (i: Extract<Intent, { action: "close" }>, p: readonly Position[], s: string | null) =>
    { ok: true; position: Position } | { ok: false; reason: string },
  opts: BuildOptions = {},
): PlanResult {
  try {
    if (intent.action === "close") {
      const r = resolve(intent, positions, selectedCoin);
      if (!r.ok) return r;
      const asset = assets.get(r.position.coin);
      if (!asset) return { ok: false, reason: `No market data for ${r.position.coin}` };
      return { ok: true, plan: buildClosePlan(r.position, asset, intent.fraction, opts) };
    }
    if (intent.action === "open") {
      const asset = assets.get(intent.coin);
      if (!asset) return { ok: false, reason: `${intent.coin} is not listed on Hyperliquid testnet` };
      return { ok: true, plan: buildOpenPlan(intent.coin, intent.side, intent, asset, opts) };
    }
    return { ok: false, reason: "Not a trade" };
  } catch (err) {
    return { ok: false, reason: (err as Error).message };
  }
}
