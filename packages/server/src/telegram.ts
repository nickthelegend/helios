/**
 * Telegram Bot API, both ways (long polling getUpdates + sendMessage).
 *
 * In: posts from a signal channel the bot administers (channel_post), and
 * messages from private chats or groups whose id is listed in
 * TELEGRAM_ALLOWED_CHATS. A private chat that is not listed gets one reply
 * with its chat id so the owner can allow it; its text is never parsed.
 * Every call still needs a yes on the glasses before anything is sent.
 *
 * Out: the outcome goes back as a reply to the original message: on the
 * glasses, filled (order ids, signal-to-fill time), rejected by the
 * exchange, skipped or expired. TELEGRAM_REPLIES = dm (default: private chats
 * and groups), all (also channels; the bot needs "post messages"), or off.
 */

export type ChatKind = "channel" | "private" | "group";

export interface ChannelPost {
  kind: ChatKind;
  chatId: number;
  chatTitle: string;
  username: string | null;
  messageId: number;
  text: string;
  date: number;
}

export type TelegramStatus =
  | { state: "setup"; message: string }
  | { state: "connecting" }
  | { state: "live"; bot: string; lastPostAt: number | null }
  | { state: "error"; message: string };

export const TELEGRAM_SETUP = "Setup required: TELEGRAM_BOT_TOKEN (create a bot with @BotFather, then DM it or add it to a channel)";

interface TgMessage {
  message_id: number;
  date: number;
  text?: string;
  caption?: string;
  chat: { id: number; title?: string; username?: string; first_name?: string; type: string };
}

export interface Update {
  update_id: number;
  channel_post?: TgMessage;
  message?: TgMessage;
}

export type ReplyPolicy = "dm" | "all" | "off";

/** A private chat that wrote to the bot without being allowed: it is told its chat id, nothing else. */
export interface Stranger {
  chatId: number;
  messageId: number;
}

const kindOf = (type: string): ChatKind | null =>
  type === "channel" ? "channel" : type === "private" ? "private" : type === "group" || type === "supergroup" ? "group" : null;

/**
 * Channel posts pass when the allowlist is empty or names the channel.
 * Private chats and groups pass only when the allowlist names them
 * explicitly: anyone can message a bot.
 */
export function parseUpdates(updates: Update[], allowed: ReadonlySet<string>): ChannelPost[] {
  return classifyUpdates(updates, allowed).posts;
}

export function classifyUpdates(updates: Update[], allowed: ReadonlySet<string>): { posts: ChannelPost[]; strangers: Stranger[] } {
  const posts: ChannelPost[] = [];
  const strangers: Stranger[] = [];
  for (const u of updates) {
    const p = u.channel_post ?? u.message;
    if (!p) continue;
    const kind = kindOf(p.chat.type);
    if (!kind || (u.channel_post && kind !== "channel") || (u.message && kind === "channel")) continue;
    const handle = p.chat.username ? `@${p.chat.username}` : null;
    const listed = allowed.has(String(p.chat.id)) || (handle !== null && allowed.has(handle.toLowerCase()));
    const ok = kind === "channel" ? !allowed.size || listed : listed;
    if (!ok) {
      if (kind === "private") strangers.push({ chatId: p.chat.id, messageId: p.message_id });
      continue;
    }
    const text = p.text ?? p.caption;
    if (!text) continue;
    const title = p.chat.title ?? handle ?? p.chat.first_name ?? String(p.chat.id);
    posts.push({ kind, chatId: p.chat.id, chatTitle: title, username: handle, messageId: p.message_id, text, date: p.date });
  }
  return { posts, strangers };
}

export function shouldReply(kind: ChatKind, policy: ReplyPolicy): boolean {
  return policy === "all" || (policy === "dm" && kind !== "channel");
}

export function strangerText(chatId: number): string {
  return `Helios: this chat is not allowed to send trade calls yet. Its chat id is ${chatId}. Add it to TELEGRAM_ALLOWED_CHATS in packages/server/.env and restart Helios.`;
}

export type Outcome =
  | { kind: "shown"; headline: string; seconds: number }
  | { kind: "refused"; reason: string }
  | { kind: "filled"; headline: string; status: string; oid: number; avgPx: string | null; totalSz: string | null; triggerOids: number[]; signalToFillMs: number }
  | { kind: "rejected"; headline: string; reason: string }
  | { kind: "cancelled"; headline: string }
  | { kind: "expired"; headline: string };

/** The reply Helios posts under a call. Plain text, no parse mode, so nothing needs escaping. */
export function outcomeText(o: Outcome): string {
  switch (o.kind) {
    case "shown":
      return `Helios: ${o.headline} is on the glasses, waiting for a yes (${o.seconds} s). Hyperliquid testnet.`;
    case "refused":
      return `Helios: not shown on the glasses. ${o.reason}.`;
    case "filled": {
      const what = o.status === "filled" ? `filled ${o.totalSz ?? ""} @ ${o.avgPx ?? "?"}`.replace(/\s+/g, " ") : "placed (resting)";
      const trig = o.triggerOids.length ? ` · SL/TP oid ${o.triggerOids.join(", ")}` : "";
      return `Helios: ${o.headline} ${what} · oid ${o.oid}${trig} · signal to fill ${(o.signalToFillMs / 1000).toFixed(1)} s. Hyperliquid testnet.`;
    }
    case "rejected":
      return `Helios: ${o.headline} confirmed on the glasses, rejected by Hyperliquid: ${o.reason}. Nothing was filled.`;
    case "cancelled":
      return `Helios: ${o.headline} skipped on the glasses. Nothing was sent.`;
    case "expired":
      return `Helios: ${o.headline} got no answer in time. Nothing was sent.`;
  }
}

export class TelegramChannel {
  status: TelegramStatus;
  private offset = 0;
  private bot = "";
  private stopped = false;
  private abort: AbortController | null = null;
  private readonly allowed: Set<string>;

  private readonly token: string | null;
  private readonly onPost: (p: ChannelPost) => void;
  private readonly api = "https://api.telegram.org";
  readonly replies: ReplyPolicy;
  /** Last failed reply, shown on the phone so a missing "post messages" right is visible. */
  lastReplyError: string | null = null;
  private readonly toldStrangers = new Map<number, number>();

  constructor(token: string | null, allowedChats: string | null, onPost: (p: ChannelPost) => void, replies: ReplyPolicy = "dm") {
    this.token = token;
    this.onPost = onPost;
    this.replies = replies;
    this.allowed = new Set((allowedChats ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    this.status = token ? { state: "connecting" } : { state: "setup", message: TELEGRAM_SETUP };
  }

  private async call<T>(method: string, body: object, timeoutMs: number): Promise<T> {
    this.abort = new AbortController();
    const timer = setTimeout(() => this.abort?.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.api}/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: this.abort.signal,
      });
      const json = (await res.json()) as { ok: boolean; result?: T; description?: string; error_code?: number };
      if (!json.ok) {
        // The token is part of the URL, never of the message we surface.
        const why =
          json.error_code === 401
            ? "TELEGRAM_BOT_TOKEN was rejected by Telegram"
            : json.error_code === 409
              ? "Telegram 409: another process or a webhook is reading this bot. Stop it, or call deleteWebhook once"
              : `Telegram ${method}: ${json.description ?? res.status}`;
        throw new Error(why);
      }
      return json.result as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async start(): Promise<void> {
    if (!this.token) return;
    try {
      const me = await this.call<{ username: string }>("getMe", {}, 10_000);
      this.bot = `@${me.username}`;
      this.status = { state: "live", bot: this.bot, lastPostAt: null };
    } catch (err) {
      this.status = { state: "error", message: (err as Error).message };
      return;
    }
    void this.loop();
  }

  private async loop(): Promise<void> {
    let backoff = 1000;
    while (!this.stopped) {
      try {
        const updates = await this.call<Update[]>("getUpdates", { offset: this.offset, timeout: 25, allowed_updates: ["channel_post", "message"] }, 35_000);
        for (const u of updates) this.offset = Math.max(this.offset, u.update_id + 1);
        const { posts, strangers } = classifyUpdates(updates, this.allowed);
        for (const post of posts) {
          if (this.status.state === "live") this.status.lastPostAt = Date.now();
          this.onPost(post);
        }
        for (const s of strangers) void this.tellStranger(s);
        if (this.status.state === "error") this.status = { state: "live", bot: this.bot, lastPostAt: null };
        backoff = 1000;
      } catch (err) {
        if (this.stopped) return;
        this.status = { state: "error", message: (err as Error).message };
        if (/rejected/.test((err as Error).message)) return;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  /** Replies under a message. Failures are kept for the phone, never thrown: a reply must not block a trade. */
  async reply(chatId: number, messageId: number, text: string): Promise<boolean> {
    if (!this.token || this.replies === "off") return false;
    try {
      await this.send("sendMessage", {
        chat_id: chatId,
        text: text.slice(0, 4096),
        reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
        link_preview_options: { is_disabled: true },
      });
      this.lastReplyError = null;
      return true;
    } catch (err) {
      this.lastReplyError = (err as Error).message;
      return false;
    }
  }

  /** Same as call() but on its own abort controller, so a reply never cancels the long poll. */
  private async send(method: string, body: object): Promise<unknown> {
    const res = await fetch(`${this.api}/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string; error_code?: number };
    if (!json.ok) throw new Error(json.error_code === 401 ? "TELEGRAM_BOT_TOKEN was rejected by Telegram" : `Telegram ${method}: ${json.description ?? res.status}`);
    return json.result;
  }

  private async tellStranger(s: Stranger): Promise<void> {
    const last = this.toldStrangers.get(s.chatId) ?? 0;
    if (Date.now() - last < 10 * 60_000) return;
    this.toldStrangers.set(s.chatId, Date.now());
    await this.reply(s.chatId, s.messageId, strangerText(s.chatId));
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
  }
}
