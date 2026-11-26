import { fmtSignedUsd, fmtUsd, SCREEN_H, SCREEN_W, type Layout } from "@helios/core";
import type { Controller } from "./controller.ts";
import { drawBanner, type Lens } from "./lens.ts";
import { PhoneMic } from "./phonemic.ts";

/**
 * The phone side of Helios: a live mirror of the lens, the controls a judge
 * needs without glasses, the Telegram status, and a plain activity log.
 */

const SUN = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="6.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2.4" stroke-linecap="round">${Array.from(
  { length: 8 },
  (_, i) => {
    const a = (i * Math.PI) / 4;
    const x1 = 16 + Math.cos(a) * 10.5, y1 = 16 + Math.sin(a) * 10.5;
    const x2 = 16 + Math.cos(a) * 14, y2 = 16 + Math.sin(a) * 14;
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  },
).join("")}</g></svg>`;

const EXAMPLES = ["BTC long 0.001 SL 85000", "ETH short $25 sl 4200 tp 2900", "Buy SOL $20, stop 110"];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function mountCompanion(root: HTMLElement, ctl: Controller, lens: Lens) {
  root.innerHTML = `
  <header class="bar">
    <div class="brand"><span class="mark">${SUN}</span><span>Helios</span></div>
    <div class="pills"><span class="pill" id="glasses">no glasses</span><span class="pill on">testnet</span></div>
  </header>
  <div class="offline" id="offline" role="alert" hidden></div>
  <main>
    <section class="lens-card">
      <div class="lens-frame"><div class="lens" id="lens" role="img" aria-label="Glasses display preview"></div></div>
      <div class="lens-meta"><span>Lens · 576 × 288 · what your G2 shows</span><span id="page"></span></div>
      <div class="ring" aria-label="Glasses touch controls">
        <button data-k="up" aria-label="Swipe up">▲</button>
        <button data-k="down" aria-label="Swipe down">▼</button>
        <button data-k="tap" class="primary">Tap</button>
        <button data-k="double">2× tap</button>
      </div>
    </section>

    <section class="card">
      <h2>Say it</h2>
      <p class="hint">Hold the temple and speak. No glasses mic? Hold the button below, or type.</p>
      <button type="button" id="talk" class="talk" aria-describedby="talk-err">Hold to speak</button>
      <p id="talk-err" class="err talk-err" role="status"></p>
      <form id="cmd" class="row">
        <input id="cmd-text" autocomplete="off" placeholder="close half the long" aria-label="Command" />
        <button type="submit" class="primary">Send</button>
      </form>
      <div class="chips" id="cmd-chips">
        ${["close half the long", "long 20 dollars of ETH", "yes", "no"].map((c) => `<button type="button" data-c="${c}">${c}</button>`).join("")}
      </div>
    </section>

    <section class="card">
      <h2>Telegram signals</h2>
      <div id="tg" class="status"></div>
      <form id="sig" class="stack">
        <label for="sig-text" class="hint">Test a channel post (sent from this phone, not from Telegram)</label>
        <textarea id="sig-text" rows="2" placeholder="BTC long 0.001 SL 85000"></textarea>
        <div class="chips">${EXAMPLES.map((e) => `<button type="button" data-s="${esc(e)}">${esc(e)}</button>`).join("")}</div>
        <div class="row end"><span id="sig-err" class="err" role="status"></span><button type="submit" class="primary">Show on lens</button></div>
      </form>
    </section>

    <section class="card" id="acct"></section>
    <section class="card" id="setup" hidden></section>
    <section class="card">
      <h2>Activity</h2>
      <ol id="log" class="log"></ol>
    </section>
    <footer class="foot">Hyperliquid testnet only · no real money · keys stay on your Helios server</footer>
  </main>`;

  const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const lensEl = $("lens");

  root.querySelectorAll<HTMLButtonElement>(".ring button").forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.dataset.k;
      if (k === "up") ctl.swipe(-1);
      else if (k === "down") ctl.swipe(1);
      else if (k === "tap") void ctl.tap();
      else void ctl.doubleTap();
    }),
  );
  $<HTMLFormElement>("cmd").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("cmd-text");
    const t = input.value.trim();
    if (!t) return;
    input.value = "";
    void ctl.typed(t);
  });
  $("cmd-chips").addEventListener("click", (e) => {
    const c = (e.target as HTMLElement).dataset.c;
    if (c) void ctl.typed(c);
  });
  $<HTMLFormElement>("sig").addEventListener("click", (e) => {
    const s = (e.target as HTMLElement).dataset.s;
    if (s) $<HTMLTextAreaElement>("sig-text").value = s;
  });
  $<HTMLFormElement>("sig").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = $<HTMLTextAreaElement>("sig-text").value.trim();
    const err = $("sig-err");
    if (!t) return void (err.textContent = "Paste a post first");
    err.textContent = "";
    const why = await ctl.pasteSignal(t);
    if (why) err.textContent = why;
  });

  const talk = $<HTMLButtonElement>("talk");
  const talkErr = $("talk-err");
  const mic = new PhoneMic();
  let holding = false;
  const why = PhoneMic.unavailable();
  if (why) talkErr.textContent = why;
  const down = async (e: Event) => {
    e.preventDefault();
    if (holding) return;
    holding = true;
    talkErr.textContent = "";
    talk.classList.add("live");
    talk.textContent = "Listening… release to send";
    ctl.phoneListenStart();
    try {
      await mic.start();
    } catch (err) {
      holding = false;
      talk.classList.remove("live");
      talk.textContent = "Hold to speak";
      talkErr.textContent = (err as Error).message;
      await ctl.phoneListenEnd(null, (err as Error).message);
    }
  };
  const up = async () => {
    if (!holding) return;
    holding = false;
    talk.classList.remove("live");
    talk.textContent = "Hold to speak";
    const pcm = await mic.stop();
    await ctl.phoneListenEnd(pcm.byteLength > 3200 ? pcm : null, pcm.byteLength > 3200 ? null : "Too short: hold while you speak");
  };
  talk.addEventListener("pointerdown", (e) => void down(e));
  talk.addEventListener("pointerup", () => void up());
  talk.addEventListener("pointerleave", () => void up());
  talk.addEventListener("pointercancel", () => void up());
  talk.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---------------------------------------------------------------- lens mirror

  const fit = () => {
    const w = lensEl.parentElement!.clientWidth;
    lensEl.style.transform = `scale(${w / SCREEN_W})`;
    lensEl.parentElement!.style.height = `${(w / SCREEN_W) * SCREEN_H}px`;
  };
  new ResizeObserver(() => requestAnimationFrame(fit)).observe(lensEl.parentElement!);

  let token = 0;
  lens.onRender = (l: Layout) => {
    const my = ++token;
    $("page").textContent = l.page;
    const boxes = l.boxes
      .filter((b) => !b.capture)
      .map(
        (b) =>
          `<div class="tb b${b.color}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;padding:${b.pad}px;border-width:${b.border}px;border-radius:${b.radius}px">${esc(b.content)}</div>`,
      )
      .join("");
    const imgs = (l.images ?? []).map((im) => `<canvas class="im" data-id="${im.id}" width="${im.w}" height="${im.h}" style="left:${im.x}px;top:${im.y}px"></canvas>`).join("");
    lensEl.innerHTML = boxes + imgs;
    for (const im of l.images ?? []) {
      void drawBanner(im).then(async (png) => {
        if (my !== token) return;
        const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
        const c = lensEl.querySelector<HTMLCanvasElement>(`canvas[data-id="${im.id}"]`);
        c?.getContext("2d")?.drawImage(bmp, 0, 0);
      });
    }
  };

  // ---------------------------------------------------------------- side panels

  ctl.onChange = () => {
    const s = ctl.state;
    const tg = $("tg");
    const t = s?.telegram;
    const replies = s?.telegramReplies === "all" ? "replies in chats and channels" : s?.telegramReplies === "off" ? "replies off" : "replies in DMs and groups";
    if (!t) tg.innerHTML = "";
    else if (t.state === "live")
      tg.innerHTML = `<span class="dot live"></span><span>Listening as ${esc(t.bot)} · ${replies}${t.lastPostAt ? ` · last call ${new Date(t.lastPostAt).toLocaleTimeString()}` : ""}${
        s?.telegramReplyError ? `<br><span class="err">Last reply failed: ${esc(s.telegramReplyError)}</span>` : ""
      }</span>`;
    else if (t.state === "setup")
      tg.innerHTML = `<span class="dot"></span><span><span class="setup">${esc(t.message)}</span>
        <ol class="steps"><li>In Telegram, message @BotFather: <code>/newbot</code></li><li>Put the token in <code>TELEGRAM_BOT_TOKEN</code> and restart Helios</li><li>DM your bot: it replies with your chat id for <code>TELEGRAM_ALLOWED_CHATS</code></li></ol></span>`;
    else if (t.state === "error") tg.innerHTML = `<span class="dot err"></span><span class="err">${esc(t.message)}</span>`;
    else tg.innerHTML = `<span class="dot"></span>Connecting to Telegram…`;

    const a = s?.account;
    const short = (x: string | null) => (x ? `${x.slice(0, 6)}…${x.slice(-4)}` : "none");
    const upnl = a ? a.positions.reduce((n, p) => n + p.unrealizedPnl, 0) : 0;
    $("acct").innerHTML = !s
      ? `<h2>Account</h2><p class="hint">Reading Hyperliquid testnet…</p>`
      : `<h2>Account <span class="tag">${s.mode === "trade" ? "trading" : s.mode === "watch" ? "watch-only" : "setup"}</span></h2>
        <div class="stats">
          <div><span>Equity</span><b>${a ? fmtUsd(a.accountValue) : "–"}</b></div>
          <div><span>Unrealised</span><b>${a ? fmtSignedUsd(upnl) : "–"}</b></div>
          <div><span>Positions</span><b>${a ? a.positions.length : "–"}</b></div>
        </div>
        <p class="mono">${esc(short(s.address))}${s.explorer ? ` · <a href="${esc(s.explorer)}" target="_blank" rel="noreferrer">explorer</a>` : ""}</p>
        ${
          s.funding
            ? `<div class="fund"><b>Setup required: fund testnet account</b>
              <div class="addr"><code id="fund-addr">${esc(s.funding.address)}</code><button type="button" id="copy-addr">Copy</button></div>
              <p>Claim mock USDC at the <a href="${esc(s.funding.faucet)}" target="_blank" rel="noreferrer">testnet faucet</a> with this address, or send it some from a funded testnet account. The faucet only pays addresses that have deposited on Hyperliquid mainnet. Until then orders are signed, sent and rejected.</p></div>`
            : ""
        }
        ${s.signing ? `<p class="mono">${s.signing.checked} signature${s.signing.checked === 1 ? "" : "s"} recovered locally before sending${s.signing.lastRecovered ? ` · last ${esc(short(s.signing.lastRecovered))}` : ""}</p>` : ""}`;
    const copy = root.querySelector<HTMLButtonElement>("#copy-addr");
    copy?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(s!.funding!.address);
        copy.textContent = "Copied";
      } catch {
        const r = document.createRange();
        r.selectNodeContents($("fund-addr"));
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(r);
        copy.textContent = "Selected";
      }
    });

    const off = $("offline");
    off.hidden = !ctl.offline;
    off.textContent = ctl.offline ? `Can't reach the Helios server (${ctl.offline}). Start it with pnpm start; retrying every 4 s.` : "";

    const setup = $("setup");
    const gaps = s?.setup ?? [];
    setup.hidden = gaps.length === 0;
    setup.innerHTML = `<h2>Setup required</h2><ul class="gaps">${gaps.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>`;

    const log = s?.activity ?? [];
    $("log").innerHTML = log.length
      ? log.map((e) => `<li><time>${new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span class="k k-${e.kind}">${esc(e.kind)}</span><span>${esc(e.text)}</span></li>`).join("")
      : `<li class="empty">Nothing yet. Say a command or post a signal.</li>`;
  };

  return {
    setGlasses(on: boolean) {
      const el = $("glasses");
      el.textContent = on ? "G2 connected" : "no glasses";
      el.classList.toggle("on", on);
    },
  };
}
