#!/usr/bin/env python3
"""Helios's own music bed: a slow sunrise arpeggio in D major, synthesized here (no samples, no licence questions).
   python3 film/music.py <seconds> <out.wav>"""
import math, struct, sys, wave

SR = 44100
dur = float(sys.argv[1]) if len(sys.argv) > 1 else 110
out = sys.argv[2] if len(sys.argv) > 2 else "music.wav"
BPM = 76
beat = 60 / BPM
# D - A - Bm - G, one bar (4 beats) each
CHORDS = [[62, 66, 69], [57, 61, 64], [59, 62, 66], [55, 59, 62]]
hz = lambda m: 440 * 2 ** ((m - 69) / 12)

n = int(dur * SR)
L = [0.0] * n
R = [0.0] * n

def add(start, length, f, amp, attack, pan, bright):
    s0 = int(start * SR)
    ln = int(length * SR)
    for i in range(ln):
        j = s0 + i
        if j >= n:
            break
        t = i / SR
        env = min(1.0, t / attack) * math.exp(-t * 2.2 / length)
        ph = 2 * math.pi * f * t
        v = (math.sin(ph) + bright * math.sin(2 * ph) * 0.35 + bright * math.sin(3 * ph) * 0.12) * amp * env
        L[j] += v * (1 - pan)
        R[j] += v * pan

bar = 4 * beat
t = 0.0
k = 0
while t < dur:
    ch = CHORDS[k % 4]
    # pad: the chord, low and soft, whole bar
    for m in ch:
        add(t, bar * 1.1, hz(m - 12), 0.045, 0.8, 0.5, 0.2)
    # arpeggio: eighth notes up the chord and an octave, alternating sides
    notes = ch + [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[0] + 12, ch[2]]
    for i in range(8):
        add(t + i * beat / 2, beat * 1.4, hz(notes[i] + 12), 0.03 if k >= 1 else 0.018, 0.01, 0.3 if i % 2 else 0.7, 0.6)
    t += bar
    k += 1

# fade in 2 s, out 4 s; normalise to -14 dBFS peak-ish
peak = max(max(abs(x) for x in L), max(abs(x) for x in R)) or 1
g = 0.2 / peak
with wave.open(out, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    frames = bytearray()
    for i in range(n):
        tt = i / SR
        f = min(1.0, tt / 2.0, (dur - tt) / 4.0)
        frames += struct.pack("<hh", int(L[i] * g * f * 32767), int(R[i] * g * f * 32767))
    w.writeframes(bytes(frames))
print(out, dur)
