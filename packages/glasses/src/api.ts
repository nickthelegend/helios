import type { AccountView, OrderPlan } from "@helios/core";

/** Client for the Helios server. Same origin by default; VITE_HELIOS_API overrides it on device. */
const BASE = (import.meta.env.VITE_HELIOS_API as string | undefined) ?? "";

export interface PendingView {
  id: string;
  source: string;
  heard: string | null;
  channel: string | null;
  defaultSize: boolean;
  drift: number | null;
  expiresAt: number;
  secondsLeft: number;
  plan: OrderPlan;
}

export type TelegramStatus =
  | { state: "setup"; message: string }
  | { state: "connecting" }
  | { state: "live"; bot: string; lastPostAt: number | null }
  | { state: "error"; message: string };

export interface StateView {
  network: string;
  mode: "trade" | "watch" | "setup";
  address: string | null;
  signer: string | null;
  account: AccountView | null;
  setup: string[];
  unfunded: boolean;
  funding: { address: string; line: string; faucet: string } | null;
  signing: { checked: number; lastRecovered: string | null } | null;
  faucet: string;
  explorer: string | null;
  telegram: TelegramStatus;
  telegramReplies: "dm" | "all" | "off";
  telegramReplyError: string | null;
  pending: PendingView | null;
  activity: Array<{ at: number; kind: string; text: string }>;
}

export interface IntentReply {
  heard: string | null;
  intent?: { action: string } | null;
  parser?: string;
  reason?: string;
  proposal?: PendingView;
  sttMs?: number;
}

export interface ConfirmReply {
  ok: boolean;
  reason?: string;
  plan?: OrderPlan;
  fill?: { status: string; oid: number; totalSz: string | null; avgPx: string | null; triggerOids: number[] };
  ms?: number;
  signalToFillMs?: number;
  source?: string;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, init);
  } catch {
    throw new Error("Helios server unreachable");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`);
  return body;
}

const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const q = (selected: string | null) => (selected ? `?selected=${encodeURIComponent(selected)}` : "");

export const api = {
  state: () => call<StateView>("/api/state"),
  intent: (text: string, selected: string | null, source: "typed" | "tap" = "typed") => post<IntentReply>(`/api/intent${q(selected)}`, { text, source }),
  voice: (pcm: Uint8Array, selected: string | null) =>
    call<IntentReply>(`/api/voice${q(selected)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: pcm as BodyInit }),
  signal: (text: string) => post<{ ok: boolean; reason?: string; proposal?: PendingView }>("/api/signal", { text }),
  confirm: (id: string) => post<ConfirmReply>("/api/confirm", { id }),
  cancel: (id: string) => post<{ ok: boolean }>("/api/cancel", { id }),
  events: () => new EventSource(`${BASE}/api/events`),
};
