#!/usr/bin/env node
// Records the film's live beats from the real app: the Helios server, the official Even Hub simulator and
// Hyperliquid testnet. Nothing is staged: every frame is a capture of the lens (/api/screenshot/glasses) or of the
// phone page (/api/screenshot/webview), and beats.json records exactly what the exchange and Telegram answered.
//
//   node scripts/record-beats.mjs                 # every beat the current setup allows
//   node scripts/record-beats.mjs --only read,signal
//
// Beats:
//   read      watch mode on a public testnet account with open positions (no key used)
//   order     "long 20 dollars of ETH" (spoken if film/voice/long-eth.pcm exists) -> confirm -> tap -> FILLED or REJECTED
//   close     funded only: "close half the long" -> confirm -> tap -> FILLED
//   signal    Telegram: with TELEGRAM_BOT_TOKEN it waits for a real message to your bot; without, a pasted test post
//   refuse    a call with its stop on the wrong side is refused; a proposal is cancelled by a double tap
//
// Output: film/beats/<beat>/{lens.mp4, phone.mp4, lens-*.png, phone-*.png}, film/beats/beats.json (gitignored).
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "film", "beats");
const PORT = 8787;
const SIM = 9898;
const BASE = `http://127.0.0.1:${PORT}`;
const AUTO = `http://127.0.0.1:${SIM}`;
// A public Hyperliquid testnet account with SOL, BTC and ETH open (found from testnet trades, Nov 29 2026).
const WATCH = process.env.FILM_WATCH_ADDRESS ?? "0x4547b9e33f07965711f67d0be2423939a4e33af5";

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : null;
};
const only = arg("--only")?.split(",") ?? null;
const want = (b) => !only || only.includes(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const children = new Set();
function start(cmd, args, env = {}) {
  const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  p.stdout.on("data", (d) => process.env.FILM_VERBOSE && process.stdout.write(d));
  p.stderr.on("data", (d) => process.env.FILM_VERBOSE && process.stderr.write(d));
  children.add(p);
  p.on("exit", () => children.delete(p));
  return p;
}
async function stop(p) {
  if (!p || p.exitCode !== null) return;
  // Kill the whole process group: npx starts the simulator binary as a child.
  const kill = (sig) => {
    try {
      process.kill(-p.pid, sig);
    } catch {}
  };
  kill("SIGTERM");
  for (let i = 0; i < 30 && p.exitCode === null; i++) await sleep(100);
  kill("SIGKILL");
}
async function stopAll() {
  for (const p of [...children]) await stop(p);
}
process.on("SIGINT", async () => {
  await stopAll();
  process.exit(130);
});

async function waitFor(url, ms = 30_000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(300);
  }
  throw new Error(`${url} did not answer in ${ms / 1000} s`);
}
const api = async (path, body) => {
  const r = await fetch(BASE + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const input = (action) => fetch(`${AUTO}/api/input`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });

// Grabs lens frames (~6 fps) and phone frames (~1 fps) until stopped; writes an ffconcat with real durations.
function recorder(dir) {
  let on = true;
  const lens = [];
  const phone = [];
  const loop = async (kind, list, every) => {
    while (on) {
      const t = Date.now();
      try {
        const r = await fetch(`${AUTO}/api/screenshot/${kind === "lens" ? "glasses" : "webview"}`);
        if (r.ok) {
          const f = `${kind}-${String(list.length).padStart(4, "0")}.png`;
          await writeFile(join(dir, f), Buffer.from(await r.arrayBuffer()));
          list.push({ f, t });
        }
      } catch {}
      await sleep(Math.max(0, every - (Date.now() - t)));
    }
  };
  const runs = [loop("lens", lens, 160), loop("phone", phone, 1000)];
  return async () => {
    on = false;
    await Promise.all(runs);
    for (const [name, list] of [["lens", lens], ["phone", phone]]) {
      if (list.length < 2) continue;
      const lines = ["ffconcat version 1.0"];
      list.forEach((x, i) => {
        lines.push(`file ${x.f}`);
        lines.push(`duration ${(((list[i + 1]?.t ?? x.t + 200) - x.t) / 1000).toFixed(3)}`);
      });
      lines.push(`file ${list.at(-1).f}`);
      await writeFile(join(dir, `${name}.ffconcat`), lines.join("\n") + "\n");
      await encode(name, dir);
    }
    return { lensFrames: lens.length, phoneFrames: phone.length };
  };
}
// The lens PNGs are RGBA (lit pixels opaque, the rest transparent): put them on black, as the G2 shows them.
export function encode(name, dir) {
  const vf = name === "lens" ? "[1:v][0:v]overlay=shortest=1,fps=30,format=yuv420p" : "[0:v]fps=30,format=yuv420p";
  const inputs = name === "lens" ? ["-f", "concat", "-i", `${name}.ffconcat`, "-f", "lavfi", "-i", "color=black:s=576x288:r=30"] : ["-f", "concat", "-i", `${name}.ffconcat`];
  return run("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", vf, "-c:v", "libx264", "-crf", "16", `${name}.mp4`], dir);
}
function run(cmd, args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { cwd, stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`${cmd} exited ${c}`))));
  });
}

async function session(env, fn) {
  const server = start("node", ["packages/server/src/main.ts"], { PORT: String(PORT), ...env });
  await waitFor(`${BASE}/api/health`);
  const sim = start("npx", ["evenhub-simulator", `http://localhost:${PORT}`, "--automation-port", String(SIM)]);
  await waitFor(`${AUTO}/api/ping`, 60_000);
  await sleep(6000); // first frames trail the lens right after launch
  try {
    return await fn();
  } finally {
    await stop(sim);
    await stop(server);
  }
}

// Seconds since the current beat started, for the cut: when a command was spoken, when the lens was tapped.
let beatT0 = 0;
let marks = {};
const mark = (k) => (marks[k] = +((Date.now() - beatT0) / 1000).toFixed(2));
const tap = async (action) => {
  mark(action);
  await input(action);
};

async function beat(name, fn) {
  const dir = join(OUT, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  log(`beat ${name}`);
  const done = recorder(dir);
  beatT0 = Date.now();
  marks = {};
  let result;
  try {
    result = await fn();
  } catch (e) {
    result = { error: e.message };
  }
  await sleep(2500);
  const frames = await done();
  log(`  ${JSON.stringify(result).slice(0, 300)}`);
  return { name, at: new Date().toISOString(), ...frames, marks, result };
}

async function voiceOrType(file, text) {
  const pcm = join(ROOT, "film", "voice", file);
  mark(existsSync(pcm) ? "voice" : "typed");
  if (existsSync(pcm)) return { via: "voice (recorded command sent to /api/voice)", ...(await fetch(`${BASE}/api/voice`, { method: "POST", body: await readFile(pcm) }).then((r) => r.json())) };
  return { via: "typed on the phone page", ...(await api("/api/intent", { text })) };
}
async function waitResult(ms = 20_000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const s = await api("/api/state");
    const a = s.activity?.[0];
    if (a && /^(filled|rejected|error)$/.test(a.kind) && a.at > t - 1000) return a;
    await sleep(500);
  }
  return (await api("/api/state")).activity?.slice(0, 3);
}

const results = [];
await mkdir(OUT, { recursive: true });
try {
  if (want("read")) {
    // Watch mode: no key, a public account. Read only.
    results.push(
      await session({ HL_PRIVATE_KEY: "", HL_ACCOUNT_ADDRESS: "", HL_WATCH_ADDRESS: WATCH }, () =>
        beat("read", async () => {
          await sleep(5000);
          for (const a of ["down", "down", "up"]) {
            await input(a);
            await sleep(2200);
          }
          const s = await api("/api/state");
          return { mode: s.mode, address: s.address, positions: s.account?.positions?.map((p) => `${p.coin} ${p.side ?? ""} ${p.size ?? p.szi ?? ""}`.trim()) };
        }),
      ),
    );
  }
  if (["order", "close", "signal", "refuse"].some(want)) {
    results.push(
      ...(await session({}, async () => {
        const out = [];
        const s0 = await api("/api/state");
        const funded = !s0.unfunded && s0.mode === "trade";
        log(`trade mode, ${funded ? "FUNDED" : "unfunded"} account ${s0.address}; telegram ${s0.telegram?.state}`);
        if (want("order"))
          out.push(
            await beat("order", async () => {
              await sleep(2500);
              const p = await voiceOrType("long-eth.pcm", "long 30 dollars of ETH");
              await sleep(4500);
              await tap("click");
              return { funded, proposal: p, outcome: await waitResult() };
            }),
          );
        if (want("close") && funded)
          out.push(
            await beat("close", async () => {
              await sleep(3000);
              const p = await voiceOrType("close-half.pcm", "close half the long");
              await sleep(4500);
              await tap("click");
              return { proposal: p, outcome: await waitResult() };
            }),
          );
        if (want("signal"))
          out.push(
            await beat("signal", async () => {
              let tg = s0.telegram?.state;
              for (let i = 0; i < 20 && tg === "connecting"; i++) {
                await sleep(500);
                tg = (await api("/api/state")).telegram?.state;
              }
              if (tg === "live") {
                // A stop 4 % under the live BTC testnet mark, so the call is valid for a long.
                const mids = await (await fetch("https://api.hyperliquid-testnet.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "allMids" }) })).json();
                const sl = Math.round((Number(mids.BTC) * 0.96) / 100) * 100;
                log(`  >>> Send this to your Helios bot in Telegram now:  BTC long 0.001 SL ${sl}   (waiting up to 3 min)`);
                const t = Date.now();
                let p = null;
                while (Date.now() - t < 180_000 && !p) {
                  const s = await api("/api/state");
                  if (s.pending?.source === "telegram") {
                    p = s.pending;
                    mark("signal");
                  }
                  else await sleep(500);
                }
                if (!p) return { telegram: "no message arrived in 3 min" };
                await sleep(5000);
                await tap("click");
                return { via: "telegram", proposal: p, outcome: await waitResult() };
              }
              mark("signal");
              const p = await api("/api/signal", { text: "ETH long $25 SL 1600 TP 1800" });
              await sleep(5500);
              await tap("click");
              return { via: "pasted test post (no TELEGRAM_BOT_TOKEN)", proposal: p, outcome: await waitResult() };
            }),
          );
        if (want("refuse"))
          out.push(
            await beat("refuse", async () => {
              await sleep(2000);
              mark("badStop");
              const bad = await api("/api/signal", { text: "BTC long @ 65000 SL 66000" });
              await sleep(3500);
              const p = await api("/api/intent", { text: "long 20 dollars of SOL" });
              await sleep(4000);
              await tap("double_click");
              await sleep(2000);
              return { badStop: bad, cancelled: p?.proposal?.id ?? p?.id ?? null };
            }),
          );
        return out;
      })),
    );
  }
} finally {
  await stopAll();
  await writeFile(join(OUT, "beats.json"), JSON.stringify(results, null, 2));
  log(`wrote ${join(OUT, "beats.json")}`);
}
