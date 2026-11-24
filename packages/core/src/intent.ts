import type { Intent, Position, Side } from "./types.ts";

/**
 * Deterministic parser for the short phrases people say to their glasses.
 * Returns null when it cannot decide, so the caller can ask an LLM instead.
 * It never guesses: an utterance that names a trade but leaves out an
 * amount comes back as `unknown` with the missing piece named.
 */

const COIN_ALIASES: Record<string, string> = {
  bitcoin: "BTC",
  btc: "BTC",
  ether: "ETH",
  ethereum: "ETH",
  eth: "ETH",
  solana: "SOL",
  sol: "SOL",
  hype: "HYPE",
  hyperliquid: "HYPE",
  doge: "DOGE",
  dogecoin: "DOGE",
  avax: "AVAX",
  avalanche: "AVAX",
};

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** Turns "twenty five" into "25" and "five hundred" into "500" inside a sentence. */
export function wordsToDigits(text: string): string {
  const tokens = text.split(" ");
  const out: string[] = [];
  let acc: number | null = null;
  let group = 0;
  const flush = () => {
    if (acc !== null) out.push(String(acc + group));
    acc = null;
    group = 0;
  };
  for (const tok of tokens) {
    const bare = tok.replace(/-/g, " ");
    const parts = bare.split(" ");
    if (parts.every((p) => p in SMALL)) {
      for (const p of parts) group += SMALL[p] ?? 0;
      acc ??= 0;
      continue;
    }
    if (acc !== null && (tok === "hundred" || tok === "thousand")) {
      const g = (group || 1) * (tok === "hundred" ? 100 : 1000);
      if (tok === "thousand") {
        acc += g;
        group = 0;
      } else {
        group = g;
      }
      continue;
    }
    flush();
    out.push(tok);
  }
  flush();
  return out.join(" ");
}

export function normalize(raw: string): string {
  let t = raw.toLowerCase().trim();
  t = t.replace(/[“”"!?,;:]/g, " ");
  // Keep decimal points inside numbers, drop sentence periods.
  t = t.replace(/\.(?!\d)/g, " ");
  t = t.replace(/\$\s*(\d)/g, "$$$1");
  t = t.replace(/(\d)\s*%/g, "$1 percent");
  t = t.replace(/\bper cent\b/g, "percent");
  // "b t c" -> "btc" (spelled-out tickers from speech-to-text).
  t = t.replace(/\b([a-z]) ([a-z]) ([a-z])\b/g, "$1$2$3");
  t = t.replace(/\s+/g, " ").trim();
  t = wordsToDigits(t);
  return t;
}

const CONFIRM = /^(yes|yeah|yep|yup|confirm|confirmed|do it|go|go ahead|send it|execute|ok|okay|sure|affirmative)( (please|now|it))?$/;
const CANCEL = /^(no|nope|cancel|stop|abort|never ?mind|back|don't|do not|forget it)( (please|it|that))?$/;
const REFRESH = /^(refresh|update|reload|positions|show( my)? positions|status|pnl|show pnl)$/;
const CLOSE_VERB = /\b(close|exit|reduce|trim|cut|flatten|take profit|take off|get out|unwind)\b/;
const OPEN_LONG = /\b(go long|long|buy)\b/;
const OPEN_SHORT = /\b(go short|short|sell)\b/;

export function findCoin(text: string, knownCoins: readonly string[] = []): string | null {
  for (const word of text.split(" ")) {
    const alias = COIN_ALIASES[word];
    if (alias) return alias;
    const up = word.toUpperCase();
    if (knownCoins.includes(up)) return up;
  }
  return null;
}

export function findSide(text: string): Side | null {
  const hasLong = /\blongs?\b/.test(text);
  const hasShort = /\bshorts?\b/.test(text);
  if (hasLong && !hasShort) return "long";
  if (hasShort && !hasLong) return "short";
  return null;
}

export function findFraction(text: string): number | null {
  const pct = text.match(/\b(\d+(?:\.\d+)?) percent\b/);
  if (pct) return Number(pct[1]) / 100;
  // Number words were already turned into digits, so "three quarters" is "3 quarters".
  if (/\b3 quarters\b/.test(text)) return 0.75;
  if (/\b(half|halve)\b/.test(text)) return 0.5;
  if (/\b(2 thirds|two thirds)\b/.test(text)) return 2 / 3;
  if (/\bthird\b/.test(text)) return 1 / 3;
  if (/\bquarter\b/.test(text)) return 0.25;
  if (/\b(all|everything|entire|whole|full|fully|completely|100 percent)\b/.test(text)) return 1;
  return null;
}

export function parseIntentRules(raw: string, knownCoins: readonly string[] = []): Intent | null {
  const t = normalize(raw);
  if (!t) return { action: "unknown", reason: "Heard nothing" };
  if (CONFIRM.test(t)) return { action: "confirm" };
  if (CANCEL.test(t)) return { action: "cancel" };
  if (REFRESH.test(t)) return { action: "refresh" };

  const coin = findCoin(t, knownCoins);

  if (CLOSE_VERB.test(t)) {
    const side = findSide(t);
    let fraction = findFraction(t);
    if (fraction === null) fraction = 1;
    if (!(fraction > 0 && fraction <= 1)) {
      return { action: "unknown", reason: "Close amount must be between 1% and 100%" };
    }
    if (/\b(everything|all positions|all of them)\b/.test(t) && coin === null && side === null) {
      return { action: "unknown", reason: "Helios closes one position at a time. Say which one" };
    }
    return { action: "close", coin, side, fraction };
  }

  const longHit = OPEN_LONG.test(t);
  const shortHit = OPEN_SHORT.test(t);
  if (longHit !== shortHit) {
    const side: Side = longHit ? "long" : "short";
    if (!coin) return { action: "unknown", reason: `Which coin to ${side}?` };
    const usd = t.match(/\$(\d+(?:\.\d+)?)/) ?? t.match(/\b(\d+(?:\.\d+)?) (dollars?|usd|usdc|bucks)\b/);
    if (usd) return { action: "open", coin, side, usd: Number(usd[1]), size: null };
    const sizeRe = new RegExp(`\\b(\\d+(?:\\.\\d+)?) (?:of )?(?:${coinWords(coin)})\\b`);
    const size = t.match(sizeRe);
    if (size) return { action: "open", coin, side, usd: null, size: Number(size[1]) };
    return { action: "unknown", reason: `How much ${coin}? Say a dollar amount` };
  }
  return null;
}

function coinWords(coin: string): string {
  const words = Object.entries(COIN_ALIASES)
    .filter(([, c]) => c === coin)
    .map(([w]) => w);
  words.push(coin.toLowerCase());
  return [...new Set(words)].join("|");
}

/** Validates an intent from an untrusted source (the LLM). Throws with a readable message. */
export function validateIntent(raw: unknown, knownCoins: readonly string[] = []): Intent {
  if (!raw || typeof raw !== "object") throw new Error("Intent is not an object");
  const o = raw as Record<string, unknown>;
  const side = (v: unknown): Side | null => (v === "long" || v === "short" ? v : null);
  const coinOf = (v: unknown): string | null => {
    if (typeof v !== "string" || !v.trim()) return null;
    const c = COIN_ALIASES[v.trim().toLowerCase()] ?? v.trim().toUpperCase();
    if (knownCoins.length && !knownCoins.includes(c)) throw new Error(`Unknown coin ${c}`);
    return c;
  };
  switch (o.action) {
    case "confirm":
    case "cancel":
    case "refresh":
      return { action: o.action };
    case "close": {
      const fraction = typeof o.fraction === "number" ? o.fraction : 1;
      if (!(fraction > 0 && fraction <= 1)) throw new Error("fraction must be in (0, 1]");
      return { action: "close", coin: coinOf(o.coin), side: side(o.side), fraction };
    }
    case "open": {
      const coin = coinOf(o.coin);
      const s = side(o.side);
      if (!coin || !s) throw new Error("open needs coin and side");
      const usd = typeof o.usd === "number" && o.usd > 0 ? o.usd : null;
      const size = typeof o.size === "number" && o.size > 0 ? o.size : null;
      if (usd === null && size === null) throw new Error("open needs usd or size");
      return { action: "open", coin, side: s, usd, size };
    }
    case "unknown":
      return { action: "unknown", reason: typeof o.reason === "string" ? o.reason.slice(0, 80) : "Not understood" };
    default:
      throw new Error(`Unknown action ${String(o.action)}`);
  }
}

export type Resolution = { ok: true; position: Position } | { ok: false; reason: string };

/** Picks the position a close intent refers to, using the HUD selection as the tie-breaker. */
export function resolveTarget(
  intent: Extract<Intent, { action: "close" }>,
  positions: readonly Position[],
  selectedCoin: string | null,
): Resolution {
  if (positions.length === 0) return { ok: false, reason: "No open positions" };
  let pool = positions.filter(
    (p) => (intent.coin === null || p.coin === intent.coin) && (intent.side === null || p.side === intent.side),
  );
  if (pool.length === 0) {
    const what = [intent.coin, intent.side].filter(Boolean).join(" ");
    return { ok: false, reason: `No ${what} position open` };
  }
  if (pool.length > 1 && selectedCoin) {
    const sel = pool.filter((p) => p.coin === selectedCoin);
    if (sel.length === 1) pool = sel;
  }
  if (pool.length > 1) {
    return { ok: false, reason: `Which one? ${pool.map((p) => p.coin).join(" or ")}` };
  }
  return { ok: true, position: pool[0]! };
}
