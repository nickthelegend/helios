import Anthropic from "@anthropic-ai/sdk";
import { validateIntent, type Intent, type Position } from "@helios/core";

/**
 * Turns free-form speech into a Helios intent with Claude. Only used when the
 * deterministic parser cannot decide. Output is schema-constrained and then
 * validated again by validateIntent, so a bad reply can never become an order.
 */

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "coin", "side", "fraction", "usd", "size", "reason"],
  properties: {
    action: { type: "string", enum: ["close", "open", "confirm", "cancel", "refresh", "unknown"] },
    coin: { type: ["string", "null"], description: "Ticker like BTC, ETH, SOL, or null if not said" },
    side: { anyOf: [{ type: "string", enum: ["long", "short"] }, { type: "null" }] },
    fraction: { type: ["number", "null"], description: "For close: share of the position, 0 < f <= 1" },
    usd: { type: ["number", "null"], description: "For open: dollar notional" },
    size: { type: ["number", "null"], description: "For open: size in coin units" },
    reason: { type: ["string", "null"], description: "For unknown: what is missing, under 60 characters" },
  },
} as const;

const SYSTEM = `You turn one spoken command from a trader wearing smart glasses into a JSON intent for a Hyperliquid TESTNET account.
Actions: close (reduce or exit a position by a fraction), open (new market order by dollars or size), confirm (yes), cancel (no), refresh, unknown.
Rules: never invent an amount, coin or side the speaker did not say; use null. "half" = 0.5, "a third" = 0.3333, "all" or no amount on close = 1.
Opening needs a coin, a side and an amount, otherwise return unknown with the missing piece as reason.
Requests outside trading (withdraw, transfer, send funds, advice) are unknown with reason "Helios only trades positions".`;

export class IntentLlm {
  private readonly client: Anthropic;
  private readonly model: string;
  constructor(apiKey: string, model: string) {
    this.model = model;
    this.client = new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 });
  }

  async parse(transcript: string, positions: readonly Position[], knownCoins: readonly string[]): Promise<Intent> {
    const book = positions.length
      ? positions.map((p) => `${p.coin} ${p.side} ${p.sizeRaw}`).join("; ")
      : "no open positions";
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: SYSTEM,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: `Open positions: ${book}\nSpoken: "${transcript.slice(0, 300)}"` }],
    } as Anthropic.MessageCreateParamsNonStreaming);
    if (res.stop_reason === "refusal") return { action: "unknown", reason: "Request declined" };
    const text = res.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
    if (!text) throw new Error("Claude returned no intent");
    const raw = JSON.parse(text) as Record<string, unknown>;
    // Drop nulls so validateIntent applies its own defaults.
    for (const k of Object.keys(raw)) if (raw[k] === null) delete raw[k];
    return validateIntent(raw, knownCoins);
  }
}
