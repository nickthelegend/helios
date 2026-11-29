import { test } from "node:test";
import assert from "node:assert/strict";
import { getTextWidth } from "@evenrealities/pretext";
import { confirmLayout, homeLayout, innerWidth, layoutSignature, lensClean, lensSafe, listeningLayout, noticeLayout, resultLayout, signalLayout, spread, thinkingLayout } from "../src/hud.ts";
import { assertFits } from "./fits.ts";
import { buildClosePlan } from "../src/order.ts";
import { fmtPct, fmtPx, fmtSignedUsd, fmtUsd } from "../src/format.ts";
import type { AccountView, Position } from "../src/types.ts";

const pos = (coin: string, side: "long" | "short", size: string, entry: number, mark: number, pnl: number): Position => ({
  coin, side, size: Number(size), sizeRaw: size, entryPx: entry, markPx: mark, unrealizedPnl: pnl, roe: pnl / 100, leverage: 5, liquidationPx: null,
});
const account: AccountView = {
  address: "0x0000000000000000000000000000000000000001",
  accountValue: 10234.56,
  withdrawable: 9000,
  positions: [pos("BTC", "long", "0.01", 58000, 59191, 11.91), pos("ETH", "short", "0.2", 3500, 3412.37, 17.53), pos("SOL", "long", "1.37", 150, 142.12, -10.8), pos("HYPE", "long", "3", 20, 21, 3)],
};

test("formatters", () => {
  assert.equal(fmtPx(59191.4), "59,191");
  assert.equal(fmtPx(3412.37), "3,412.4");
  assert.equal(fmtPx(142.12), "142.1");
  assert.equal(fmtPx(1.5), "1.5");
  assert.equal(fmtUsd(10234.56), "$10,235");
  assert.equal(fmtUsd(12.3), "$12.30");
  assert.equal(fmtSignedUsd(-4.1), "-$4.10");
  assert.equal(fmtSignedUsd(0), "$0.00");
  assert.equal(fmtPct(0.021), "+2.1%");
});

test("spread right-aligns to the pixel", () => {
  const s = spread("BTC LONG", "+$12.30", 500);
  assert.ok(getTextWidth(s) <= 500);
  assert.ok(getTextWidth(s) > 490);
});

test("home layout fits, shows the selected row brightest, windows long books", () => {
  for (let sel = 0; sel < account.positions.length; sel++) {
    const l = homeLayout({ account, selected: sel, watchOnly: false });
    assertFits(l);
    const rows = l.boxes.filter((b) => b.name.startsWith("row"));
    const bright = rows.filter((r) => r.color === 4);
    assert.equal(bright.length, 1);
    assert.match(bright[0]!.content, new RegExp(`▶ ${account.positions[sel]!.coin}`));
  }
  const hdr = homeLayout({ account, selected: 0, watchOnly: false }).boxes[0]!;
  assert.match(hdr.content, /^HELIOS · TESTNET\s+\$10,235\s+\+\$21\.64$/);
});

test("home empty, loading and watch-only states fit", () => {
  assertFits(homeLayout({ account: { ...account, positions: [] }, selected: 0, watchOnly: false }));
  assertFits(homeLayout({ account: null, selected: 0, watchOnly: false }));
  const w = homeLayout({ account, selected: 0, watchOnly: true });
  assertFits(w);
  assert.match(w.boxes[0]!.content, /WATCH/);
  assert.match(w.boxes.find((b) => b.name === "foot")!.content, /watch-only/);
});

test("confirm, listening, result and notice layouts fit", () => {
  const plan = buildClosePlan(account.positions[0]!, { index: 3, name: "BTC", szDecimals: 5, maxLeverage: 40, markPx: 59191 }, 0.5);
  const c = confirmLayout(plan, "close half the long", 29.2);
  assertFits(c);
  assert.match(c.boxes[0]!.content, /CONFIRM ORDER\s+30s/);
  assert.match(c.boxes[1]!.content, /CLOSE 50% OF BTC LONG\nSELL 0.005 BTC · reduce-only/);
  assert.match(c.boxes[2]!.content, /^heard "close half the long"/);
  const typed = confirmLayout(plan, "close half the long", 29.2, "typed");
  assertFits(typed);
  assert.match(typed.boxes[2]!.content, /^typed "close half the long"/);
  assertFits(listeningLayout(1.25));
  assertFits(resultLayout({ ok: true, title: "Filled", lines: ["sold 0.005 BTC @ 59,180", "oid 41234567890"] }));
  assertFits(resultLayout({ ok: false, title: "Rejected", lines: ["a very long exchange error message that would otherwise run off the edge of the glasses"] }));
  assertFits(noticeLayout("Setup required", ["HL_PRIVATE_KEY in packages/server/.env", "Testnet USDC needs a mainnet deposit"]));
});

test("long messages wrap inside the panel instead of running off the lens", () => {
  const r = resultLayout({ ok: false, title: "Rejected by Hyperliquid", lines: ["Testnet account not funded: claim mock USDC at the testnet faucet (needs a mainnet deposit)", "nothing was filled"] });
  assertFits(r);
  const panel = r.boxes.find((b) => b.name === "panel")!;
  assert.ok(panel.content.split("\n").length >= 4, panel.content);
  assert.ok(!panel.content.includes("..."), "fits without truncation");
  const unfunded = resultLayout({ ok: false, title: "Rejected by Hyperliquid", lines: ["Setup required: fund testnet account 0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF (faucet needs a mainnet deposit on that address)", "nothing was filled"] });
  assertFits(unfunded);
  const up = unfunded.boxes.find((b) => b.name === "panel")!.content;
  assert.match(up, /0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF/, "the full address is on the lens");
  assert.match(up, /nothing was filled$/, "and so is the line that says nothing filled");
  const long = resultLayout({ ok: false, title: "x", lines: Array(10).fill("a fairly long line of words that keeps going and going") });
  assertFits(long);
  assert.ok(long.boxes.find((b) => b.name === "panel")!.content.endsWith("..."));
});

test("signature changes only when geometry changes", () => {
  const a = homeLayout({ account, selected: 0, watchOnly: false });
  const b = homeLayout({ account, selected: 2, watchOnly: false });
  assert.equal(layoutSignature(a), layoutSignature(b));
  assert.notEqual(layoutSignature(a), layoutSignature(listeningLayout(0)));
  assert.ok(innerWidth({ w: 576, pad: 4, border: 0 }) < 576);
});

test("text the firmware font cannot draw is mapped or dropped, never sent", () => {
  assert.equal(lensSafe("✓ done `x`"), "ok done 'x'");
  assert.equal(lensClean("  🟢🚀 #ETH   long  "), "#ETH long");
  assert.equal(lensSafe("▶ BTC  ·  ≈ $12"), "▶ BTC  ·  ≈ $12", "supported symbols and alignment spaces are kept");
  const heard = "🚀 close half the long ✓";
  assertFits(thinkingLayout(heard));
  const sending = thinkingLayout(null, true);
  assertFits(sending);
  assert.match(sending.boxes[1]!.content, /sending to Hyperliquid/);
  const plan = buildClosePlan(account.positions[0]!, { index: 3, name: "BTC", szDecimals: 5, maxLeverage: 40, markPx: 59191 }, 0.5);
  const c = confirmLayout(plan, heard, 12);
  assertFits(c);
  assert.match(c.boxes.find((b) => b.name === "sub")!.content, /heard "close half the long ok"/);
  assertFits(resultLayout({ ok: false, title: "Rejected ❌", lines: ["⚠️ exchange said no 📉"] }));
  assertFits(noticeLayout("Setup required", ["fund testnet account 0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF ✅"]));
});

test("signal card obeys the image limits with an emoji-heavy channel name", () => {
  const plan = buildClosePlan(account.positions[1]!, { index: 4, name: "ETH", szDecimals: 4, maxLeverage: 25, markPx: 3412.37 }, 1);
  const l = signalLayout({ channel: "🚀🚀 Alpha 📈 Calls", plan, stopPx: null, takePx: null, defaultSize: true, drift: null, secondsLeft: 30 });
  assertFits(l);
  assert.match(l.boxes[0]!.content, /^TELEGRAM · Alpha Calls\s+30s$/);
  const only = signalLayout({ channel: "🚀📈", plan, stopPx: null, takePx: null, defaultSize: true, drift: null, secondsLeft: 30 });
  assert.match(only.boxes[0]!.content, /^TELEGRAM · channel/);
});
