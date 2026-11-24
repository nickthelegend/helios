import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import { layoutSignature, type ImageBox, type Layout, type TextBox } from "@helios/core";

/**
 * Pushes Helios layouts to the G2 display. Same geometry: upgrade only the
 * text that changed (fast, no flicker). New geometry: rebuild the page.
 * Image sends are serialised because the glasses take one at a time.
 */
export class Lens {
  private bridge: EvenAppBridge | null = null;
  private created = false;
  private signature = "";
  private shown = new Map<number, { content: string; color: number }>();
  private queue: Promise<unknown> = Promise.resolve();
  private bannerKey = "";
  /** Last layout, mirrored on the phone screen. */
  current: Layout | null = null;
  onRender: (l: Layout) => void = () => {};
  lastError: string | null = null;

  attach(bridge: EvenAppBridge): void {
    this.bridge = bridge;
  }

  get attached(): boolean {
    return this.bridge !== null;
  }

  render(layout: Layout): Promise<unknown> {
    this.current = layout;
    this.onRender(layout);
    this.queue = this.queue.then(() => this.apply(layout)).catch((err) => {
      this.lastError = (err as Error).message;
      console.error("[lens]", err);
    });
    return this.queue;
  }

  private async apply(layout: Layout): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const sig = layoutSignature(layout);
    if (sig !== this.signature || !this.created) {
      const textObject = layout.boxes.map((b, i) => toText(b, b.capture ? 0 : i + 1));
      const imageObject = (layout.images ?? []).map((im, i) => toImage(im, 50 + i));
      const payload = {
        containerTotalNum: textObject.length + imageObject.length,
        textObject,
        ...(imageObject.length ? { imageObject } : {}),
      };
      console.log(`[lens] ${this.created ? "rebuild" : "create"} ${layout.page} (${payload.containerTotalNum} containers)`);
      if (!this.created) {
        const r = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(payload));
        if (r !== 0) throw new Error(`createStartUpPageContainer failed (${r})`);
        this.created = true;
      } else {
        const ok = await bridge.rebuildPageContainer(new RebuildPageContainer(payload));
        console.log(`[lens] rebuild -> ${ok}`);
        if (!ok) throw new Error("rebuildPageContainer failed");
      }
      this.signature = sig;
      this.bannerKey = "";
      this.shown = new Map(layout.boxes.map((b) => [b.id, { content: b.content, color: b.color }]));
    } else {
      for (const b of layout.boxes) {
        const prev = this.shown.get(b.id);
        if (prev && prev.content === b.content && prev.color === b.color) continue;
        await bridge.textContainerUpgrade(
          new TextContainerUpgrade({ containerID: b.id, containerName: b.name, content: b.content, textColor: b.color }),
        );
        this.shown.set(b.id, { content: b.content, color: b.color });
      }
    }
    const images = layout.images ?? [];
    const key = images.map((i) => `${i.banner.text}|${i.banner.sub}`).join("/");
    if (images.length && key !== this.bannerKey) {
      for (const im of images) {
        const bytes = await drawBanner(im);
        console.log(`[lens] image ${im.name} ${bytes.byteLength} bytes`);
        const r = await bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: im.id, containerName: im.name, imageData: bytes }));
        if (r !== ImageRawDataUpdateResult.success) console.warn("[lens] image update", r);
      }
      this.bannerKey = key;
    }
  }
}

function toText(b: TextBox, z: number): TextContainerProperty {
  return new TextContainerProperty({
    xPosition: b.x,
    yPosition: b.y,
    width: b.w,
    height: b.h,
    borderWidth: b.border,
    borderColor: b.border ? 13 : 0,
    borderRadius: b.radius,
    paddingLength: b.pad,
    containerID: b.id,
    containerName: b.name,
    zOrderIndex: z,
    content: b.content,
    textColor: b.color,
    isEventCapture: b.capture ? 1 : 0,
  });
}

function toImage(im: ImageBox, z: number): ImageContainerProperty {
  return new ImageContainerProperty({
    xPosition: im.x,
    yPosition: im.y,
    width: im.w,
    height: im.h,
    containerID: im.id,
    containerName: im.name,
    zOrderIndex: z,
  });
}

const fullCache = new Map<string, HTMLCanvasElement>();

/** Draws the order in big type across the full 576 px and returns this box's slice as PNG bytes. */
export async function drawBanner(im: ImageBox): Promise<Uint8Array> {
  const { text, sub, fullW } = im.banner;
  const key = `${text}|${sub}|${fullW}|${im.h}`;
  let full = fullCache.get(key);
  if (!full) {
    full = document.createElement("canvas");
    full.width = fullW;
    full.height = im.h;
    const ctx = full.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, fullW, im.h);
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "alphabetic";
    let size = 104;
    const family = '"Helvetica Neue", Arial, sans-serif';
    do {
      ctx.font = `800 ${size}px ${family}`;
      size -= 4;
    } while (ctx.measureText(text).width > fullW - 24 && size > 28);
    const w = ctx.measureText(text).width;
    ctx.fillText(text, Math.round((fullW - w) / 2), Math.round(im.h * 0.62));
    ctx.font = `600 24px ${family}`;
    const sw = ctx.measureText(sub).width;
    ctx.fillStyle = "#bbb";
    ctx.fillText(sub, Math.round((fullW - sw) / 2), im.h - 14);
    fullCache.clear();
    fullCache.set(key, full);
  }
  const slice = document.createElement("canvas");
  slice.width = im.w;
  slice.height = im.h;
  slice.getContext("2d")!.drawImage(full, im.banner.sliceX, 0, im.w, im.h, 0, 0, im.w, im.h);
  const blob: Blob = await new Promise((res, rej) => slice.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}
