/**
 * Live tests. They talk to the real Hyperliquid testnet, the real Telegram
 * Bot API, local whisper.cpp and Claude. Nothing is mocked. Tests whose
 * credential is missing are skipped with the exact item named.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildOpenPlan, buildSignalPlan, parseSignal } from "@helios/core";
import { HeliosApp } from "../../src/app.ts";
import { loadConfig } from "../../src/env.ts";
import { fundLine, HlError, Hyperliquid } from "../../src/hl.ts";
import { IntentLlm } from "../../src/llm.ts";
import { Whisper } from "../../src/stt.ts";
import { TelegramChannel } from "../../src/telegram.ts";

const config = loadConfig();
const hl = new Hyperliquid(config.privateKey, config.accountAddress);

test("testnet market data: BTC and ETH listed with live marks", async () => {
  const market = await hl.market();
  const btc = market.get("BTC");
  assert.ok(btc && btc.markPx > 1000, "BTC mark");
  assert.equal(btc.szDecimals, 5);
  assert.ok((market.get("ETH")?.markPx ?? 0) > 100, "ETH mark");
  assert.ok(market.size > 20);
});

test("account read for the configured signer", { skip: !config.privateKey && "Setup required: HL_PRIVATE_KEY" }, async () => {
  const market = await hl.market();
  const acct = await hl.account((config.accountAddress ?? hl.signer)!, market);
  assert.equal(typeof acct.accountValue, "number");
  console.log(`  signer ${hl.signer} account value ${acct.accountValue} positions ${acct.positions.length}`);
});

test("signed order reaches the testnet matching engine", { skip: !config.privateKey && "Setup required: HL_PRIVATE_KEY" }, async () => {
  const market = await hl.market();
  const eth = market.get("ETH")!;
  const acct = await hl.account((config.accountAddress ?? hl.signer)!, market);
  const plan = buildOpenPlan("ETH", "long", { usd: 12, size: null }, eth);
  try {
    const fill = await hl.place(plan);
    // Funded account: a real fill. Close it again so the test leaves no position.
    console.log(`  FILLED oid ${fill.oid} ${fill.totalSz} @ ${fill.avgPx}`);
    assert.equal(fill.status, "filled");
    const back = await hl.account((config.accountAddress ?? hl.signer)!, await hl.market());
    const pos = back.positions.find((p) => p.coin === "ETH");
    if (pos) {
      const { buildClosePlan } = await import("@helios/core");
      const close = await hl.place(buildClosePlan(pos, (await hl.market()).get("ETH")!, 1));
      console.log(`  CLOSED oid ${close.oid} @ ${close.avgPx}`);
    }
  } catch (err) {
    assert.ok(err instanceof HlError, `unexpected ${(err as Error).message}`);
    if (acct.accountValue === 0) {
      // Unfunded: the exchange verified the signature and looked up the account.
      assert.match(err.message, /does not exist/i);
      // Hyperliquid recovers the signer from the signature: our own address
      // in the reply proves the action hash and EIP-712 signature were valid.
      assert.ok(err.message.toLowerCase().includes(hl.signer!.toLowerCase()), err.message);
      assert.equal(err.hud, fundLine(hl.signer!));
      assert.equal(hl.signing.lastRecovered, hl.signer, "signature recovered locally before sending");
      console.log(`  BLOCKED (unfunded): exchange replied "${err.message}"`);
    } else {
      throw err;
    }
  }
});

test("signed entry + stop-loss trigger group reaches the exchange with a valid signature", { skip: !config.privateKey && "Setup required: HL_PRIVATE_KEY" }, async () => {
  const market = await hl.market();
  const btc = market.get("BTC")!;
  const parsed = parseSignal(`BTC long 0.001 SL ${Math.round(btc.markPx * 0.95)} TP ${Math.round(btc.markPx * 1.05)}`, [...market.keys()], 20);
  assert.ok(parsed && parsed.ok);
  const plan = buildSignalPlan(parsed.signal, btc);
  assert.equal(plan.triggers.length, 2);
  const acct = await hl.account((config.accountAddress ?? hl.signer)!, market);
  if (acct.accountValue > 0) return; // funded accounts are covered by the open/close test; don't leave a BTC position here
  await assert.rejects(hl.place(plan), (err: Error) => {
    assert.ok(err.message.toLowerCase().includes(hl.signer!.toLowerCase()), err.message);
    console.log(`  normalTpsl group signed by ${hl.signer}; exchange: "${err.message}"`);
    return true;
  });
});

test("Telegram signal to priced proposal against live marks", async () => {
  const market = await hl.market();
  const btc = market.get("BTC")!;
  const stop = Math.round(btc.markPx * 0.97);
  const parsed = parseSignal(`BTC long 0.001 SL ${stop}`, [...market.keys()], 20);
  assert.ok(parsed && parsed.ok);
  const plan = buildSignalPlan(parsed.signal, btc);
  assert.equal(plan.wire.s, "0.001");
  assert.equal(plan.triggers.length, 1);
  assert.ok(plan.notionalUsd > 10);
});

test("Telegram Bot API: missing token is Setup required, a bad token is rejected by Telegram", async () => {
  const none = new TelegramChannel(null, null, () => {});
  assert.equal(none.status.state, "setup");
  assert.match((none.status as { message: string }).message, /TELEGRAM_BOT_TOKEN/);
  const bad = new TelegramChannel("123456:not-a-real-token", null, () => {});
  await bad.start();
  assert.deepEqual(bad.status, { state: "error", message: "TELEGRAM_BOT_TOKEN was rejected by Telegram" });
});

test("Telegram bot live: getMe answers and long polling starts", { skip: !config.telegramToken && "BLOCKED: TELEGRAM_BOT_TOKEN (create a bot with @BotFather)" }, async () => {
  const ch = new TelegramChannel(config.telegramToken, config.telegramAllowedChats, () => {});
  await ch.start();
  assert.equal(ch.status.state, "live", JSON.stringify(ch.status));
  console.log(`  bot ${(ch.status as { bot: string }).bot}`);
  ch.stop();
});

const testChat = process.env.TELEGRAM_TEST_CHAT;
test("Telegram reply lands in a real chat", { skip: !(config.telegramToken && testChat) && "BLOCKED: TELEGRAM_BOT_TOKEN and TELEGRAM_TEST_CHAT (your chat id; DM the bot once and it tells you)" }, async () => {
  const ch = new TelegramChannel(config.telegramToken, null, () => {});
  const ok = await ch.reply(Number(testChat), 1, "Helios live test: replies reach this chat. Nothing was traded.");
  assert.equal(ok, true, ch.lastReplyError ?? "");
});

test("whisper.cpp transcribes a spoken command", { skip: !config.whisperModel && "Setup required: WHISPER_MODEL" }, async () => {
  // macOS `say` produces the test utterance; ffmpeg turns it into the G2 mic format.
  const dir = mkdtempSync(join(tmpdir(), "helios-say-"));
  try {
    execFileSync("say", ["-o", join(dir, "u.aiff"), "Close half the long."]);
    execFileSync("ffmpeg", ["-loglevel", "error", "-i", join(dir, "u.aiff"), "-ar", "16000", "-ac", "1", "-f", "s16le", join(dir, "u.pcm")]);
    const pcm = new Uint8Array(readFileSync(join(dir, "u.pcm")));
    const t0 = Date.now();
    const text = await new Whisper(config.whisperBin, config.whisperModel).transcribe(pcm);
    console.log(`  heard "${text}" in ${Date.now() - t0} ms`);
    assert.match(text.toLowerCase(), /close half (the|a) long/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude turns free-form speech into a validated intent", { skip: !config.anthropicKey && "Setup required: ANTHROPIC_API_KEY" }, async () => {
  const llm = new IntentLlm(config.anthropicKey!, config.anthropicModel);
  const coins = ["BTC", "ETH", "SOL"];
  const pos = [{ coin: "BTC", side: "long" as const, size: 0.01, sizeRaw: "0.01", entryPx: 1, markPx: 1, unrealizedPnl: 1, roe: 0, leverage: 5, liquidationPx: null }];
  const a = await llm.parse("uh, get me out of like half of that bitcoin thing", pos, coins);
  assert.equal(a.action, "close");
  // Claude may fill the side from the open book (the only BTC position is long); both resolve the same.
  assert.deepEqual({ ...a, side: undefined }, { action: "close", coin: "BTC", side: undefined, fraction: 0.5 });
  assert.ok(a.action === "close" && (a.side === null || a.side === "long"));
  const b = await llm.parse("send all my USDC to my friend", pos, coins);
  assert.equal(b.action, "unknown");
});

test("HeliosApp end to end: typed command to proposal to exchange", { skip: !config.privateKey && "Setup required: HL_PRIVATE_KEY" }, async () => {
  const app = new HeliosApp({ config, hl, llm: null, stt: new Whisper("whisper-cli", null), telegram: null, log: () => {} });
  const r = await app.interpret("long 12 dollars of eth", null, "typed");
  assert.ok("proposal" in r && r.proposal, JSON.stringify(r));
  const sig = await app.signal("ETH long $12", "pasted", "pasted");
  assert.equal(sig.ok, true);
  const res = await app.confirm(r.proposal.id);
  if (res.ok) console.log(`  FILLED ${JSON.stringify((res as { fill: unknown }).fill)}`);
  else console.log(`  NOT SENT: ${(res as { reason: string }).reason}`);
  assert.deepEqual(await app.confirm(r.proposal.id), { ok: false, reason: "Order expired or already sent" });
});
