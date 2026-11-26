import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { ApiRequestError } from "@nktkas/hyperliquid/api/exchange";
import type { AccountView, AssetInfo, OrderPlan, Position } from "@helios/core";
import { exchangeRecovered, SignatureCheckError, short, verifyingWallet, type SigningStats } from "./signing.ts";

/** Thin wrapper over the real Hyperliquid testnet API. No mocks, no fallbacks. */

export const TESTNET_APP = "https://app.hyperliquid-testnet.xyz";
export const TESTNET_FAUCET = "https://app.hyperliquid-testnet.xyz/drip";

export interface Fill {
  status: "filled" | "resting";
  oid: number;
  totalSz: string | null;
  avgPx: string | null;
  /** Order ids of the SL/TP triggers placed with the entry. */
  triggerOids: number[];
}

export class HlError extends Error {
  /** A short line the HUD can show. */
  readonly hud: string;
  constructor(message: string, hud: string) {
    super(message);
    this.hud = hud;
  }
}

export interface SignerContext {
  /** Address of the signing key (account key or API wallet). */
  signer: `0x${string}` | null;
  /** Master account when the key is an API wallet; null when the key is the account. */
  account: `0x${string}` | null;
}

/** "Setup required: fund testnet account 0x…" with the faucet rule. The address is in full so it can be copied. */
export function fundLine(address: string): string {
  return `Setup required: fund testnet account ${address} (faucet needs a mainnet deposit on that address)`;
}

/**
 * Maps raw exchange errors to something a person can act on at a glance.
 * For "does not exist" replies it uses the address Hyperliquid recovered from
 * our signature to tell an unfunded account from a bad signature.
 */
export function explainExchangeError(raw: string, ctx: SignerContext = { signer: null, account: null }): string {
  if (/does not exist/i.test(raw)) {
    const recovered = exchangeRecovered(raw);
    const signer = ctx.signer?.toLowerCase() ?? null;
    if (recovered && signer && recovered !== signer) {
      return `Signature check failed: Hyperliquid recovered ${short(recovered)}, expected ${short(signer)}. Nothing was sent`;
    }
    if (ctx.account && signer && ctx.account.toLowerCase() !== signer) {
      return `Setup required: approve API wallet ${ctx.signer} for ${short(ctx.account)} in the testnet app (More > API)`;
    }
    return fundLine(ctx.signer ?? recovered ?? "(signer)");
  }
  if (/insufficient margin/i.test(raw)) return "Not enough testnet margin";
  if (/reduce only/i.test(raw)) return "Position changed: nothing left to reduce";
  if (/could not immediately match/i.test(raw)) return "No liquidity inside the 5% price limit";
  if (/minimum value of \$?10/i.test(raw)) return "Below Hyperliquid's $10 minimum order";
  if (/tick size/i.test(raw)) return "Price off tick size";
  return raw.slice(0, 90);
}

const num = (s: string | null | undefined) => (s == null ? NaN : Number(s));

export class Hyperliquid {
  readonly info: InfoClient;
  private readonly exchange: ExchangeClient | null;
  readonly signer: `0x${string}` | null;
  /** Master account when the key is an approved API wallet. */
  readonly accountAddress: `0x${string}` | null;
  /** Local recovery checks done so far (every signature is recovered before it is sent). */
  readonly signing: SigningStats = { signed: 0, lastRecovered: null };

  constructor(privateKey: `0x${string}` | null, accountAddress: `0x${string}` | null = null) {
    const transport = new HttpTransport({ isTestnet: true, timeout: 10_000 });
    this.info = new InfoClient({ transport });
    this.accountAddress = accountAddress;
    if (privateKey) {
      const wallet = verifyingWallet(privateKey);
      this.signing = wallet.stats;
      this.signer = wallet.address;
      this.exchange = new ExchangeClient({ transport, wallet });
    } else {
      this.signer = null;
      this.exchange = null;
    }
  }

  get ctx(): SignerContext {
    return { signer: this.signer, account: this.accountAddress };
  }

  /** Perp universe with live mark prices, keyed by coin. */
  async market(): Promise<Map<string, AssetInfo>> {
    const [meta, ctxs] = await this.info.metaAndAssetCtxs();
    const out = new Map<string, AssetInfo>();
    meta.universe.forEach((u, index) => {
      if ((u as { isDelisted?: boolean }).isDelisted) return;
      const ctx = ctxs[index];
      out.set(u.name, {
        index,
        name: u.name,
        szDecimals: u.szDecimals,
        maxLeverage: u.maxLeverage,
        markPx: num(ctx?.markPx ?? ctx?.midPx ?? null),
      });
    });
    return out;
  }

  async account(address: `0x${string}`, market: Map<string, AssetInfo>): Promise<AccountView> {
    const state = await this.info.clearinghouseState({ user: address });
    const positions: Position[] = [];
    for (const { position: p } of state.assetPositions) {
      const szi = num(p.szi);
      if (!szi) continue;
      positions.push({
        coin: p.coin,
        side: szi > 0 ? "long" : "short",
        size: Math.abs(szi),
        sizeRaw: p.szi.replace(/^-/, ""),
        entryPx: num(p.entryPx),
        markPx: market.get(p.coin)?.markPx ?? num(p.entryPx),
        unrealizedPnl: num(p.unrealizedPnl),
        roe: num(p.returnOnEquity),
        leverage: p.leverage?.value ?? 0,
        liquidationPx: p.liquidationPx == null ? null : num(p.liquidationPx),
      });
    }
    positions.sort((a, b) => Math.abs(b.unrealizedPnl) - Math.abs(a.unrealizedPnl));
    return {
      address,
      accountValue: num(state.marginSummary.accountValue),
      withdrawable: num(state.withdrawable),
      positions,
    };
  }

  /**
   * Places the plan's IOC order, plus its SL/TP triggers in one normalTpsl
   * group. Throws HlError with a HUD-sized reason on any rejection.
   */
  async place(plan: Pick<OrderPlan, "wire" | "triggers">): Promise<Fill> {
    if (!this.exchange) throw new HlError("No signing key", "Setup required: HL_PRIVATE_KEY");
    try {
      const orders = [plan.wire, ...plan.triggers];
      const res = await this.exchange.order({ orders, grouping: plan.triggers.length ? "normalTpsl" : "na" });
      const statuses = res.response.data.statuses as Array<Record<string, unknown>>;
      const st = statuses[0];
      const triggerOids = statuses
        .slice(1)
        .map((x) => (x.resting as { oid?: number } | undefined)?.oid)
        .filter((x): x is number => typeof x === "number");
      if (st && "filled" in st) {
        const f = st.filled as { oid: number; totalSz: string; avgPx: string };
        return { status: "filled", oid: f.oid, totalSz: f.totalSz, avgPx: f.avgPx, triggerOids };
      }
      if (st && "resting" in st) {
        const r = st.resting as { oid: number };
        return { status: "resting", oid: r.oid, totalSz: null, avgPx: null, triggerOids };
      }
      throw new HlError(`Unexpected order status ${JSON.stringify(st)}`, "Unexpected exchange reply");
    } catch (err) {
      if (err instanceof HlError) throw err;
      if (err instanceof SignatureCheckError || (err as Error).cause instanceof SignatureCheckError) {
        const e = err instanceof SignatureCheckError ? err : ((err as Error).cause as SignatureCheckError);
        throw new HlError(e.message, `${e.message.slice(0, 70)}. Nothing was sent`);
      }
      const raw = err instanceof ApiRequestError ? err.message : (err as Error).message;
      throw new HlError(raw, explainExchangeError(raw, this.ctx));
    }
  }
}
