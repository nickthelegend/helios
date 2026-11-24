/**
 * Telegram Bot API ingestion (long polling getUpdates). The bot must be an
 * admin of the signal channel to receive channel_post updates. Only channel
 * posts are read, never private chats, and TELEGRAM_ALLOWED_CHATS limits
 * which channels can propose orders. Every proposal still needs a yes on the
 * glasses before anything is sent.
 */

export interface ChannelPost {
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

const SETUP = "Setup required: TELEGRAM_BOT_TOKEN (Nick creates a bot with @BotFather and adds it to a channel)";

interface Update {
  update_id: number;
  channel_post?: { message_id: number; date: number; text?: string; caption?: string; chat: { id: number; title?: string; username?: string; type: string } };
}

export function parseUpdates(updates: Update[], allowed: ReadonlySet<string>): ChannelPost[] {
  const out: ChannelPost[] = [];
  for (const u of updates) {
    const p = u.channel_post;
    if (!p || p.chat.type !== "channel") continue;
    const text = p.text ?? p.caption;
    if (!text) continue;
    const handle = p.chat.username ? `@${p.chat.username}` : null;
    if (allowed.size && !allowed.has(String(p.chat.id)) && !(handle && allowed.has(handle.toLowerCase()))) continue;
    out.push({ chatId: p.chat.id, chatTitle: p.chat.title ?? handle ?? String(p.chat.id), username: handle, messageId: p.message_id, text, date: p.date });
  }
  return out;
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
  private readonly api: string;

  constructor(token: string | null, allowedChats: string | null, onPost: (p: ChannelPost) => void, api = "https://api.telegram.org") {
    this.token = token;
    this.onPost = onPost;
    this.api = api;
    this.allowed = new Set((allowedChats ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    this.status = token ? { state: "connecting" } : { state: "setup", message: SETUP };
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
        const why = json.error_code === 401 ? "TELEGRAM_BOT_TOKEN was rejected by Telegram" : `Telegram ${method}: ${json.description ?? res.status}`;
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
        const updates = await this.call<Update[]>("getUpdates", { offset: this.offset, timeout: 25, allowed_updates: ["channel_post"] }, 35_000);
        for (const u of updates) this.offset = Math.max(this.offset, u.update_id + 1);
        for (const post of parseUpdates(updates, this.allowed)) {
          if (this.status.state === "live") this.status.lastPostAt = Date.now();
          this.onPost(post);
        }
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

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
  }
}
