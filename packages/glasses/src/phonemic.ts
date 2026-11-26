/**
 * Hold-to-talk with the phone's (or laptop's) own microphone, for when the
 * glasses mic is not available. Captures 16 kHz mono and converts it to the
 * same s16le PCM the G2 sends, so the server path is identical.
 */

export class PhoneMic {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Int16Array[] = [];

  /** Why the mic cannot be used here, or null when it can be tried. */
  static unavailable(): string | null {
    if (!window.isSecureContext) return "The phone mic needs https or localhost";
    if (!navigator.mediaDevices?.getUserMedia) return "This browser has no microphone API";
    return null;
  }

  async start(): Promise<void> {
    const why = PhoneMic.unavailable();
    if (why) throw new Error(why);
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      const name = (err as DOMException).name;
      if (name === "NotFoundError" || name === "OverconstrainedError") throw new Error("No microphone found on this device");
      if (name === "NotAllowedError" || name === "SecurityError") throw new Error("Microphone permission was denied");
      throw new Error(`Microphone error: ${(err as Error).message}`);
    }
    this.ctx = new AudioContext({ sampleRate: 16_000 });
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    this.node.onaudioprocess = (e) => {
      const f = e.inputBuffer.getChannelData(0);
      const out = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) out[i] = Math.max(-1, Math.min(1, f[i]!)) * 0x7fff;
      this.chunks.push(out);
    };
    src.connect(this.node);
    this.node.connect(this.ctx.destination);
  }

  /** Stops and returns the clip as s16le bytes (16 kHz mono), capped at 12 s like the glasses path. */
  async stop(): Promise<Uint8Array> {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => undefined);
    const rate = 16_000;
    const total = Math.min(this.chunks.reduce((n, c) => n + c.length, 0), rate * 12);
    const pcm = new Int16Array(total);
    let o = 0;
    for (const c of this.chunks) {
      if (o >= total) break;
      pcm.set(c.subarray(0, total - o), o);
      o += c.length;
    }
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.chunks = [];
    return new Uint8Array(pcm.buffer);
  }
}
