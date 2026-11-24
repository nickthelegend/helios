import { test } from "node:test";
import assert from "node:assert/strict";
import { normalize, parseIntentRules, resolveTarget, validateIntent, wordsToDigits } from "../src/intent.ts";
import type { Position } from "../src/types.ts";

const COINS = ["BTC", "ETH", "SOL", "HYPE"];
const p = (coin: string, side: "long" | "short", size = 1): Position => ({
  coin, side, size, sizeRaw: String(size), entryPx: 100, markPx: 101, unrealizedPnl: 1, roe: 0.01, leverage: 5, liquidationPx: null,
});

test("number words become digits", () => {
  assert.equal(wordsToDigits("twenty five percent"), "25 percent");
  assert.equal(wordsToDigits("long five hundred dollars of eth"), "long 500 dollars of eth");
  assert.equal(wordsToDigits("two thousand five hundred"), "2500");
});

test("normalize strips speech punctuation and spelled tickers", () => {
  assert.equal(normalize("Close half the long."), "close half the long");
  assert.equal(normalize("Close 25% of B T C!"), "close 25 percent of btc");
  assert.equal(normalize("Long $50 of ETH."), "long $50 of eth");
});

test("close phrases", () => {
  const cases: Array<[string, object]> = [
    ["close half the long", { action: "close", coin: null, side: "long", fraction: 0.5 }],
    ["Close half the long.", { action: "close", coin: null, side: "long", fraction: 0.5 }],
    ["close my BTC long", { action: "close", coin: "BTC", side: "long", fraction: 1 }],
    ["close the short", { action: "close", coin: null, side: "short", fraction: 1 }],
    ["close 25% of eth", { action: "close", coin: "ETH", side: null, fraction: 0.25 }],
    ["take profit on a third of the bitcoin long", { action: "close", coin: "BTC", side: "long", fraction: 1 / 3 }],
    ["trim the sol short by a quarter", { action: "close", coin: "SOL", side: "short", fraction: 0.25 }],
    ["close three quarters of ethereum", { action: "close", coin: "ETH", side: null, fraction: 0.75 }],
    ["close twenty five percent", { action: "close", coin: null, side: null, fraction: 0.25 }],
    ["close it all", { action: "close", coin: null, side: null, fraction: 1 }],
    ["close half", { action: "close", coin: null, side: null, fraction: 0.5 }],
  ];
  for (const [text, want] of cases) assert.deepEqual(parseIntentRules(text, COINS), want, text);
});

test("close refuses out-of-range amounts and close-everything", () => {
  assert.equal(parseIntentRules("close 150 percent of btc", COINS)?.action, "unknown");
  assert.equal(parseIntentRules("close 0 percent of btc", COINS)?.action, "unknown");
  assert.equal(parseIntentRules("close everything", COINS)?.action, "unknown");
});

test("confirm, cancel, refresh are whole-utterance only", () => {
  for (const t of ["yes", "Yes.", "yeah", "confirm", "do it", "go ahead", "OK", "yes please"]) {
    assert.deepEqual(parseIntentRules(t, COINS), { action: "confirm" }, t);
  }
  for (const t of ["no", "No.", "cancel", "never mind", "stop"]) {
    assert.deepEqual(parseIntentRules(t, COINS), { action: "cancel" }, t);
  }
  assert.deepEqual(parseIntentRules("refresh", COINS), { action: "refresh" });
  assert.notEqual(parseIntentRules("yes close half the long", COINS)?.action, "confirm");
});

test("open phrases need a coin and an amount", () => {
  assert.deepEqual(parseIntentRules("long 50 dollars of eth", COINS), { action: "open", coin: "ETH", side: "long", usd: 50, size: null });
  assert.deepEqual(parseIntentRules("Short $20 of SOL.", COINS), { action: "open", coin: "SOL", side: "short", usd: 20, size: null });
  assert.deepEqual(parseIntentRules("buy 0.01 btc", COINS), { action: "open", coin: "BTC", side: "long", usd: null, size: 0.01 });
  assert.deepEqual(parseIntentRules("go long fifty bucks of bitcoin", COINS), { action: "open", coin: "BTC", side: "long", usd: 50, size: null });
  assert.equal(parseIntentRules("long eth", COINS)?.action, "unknown");
  assert.equal(parseIntentRules("buy 50 dollars", COINS)?.action, "unknown");
});

test("unrecognised speech returns null so the LLM can try", () => {
  assert.equal(parseIntentRules("what's the weather like", COINS), null);
  assert.deepEqual(parseIntentRules("   ", COINS), { action: "unknown", reason: "Heard nothing" });
});

test("validateIntent accepts good LLM output and rejects bad", () => {
  assert.deepEqual(validateIntent({ action: "close", coin: "bitcoin", side: "long", fraction: 0.5 }, COINS), { action: "close", coin: "BTC", side: "long", fraction: 0.5 });
  assert.deepEqual(validateIntent({ action: "close", coin: null, side: null }, COINS), { action: "close", coin: null, side: null, fraction: 1 });
  assert.throws(() => validateIntent({ action: "close", fraction: 2 }, COINS));
  assert.throws(() => validateIntent({ action: "open", coin: "ETH", side: "long" }, COINS));
  assert.throws(() => validateIntent({ action: "open", coin: "FAKE", side: "long", usd: 5 }, COINS));
  assert.throws(() => validateIntent({ action: "withdraw" }, COINS));
  assert.throws(() => validateIntent("close", COINS));
});

test("resolveTarget picks the right position", () => {
  const book = [p("BTC", "long"), p("ETH", "long"), p("SOL", "short")];
  const close = (coin: string | null, side: "long" | "short" | null) => ({ action: "close" as const, coin, side, fraction: 0.5 });
  assert.deepEqual(resolveTarget(close(null, "short"), book, null), { ok: true, position: book[2] });
  assert.deepEqual(resolveTarget(close("ETH", null), book, null), { ok: true, position: book[1] });
  // Two longs: the HUD selection breaks the tie.
  assert.deepEqual(resolveTarget(close(null, "long"), book, "ETH"), { ok: true, position: book[1] });
  const amb = resolveTarget(close(null, "long"), book, null);
  assert.equal(amb.ok, false);
  assert.match((amb as { reason: string }).reason, /BTC or ETH/);
  assert.deepEqual(resolveTarget(close(null, null), book, "SOL"), { ok: true, position: book[2] });
  assert.equal(resolveTarget(close("BTC", "short"), book, null).ok, false);
  assert.equal(resolveTarget(close(null, null), [], null).ok, false);
});
