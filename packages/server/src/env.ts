import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Configuration. Secrets are read from files into memory and never logged:
 * every log line and API response refers to them by variable name only.
 */

const here = dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = resolve(here, "..");
export const REPO_ROOT = resolve(SERVER_ROOT, "../..");

/** Parses KEY=VALUE lines. Values are returned, never printed. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2] ?? "";
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]!] = v;
  }
  return out;
}

function expandHome(p: string): string {
  return p.startsWith("~/") ? resolve(homedir(), p.slice(2)) : p;
}

function loadFile(path: string): Record<string, string> {
  const p = expandHome(path);
  return existsSync(p) ? parseEnvFile(readFileSync(p, "utf8")) : {};
}

export interface Config {
  port: number;
  host: string;
  /** Signing key: the account's own key, or an API wallet approved by it. */
  privateKey: `0x${string}` | null;
  /** Master account whose positions are shown and traded. Defaults to the key's address. */
  accountAddress: `0x${string}` | null;
  /** Read-only mode: show this address's positions, never trade. */
  watchAddress: `0x${string}` | null;
  anthropicKey: string | null;
  anthropicModel: string;
  whisperBin: string;
  whisperModel: string | null;
  slippage: number;
  maxNotionalUsd: number;
  proposalTtlMs: number;
  /** Size used when a Telegram call names no size (USD notional). */
  signalDefaultUsd: number;
  telegramToken: string | null;
  /** Comma-separated channel ids or @handles allowed to propose orders. Empty = any channel the bot is in. */
  telegramAllowedChats: string | null;
  /** Where Helios replies with outcomes: dm (private chats and groups), all (also channels), off. */
  telegramReplies: "dm" | "all" | "off";
  /** Extra Host names accepted besides localhost and IP literals (e.g. a tunnel hostname). */
  publicHosts: string[];
  /** Cross-origin callers allowed (e.g. a packaged .ehpk WebView). Same-origin always works. */
  allowedOrigins: string[];
  staticDir: string;
}

const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const isHexKey = (v: string | undefined): v is `0x${string}` => !!v && /^0x[0-9a-fA-F]{64}$/.test(v);
const isAddr = (v: string | undefined): v is `0x${string}` => !!v && /^0x[0-9a-fA-F]{40}$/.test(v);

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const file = loadFile(env.HELIOS_ENV_FILE ?? resolve(SERVER_ROOT, ".env"));
  const get = (k: string) => env[k] ?? file[k];
  const anthropicFile = get("ANTHROPIC_ENV_FILE");
  const anthropic = anthropicFile ? loadFile(anthropicFile) : {};
  const pk = get("HL_PRIVATE_KEY");
  if (pk && !isHexKey(pk)) throw new Error("HL_PRIVATE_KEY is set but is not a 0x-prefixed 32-byte hex key");
  const acct = get("HL_ACCOUNT_ADDRESS");
  if (acct && !isAddr(acct)) throw new Error("HL_ACCOUNT_ADDRESS is not a 0x address");
  const watch = get("HL_WATCH_ADDRESS");
  if (watch && !isAddr(watch)) throw new Error("HL_WATCH_ADDRESS is not a 0x address");
  if (get("HL_NETWORK") && get("HL_NETWORK") !== "testnet") {
    throw new Error("Helios only runs against Hyperliquid testnet (HL_NETWORK must be testnet)");
  }
  const whisperModel = get("WHISPER_MODEL");
  const replies = (get("TELEGRAM_REPLIES") || "dm").toLowerCase();
  if (replies !== "dm" && replies !== "all" && replies !== "off") throw new Error("TELEGRAM_REPLIES must be dm, all or off");
  return {
    port: Number(get("PORT") ?? 8787),
    host: get("HOST") ?? "127.0.0.1",
    privateKey: isHexKey(pk) ? pk : null,
    accountAddress: isAddr(acct) ? acct : null,
    watchAddress: isAddr(watch) ? watch : null,
    anthropicKey: get("ANTHROPIC_API_KEY") ?? anthropic.ANTHROPIC_API_KEY ?? null,
    anthropicModel: get("ANTHROPIC_MODEL") ?? "claude-haiku-5-5",
    whisperBin: get("WHISPER_BIN") ?? "whisper-cli",
    whisperModel: whisperModel ? expandHome(whisperModel) : null,
    slippage: Number(get("HELIOS_SLIPPAGE") ?? 0.05),
    maxNotionalUsd: Number(get("HELIOS_MAX_NOTIONAL_USD") ?? 1000),
    proposalTtlMs: Number(get("HELIOS_CONFIRM_SECONDS") ?? 30) * 1000,
    signalDefaultUsd: Number(get("SIGNAL_DEFAULT_USD") ?? 20),
    telegramToken: get("TELEGRAM_BOT_TOKEN") || null,
    telegramAllowedChats: get("TELEGRAM_ALLOWED_CHATS") || null,
    telegramReplies: replies as Config["telegramReplies"],
    publicHosts: list(get("HELIOS_PUBLIC_HOST")),
    allowedOrigins: list(get("HELIOS_ALLOWED_ORIGINS")),
    staticDir: resolve(REPO_ROOT, "packages/glasses/dist"),
  };
}

/** What is missing, phrased for the HUD. Empty when Helios can trade. */
export function setupGaps(c: Config): string[] {
  const gaps: string[] = [];
  if (!c.privateKey) gaps.push("HL_PRIVATE_KEY in packages/server/.env");
  if (!c.anthropicKey) gaps.push("ANTHROPIC_API_KEY (free-form speech)");
  if (!c.whisperModel || !existsSync(c.whisperModel)) gaps.push("WHISPER_MODEL path (voice)");
  if (!c.telegramToken) gaps.push("TELEGRAM_BOT_TOKEN (create a bot with @BotFather, then DM it or add it to a channel)");
  return gaps;
}
