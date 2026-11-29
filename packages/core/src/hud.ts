import { getAdvW, getTextWidth, pxTruncate } from "@evenrealities/pretext";
import type { AccountView, OrderPlan, Position } from "./types.ts";
import { fmtPct, fmtPx, fmtSignedUsd, fmtSize, fmtUsd } from "./format.ts";

/**
 * Pure HUD layouts for the G2 display (576 x 288, 4-bit green, one LVGL font,
 * 27 px line height). Every page is a list of text containers; the glasses app
 * diffs them and only rebuilds when geometry changes.
 */

export const SCREEN_W = 576;
export const SCREEN_H = 288;
export const LINE_H = 27;

export interface TextBox {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0-4, 4 is brightest. */
  color: number;
  border: number;
  radius: number;
  pad: number;
  content: string;
  capture?: boolean;
}

/**
 * Big type the text font cannot do: the glasses app draws `text` onto a canvas
 * and sends it as image data. Image containers are at most 288 x 144, so a
 * full-width banner is two halves of one drawing.
 */
export interface ImageBox {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Banner text and which slice of the 576 px drawing this box shows. */
  banner: { text: string; sub: string; sliceX: number; fullW: number };
}

export interface Layout {
  page: "home" | "listening" | "thinking" | "confirm" | "signal" | "result" | "notice";
  boxes: TextBox[];
  images?: ImageBox[];
}

const SPACE_W = getTextWidth(" ");

/** Official Even Hub limits (hub.evenrealities.com/docs/build/display). */
export const LIMITS = {
  textContainers: 8,
  imageContainers: 4,
  containers: 12,
  nameChars: 16,
  createChars: 1000,
  upgradeChars: 2000,
  imageMaxW: 288,
  imageMaxH: 144,
  imageMin: 20,
  border: 5,
  radius: 10,
  pad: 32,
  textColor: 4,
} as const;

/** Close-enough stand-ins for characters the firmware font lacks. */
const SUBST: Record<string, string> = { "`": "'", "✔": "ok", "✓": "ok", "❌": "x", "✗": "x", "⚠": "!", "➡": "→", "\t": " " };

/** True when the G2 firmware font (with its fallbacks) has a glyph for this character. */
export function hasGlyph(ch: string): boolean {
  return getAdvW(ch.codePointAt(0)!) > 0;
}

/**
 * Drops characters the G2 font cannot draw (the firmware drops them silently,
 * which shifts aligned columns), after mapping a few common ones to stand-ins.
 * Keeps spacing, so it is safe on pre-aligned lines.
 */
export function lensSafe(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch === "\n" || ch === " ") {
      out += ch;
      continue;
    }
    for (const c of SUBST[ch] ?? ch) if (c.codePointAt(0)! >= 32 && hasGlyph(c)) out += c;
  }
  return out;
}

/** lensSafe for untrusted one-line text (speech, Telegram posts, exchange errors): also collapses spaces. */
export function lensClean(text: string): string {
  return lensSafe(text.replace(/\s+/g, " ")).replace(/ {2,}/g, " ").trim();
}

/** Inner text width of a box, minus a small guard so a line never wraps by one pixel. */
export function innerWidth(b: Pick<TextBox, "w" | "pad" | "border">): number {
  return b.w - 2 * (b.pad + b.border) - 6;
}

/** "left ............ right" filled with spaces to the pixel. */
export function spread(left: string, right: string, width: number): string {
  const rw = getTextWidth(right);
  const l = pxTruncate(left, Math.max(0, width - rw - SPACE_W * 2));
  const gap = width - getTextWidth(l) - rw;
  const n = Math.max(1, Math.floor(gap / SPACE_W));
  return l + " ".repeat(n) + right;
}

/** Centers a line with leading spaces. */
export function center(text: string, width: number): string {
  const t = pxTruncate(text, width);
  const n = Math.max(0, Math.floor((width - getTextWidth(t)) / 2 / SPACE_W));
  return " ".repeat(n) + t;
}

/** Word-wraps each paragraph to the pixel width, then caps the line count (last line gets "..."). */
export function fit(text: string, width: number, maxLines = 99): string {
  const out: string[] = [];
  for (const para of lensSafe(text).split("\n")) {
    if (getTextWidth(para) <= width) {
      out.push(para);
      continue;
    }
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (getTextWidth(next) <= width) line = next;
      else {
        if (line) out.push(line);
        line = getTextWidth(word) <= width ? word : pxTruncate(word, width);
      }
    }
    if (line) out.push(line);
  }
  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    let last = kept[maxLines - 1]!;
    while (last && getTextWidth(`${last}...`) > width) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last.trimEnd()}...`;
    return kept.join("\n");
  }
  return out.join("\n");
}

/** The invisible full-screen box that receives every tap, swipe and press. */
function captureBox(): TextBox {
  return { id: 9, name: "input", x: 0, y: 0, w: SCREEN_W, h: SCREEN_H, color: 0, border: 0, radius: 0, pad: 0, content: " ", capture: true };
}

function header(left: string, right: string): TextBox {
  const b: TextBox = { id: 1, name: "hdr", x: 0, y: 0, w: SCREEN_W, h: 36, color: 3, border: 0, radius: 0, pad: 4, content: "" };
  b.content = spread(lensSafe(left), lensSafe(right), innerWidth(b));
  return b;
}

function footer(text: string): TextBox {
  const b: TextBox = { id: 8, name: "foot", x: 0, y: 252, w: SCREEN_W, h: 36, color: 2, border: 0, radius: 0, pad: 4, content: "" };
  b.content = center(text, innerWidth(b));
  return b;
}

export interface HomeInput {
  account: AccountView | null;
  selected: number;
  watchOnly: boolean;
  /** A short line shown above the footer, e.g. "Refreshed 12:04:31". */
  note?: string;
}

const ROWS = 3;

export function positionLines(p: Position, selected: boolean, width: number): string {
  const cursor = selected ? "▶ " : "    ";
  const lev = p.leverage ? ` ${p.leverage}x` : "";
  const l1 = spread(`${cursor}${p.coin} ${p.side.toUpperCase()}${lev}`, fmtSignedUsd(p.unrealizedPnl), width);
  const l2 = spread(`    ${fmtSize(p.sizeRaw)} @ ${fmtPx(p.entryPx)}  ·  mark ${fmtPx(p.markPx)}`, fmtPct(p.roe), width);
  return `${l1}\n${l2}`;
}

export function homeLayout(input: HomeInput): Layout {
  const { account, watchOnly } = input;
  const mode = watchOnly ? "HELIOS · WATCH" : "HELIOS · TESTNET";
  const positions = account?.positions ?? [];
  const upnl = positions.reduce((s, p) => s + p.unrealizedPnl, 0);
  const right = account ? `${fmtUsd(account.accountValue)}  ${fmtSignedUsd(upnl)}` : "loading";
  const boxes: TextBox[] = [header(mode, right)];

  const sel = Math.min(Math.max(0, input.selected), Math.max(0, positions.length - 1));
  const start = Math.min(Math.max(0, sel - 1), Math.max(0, positions.length - ROWS));
  for (let i = 0; i < ROWS; i++) {
    const row: TextBox = { id: 2 + i, name: `row${i}`, x: 0, y: 40 + i * 64, w: SCREEN_W, h: 62, color: 2, border: 0, radius: 0, pad: 4, content: " " };
    const p = positions[start + i];
    if (p) {
      const isSel = start + i === sel;
      row.color = isSel ? 4 : 2;
      row.content = positionLines(p, isSel, innerWidth(row));
    } else if (i === 0 && account) {
      row.color = 3;
      row.content = center("No open positions", innerWidth(row)) + "\n" + center('hold and say "long 20 dollars of ETH"', innerWidth(row));
    } else if (i === 0 && !account) {
      row.content = center("Reading Hyperliquid testnet…", innerWidth(row));
    }
    boxes.push(row);
  }
  const count = positions.length > ROWS ? `${sel + 1}/${positions.length}  ` : "";
  const hint = watchOnly
    ? `${count}watch-only · ▲▼ pick · 2x exit`
    : positions.length
      ? `${count}hold ● speak   tap: close half   2x exit`
      : "hold ● speak   2x exit";
  boxes.push(footer(input.note ? `${input.note}  ·  ${hint}` : hint));
  boxes.push(captureBox());
  return { page: "home", boxes };
}

function panel(lines: string, color = 4, h = 150): TextBox {
  const b: TextBox = { id: 2, name: "panel", x: 8, y: 42, w: SCREEN_W - 16, h, color, border: 2, radius: 8, pad: 10, content: "" };
  b.content = fit(lines, innerWidth(b), Math.floor((h - 24) / LINE_H));
  return b;
}

function subline(text: string): TextBox {
  const b: TextBox = { id: 3, name: "sub", x: 0, y: 200, w: SCREEN_W, h: 48, color: 2, border: 0, radius: 0, pad: 4, content: "" };
  b.content = fit(text, innerWidth(b), 1);
  return b;
}

export function listeningLayout(seconds: number): Layout {
  return {
    page: "listening",
    boxes: [
      header("HELIOS · LISTENING", `${seconds.toFixed(1)}s`),
      panel(`\n${center("●  listening", SCREEN_W - 50)}\n${center("release to send", SCREEN_W - 50)}`),
      subline(center('"close half the long"  ·  "yes"  ·  "no"', SCREEN_W - 14)),
      footer("release to send"),
      captureBox(),
    ],
  };
}

/** `sending` is the moment after a yes: the signed order is on its way to Hyperliquid. */
export function thinkingLayout(heard: string | null, sending = false): Layout {
  const what = sending ? "sending to Hyperliquid…" : heard ? "reading order…" : "transcribing…";
  return {
    page: "thinking",
    boxes: [
      header("HELIOS", sending ? "sending" : "working"),
      panel(`\n${center(what, SCREEN_W - 50)}`, 3),
      subline(heard ? `heard "${lensClean(heard)}"` : " "),
      footer("one moment"),
      captureBox(),
    ],
  };
}

/** `source` says how the command arrived, so a typed line is never labelled as heard. */
export function confirmLayout(plan: OrderPlan, heard: string | null, secondsLeft: number, source: "voice" | "typed" | "tap" | string = "voice"): Layout {
  const said = !heard ? "from tap" : source === "voice" ? `heard "${lensClean(heard)}"` : `typed "${lensClean(heard)}"`;
  const w = SCREEN_W - 16 - 2 * 12 - 6;
  const lines = [
    plan.headline.toUpperCase(),
    `${plan.isBuy ? "BUY" : "SELL"} ${plan.size} ${plan.coin}${plan.reduceOnly ? " · reduce-only" : ""}`,
    spread(`worst ${fmtPx(Number(plan.limitPx))}`, `≈ ${fmtUsd(plan.notionalUsd)}`, w),
    spread(`mark ${fmtPx(plan.markPx)}`, "testnet", w),
  ].join("\n");
  return {
    page: "confirm",
    boxes: [
      header("CONFIRM ORDER", `${Math.max(0, Math.ceil(secondsLeft))}s`),
      panel(lines),
      subline(said),
      footer("tap = YES    2x = NO    hold: say yes"),
      captureBox(),
    ],
  };
}

export interface ResultInput {
  ok: boolean;
  title: string;
  lines: string[];
}

export function resultLayout(r: ResultInput): Layout {
  return {
    page: "result",
    boxes: [
      header(r.ok ? "HELIOS · DONE" : "HELIOS · NOT SENT", "testnet"),
      // Six lines: room for a full 0x address plus the "nothing was filled" line.
      panel([r.title.toUpperCase(), ...r.lines.map(lensClean)].join("\n"), r.ok ? 4 : 3, 200),
      footer("tap to go back"),
      captureBox(),
    ],
  };
}

/** Setup-required and error notices. Never hides what is missing. */
export function noticeLayout(title: string, lines: string[], hint = "tap to retry   2x exit"): Layout {
  const b = panel([title.toUpperCase(), ...lines.map(lensClean)].join("\n"), 4, 200);
  return {
    page: "notice",
    boxes: [header("HELIOS", "testnet"), b, footer(hint), captureBox()],
  };
}

export interface SignalCard {
  channel: string;
  plan: OrderPlan;
  stopPx: string | null;
  takePx: string | null;
  defaultSize: boolean;
  /** Mark vs the channel's entry, as a fraction; null when the post had no entry. */
  drift: number | null;
  secondsLeft: number;
}

/** The Telegram signal card: the order in huge type, the risk lines under it. */
export function signalLayout(c: SignalCard): Layout {
  const { plan } = c;
  const big = `${plan.coin} ${plan.side.toUpperCase()} ${plan.size}`;
  const sub = `${plan.isBuy ? "BUY" : "SELL"} · ≈ ${fmtUsd(plan.notionalUsd)} · mark ${fmtPx(plan.markPx)}`;
  const images: ImageBox[] = [0, 1].map((i) => ({
    id: 20 + i,
    name: `big${i}`,
    x: i * 288,
    y: 38,
    w: 288,
    h: 144,
    banner: { text: big, sub, sliceX: i * 288, fullW: SCREEN_W },
  }));
  const risk = [
    c.stopPx ? `SL ${fmtPx(Number(c.stopPx))}` : "no stop-loss",
    c.takePx ? `TP ${fmtPx(Number(c.takePx))}` : null,
    c.defaultSize ? "size: your default" : null,
    c.drift !== null ? `entry drift ${fmtPct(c.drift)}` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  const riskBox: TextBox = { id: 3, name: "risk", x: 0, y: 188, w: SCREEN_W, h: 62, color: 4, border: 0, radius: 0, pad: 4, content: "" };
  riskBox.content = center(risk, innerWidth(riskBox)) + "\n" + center(`worst fill ${fmtPx(Number(plan.limitPx))} · testnet`, innerWidth(riskBox));
  return {
    page: "signal",
    boxes: [
      header(`TELEGRAM · ${lensClean(c.channel) || "channel"}`, `${Math.max(0, Math.ceil(c.secondsLeft))}s`),
      riskBox,
      footer('say "yes" or tap = SEND    2x = SKIP'),
      captureBox(),
    ],
    images,
  };
}

/** Geometry signature: if it changes the glasses page must be rebuilt, otherwise text is upgraded in place. */
export function layoutSignature(l: Layout): string {
  const t = l.boxes.map((b) => [b.id, b.x, b.y, b.w, b.h, b.border, b.radius, b.pad, b.capture ? 1 : 0].join(","));
  const i = (l.images ?? []).map((b) => ["img", b.id, b.x, b.y, b.w, b.h].join(","));
  return [...t, ...i].join("|");
}
