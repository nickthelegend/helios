/** A perp position as Helios shows it. Numbers are parsed from Hyperliquid's decimal strings. */
export interface Position {
  coin: string;
  side: "long" | "short";
  /** Absolute size in coin units. */
  size: number;
  /** Size exactly as Hyperliquid reports it (absolute value, decimal string). */
  sizeRaw: string;
  entryPx: number;
  markPx: number;
  unrealizedPnl: number;
  /** Return on equity as a fraction (0.021 = +2.1%). */
  roe: number;
  leverage: number;
  liquidationPx: number | null;
}

export interface AssetInfo {
  /** Index in the perp universe; this is the `a` field of an order. */
  index: number;
  name: string;
  szDecimals: number;
  maxLeverage: number;
  markPx: number;
}

export interface AccountView {
  address: string;
  accountValue: number;
  withdrawable: number;
  positions: Position[];
}

export type Side = "long" | "short";

/** What the user asked for. Produced by the rule parser or by Claude, then validated. */
export type Intent =
  | { action: "close"; coin: string | null; side: Side | null; fraction: number }
  | { action: "open"; coin: string; side: Side; usd: number | null; size: number | null }
  | { action: "confirm" }
  | { action: "cancel" }
  | { action: "refresh" }
  | { action: "unknown"; reason: string };

/** A wire-ready Hyperliquid order (the `orders[]` element of an `order` action). */
export interface WireOrder {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t: { limit: { tif: "Ioc" | "Gtc" | "Alo" } };
}

export interface OrderPlan {
  kind: "close" | "open";
  coin: string;
  /** Side of the position being affected. */
  side: Side;
  isBuy: boolean;
  size: string;
  /** Worst price the IOC order may fill at. */
  limitPx: string;
  /** Reference mark price used to compute the limit. */
  markPx: number;
  notionalUsd: number;
  fraction: number | null;
  reduceOnly: boolean;
  wire: WireOrder;
  /** One-line plain summary, e.g. "Close 50% of BTC long". */
  headline: string;
  /** Exact order, e.g. "SELL 0.005 BTC · reduce-only IOC · worst 56,232". */
  detail: string;
}
