import { test } from "node:test";
import assert from "node:assert/strict";
import { ProposalStore } from "../../src/app.ts";
import { loadConfig, parseEnvFile, setupGaps } from "../../src/env.ts";
import { explainExchangeError } from "../../src/hl.ts";
import { pcmLevel, pcmToWav } from "../../src/stt.ts";
import { parseUpdates } from "../../src/telegram.ts";
import type { OrderPlan } from "@helios/core";

const plan = { headline: "x" } as unknown as OrderPlan;

test("env parser handles quotes, export and spaces in paths", () => {
  const env = parseEnvFile('export A=1\nB="two words"\nC=~/Library/Application Support/x.bin\n# comment\nbad line');
  assert.deepEqual(env, { A: "1", B: "two words", C: "~/Library/Application Support/x.bin" });
});

test("config refuses mainnet and malformed keys", () => {
  const none = { HELIOS_ENV_FILE: "/nonexistent" };
  assert.throws(() => loadConfig({ ...none, HL_NETWORK: "mainnet" }), /testnet/);
  assert.throws(() => loadConfig({ ...none, HL_PRIVATE_KEY: "0x1234" }), /HL_PRIVATE_KEY/);
  assert.throws(() => loadConfig({ ...none, HL_WATCH_ADDRESS: "nope" }), /HL_WATCH_ADDRESS/);
  const c = loadConfig(none);
  assert.equal(c.privateKey, null);
  const gaps = setupGaps(c);
  assert.ok(gaps.some((g) => g.startsWith("HL_PRIVATE_KEY")));
  assert.ok(gaps.some((g) => g.startsWith("TELEGRAM_BOT_TOKEN")));
});

test("proposals are single-use and expire", () => {
  let now = 1_000;
  const store = new ProposalStore(30_000, () => now);
  const p = store.add({ plan, source: "tap", heard: null, channel: null, defaultSize: false, drift: null });
  assert.equal(store.latest()?.id, p.id);
  assert.equal(store.take(p.id).ok, true);
  assert.deepEqual(store.take(p.id), { ok: false, reason: "Order expired or already sent" });
  const q = store.add({ plan, source: "telegram", heard: "BTC long", channel: "@c", defaultSize: false, drift: null });
  now += 30_001;
  const late = store.take(q.id);
  assert.equal(late.ok, false);
  const r = store.add({ plan, source: "voice", heard: "x", channel: null, defaultSize: false, drift: null });
  assert.equal(store.cancel(r.id)?.id, r.id);
  assert.equal(store.cancel(r.id), null);
  assert.equal(store.take(r.id).ok, false);
});

test("exchange errors become HUD-sized lines", () => {
  assert.match(explainExchangeError("User or API Wallet 0xabc does not exist."), /^Setup required: fund testnet account/);
  assert.match(explainExchangeError("Order could not immediately match against any resting orders. asset=3"), /liquidity/);
  assert.match(explainExchangeError("Order must have minimum value of $10."), /\$10/);
  assert.ok(explainExchangeError("x".repeat(300)).length <= 90);
});

test("PCM to WAV header and silence detection", () => {
  const pcm = new Uint8Array(3200);
  const wav = pcmToWav(pcm);
  assert.equal(wav.length, 44 + 3200);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(pcmLevel(pcm), 0);
  const tone = new Int16Array(1600).map((_, i) => Math.round(Math.sin(i / 3) * 8000));
  assert.ok(pcmLevel(new Uint8Array(tone.buffer)) > 0.1);
});

test("Telegram updates: channel posts only, allowlist respected", () => {
  const ch = (id: number, username: string | undefined, text: string, type = "channel") => ({
    update_id: id, channel_post: { message_id: id, date: 1, text, chat: { id: -100 - id, title: "Alpha", username, type } },
  });
  const updates = [ch(1, "alpha_calls", "BTC long 0.01 SL 64000"), ch(2, "other", "ETH short $50"), { update_id: 3 }, ch(4, undefined, "SOL long $20", "supergroup")];
  assert.equal(parseUpdates(updates, new Set()).length, 2);
  const only = parseUpdates(updates, new Set(["@alpha_calls"]));
  assert.deepEqual(only.map((p) => p.text), ["BTC long 0.01 SL 64000"]);
  assert.equal(only[0]!.username, "@alpha_calls");
  assert.equal(parseUpdates(updates, new Set(["-102"]))[0]!.text, "ETH short $50");
});
