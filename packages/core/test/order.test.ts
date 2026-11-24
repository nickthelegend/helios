import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPrice as sdkFormatPrice, formatSize as sdkFormatSize } from "@nktkas/hyperliquid/utils";
import { buildClosePlan, buildOpenPlan, formatPrice, formatSize, planFromIntent } from "../src/order.ts";
import { resolveTarget } from "../src/intent.ts";
import type { AssetInfo, Position } from "../src/types.ts";

// Shapes and decimals as Hyperliquid testnet's `meta` reports them (BTC szDecimals 5, ETH 4, SOL 2).
const BTC: AssetInfo = { index: 3, name: "BTC", szDecimals: 5, maxLeverage: 40, markPx: 59191 };
const ETH: AssetInfo = { index: 4, name: "ETH", szDecimals: 4, maxLeverage: 25, markPx: 3412.37 };
const SOL: AssetInfo = { index: 0, name: "SOL", szDecimals: 2, maxLeverage: 10, markPx: 142.123 };
const assets = new Map([BTC, ETH, SOL].map((a) => [a.name, a]));

const pos = (coin: string, side: "long" | "short", sizeRaw: string, markPx: number): Position => ({
  coin, side, size: Number(sizeRaw), sizeRaw, entryPx: markPx * 0.98, markPx, unrealizedPnl: 3, roe: 0.02, leverage: 5, liquidationPx: null,
});

test("formatSize truncates to lot size and never rounds up", () => {
  assert.equal(formatSize(0.0123456, 5), "0.01234");
  assert.equal(formatSize(0.0199999, 2), "0.01");
  assert.equal(formatSize(1.5, 0), "1");
  assert.equal(formatSize(0.005, 5), "0.005");
  assert.throws(() => formatSize(0, 2));
  assert.throws(() => formatSize(Number.NaN, 2));
});

test("formatPrice follows the 5-significant-figure and decimal rules", () => {
  assert.equal(formatPrice(59191.37, 5), "59191");
  assert.equal(formatPrice(123456.7, 5), "123457");
  assert.equal(formatPrice(3412.37, 4), "3412.4");
  assert.equal(formatPrice(142.123, 2), "142.12");
  assert.equal(formatPrice(0.0412345, 0), "0.041235");
  assert.equal(formatPrice(1.23456789, 5), "1.2");
});

test("formatPrice and formatSize agree with the @nktkas/hyperliquid SDK on a price sweep", () => {
  const prices = [0.00123456, 0.0412345, 0.99999, 1.23456, 9.87654, 42.4242, 142.123, 999.95, 3412.37, 12345.6, 59191.37, 99999.4, 123456.7];
  for (const sz of [0, 1, 2, 3, 4, 5]) {
    for (const px of prices) {
      // The SDK truncates toward zero; Helios rounds to nearest. Both must be
      // valid ticks, so compare after normalising both to the SDK's grid.
      let mine: string;
      try {
        mine = formatPrice(px, sz);
      } catch {
        // Too small for this asset's tick: the SDK must refuse it as well.
        assert.throws(() => sdkFormatPrice(px, sz), `px ${px} sz ${sz} should be untradeable`);
        continue;
      }
      const theirs = sdkFormatPrice(mine, sz);
      assert.equal(Number(theirs), Number(mine), `px ${px} sz ${sz}: ${mine} is not on the tick grid`);
    }
    for (const s of [0.123456789, 1.987654321, 12.5, 0.5]) {
      if (Number(formatSize(s, sz)) === 0) continue;
      assert.equal(formatSize(s, sz), sdkFormatSize(s, sz), `size ${s} sz ${sz}`);
    }
  }
});

test("close half a BTC long sells half, reduce-only IOC, 5% under mark", () => {
  const plan = buildClosePlan(pos("BTC", "long", "0.01", 59191), BTC, 0.5);
  assert.deepEqual(plan.wire, { a: 3, b: false, p: "56231", s: "0.005", r: true, t: { limit: { tif: "Ioc" } } });
  assert.equal(plan.headline, "Close 50% of BTC long");
  assert.equal(plan.detail, "SELL 0.005 BTC · reduce-only · worst 56,231");
  assert.ok(Math.abs(plan.notionalUsd - 295.955) < 1e-6);
});

test("close a short buys back above mark", () => {
  const plan = buildClosePlan(pos("ETH", "short", "0.0333", 3412.37), ETH, 1);
  assert.equal(plan.isBuy, true);
  assert.equal(plan.wire.s, "0.0333");
  assert.equal(plan.wire.p, "3583");
  assert.equal(plan.wire.r, true);
});

test("full close uses the exact reported size, no rounding dust left behind", () => {
  const plan = buildClosePlan(pos("SOL", "long", "1.37", 142.123), SOL, 1);
  assert.equal(plan.wire.s, "1.37");
});

test("a fraction below the lot size is refused", () => {
  assert.throws(() => buildClosePlan(pos("SOL", "long", "0.01", 142.123), SOL, 0.5), /below the lot size|positive/);
});

test("opens size from dollars, enforce the $10 minimum and the cap", () => {
  const plan = buildOpenPlan("ETH", "long", { usd: 50, size: null }, ETH);
  assert.equal(plan.wire.s, "0.0146");
  assert.equal(plan.wire.b, true);
  assert.equal(plan.wire.r, false);
  assert.equal(plan.wire.p, "3583");
  assert.throws(() => buildOpenPlan("ETH", "long", { usd: 5, size: null }, ETH), /minimum/);
  assert.throws(() => buildOpenPlan("BTC", "short", { usd: 5000, size: null }, BTC), /cap/);
  assert.throws(() => buildOpenPlan("BTC", "short", { usd: 5000, size: null }, BTC, { maxNotionalUsd: 100 }), /\$100/);
  const short = buildOpenPlan("BTC", "short", { usd: null, size: 0.001 }, BTC);
  assert.equal(short.wire.b, false);
  assert.equal(short.wire.p, "56231");
});

test("planFromIntent wires intent, positions and market data together", () => {
  const book = [pos("BTC", "long", "0.01", 59191), pos("ETH", "short", "0.2", 3412.37)];
  const r = planFromIntent({ action: "close", coin: null, side: "long", fraction: 0.5 }, book, assets, null, resolveTarget);
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.plan.wire.s, "0.005");
  const bad = planFromIntent({ action: "open", coin: "PEPE", side: "long", usd: 50, size: null }, book, assets, null, resolveTarget);
  assert.deepEqual(bad, { ok: false, reason: "PEPE is not listed on Hyperliquid testnet" });
  const none = planFromIntent({ action: "close", coin: "SOL", side: null, fraction: 1 }, book, assets, null, resolveTarget);
  assert.deepEqual(none, { ok: false, reason: "No SOL position open" });
});
