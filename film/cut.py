#!/usr/bin/env python3
"""Cuts the Helios film from the beats that scripts/record-beats.mjs captured, then renders it with HyperFrames.

  python3 film/cut.py            # writes film/out/hf (HyperFrames project) and film/out/helios-film.mp4

The cut follows what really happened (film/beats/beats.json):
  - the order beat FILLED  -> the "filled" voice line; REJECTED -> the "no funds yet" line
  - a close beat exists    -> the close scene is added
  - the signal came from Telegram -> the real-Telegram line; pasted -> the pasted line and a caption saying so
Video frames are never edited: each scene is a trim of a capture, held on its last frame where the voice needs time.
"""
import html, json, shutil, subprocess, sys, wave
from pathlib import Path

FILM = Path(__file__).resolve().parent
BEATS = FILM / "beats"
VO = FILM / "vo"
OUT = FILM / "out" / "hf"
ASSETS = OUT / "assets"

beats = {b["name"]: b for b in json.loads((BEATS / "beats.json").read_text())}
for need in ("read", "order", "signal", "refuse"):
    if need not in beats:
        sys.exit(f"film/beats has no '{need}' beat: run node scripts/record-beats.mjs first")

def outcome(b):
    o = (b.get("result") or {}).get("outcome")
    return o if isinstance(o, dict) else {}

def secs(p):
    p = Path(p)
    if p.suffix == ".wav":
        with wave.open(str(p)) as w:
            return w.getnframes() / w.getframerate()
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)]).decode())

filled = outcome(beats["order"]).get("kind") == "filled"
close = beats.get("close") if beats.get("close") and outcome(beats["close"]).get("kind") == "filled" else None
telegram = (beats["signal"].get("result") or {}).get("via") == "telegram"
sig_out = outcome(beats["signal"])
bad_stop = ((beats["refuse"].get("result") or {}).get("badStop") or {}).get("reason")

if OUT.exists():
    shutil.rmtree(OUT)
ASSETS.mkdir(parents=True)

def clip(beat, kind, a, b, hold, name):
    """Trim beats/<beat>/<kind>.mp4 to [a, b) and hold its last frame for `hold` more seconds."""
    src = BEATS / beat / f"{kind}.mp4"
    a = max(0.0, a)
    b = min(b, secs(src))
    dst = ASSETS / f"{name}-{kind}.mp4"
    vf = f"tpad=stop_mode=clone:stop_duration={max(0.0, hold):.3f},fps=30,format=yuv420p"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", str(src), "-vf", vf, "-an", "-c:v", "libx264", "-crf", "16", str(dst)], check=True)
    return dst.name, (b - a) + max(0.0, hold)

def vo(name):
    src = VO / f"{name}.wav"
    shutil.copy(src, ASSETS / src.name)
    return src.name, secs(src)

LINES = json.loads((VO / "lines.json").read_text())

scenes = []  # each: dict(dur, lens, phone, audio=[(file, at, vol)], subs=[(text, at, dur)], tag)

def scene(name, dur, lens, phone=None, audio=(), subs=(), tag=None, note=None):
    scenes.append(dict(name=name, dur=dur, lens=lens, phone=phone or lens, audio=list(audio), subs=list(subs), tag=tag, note=note))

def said(name, at):
    f, d = vo(name)
    return (f, at, 1.0), (LINES[name], at, d), d

# 1. Read: the live account, product first.
r = beats["read"]
L = secs(BEATS / "read" / "lens.mp4")
a, s, d = said("n1", 0.8)
scene("read", L, ("read", 0, L, 0), audio=[a], subs=[s], tag="Live · Hyperliquid testnet · a public account in watch mode")

# 2. The problem, over the same live account.
a, s, d = said("n2", 0.5)
scene("why", d + 1.2, ("read", L - 6, L, d + 1.2 - 6), audio=[a], subs=[s])

def order_scenes(beat, cmd, line_ok, label):
    m = beats[beat]["marks"]
    v, c = m.get("voice", m.get("typed", 2.5)), m.get("click", 8.0)
    end = secs(BEATS / beat / "lens.mp4")
    cmd_f, cmd_d = vo(cmd)
    start = max(0.0, v - cmd_d - 0.4)
    out = []
    if beat == "order":
        a3, s3, d3 = said("n3a", 0.3)
        a4, s4, d4 = said("n3b", 1.6 + (v - start) + 0.5)
        lead = 1.6
        dur = max(s4[1] + d4 + 0.4, lead + (c - start))
        out.append(("confirm", dur, (beat, start, c - 0.15, dur - lead - (c - 0.15 - start)), [a3, (cmd_f, lead + (v - start) - cmd_d, 1.0), a4], [s3, (f'"{LINES[cmd]}"', lead + (v - start) - cmd_d, cmd_d), s4], lead))
    else:
        a4, s4, d4 = said("n4c", (v - start) + 2.5)
        dur = max(s4[1] + d4 + 0.6, c - start)
        out.append(("close", dur, (beat, start, c - 0.15, dur - (c - 0.15 - start)), [(cmd_f, (v - start) - cmd_d, 1.0), a4], [(f'"{LINES[cmd]}"', (v - start) - cmd_d, cmd_d), s4], 0))
    return out, c, end

conf, c, end = order_scenes("order", "c1", None, None)
name, dur, lens, audio, subs, lead = conf[0]
scenes.append(dict(name=name, dur=dur, lens=lens, phone=lens, audio=audio, subs=subs, tag="Spoken command (recorded) sent to Helios's speech endpoint · whisper.cpp on the server", note=None, lead=lead))

# 4. The exchange's answer, as it happened.
a, s, d = said("n4f" if filled else "n4", 0.9)
tail = end - (c - 0.15)
scene("result", d + 1.6, ("order", c - 0.15, end, d + 1.6 - tail), audio=[a], subs=[s],
      tag=("Filled on Hyperliquid testnet · " + outcome(beats["order"]).get("text", "")) if filled else "Hyperliquid testnet's real reply: the account has no funds · nothing was filled")

if close:
    cs, c2, end2 = order_scenes("close", "c2", None, None)
    name, dur, lens, audio, subs, _ = cs[0]
    scenes.append(dict(name=name, dur=dur, lens=lens, phone=lens, audio=audio, subs=subs, tag="Reduce-only close", note=None))
    scene("close-result", 3.5, ("close", c2 - 0.15, end2, 3.5 - (end2 - c2 + 0.15)), tag="Filled on Hyperliquid testnet · " + outcome(close).get("text", ""))

# 5. A Telegram trade call.
m = beats["signal"]["marks"]
sg, sc = m.get("signal", 0.0), m.get("click", 5.5)
send = secs(BEATS / "signal" / "lens.mp4")
a, s, d = said("n5t" if telegram else "n5", 0.4)
st = max(0.0, sg - 0.6)
dur = d + 1.0
scene("signal", dur, ("signal", st, sc - 0.15, dur - (sc - 0.15 - st)), audio=[a], subs=[s],
      tag="Real Telegram message to the Helios bot" if telegram else "Pasted test post · the Telegram bot token isn't set yet, so this is not from Telegram")
scene("signal-result", 4.6, ("signal", sc - 0.15, send, 4.6 - (send - sc + 0.15)),
      tag=(("Filled on Hyperliquid testnet · " + sig_out.get("text", "")) if sig_out.get("kind") == "filled" else "Same unfunded test account: rejected by Hyperliquid, nothing filled") if sig_out else None)

# 6. Refusals and cancel.
m = beats["refuse"]["marks"]
rend = secs(BEATS / "refuse" / "lens.mp4")
rs = max(0.0, m.get("badStop", 2.0) - 0.3)
a, s, d = said("n6", 0.4)
scene("safety", max(d + 1.0, rend - rs), ("refuse", rs, rend, max(0.0, d + 1.0 - (rend - rs))), audio=[a], subs=[s],
      tag=f'Server reply to "BTC long @ 65000 SL 66000": {bad_stop}' if bad_stop else None)

# 7. Close.
a, s, d = said("n7", 0.4)
scene("end", d + 3.6, ("refuse", rend - 1, rend, d + 2.6), audio=[a], subs=[s])

total = sum(x["dur"] for x in scenes)
subprocess.run([sys.executable, str(FILM / "music.py"), f"{total:.2f}", str(ASSETS / "music.wav")], check=True, capture_output=True)

# ---- HyperFrames composition ----
els, subs_html, tags = [], [], []
t = 0.0
for i, sc in enumerate(scenes):
    lf, ld = clip(sc["lens"][0], "lens", sc["lens"][1], sc["lens"][2], sc["lens"][3], f"s{i}")
    pf, pd = clip(sc["phone"][0], "phone", sc["phone"][1], sc["phone"][2], sc["phone"][3], f"s{i}")
    lead = sc.get("lead", 0)
    if lead:
        # the lens holds its first frame while the line before the command plays
        held = ASSETS / f"s{i}-lead.png"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(ASSETS / lf), "-frames:v", "1", str(held)], check=True)
        els.append(f'<img id="s{i}-lead" class="clip lens-media" src="assets/{held.name}" data-start="{t:.3f}" data-duration="{lead:.3f}" data-track-index="1">')
        els.append(f'<img id="s{i}-pleadimg" class="clip phone-media" src="assets/{held.name.replace("lead", "plead")}" data-start="{t:.3f}" data-duration="{lead:.3f}" data-track-index="2">')
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(ASSETS / pf), "-frames:v", "1", str(ASSETS / held.name.replace("lead", "plead"))], check=True)
    vd = sc["dur"] - lead
    els.append(f'<video id="s{i}-lens" class="clip lens-media" src="assets/{lf}" muted playsinline data-start="{t + lead:.3f}" data-duration="{vd:.3f}" data-track-index="1"></video>')
    els.append(f'<video id="s{i}-phone" class="clip phone-media" src="assets/{pf}" muted playsinline data-start="{t + lead:.3f}" data-duration="{vd:.3f}" data-track-index="2"></video>')
    for j, (f, at, vol) in enumerate(sc["audio"]):
        els.append(f'<audio id="s{i}-a{j}" class="clip" src="assets/{f}" data-start="{t + at:.3f}" data-duration="{secs(ASSETS / f):.3f}" data-volume="{vol}" data-track-index="{5 + j}"></audio>')
    for j, (text, at, d) in enumerate(sc["subs"]):
        # split a line into sentences, timed by length
        parts = [p.strip() + "." for p in text.replace("?", ".").split(".") if p.strip()] if not text.startswith('"') else [text]
        merged = []
        for p in parts:  # a short sentence rides with the one before it, so nothing flashes by
            if merged and len(p) < 28 and len(merged[-1]) + len(p) < 95:
                merged[-1] += " " + p
            else:
                merged.append(p)
        parts = merged
        n = sum(max(len(p), 40) for p in parts)
        u = at
        for k, p in enumerate(parts):
            pd_ = d * max(len(p), 40) / n
            subs_html.append(f'<div id="s{i}-sub{j}-{k}" class="clip sub" data-start="{t + u:.3f}" data-duration="{pd_:.3f}" data-track-index="3"><span>{html.escape(p)}</span></div>')
            u += pd_
    if sc.get("tag"):
        tags.append(f'<div id="s{i}-tag" class="clip tag" data-start="{t:.3f}" data-duration="{sc["dur"]:.3f}" data-track-index="4">{html.escape(sc["tag"])}</div>')
    t += sc["dur"]

end_at = t - 3.4
doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=1920, height=1080" />
<script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
<style>
:root {{ --ground: #040705; --ink: #eef5ee; --dim: #7f9a84; --lens: #00ff3c; --line: #173a1f; }}
* {{ margin: 0; padding: 0; box-sizing: border-box; }}
html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: var(--ground); }}
#root {{ position: relative; width: 1920px; height: 1080px; font-family: Outfit, sans-serif; color: var(--ink);
  background: radial-gradient(1200px 700px at 38% 42%, #0b1a0f 0%, var(--ground) 70%); }}
#brand {{ position: absolute; left: 112px; top: 74px; font-size: 30px; font-weight: 600; letter-spacing: -0.01em; display: flex; gap: 14px; align-items: center; }}
#brand i {{ width: 22px; height: 22px; border-radius: 50%; background: var(--lens); box-shadow: 0 0 18px #00ff3c88; display: block; }}
#net {{ position: absolute; right: 112px; top: 78px; font: 500 24px 'IBM Plex Mono', monospace; color: var(--dim); }}
#lensframe {{ position: absolute; left: 112px; top: 150px; width: 1176px; height: 600px; border: 2px solid var(--line); border-radius: 22px; background: #000; overflow: hidden; }}
.lens-media {{ position: absolute; left: 124px; top: 162px; width: 1152px; height: 576px; object-fit: contain; }}
#lenslabel {{ position: absolute; left: 112px; top: 764px; font: 400 24px 'IBM Plex Mono', monospace; color: var(--dim); }}
#phoneframe {{ position: absolute; left: 1336px; top: 132px; width: 472px; height: 652px; border: 2px solid #26302a; border-radius: 30px; background: #0b0d0c; overflow: hidden; }}
.phone-media {{ position: absolute; left: 1344px; top: 140px; width: 456px; height: 584px; object-fit: cover; object-position: top; border-radius: 22px; }}
#phonelabel {{ position: absolute; left: 1336px; top: 798px; width: 472px; text-align: center; font: 400 24px 'IBM Plex Mono', monospace; color: var(--dim); }}
.tag {{ position: absolute; left: 112px; top: 806px; width: 1180px; line-height: 1.3; font: 500 26px 'IBM Plex Mono', monospace; color: #b9f5c4; }}
.sub {{ position: absolute; left: 192px; right: 192px; top: 888px; text-align: center; font-size: 36px; font-weight: 500; line-height: 1.3; }}
.sub span {{ background: rgba(0,0,0,0.55); padding: 4px 14px; border-radius: 8px; box-decoration-break: clone; -webkit-box-decoration-break: clone; }}
#endcard {{ position: absolute; inset: 0; background: var(--ground); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 22px; }}
#endcard h1 {{ font-size: 120px; font-weight: 700; letter-spacing: -0.03em; display: flex; align-items: center; gap: 30px; }}
#endcard h1 i {{ width: 64px; height: 64px; border-radius: 50%; background: var(--lens); box-shadow: 0 0 60px #00ff3c99; display: block; }}
#endcard p {{ font-size: 36px; color: var(--dim); }}
#endcard code {{ font: 500 30px 'IBM Plex Mono', monospace; color: var(--ink); }}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="{t:.3f}" data-width="1920" data-height="1080">
  <div id="brand"><i></i>Helios</div>
  <div id="net">Hyperliquid testnet · Even Hub simulator</div>
  <div id="lensframe"></div>
  <div id="lenslabel">G2 lens · 576 × 288 · captured from the official Even Hub simulator</div>
  <div id="phoneframe"></div>
  <div id="phonelabel">phone companion · same session</div>
  {chr(10).join("  " + e for e in els)}
  <audio id="music" class="clip" src="assets/music.wav" data-start="0" data-duration="{t:.3f}" data-volume="0.32" data-track-index="9"></audio>
  {chr(10).join("  " + e for e in tags)}
  {chr(10).join("  " + e for e in subs_html)}
  <div id="endcard" class="clip" data-start="{end_at:.3f}" data-duration="{t - end_at:.3f}" data-track-index="8">
    <h1 id="endtitle"><i></i>Helios</h1>
    <p id="endline">Read it at a glance. Act in a word.</p>
    <code id="endrepo">github.com/nickthelegend/helios</code>
    <p id="endhonest" style="font-size:24px">Hyperliquid testnet · Even Hub simulator · open source, MIT</p>
  </div>
</div>
<script>
const tl = gsap.timeline({{ paused: true }});
tl.fromTo("#endtitle", {{ opacity: 0, y: 18 }}, {{ opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }}, {end_at + 0.05:.3f});
tl.fromTo(["#endline", "#endrepo", "#endhonest"], {{ opacity: 0 }}, {{ opacity: 1, duration: 0.5, stagger: 0.15 }}, {end_at + 0.4:.3f});
window.__timelines["main"] = tl;
tl.seek(0);
</script>
</body>
</html>
"""
(OUT / "index.html").write_text(doc)
(OUT / "hyperframes.json").write_text(json.dumps({"paths": {"assets": "assets"}, "media": {"autoProxy": True}, "authoringSkill": "hyperframes"}, indent=2))
plan = {"seconds": round(t, 2), "filled": filled, "close": bool(close), "telegram": telegram, "scenes": [{"name": s["name"], "seconds": round(s["dur"], 2), "tag": s["tag"]} for s in scenes]}
(FILM / "out" / "plan.json").write_text(json.dumps(plan, indent=2))
print(json.dumps(plan, indent=2))
