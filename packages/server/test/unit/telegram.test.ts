import { test } from "node:test";
import assert from "node:assert/strict";
import type { OrderPlan } from "@helios/core";
import { ProposalStore } from "../../src/app.ts";
import { loadConfig } from "../../src/env.ts";
import { classifyUpdates, outcomeText, shouldReply, strangerText, type Update } from "../../src/telegram.ts";

const msg = (id: number, chat: { id: number; type: string; username?: string; title?: string; first_name?: string }, text = "BTC long 0.001 SL 85000"): Update => ({
  update_id: id,
  message: { message_id: id, date: 1, text, chat },
});
const post = (id: number, username: string, text = "ETH long $20"): Update => ({
  update_id: id,
  channel_post: { message_id: id, date: 1, text, chat: { id: -1000 - id, type: "channel", username, title: "Calls" } },
});

test("private chats and groups need an explicit allowlist entry; channels keep the old rule", () => {
  const updates = [msg(1, { id: 42, type: "private", first_name: "Nick" }), msg(2, { id: -55, type: "supergroup", title: "Desk" }), post(3, "alpha")];
  const open = classifyUpdates(updates, new Set());
  assert.deepEqual(open.posts.map((p) => p.kind), ["channel"], "with no allowlist only channel posts pass");
  assert.deepEqual(open.strangers, [{ chatId: 42, messageId: 1 }], "the private chat is told its id instead");

  const allowed = classifyUpdates(updates, new Set(["42", "-55"]));
  assert.deepEqual(allowed.posts.map((p) => [p.kind, p.chatId, p.chatTitle]), [["private", 42, "Nick"], ["group", -55, "Desk"]]);
  assert.equal(allowed.strangers.length, 0);
});

test("a channel_post that is not from a channel and a message from a channel are both ignored", () => {
  const odd: Update[] = [
    { update_id: 1, channel_post: { message_id: 1, date: 1, text: "BTC long", chat: { id: 1, type: "private" } } },
    { update_id: 2, message: { message_id: 2, date: 1, text: "BTC long", chat: { id: -100, type: "channel" } } },
    { update_id: 3, message: { message_id: 3, date: 1, chat: { id: 42, type: "private" } } },
  ];
  const r = classifyUpdates(odd, new Set(["42"]));
  assert.equal(r.posts.length, 0, "a sticker or photo without caption carries no call");
});

test("reply policy: dm replies to private chats and groups, all adds channels, off is silent", () => {
  assert.equal(shouldReply("private", "dm"), true);
  assert.equal(shouldReply("group", "dm"), true);
  assert.equal(shouldReply("channel", "dm"), false);
  assert.equal(shouldReply("channel", "all"), true);
  assert.equal(shouldReply("private", "off"), false);
  assert.equal(loadConfig({ HELIOS_ENV_FILE: "/nonexistent" }).telegramReplies, "dm");
  assert.throws(() => loadConfig({ HELIOS_ENV_FILE: "/nonexistent", TELEGRAM_REPLIES: "loud" }), /TELEGRAM_REPLIES/);
});

test("outcome replies say exactly what happened and never claim a fill that did not happen", () => {
  assert.equal(
    outcomeText({ kind: "filled", headline: "BTC LONG 0.001", status: "filled", oid: 3141, avgPx: "65123", totalSz: "0.001", triggerOids: [3142], signalToFillMs: 6240 }),
    "Helios: BTC LONG 0.001 filled 0.001 @ 65123 · oid 3141 · SL/TP oid 3142 · signal to fill 6.2 s. Hyperliquid testnet.",
  );
  const rej = outcomeText({ kind: "rejected", headline: "BTC LONG 0.001", reason: "Setup required: fund testnet account 0xabc" });
  assert.match(rej, /rejected by Hyperliquid: Setup required: fund testnet account 0xabc\. Nothing was filled\.$/);
  assert.doesNotMatch(rej, /filled 0/);
  assert.match(outcomeText({ kind: "cancelled", headline: "X" }), /skipped on the glasses\. Nothing was sent\.$/);
  assert.match(outcomeText({ kind: "expired", headline: "X" }), /no answer in time\. Nothing was sent\.$/);
  assert.match(outcomeText({ kind: "shown", headline: "ETH LONG 0.0059", seconds: 30 }), /on the glasses, waiting for a yes \(30 s\)/);
  assert.match(strangerText(42), /chat id is 42\. Add it to TELEGRAM_ALLOWED_CHATS/);
});

test("expired proposals are reported once, cancelled ones never", () => {
  let now = 0;
  const expired: string[] = [];
  const store = new ProposalStore(30_000, () => now, (p) => expired.push(p.id));
  const plan = { headline: "x" } as unknown as OrderPlan;
  const a = store.add({ plan, source: "telegram", heard: "BTC long", channel: "@c", defaultSize: false, drift: null, origin: { chatId: 1, messageId: 2, kind: "private" } });
  const b = store.add({ plan, source: "tap", heard: null, channel: null, defaultSize: false, drift: null });
  assert.equal(store.cancel(b.id)?.id, b.id);
  now = 30_001;
  store.sweep();
  store.sweep();
  assert.deepEqual(expired, [a.id]);
  assert.equal(store.take(a.id).ok, false);
});
