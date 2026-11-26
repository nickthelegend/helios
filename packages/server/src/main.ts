import { createServer } from "node:http";
import { HeliosApp } from "./app.ts";
import { loadConfig, setupGaps } from "./env.ts";
import { Hyperliquid } from "./hl.ts";
import { IntentLlm } from "./llm.ts";
import { Whisper } from "./stt.ts";
import { TelegramChannel } from "./telegram.ts";

const config = loadConfig();
const hl = new Hyperliquid(config.privateKey, config.accountAddress);
const llm = config.anthropicKey ? new IntentLlm(config.anthropicKey, config.anthropicModel) : null;
const stt = new Whisper(config.whisperBin, config.whisperModel);

let app: HeliosApp;
const telegram = new TelegramChannel(config.telegramToken, config.telegramAllowedChats, (post) => void app.onChannelPost(post), config.telegramReplies);
app = new HeliosApp({ config, hl, llm, stt, telegram });
const stopTimers = app.startTimers();

const server = createServer((req, res) => void app.handle(req, res));
server.listen(config.port, config.host, () => {
  console.log(`Helios on http://${config.host}:${config.port} · Hyperliquid testnet`);
  console.log(`  signer:   ${hl.signer ?? "none (watch-only)"}`);
  console.log(`  account:  ${app.address ?? "none"}`);
  console.log(`  intent:   rules${llm ? ` + ${config.anthropicModel}` : " only (ANTHROPIC_API_KEY not set)"}`);
  for (const gap of setupGaps(config)) console.log(`  setup required: ${gap}`);
  void telegram.start().then(() => console.log(`  telegram: ${JSON.stringify(telegram.status)}`));
});

const shutdown = () => {
  telegram.stop();
  stopTimers();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
