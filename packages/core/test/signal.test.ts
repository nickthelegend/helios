import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSignalPlan, entryDrift, parseSignal } from "../src/signal.ts";
import { signalLayout, SCREEN_W } from "../src/hud.ts";
import type { AssetInfo, Signal } from "../src/types.ts";
import { assertFits } from "./fits.ts";

const COINS = ["BTC", "ETH", "SOL", "HYPE"];
const BTC: AssetInfo = { index: 3, name: "BTC", szDecimals: 5, maxLeverage: 40, markPx: 65210 };
const ETH: AssetInfo = { index: 4, name: "ETH", szDecimals: 4, maxLeverage: 25, markPx: 3412.37 };

const ok = (text: string): Signal => {
  const r = parseSignal(text, COINS, 20);
  assert.ok(r && r.ok, `${text} -> ${JSON.stringify(r)}`);
  return r.signal;
};

test("the brief's example post", () => {
  const s = ok("BTC long 0.01 SL 64000");
  assert.deepEqual({ ...s, raw: undefined }, { coin: "BTC", side: "long", size: 0.01, usd: null, entry: null, stopLoss: 64000, takeProfit: null, defaultSize: false, raw: undefined });
});

test("common channel formats", () => {
  const a = ok("#ETH SHORT entry 3400 sl 3500 tp 3200 $50");
  assert.equal(a.side, "short");
  assert.equal(a.usd, 50);
  assert.equal(a.entry, 3400);
  assert.equal(a.stopLoss, 3500);
  assert.equal(a.takeProfit, 3200);
  const b = ok("🟢 Buy $SOL 25 usd @ 140, stop 130, target 160");
  assert.equal(b.coin, "SOL");
  assert.equal(b.usd, 25);
  assert.equal(b.entry, 140);
  assert.equal(b.stopLoss, 130);
  assert.equal(b.takeProfit, 160);
  const c = ok("LONG BTC 0.005 @ 65,000 SL: 64,000 TP1: 68,500");
  assert.equal(c.size, 0.005);
  assert.equal(c.entry, 65000);
  assert.equal(c.stopLoss, 64000);
  assert.equal(c.takeProfit, 68500);
});

test("a dollar size next to SL/TP tags is the size, a dollar stop is the stop", () => {
  const s = ok("🟢 #ETH long $25 SL 1600 TP 1800");
  assert.equal(s.usd, 25);
  assert.equal(s.defaultSize, false);
  assert.equal(s.stopLoss, 1600);
  const t = ok("BTC long SL $64000");
  assert.equal(t.stopLoss, 64000);
  assert.equal(t.usd, 20);
  assert.equal(t.defaultSize, true);
});

test("no size in the post uses the configured default, flagged", () => {
  const s = ok("ETH long, stop loss 3300");
  assert.equal(s.usd, 20);
  assert.equal(s.defaultSize, true);
  assert.equal(s.size, null);
});

test("chatter and ambiguous posts are not signals", () => {
  assert.equal(parseSignal("GM everyone, big week for BTC", COINS, 20), null);
  assert.equal(parseSignal("long or short BTC here?", COINS, 20), null);
  assert.equal(parseSignal("long PEPE 1000", COINS, 20), null);
});

test("stops and targets on the wrong side of entry are refused", () => {
  assert.deepEqual(parseSignal("BTC long @ 65000 SL 66000", COINS, 20), { ok: false, reason: "Stop-loss is above entry for a long" });
  assert.deepEqual(parseSignal("ETH short entry 3400 sl 3300", COINS, 20), { ok: false, reason: "Stop-loss is below entry for a short" });
  assert.deepEqual(parseSignal("BTC long @ 65000 TP 60000", COINS, 20), { ok: false, reason: "Target is below entry for a long" });
});

test("signal plan: entry IOC plus reduce-only stop trigger", () => {
  const plan = buildSignalPlan(ok("BTC long 0.01 SL 64000"), BTC);
  assert.deepEqual(plan.wire, { a: 3, b: true, p: "68471", s: "0.01", r: false, t: { limit: { tif: "Ioc" } } });
  assert.deepEqual(plan.triggers, [{ a: 3, b: false, p: "57600", s: "0.01", r: true, t: { trigger: { isMarket: true, triggerPx: "64000", tpsl: "sl" } } }]);
  assert.equal(plan.stopPx, "64000");
  assert.equal(plan.headline, "BTC LONG 0.01");
});

test("short signal gets buy-side triggers above and below", () => {
  const plan = buildSignalPlan(ok("ETH short $50 sl 3500 tp 3200"), ETH);
  assert.equal(plan.wire.b, false);
  assert.equal(plan.triggers.length, 2);
  assert.ok(plan.triggers.every((t) => t.b === true && t.r === true));
  assert.equal(plan.takePx, "3200");
});

test("a stop already through the live mark is refused", () => {
  assert.throws(() => buildSignalPlan(ok("BTC long 0.01 SL 66000"), BTC), /above mark/);
  assert.throws(() => buildSignalPlan(ok("ETH short $50 sl 3400"), ETH), /below mark/);
});

test("entry drift and the signal card layout", () => {
  const s = ok("LONG BTC 0.005 @ 65,000 SL: 64,000");
  assert.ok(Math.abs(entryDrift(s, 65210)! - 0.00323) < 1e-4);
  const plan = buildSignalPlan(s, BTC);
  const l = signalLayout({ channel: "@alpha_calls", plan, stopPx: plan.stopPx, takePx: plan.takePx, defaultSize: false, drift: entryDrift(s, 65210), secondsLeft: 19.5 });
  assert.equal(l.images?.length, 2);
  assert.equal(l.images!.reduce((w, i) => w + i.w, 0), SCREEN_W);
  assert.ok(l.images!.every((i) => i.w <= 288 && i.h <= 144));
  assert.equal(l.images![0]!.banner.text, "BTC LONG 0.005");
  assert.match(l.boxes[0]!.content, /TELEGRAM · @alpha_calls\s+20s/);
  assert.match(l.boxes[1]!.content, /SL 64,000/);
  assert.match(l.boxes[1]!.content, /entry drift \+0.3%/);
  assert.equal(l.boxes.filter((b) => b.capture).length, 1);
  assertFits(l);
});
