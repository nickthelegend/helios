import {
  confirmLayout,
  fmtPx,
  homeLayout,
  listeningLayout,
  noticeLayout,
  resultLayout,
  signalLayout,
  thinkingLayout,
  type Layout,
} from "@helios/core";
import { api, type ConfirmReply, type IntentReply, type PendingView, type StateView } from "./api.ts";
import type { Lens } from "./lens.ts";

/**
 * The Helios state machine. Inputs (glasses taps, ring, voice, typed text,
 * Telegram posts) all land here; every screen is a pure layout from core.
 *
 * Gestures
 *   home     swipe = pick position · tap = close half · hold = speak · 2x = exit
 *   confirm  tap or "yes" = send · 2x or "no" = cancel · hold = speak
 *   result   tap = back
 */

type Page =
  | { kind: "home" }
  | { kind: "listening"; since: number }
  | { kind: "thinking"; heard: string | null; sending?: boolean }
  | { kind: "confirm"; p: PendingView }
  | { kind: "result"; ok: boolean; title: string; lines: string[]; at: number }
  | { kind: "notice"; title: string; lines: string[] };

export class Controller {
  state: StateView | null = null;
  page: Page = { kind: "home" };
  selected = 0;
  private pcm: Uint8Array[] = [];
  private ticker: number | null = null;
  private poller: number | null = null;
  private busy = false;
  /** Set while the server cannot be reached; the phone shows it as a banner. */
  offline: string | null = null;
  onChange: () => void = () => {};
  /** Ask the host to start or stop the mic. Set by main.ts when running on glasses. */
  mic: (on: boolean) => Promise<boolean> = async () => false;
  exit: () => void = () => {};

  private readonly lens: Lens;
  private resumeAfterVoice: PendingView | null = null;

  constructor(lens: Lens) {
    this.lens = lens;
  }

  start(): void {
    void this.refresh();
    this.poller = window.setInterval(() => {
      // Keep retrying while the server is unreachable, so the lens recovers on its own.
      if (this.page.kind === "home" || (this.page.kind === "notice" && this.offline)) void this.refresh();
    }, 4000);
    this.ticker = window.setInterval(() => this.tick(), 1000);
    try {
      const es = api.events();
      es.addEventListener("proposal", (e) => this.onProposal(JSON.parse((e as MessageEvent).data) as PendingView));
      es.addEventListener("activity", () => void this.refreshQuiet());
    } catch (err) {
      console.warn("[helios] events unavailable", err);
    }
  }

  stop(): void {
    if (this.ticker) clearInterval(this.ticker);
    if (this.poller) clearInterval(this.poller);
  }

  get selectedCoin(): string | null {
    return this.state?.account?.positions[this.selected]?.coin ?? null;
  }

  // ------------------------------------------------------------ rendering

  layout(): Layout {
    const p = this.page;
    switch (p.kind) {
      case "home":
        return this.homeOrNotice();
      case "listening":
        return listeningLayout((Date.now() - p.since) / 1000);
      case "thinking":
        return thinkingLayout(p.heard, p.sending);
      case "confirm": {
        const left = (p.p.expiresAt - Date.now()) / 1000;
        if (p.p.source === "telegram" || p.p.source === "pasted") {
          return signalLayout({
            channel: p.p.source === "pasted" ? "pasted test" : (p.p.channel ?? "channel"),
            plan: p.p.plan,
            stopPx: p.p.plan.stopPx,
            takePx: p.p.plan.takePx,
            defaultSize: p.p.defaultSize,
            drift: p.p.drift,
            secondsLeft: left,
          });
        }
        return confirmLayout(p.p.plan, p.p.heard, left, p.p.source);
      }
      case "result":
        return resultLayout(p);
      case "notice":
        return noticeLayout(p.title, p.lines);
    }
  }

  private homeOrNotice(): Layout {
    const s = this.state;
    if (s && s.mode === "setup") {
      return noticeLayout("Setup required", ["HL_PRIVATE_KEY or HL_WATCH_ADDRESS", "in packages/server/.env", "Helios reads Hyperliquid testnet only"]);
    }
    if (s && s.funding && !s.account?.positions.length) {
      return noticeLayout(
        "Setup required: fund testnet account",
        [s.funding.address, "Faucet: app.hyperliquid-testnet.xyz/drip", "(it pays only addresses with a mainnet deposit)", "Orders are signed and sent; Hyperliquid rejects them"],
        "hold ● speak   tap: refresh   2x exit",
      );
    }
    return homeLayout({ account: s?.account ?? null, selected: this.selected, watchOnly: s?.mode === "watch" });
  }

  paint(): void {
    void this.lens.render(this.layout());
    this.onChange();
  }

  private tick(): void {
    const p = this.page;
    if (p.kind === "listening") return this.paint();
    if (p.kind === "confirm") {
      if (Date.now() > p.p.expiresAt) {
        this.go({ kind: "result", ok: false, title: "Expired", lines: ["No answer in time: nothing was sent"], at: Date.now() });
      } else this.paint();
    }
    if (p.kind === "result" && Date.now() - p.at > 6000) this.go({ kind: "home" });
  }

  private go(p: Page): void {
    this.page = p;
    if (p.kind === "home") void this.refresh();
    this.paint();
  }

  // ------------------------------------------------------------ data

  async refresh(): Promise<void> {
    try {
      this.state = await api.state();
      if (this.offline && this.page.kind === "notice") this.page = { kind: "home" };
      this.offline = null;
      const n = this.state.account?.positions.length ?? 0;
      this.selected = Math.min(this.selected, Math.max(0, n - 1));
      if (this.state.pending && this.page.kind === "home") this.page = { kind: "confirm", p: this.state.pending };
    } catch (err) {
      this.offline = (err as Error).message;
      if (this.page.kind === "home") {
        this.page = { kind: "notice", title: "Can't reach Helios", lines: [(err as Error).message, "Start it with: pnpm start"] };
      }
    }
    this.paint();
  }

  private async refreshQuiet(): Promise<void> {
    try {
      this.state = await api.state();
      this.onChange();
    } catch {
      /* the next poll reports it */
    }
  }

  private onProposal(p: PendingView): void {
    if (this.page.kind === "listening" || this.page.kind === "thinking") return;
    this.go({ kind: "confirm", p });
  }

  // ------------------------------------------------------------ input

  swipe(dir: 1 | -1): void {
    if (this.page.kind !== "home") return;
    const n = this.state?.account?.positions.length ?? 0;
    if (!n) return;
    this.selected = (this.selected + dir + n) % n;
    this.paint();
  }

  async tap(): Promise<void> {
    if (this.busy) return;
    const p = this.page;
    if (p.kind === "confirm") return this.send(p.p);
    if (p.kind === "result" || p.kind === "notice") return this.go({ kind: "home" });
    if (p.kind === "home") {
      const coin = this.selectedCoin;
      if (!coin) return this.refresh();
      // Smart default: one tap proposes closing half the selected position.
      await this.run(() => api.intent(`close half ${coin}`, coin, "tap"), null);
    }
  }

  async doubleTap(): Promise<void> {
    const p = this.page;
    if (p.kind === "confirm") {
      await api.cancel(p.p.id).catch(() => undefined);
      return this.go({ kind: "result", ok: false, title: "Cancelled", lines: ["Nothing was sent"], at: Date.now() });
    }
    if (p.kind === "home") return this.exit();
    this.go({ kind: "home" });
  }

  async pressStart(): Promise<void> {
    if (this.busy || this.page.kind === "listening") return;
    this.pcm = [];
    const ok = await this.mic(true);
    if (!ok) {
      return this.go({ kind: "result", ok: false, title: "Mic unavailable", lines: ["No mic input here. Use Hold to speak on the phone, or type"], at: Date.now() });
    }
    this.resumeAfterVoice = this.page.kind === "confirm" ? this.page.p : null;
    this.go({ kind: "listening", since: Date.now() });
  }

  /** Voice from the phone's own microphone: same lens pages and server path as the glasses mic. */
  phoneListenStart(): void {
    if (this.busy || this.page.kind === "listening") return;
    this.resumeAfterVoice = this.page.kind === "confirm" ? this.page.p : null;
    this.go({ kind: "listening", since: Date.now() });
  }

  async phoneListenEnd(pcm: Uint8Array | null, error: string | null): Promise<void> {
    if (this.page.kind !== "listening") return;
    if (!pcm) {
      this.resumeAfterVoice = null;
      return this.go({ kind: "result", ok: false, title: "Mic unavailable", lines: [error ?? "No audio", "Type the command instead"], at: Date.now() });
    }
    await this.run(() => api.voice(pcm, this.selectedCoin), null);
  }

  audio(chunk: Uint8Array): void {
    if (this.page.kind === "listening") this.pcm.push(chunk);
  }

  async pressEnd(): Promise<void> {
    if (this.page.kind !== "listening") return;
    await this.mic(false);
    const total = this.pcm.reduce((n, c) => n + c.byteLength, 0);
    const buf = new Uint8Array(total);
    let o = 0;
    for (const c of this.pcm) {
      buf.set(c, o);
      o += c.byteLength;
    }
    this.pcm = [];
    await this.run(() => api.voice(buf, this.selectedCoin), null);
  }

  /** Typed command from the phone: same path as voice. */
  async typed(text: string): Promise<void> {
    this.resumeAfterVoice = this.page.kind === "confirm" ? this.page.p : null;
    await this.run(() => api.intent(text, this.selectedCoin), text);
  }

  async pasteSignal(text: string): Promise<string | null> {
    const r = await api.signal(text).catch((err: Error) => ({ ok: false, reason: err.message }));
    if (!r.ok) return r.reason ?? "Not a trade call";
    return null;
  }

  private async run(fn: () => Promise<IntentReply>, heard: string | null): Promise<void> {
    this.busy = true;
    const pending = this.resumeAfterVoice;
    this.go({ kind: "thinking", heard });
    try {
      const r = await fn();
      const action = r.intent?.action;
      if (action === "confirm" && pending) return void (await this.send(pending));
      if (action === "cancel" && pending) {
        await api.cancel(pending.id).catch(() => undefined);
        return this.go({ kind: "result", ok: false, title: "Cancelled", lines: [r.heard ? `heard "${r.heard}"` : "", "Nothing was sent"], at: Date.now() });
      }
      if (action === "confirm" || action === "cancel" || action === "refresh") return this.go({ kind: "home" });
      if (r.proposal) return this.go({ kind: "confirm", p: r.proposal });
      this.go({
        kind: "result",
        ok: false,
        title: r.reason?.startsWith("Setup required") ? "Setup required" : "Not sent",
        lines: [r.reason ?? "Didn't catch that", r.heard ? `heard "${r.heard}"` : ""].filter(Boolean),
        at: Date.now(),
      });
    } catch (err) {
      this.go({ kind: "result", ok: false, title: "Error", lines: [(err as Error).message], at: Date.now() });
    } finally {
      this.busy = false;
      this.resumeAfterVoice = null;
    }
  }

  private async send(p: PendingView): Promise<void> {
    this.busy = true;
    this.page = { kind: "thinking", heard: null, sending: true };
    this.lens.render(thinkingLayout(null, true));
    try {
      const r: ConfirmReply = await api.confirm(p.id);
      if (r.ok && r.fill) {
        const f = r.fill;
        const verb = r.plan?.isBuy ? "bought" : "sold";
        const lines = [
          f.status === "filled" ? `${verb} ${f.totalSz} ${r.plan?.coin} @ ${fmtPx(Number(f.avgPx))}` : `resting, oid ${f.oid}`,
          `oid ${f.oid}${f.triggerOids.length ? ` · SL/TP ${f.triggerOids.join(", ")}` : ""}`,
          r.signalToFillMs !== undefined ? `signal to fill ${(r.signalToFillMs / 1000).toFixed(1)} s` : "",
        ].filter(Boolean);
        this.go({ kind: "result", ok: true, title: f.status === "filled" ? "Filled" : "Placed", lines, at: Date.now() });
      } else {
        this.go({ kind: "result", ok: false, title: "Rejected by Hyperliquid", lines: [r.reason ?? "Unknown error", "nothing was filled"], at: Date.now() });
      }
    } catch (err) {
      this.go({ kind: "result", ok: false, title: "Error", lines: [(err as Error).message], at: Date.now() });
    } finally {
      this.busy = false;
    }
  }
}
