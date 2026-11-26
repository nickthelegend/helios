import assert from "node:assert/strict";
import { measureTextWrap } from "@evenrealities/pretext";
import { hasGlyph, LIMITS, SCREEN_H, SCREEN_W, type Layout } from "../src/hud.ts";

/**
 * Every layout must obey the official Even Hub display limits
 * (hub.evenrealities.com/docs/build/display), stay on the 576 x 288 canvas,
 * use only glyphs the firmware font has, and never wrap a line by accident.
 */
export function assertFits(l: Layout): void {
  const images = l.images ?? [];
  const captures = l.boxes.filter((b) => b.capture);
  assert.equal(captures.length, 1, "exactly one event-capture container");
  assert.ok(l.boxes.length <= LIMITS.textContainers, "at most 8 text containers");
  assert.ok(images.length <= LIMITS.imageContainers, "at most 4 image containers");
  assert.ok(l.boxes.length + images.length <= LIMITS.containers, "at most 12 containers");
  const ids = [...l.boxes.map((b) => b.id), ...images.map((i) => i.id)];
  assert.equal(new Set(ids).size, ids.length, "unique container ids");
  const names = [...l.boxes.map((b) => b.name), ...images.map((i) => i.name)];
  assert.equal(new Set(names).size, names.length, "unique container names");
  for (const im of images) {
    assert.ok(im.name.length <= LIMITS.nameChars, `${im.name} name <= 16 chars`);
    assert.ok(im.w >= LIMITS.imageMin && im.w <= LIMITS.imageMaxW, `${im.name} width ${im.w} within 20..288`);
    assert.ok(im.h >= LIMITS.imageMin && im.h <= LIMITS.imageMaxH, `${im.name} height ${im.h} within 20..144`);
    assert.ok(im.x >= 0 && im.y >= 0 && im.x + im.w <= SCREEN_W && im.y + im.h <= SCREEN_H, `${im.name} on screen`);
  }
  for (const b of l.boxes) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SCREEN_W && b.y + b.h <= SCREEN_H, `${b.name} on screen`);
    assert.ok(b.name.length <= LIMITS.nameChars, `${b.name} name <= 16 chars`);
    assert.ok(b.content.length > 0 && b.content.length <= LIMITS.createChars, `${b.name} content length`);
    assert.ok(Number.isInteger(b.color) && b.color >= 0 && b.color <= LIMITS.textColor, `${b.name} textColor 0..4`);
    assert.ok(b.border >= 0 && b.border <= LIMITS.border, `${b.name} borderWidth 0..5`);
    assert.ok(b.radius >= 0 && b.radius <= LIMITS.radius, `${b.name} borderRadius 0..10`);
    assert.ok(b.pad >= 0 && b.pad <= LIMITS.pad, `${b.name} paddingLength 0..32`);
    for (const ch of b.content) {
      if (ch !== "\n" && ch !== " ") assert.ok(hasGlyph(ch), `${b.name}: firmware font has no glyph for ${JSON.stringify(ch)} (U+${ch.codePointAt(0)!.toString(16)})`);
    }
    if (b.capture) continue;
    const inner = b.w - 2 * (b.pad + b.border);
    const lines = b.content.split("\n");
    const m = measureTextWrap(b.content, inner);
    assert.equal(m.lineCount, lines.length, `${b.name} does not soft-wrap: ${JSON.stringify(b.content)}`);
    assert.ok(m.height <= b.h - 2 * (b.pad + b.border) + 2, `${b.name} text height ${m.height} fits ${b.h}`);
  }
}
