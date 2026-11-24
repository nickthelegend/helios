import type { AssetInfo, OrderPlan, Signal, WireOrder } from "./types.ts";
import { buildOpenPlan, formatPrice, type BuildOptions } from "./order.ts";
import { findCoin } from "./intent.ts";
import { fmtPx } from "./format.ts";

/**
 * Parses trade calls the way signal channels write them:
 *   "BTC long 0.01 SL 64000"
 *   "#ETH SHORT entry 3400 sl 3500 tp 3200 $50"
 *   "Buy SOL $25 @ 140, stop 130, target 160"
 * Returns null for posts that are not trade calls (chatter, news), and a
 * reason when a post looks like a call but is unsafe or incomplete.
 */

export type SignalParse = { ok: true; signal: Signal } | { ok: false; reason: string } | null;

const NUM = "(\\d+(?:[.,]\\d+)*(?:\\.\\d+)?)";
const num = (s: string) => Number(s.replace(/,/g, ""));

function tagged(text: string, tags: string): number | null {
  const m = text.match(new RegExp(`\\b(?:${tags})\\b\\s*(?:[:=@-]|at|is)?\\s*\\$?${NUM}`, "i"));
  return m ? num(m[1]!) : null;
}

export function parseSignal(raw: string, knownCoins: readonly string[], defaultUsd: number): SignalParse {
  const text = raw
    .replace(/[#🟢🔴📈📉🚀⚡️]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const lower = text.toLowerCase();
  const longHit = /\b(long|buy|bullish)\b/.test(lower);
  const shortHit = /\b(short|sell|bearish)\b/.test(lower);
  // Strip "$BTC" style cashtags but keep "$25" amounts.
  const coin = findCoin(lower.replace(/\$([a-z]{2,10})\b/g, "$1").replace(/[^a-z0-9.$ ]/g, " "), knownCoins);
  if (!coin || longHit === shortHit) return null;
  const side = longHit ? "long" : "short";

  const stopLoss = tagged(lower, "sl|stop ?loss|stoploss|stop|invalidation");
  const takeProfit = tagged(lower, "tp1|tp|take ?profit|target|tgt");
  const at = lower.match(new RegExp(`@\\s*\\$?${NUM}`));
  const entry = tagged(lower, "entry|enter|at|price") ?? (at ? num(at[1]!) : null);

  let usd: number | null = null;
  let size: number | null = null;
  const usdM = lower.match(/(?<!\b(?:sl|tp\d?|stop(?: ?loss)?|target|tgt|entry|at|price)\s*[:=@-]?\s*)(?<![@\d.,])\$(\d+(?:\.\d+)?)\b/) ?? lower.match(/\b(\d+(?:\.\d+)?) ?(?:usd|usdc|dollars?)\b/);
  if (usdM) usd = Number(usdM[1]);
  const coinLower = coin.toLowerCase();
  const sizeAfter = lower.match(new RegExp(`\\b(?:long|short|buy|sell)\\s+(?:${coinLower}\\s+)?(\\d*\\.?\\d+)\\b(?!\\s*(?:usd|usdc|dollars?|%|x\\b))`));
  const sizeBefore = lower.match(new RegExp(`\\b(\\d*\\.?\\d+)\\s*${coinLower}\\b`));
  const sizeTag = tagged(lower, "size|qty|amount");
  const sizeCandidate = sizeTag ?? (sizeAfter ? Number(sizeAfter[1]) : sizeBefore ? Number(sizeBefore[1]) : null);
  if (usd === null && sizeCandidate !== null && sizeCandidate !== stopLoss && sizeCandidate !== takeProfit && sizeCandidate !== entry) {
    size = sizeCandidate;
  }
  const defaultSize = usd === null && size === null;
  if (defaultSize) usd = defaultUsd;

  const ref = entry;
  if (stopLoss !== null && ref !== null) {
    if (side === "long" && stopLoss >= ref) return { ok: false, reason: "Stop-loss is above entry for a long" };
    if (side === "short" && stopLoss <= ref) return { ok: false, reason: "Stop-loss is below entry for a short" };
  }
  if (takeProfit !== null && ref !== null) {
    if (side === "long" && takeProfit <= ref) return { ok: false, reason: "Target is below entry for a long" };
    if (side === "short" && takeProfit >= ref) return { ok: false, reason: "Target is above entry for a short" };
  }
  return { ok: true, signal: { coin, side, size, usd, entry, stopLoss, takeProfit, defaultSize, raw: raw.slice(0, 500) } };
}

function trigger(asset: AssetInfo, isBuy: boolean, size: string, px: number, kind: "sl" | "tp", slippage: number): WireOrder {
  const triggerPx = formatPrice(px, asset.szDecimals);
  // Once triggered it fills as a market order; p is the worst price allowed.
  const limit = formatPrice(isBuy ? px * (1 + slippage) : px * (1 - slippage), asset.szDecimals);
  return { a: asset.index, b: isBuy, p: limit, s: size, r: true, t: { trigger: { isMarket: true, triggerPx, tpsl: kind } } };
}

/** Entry IOC at mark plus reduce-only SL/TP triggers, checked against the live mark. */
export function buildSignalPlan(signal: Signal, asset: AssetInfo, opts: BuildOptions = {}): OrderPlan {
  const plan = buildOpenPlan(signal.coin, signal.side, { usd: signal.usd, size: signal.size }, asset, opts);
  const mark = asset.markPx;
  const closeIsBuy = signal.side === "short";
  if (signal.stopLoss !== null) {
    if (signal.side === "long" && signal.stopLoss >= mark) throw new Error(`Stop ${fmtPx(signal.stopLoss)} is above mark ${fmtPx(mark)}`);
    if (signal.side === "short" && signal.stopLoss <= mark) throw new Error(`Stop ${fmtPx(signal.stopLoss)} is below mark ${fmtPx(mark)}`);
    const t = trigger(asset, closeIsBuy, plan.size, signal.stopLoss, "sl", 0.1);
    plan.triggers.push(t);
    plan.stopPx = (t.t as { trigger: { triggerPx: string } }).trigger.triggerPx;
  }
  if (signal.takeProfit !== null) {
    if (signal.side === "long" && signal.takeProfit <= mark) throw new Error(`Target ${fmtPx(signal.takeProfit)} is below mark ${fmtPx(mark)}`);
    if (signal.side === "short" && signal.takeProfit >= mark) throw new Error(`Target ${fmtPx(signal.takeProfit)} is above mark ${fmtPx(mark)}`);
    const t = trigger(asset, closeIsBuy, plan.size, signal.takeProfit, "tp", 0.1);
    plan.triggers.push(t);
    plan.takePx = (t.t as { trigger: { triggerPx: string } }).trigger.triggerPx;
  }
  const sideWord = signal.side.toUpperCase();
  plan.headline = `${signal.coin} ${sideWord} ${plan.size}`;
  plan.detail = `${plan.isBuy ? "BUY" : "SELL"} ${plan.size} ${signal.coin} · IOC · worst ${fmtPx(Number(plan.limitPx))}`;
  return plan;
}

/** How far the live mark is from the entry the channel called, as a fraction. */
export function entryDrift(signal: Signal, markPx: number): number | null {
  return signal.entry ? (markPx - signal.entry) / signal.entry : null;
}
