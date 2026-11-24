/** Number formatting for a 576 px monochrome display: short, signed, no wasted glyphs. */

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Price with sensible precision: 59,120 · 3,412.5 · 0.04213 */
export function fmtPx(px: number): string {
  if (!Number.isFinite(px)) return "-";
  const abs = Math.abs(px);
  const decimals = abs >= 10_000 ? 0 : abs >= 100 ? 1 : abs >= 1 ? 3 : 5;
  const [i, d] = abs.toFixed(decimals).split(".");
  const body = d ? `${group(i!)}.${d.replace(/0+$/, "") || "0"}`.replace(/\.0$/, "") : group(i!);
  return (px < 0 ? "-" : "") + body;
}

/** Unsigned dollars: $10,234 (>= 1000) or $12.30. */
export function fmtUsd(v: number): string {
  if (!Number.isFinite(v)) return "$-";
  const abs = Math.abs(v);
  const s = abs >= 1000 ? group(Math.round(abs).toString()) : abs.toFixed(2);
  return (v < 0 ? "-$" : "$") + s;
}

/** Signed dollars: +$12.30 / -$4.10 */
export function fmtSignedUsd(v: number): string {
  if (!Number.isFinite(v)) return "$-";
  const sign = v > 0.004 ? "+" : v < -0.004 ? "-" : "";
  return sign + fmtUsd(Math.abs(v));
}

/** Signed percent from a fraction: 0.021 -> +2.1% */
export function fmtPct(f: number): string {
  if (!Number.isFinite(f)) return "-";
  const p = f * 100;
  const sign = p > 0.04 ? "+" : p < -0.04 ? "-" : "";
  return `${sign}${Math.abs(p).toFixed(1)}%`;
}

/** Size without trailing zeros: 0.0100 -> 0.01 */
export function fmtSize(s: number | string): string {
  const str = typeof s === "number" ? s.toString() : s;
  return str.includes(".") ? str.replace(/0+$/, "").replace(/\.$/, "") : str;
}
