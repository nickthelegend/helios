import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Local speech-to-text with whisper.cpp. The G2 SDK hands us raw PCM
 * (16 kHz, signed 16-bit little-endian, mono); we wrap it in a WAV header
 * and run whisper-cli once per utterance. No audio leaves the machine.
 */

export const SAMPLE_RATE = 16_000;
export const MAX_SECONDS = 12;

export function pcmToWav(pcm: Uint8Array, sampleRate = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}

/** Root-mean-square level of s16le PCM, 0..1. Used to reject silent clips before spending CPU. */
export function pcmLevel(pcm: Uint8Array): number {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength - (pcm.byteLength % 2));
  let sum = 0;
  const n = view.byteLength / 2;
  for (let i = 0; i < n; i++) {
    const s = view.getInt16(i * 2, true) / 32768;
    sum += s * s;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

/** Vocabulary hint so "BTC" and "close half" come out spelled the way the parser expects. */
const PROMPT = "Close half the long. Close the BTC short. Long 50 dollars of ETH. Yes. No. Cancel. SOL, HYPE.";

export class Whisper {
  private readonly bin: string;
  private readonly model: string | null;
  constructor(bin: string, model: string | null) {
    this.bin = bin;
    this.model = model;
  }

  ready(): string | null {
    if (!this.model) return "Setup required: WHISPER_MODEL (path to a ggml whisper model)";
    if (!existsSync(this.model)) return "Setup required: WHISPER_MODEL file not found";
    return null;
  }

  async transcribe(pcm: Uint8Array): Promise<string> {
    const notReady = this.ready();
    if (notReady) throw new Error(notReady);
    const seconds = pcm.byteLength / (SAMPLE_RATE * 2);
    if (seconds < 0.3) throw new Error("Too short: hold while you speak");
    if (seconds > MAX_SECONDS) throw new Error(`Too long: keep it under ${MAX_SECONDS}s`);
    if (pcmLevel(pcm) < 0.002) throw new Error("Heard silence: check the mic");
    const dir = await mkdtemp(join(tmpdir(), "helios-stt-"));
    const wav = join(dir, "utt.wav");
    try {
      await writeFile(wav, pcmToWav(pcm));
      const text = await run(this.bin, ["-m", this.model!, "-f", wav, "-l", "en", "-nt", "-np", "-t", "4", "--prompt", PROMPT]);
      return text.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Setup required: ${bin} not runnable (${(e as Error).message})`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`whisper-cli exited ${code}: ${err.trim().split("\n").pop() ?? ""}`));
    });
  });
}
