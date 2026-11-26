import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize as normPath } from "node:path";
import {
  buildSignalPlan,
  entryDrift,
  parseIntentRules,
  parseSignal,
  planFromIntent,
  resolveTarget,
  type AccountView,
  type AssetInfo,
  type Intent,
  type OrderPlan,
} from "@helios/core";
import { setupGaps, type Config } from "./env.ts";
import { fundLine, HlError, TESTNET_APP, TESTNET_FAUCET, type Hyperliquid } from "./hl.ts";
import type { IntentLlm } from "./llm.ts";
import type { Whisper } from "./stt.ts";
import { outcomeText, shouldReply, TELEGRAM_SETUP, type ChannelPost, type ChatKind, type Outcome, type TelegramChannel } from "./telegram.ts";

export type Source = "voice" | "typed" | "tap" | "telegram" | "pasted";

export interface Proposal {
  id: string;
  plan: OrderPlan;
  source: Source;
  heard: string | null;
  channel: string | null;
  defaultSize: boolean;
  drift: number | null;
  /** The Telegram message this call came from, so the outcome can be posted under it. */
  origin?: { chatId: number; messageId: number; kind: ChatKind } | null;
  createdAt: number;
  expiresAt: number;
}

/** Single-use, short-lived proposals: the glasses can only confirm what the server priced. */
export class ProposalStore {
  private readonly items = new Map<string, Proposal>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly onExpire: (p: Proposal) => void;
  constructor(ttlMs: number, now: () => number = Date.now, onExpire: (p: Proposal) => void = () => {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.onExpire = onExpire;
  }

  add(p: Omit<Proposal, "id" | "createdAt" | "expiresAt">): Proposal {
    this.sweep();
    const t = this.now();
    const full: Proposal = { ...p, id: randomUUID(), createdAt: t, expiresAt: t + this.ttlMs };
    this.items.set(full.id, full);
    return full;
  }

  /** Removes and returns the proposal, or explains why it cannot be confirmed. */
  take(id: string): { ok: true; proposal: Proposal } | { ok: false; reason: string } {
    const p = this.items.get(id);
    if (!p) return { ok: false, reason: "Order expired or already sent" };
    this.items.delete(id);
    if (this.now() > p.expiresAt) {
      this.onExpire(p);
      return { ok: false, reason: "Confirmation window passed: order not sent" };
    }
    return { ok: true, proposal: p };
  }

  /** Removes the proposal; returns it, or null when it was already gone. */
  cancel(id: string): Proposal | null {
    const p = this.items.get(id) ?? null;
    this.items.delete(id);
    return p;
  }

  latest(): Proposal | null {
    this.sweep();
    let best: Proposal | null = null;
    for (const p of this.items.values()) if (!best || p.createdAt > best.createdAt) best = p;
    return best;
  }

  /** Drops expired proposals and reports each one once. */
  sweep(): void {
    const t = this.now();
    for (const [id, p] of this.items) {
      if (t > p.expiresAt) {
        this.items.delete(id);
        this.onExpire(p);
      }
    }
  }
}

export interface Deps {
  config: Config;
  hl: Hyperliquid;
  llm: IntentLlm | null;
  stt: Whisper;
  telegram: TelegramChannel | null;
  log?: (line: string) => void;
}

interface Snapshot {
  market: Map<string, AssetInfo>;
  account: AccountView | null;
  at: number;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

export class HeliosApp {
  readonly proposals: ProposalStore;
  private snapshot: Snapshot | null = null;
  private readonly sse = new Set<ServerResponse>();
  private readonly log: (line: string) => void;
  readonly activity: Array<{ at: number; kind: string; text: string }> = [];

  private readonly d: Deps;

  constructor(d: Deps) {
    this.d = d;
    this.proposals = new ProposalStore(d.config.proposalTtlMs, Date.now, (p) => this.onExpired(p));
    this.log = d.log ?? ((l) => console.log(l));
  }

  /** Sweeps expired proposals every second so Telegram hears about them. Returns a stop function. */
  startTimers(): () => void {
    const t = setInterval(() => this.proposals.sweep(), 1000);
    t.unref();
    return () => clearInterval(t);
  }

  private onExpired(p: Proposal): void {
    this.note("expired", `${p.plan.headline}: no answer in time, nothing sent`);
    this.tell(p.origin, { kind: "expired", headline: p.plan.headline });
  }

  /** Posts an outcome under the Telegram message a call came from, when the reply policy allows it. */
  private tell(origin: Proposal["origin"], o: Outcome): void {
    const tg = this.d.telegram;
    if (!origin || !tg || !shouldReply(origin.kind, tg.replies)) return;
    void tg.reply(origin.chatId, origin.messageId, outcomeText(o)).then((ok) => {
      if (!ok && tg.lastReplyError) this.note("telegram", `reply failed: ${tg.lastReplyError}`);
    });
  }

  /** Whose positions are shown. A signing key wins; watch mode is read-only. */
  get address(): `0x${string}` | null {
    return this.d.config.accountAddress ?? this.d.hl.signer ?? this.d.config.watchAddress;
  }

  get watchOnly(): boolean {
    return !this.d.hl.signer;
  }

  private note(kind: string, text: string): void {
    this.activity.unshift({ at: Date.now(), kind, text });
    this.activity.length = Math.min(this.activity.length, 30);
    this.log(`[${kind}] ${text}`);
    this.broadcast("activity", this.activity[0]);
  }

  private broadcast(event: string, data: unknown): void {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.sse) res.write(frame);
  }

  async refresh(maxAgeMs = 1500): Promise<Snapshot> {
    if (this.snapshot && Date.now() - this.snapshot.at < maxAgeMs) return this.snapshot;
    const market = await this.d.hl.market();
    const addr = this.address;
    const account = addr ? await this.d.hl.account(addr, market) : null;
    this.snapshot = { market, account, at: Date.now() };
    return this.snapshot;
  }

  async state() {
    const gaps = setupGaps(this.d.config);
    const snap = await this.refresh();
    const pending = this.proposals.latest();
    const unfunded = !this.watchOnly && snap.account !== null && snap.account.accountValue === 0 && snap.account.positions.length === 0;
    const tg = this.d.telegram;
    return {
      network: "testnet",
      mode: this.watchOnly ? (this.address ? "watch" : "setup") : "trade",
      address: this.address,
      signer: this.d.hl.signer,
      account: snap.account,
      setup: gaps,
      unfunded,
      funding: unfunded && this.address ? { address: this.address, line: fundLine(this.address), faucet: TESTNET_FAUCET } : null,
      signing: this.d.hl.signer ? { checked: this.d.hl.signing.signed, lastRecovered: this.d.hl.signing.lastRecovered } : null,
      faucet: TESTNET_FAUCET,
      explorer: this.address ? `${TESTNET_APP}/explorer/address/${this.address}` : null,
      telegram: tg?.status ?? { state: "setup", message: TELEGRAM_SETUP },
      telegramReplies: tg?.replies ?? "off",
      telegramReplyError: tg?.lastReplyError ?? null,
      pending: pending ? this.view(pending) : null,
      activity: this.activity.slice(0, 12),
    };
  }

  view(p: Proposal) {
    return {
      id: p.id,
      source: p.source,
      heard: p.heard,
      channel: p.channel,
      defaultSize: p.defaultSize,
      drift: p.drift,
      expiresAt: p.expiresAt,
      secondsLeft: Math.max(0, (p.expiresAt - Date.now()) / 1000),
      plan: p.plan,
    };
  }

  private tradeOpts() {
    return { slippage: this.d.config.slippage, maxNotionalUsd: this.d.config.maxNotionalUsd };
  }

  /** Text (spoken, typed) to either an action or a priced proposal. */
  async interpret(text: string, selected: string | null, source: Source) {
    const shown = source === "tap" ? null : text;
    const snap = await this.refresh();
    const coins = [...snap.market.keys()];
    const positions = snap.account?.positions ?? [];
    let intent: Intent | null = parseIntentRules(text, coins);
    let parser = "rules";
    if (intent === null) {
      if (!this.d.llm) {
        return { heard: shown, intent: null, reason: "Didn't catch that. Setup required: ANTHROPIC_API_KEY for free-form speech" };
      }
      try {
        intent = await this.d.llm.parse(text, positions, coins);
        parser = "claude";
      } catch (err) {
        return { heard: shown, intent: null, reason: `Intent error: ${(err as Error).message.slice(0, 70)}` };
      }
    }
    if (intent.action === "unknown") return { heard: shown, intent, parser, reason: intent.reason };
    if (intent.action === "confirm" || intent.action === "cancel" || intent.action === "refresh") {
      return { heard: shown, intent, parser };
    }
    if (this.watchOnly) return { heard: shown, intent, parser, reason: "Watch-only. Setup required: HL_PRIVATE_KEY to trade" };
    const r = planFromIntent(intent, positions, snap.market, selected, resolveTarget, this.tradeOpts());
    if (!r.ok) return { heard: shown, intent, parser, reason: r.reason };
    const p = this.proposals.add({ plan: r.plan, source, heard: source === "tap" ? null : text, channel: null, defaultSize: false, drift: null });
    this.note("proposal", `${r.plan.headline} (${source}, ${parser})`);
    // Any Helios client (phone, script, second device) puts its proposal on the lens.
    this.broadcast("proposal", this.view(p));
    return { heard: shown, intent, parser, proposal: this.view(p) };
  }

  /** A trade call from a Telegram channel (or pasted by hand) becomes a pending proposal. */
  async signal(text: string, channel: string, source: "telegram" | "pasted", origin: Proposal["origin"] = null) {
    const snap = await this.refresh();
    const parsed = parseSignal(text, [...snap.market.keys()], this.d.config.signalDefaultUsd);
    if (parsed === null) return { ok: false as const, reason: "Not a trade call" };
    if (!parsed.ok) {
      this.note("signal-refused", `${channel}: ${parsed.reason}`);
      return { ok: false as const, reason: parsed.reason };
    }
    if (this.watchOnly) return { ok: false as const, reason: "Watch-only. Setup required: HL_PRIVATE_KEY to trade" };
    const asset = snap.market.get(parsed.signal.coin);
    if (!asset) return { ok: false as const, reason: `${parsed.signal.coin} not on testnet` };
    let plan: OrderPlan;
    try {
      plan = buildSignalPlan(parsed.signal, asset, this.tradeOpts());
    } catch (err) {
      this.note("signal-refused", `${channel}: ${(err as Error).message}`);
      return { ok: false as const, reason: (err as Error).message };
    }
    const p = this.proposals.add({
      plan,
      source,
      heard: text.slice(0, 120),
      channel,
      defaultSize: parsed.signal.defaultSize,
      drift: entryDrift(parsed.signal, asset.markPx),
      origin,
    });
    this.note("signal", `${channel}: ${plan.headline}${plan.stopPx ? ` SL ${plan.stopPx}` : ""}`);
    this.broadcast("proposal", this.view(p));
    return { ok: true as const, proposal: this.view(p) };
  }

  async onChannelPost(post: ChannelPost): Promise<void> {
    const origin = { chatId: post.chatId, messageId: post.messageId, kind: post.kind };
    try {
      const r = await this.signal(post.text, post.username ?? post.chatTitle, "telegram", origin);
      if (r.ok) this.tell(origin, { kind: "shown", headline: r.proposal.plan.headline, seconds: Math.round(this.d.config.proposalTtlMs / 1000) });
      else if (r.reason !== "Not a trade call") this.tell(origin, { kind: "refused", reason: r.reason });
      else if (post.kind === "private") this.tell(origin, { kind: "refused", reason: 'Not a trade call. Try "BTC long 0.001 SL 85000"' });
    } catch (err) {
      this.note("error", `signal from ${post.chatTitle}: ${(err as Error).message}`);
      this.tell(origin, { kind: "refused", reason: (err as Error).message.slice(0, 120) });
    }
  }

  async confirm(id: string) {
    const t = this.proposals.take(id);
    if (!t.ok) return { ok: false, reason: t.reason };
    const { plan } = t.proposal;
    const started = Date.now();
    try {
      const fill = await this.d.hl.place(plan);
      this.snapshot = null;
      const ms = Date.now() - started;
      const signalToFillMs = Date.now() - t.proposal.createdAt;
      this.note("filled", `${plan.headline}: oid ${fill.oid}${fill.avgPx ? ` @ ${fill.avgPx}` : ""} in ${ms} ms`);
      this.tell(t.proposal.origin, { kind: "filled", headline: plan.headline, status: fill.status, oid: fill.oid, avgPx: fill.avgPx, totalSz: fill.totalSz, triggerOids: fill.triggerOids, signalToFillMs });
      const res = { ok: true, plan, fill, ms, signalToFillMs, source: t.proposal.source };
      this.broadcast("fill", res);
      return res;
    } catch (err) {
      const hud = err instanceof HlError ? err.hud : (err as Error).message;
      this.note("rejected", `${plan.headline}: ${hud}`);
      this.tell(t.proposal.origin, { kind: "rejected", headline: plan.headline, reason: hud });
      return { ok: false, reason: hud, plan };
    }
  }

  cancel(id: string) {
    const p = this.proposals.cancel(id);
    if (p) {
      this.note("cancelled", `${p.plan.headline}: cancelled, nothing sent`);
      this.tell(p.origin, { kind: "cancelled", headline: p.plan.headline });
    }
    return { ok: p !== null };
  }

  async transcribe(pcm: Uint8Array): Promise<string> {
    return this.d.stt.transcribe(pcm);
  }

  // ---------------------------------------------------------------- HTTP

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : null;
    const refused = checkRequest(req.method ?? "GET", req.headers.host ?? "", origin, this.d.config);
    if (refused) {
      this.log(`[refused] ${req.method} ${url.pathname} host=${req.headers.host ?? "-"} origin=${origin ?? "-"}: ${refused}`);
      return json(res, 403, { error: refused });
    }
    if (origin && this.d.config.allowedOrigins.includes(origin.toLowerCase())) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
    }
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    try {
      if (url.pathname.startsWith("/api/")) return await this.api(req, res, url);
      return await this.serveStatic(url.pathname, res);
    } catch (err) {
      const msg = err instanceof HlError ? err.hud : (err as Error).message;
      this.log(`[error] ${req.method} ${url.pathname}: ${msg}`);
      if (!res.headersSent) json(res, 502, { error: msg });
    }
  }

  private async api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const selected = url.searchParams.get("selected");
    const route = `${req.method} ${url.pathname}`;
    switch (route) {
      case "GET /api/health":
        return json(res, 200, { ok: true });
      case "GET /api/state":
        return json(res, 200, await this.state());
      case "GET /api/events": {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": helios\n\n");
        this.sse.add(res);
        const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
        req.on("close", () => {
          clearInterval(ping);
          this.sse.delete(res);
        });
        return;
      }
      case "POST /api/intent": {
        const body = await readJson(req);
        const text = typeof body.text === "string" ? body.text.slice(0, 300) : "";
        const source: Source = body.source === "tap" ? "tap" : "typed";
        return json(res, 200, await this.interpret(text, selected, source));
      }
      case "POST /api/voice": {
        const pcm = await readBody(req, 16_000 * 2 * 13);
        const t0 = Date.now();
        let heard: string;
        try {
          heard = await this.transcribe(pcm);
        } catch (err) {
          return json(res, 200, { heard: null, reason: (err as Error).message });
        }
        const sttMs = Date.now() - t0;
        this.note("heard", `"${heard}" (${sttMs} ms)`);
        return json(res, 200, { ...(await this.interpret(heard, selected, "voice")), sttMs });
      }
      case "POST /api/signal": {
        const body = await readJson(req);
        const text = typeof body.text === "string" ? body.text.slice(0, 500) : "";
        return json(res, 200, await this.signal(text, "pasted", "pasted"));
      }
      case "POST /api/confirm": {
        const body = await readJson(req);
        return json(res, 200, await this.confirm(String(body.id ?? "")));
      }
      case "POST /api/cancel": {
        const body = await readJson(req);
        return json(res, 200, this.cancel(String(body.id ?? "")));
      }
      default:
        return json(res, 404, { error: `No route ${route}` });
    }
  }

  private async serveStatic(pathname: string, res: ServerResponse): Promise<void> {
    const root = this.d.config.staticDir;
    const rel = normPath(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
    let file = join(root, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(root)) return json(res, 403, { error: "Forbidden" });
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Setup required: run `pnpm build` to build the glasses app");
    }
  }
}

const LOCAL_HOST = /^(localhost|[a-z0-9-]+\.localhost|127\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:.]+\])(:\d+)?$/i;

/**
 * The server holds the signing key, so it only answers requests it can trust:
 *  - Host must be localhost, an IP literal (LAN use with the glasses) or a
 *    name in HELIOS_PUBLIC_HOST. This stops DNS-rebinding pages.
 *  - A browser request that carries an Origin must come from the server's own
 *    origin or HELIOS_ALLOWED_ORIGINS. No wildcard CORS: another site cannot
 *    read the pending order id or confirm it.
 * Returns the refusal reason, or null when the request may proceed.
 */
export function checkRequest(method: string, host: string, origin: string | null, c: Pick<Config, "publicHosts" | "allowedOrigins">): string | null {
  const h = host.toLowerCase();
  const name = h.replace(/:\d+$/, "");
  if (!h || !(LOCAL_HOST.test(h) || c.publicHosts.includes(name) || c.publicHosts.includes(h))) {
    return "Host not allowed. Set HELIOS_PUBLIC_HOST to serve Helios under this name";
  }
  if (!origin) return null;
  const o = origin.toLowerCase();
  if (o === `http://${h}` || o === `https://${h}` || c.allowedOrigins.includes(o)) return null;
  if (method === "GET" || method === "HEAD") return null; // no CORS header is sent, so the page cannot read the reply
  return "Cross-origin request refused. Add the origin to HELIOS_ALLOWED_ORIGINS if it is yours";
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("Body too large");
    chunks.push(c as Buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = Buffer.from(await readBody(req, 16_384)).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("Body is not JSON");
  }
}
