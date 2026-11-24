# Helios

**Your Hyperliquid testnet positions on Even Realities G2 glasses. Say "close half the long", tap once, done.**

Helios puts the one thing a trader checks a hundred times a session (open positions and PnL) on the G2 lens, and lets you act on it in seconds without taking out your phone:

- **Read:** equity, unrealised PnL and up to three positions on the 576 × 288 display, refreshed every 4 s from Hyperliquid testnet.
- **Write by voice:** hold the temple, say *"close half the long"*, *"long 20 dollars of ETH"* or *"yes"*. Speech is transcribed by whisper.cpp on your own server; free-form phrases go to Claude Haiku and come back as a schema-checked intent.
- **Write by tap:** swipe to pick a position; one tap proposes closing half of it. Every order shows on a confirm screen (exact size, side, worst price, notional, 30 s countdown). Tap or say "yes" to send, double-tap or say "no" to drop it.
- **Telegram signals:** a trade call posted in a Telegram channel, e.g. `BTC long 0.01 SL 64000`, is parsed, priced against the live mark, and shown on the lens in big type with its stop-loss. A yes or a tap sends the entry plus a reduce-only SL/TP group to Hyperliquid testnet, and the order id and fill come back on the lens.

| Positions (live testnet data, watch mode) | Telegram signal card |
|---|---|
| ![positions](docs/screens/02b-positions-select-btc.png) | ![signal](docs/screens/03b-signal-card-eth-sl-tp.png) |
| **Voice/typed order to confirm** | **Exchange reply on the lens** |
| ![confirm](docs/screens/04-confirm-typed-order.png) | ![rejected](docs/screens/07-rejected-unfunded.png) |

Screens are captured from the official Even Hub simulator (`/api/screenshot/glasses`), unedited.

Track: **Crypto & DeFi** (Hyperliquid is a listed app), with a second entry for **Best Telegram integration**.

## What existed before Nov 23, 2026

Nothing. This repository was created on Nov 25, 2026, during the build week, and every line in it was written then. It uses these existing open-source libraries and public APIs, unchanged:

| Used as-is | What for |
|---|---|
| `@evenrealities/even_hub_sdk` 0.0.16, `@evenrealities/evenhub-simulator` 0.9.5, `@evenrealities/pretext` 0.1.4 | G2 bridge, simulator, firmware font metrics |
| `@nktkas/hyperliquid` 0.33.3 + `viem` | Hyperliquid API client and EIP-712 signing |
| `@anthropic-ai/sdk` | Claude Haiku for free-form intents |
| whisper.cpp (`whisper-cli`) with a ggml model | Local speech-to-text |
| Hyperliquid testnet API, Telegram Bot API | The integrations |

## Status (honest)

| Piece | State |
|---|---|
| G2 app in the official simulator (positions, select, confirm, signal card, result, setup notices) | Works. Screens in `docs/screens/` |
| Live Hyperliquid testnet reads (marks, positions, PnL) | Works. Watch mode shows any testnet address |
| Signed orders to Hyperliquid testnet (IOC entry, close, SL/TP `normalTpsl` group) | Reach the exchange with a valid signature; **rejected because the account is unfunded** |
| Testnet funds | **BLOCKED.** The faucet only pays addresses that have deposited on Hyperliquid mainnet |
| Local STT (whisper.cpp) and Claude intents | Work (live tests) |
| Voice through the simulator | The simulator found no audio input device on the build Mac; voice is tested with recorded speech instead |
| Telegram ingestion | Code and tests done; **BLOCKED** on `TELEGRAM_BOT_TOKEN` |

## How it works

```
 G2 glasses ──BLE── Even app WebView ── packages/glasses ──HTTP/SSE── packages/server ──► Hyperliquid testnet
 (display, mic,                          (lens renderer,              (key in .env, proposals,   Telegram Bot API
  touch, R1 ring)                         phone companion)             whisper.cpp, Claude)
```

- **packages/core**: pure TypeScript. Intent parser (rules first), Telegram signal parser, order builder (tick/lot rounding cross-checked against the Hyperliquid SDK, 5 % IOC limit, $10 minimum, notional cap), and every HUD page measured with the firmware font so no line wraps by accident.
- **packages/server**: Node 23.6+ runs the TypeScript directly. Holds the signing key, prices proposals, keeps them single-use for 30 s, and is the only process that talks to Hyperliquid. Missing credentials show as `Setup required: …` on the lens and the phone.
- **packages/glasses**: the Even Hub web app. Text pages update in place (`textContainerUpgrade`); the signal card draws the order in large type on a canvas and sends it as two image containers, because the G2 font has one size.

Safety: testnet only (`HL_NETWORK` other than `testnet` refuses to start), every order needs an explicit yes, closes are reduce-only, opens are capped (`HELIOS_MAX_NOTIONAL_USD`, default $1,000), Telegram posts are read from channels only and can be limited to an allowlist, and the key never reaches the glasses or the phone.

## Run it

Requirements: Node 23.6 or later, pnpm 10, `whisper-cli` and a ggml model for voice.

```bash
pnpm install
cp packages/server/.env.example packages/server/.env   # fill in what you have
pnpm build                                             # builds the glasses app into packages/glasses/dist
pnpm start                                             # server on http://127.0.0.1:8787
pnpm simulate                                          # Even Hub simulator pointed at the server
```

On real glasses: serve the server on your LAN and run `npx evenhub qr --url http://<lan-ip>:8787`, then scan with the Even Realities app (developer mode).

Configuration (`packages/server/.env`, gitignored):

| Variable | Needed for |
|---|---|
| `HL_PRIVATE_KEY` | Trading. Best: an API wallet approved by your testnet account (`HL_ACCOUNT_ADDRESS` = that account) |
| `HL_WATCH_ADDRESS` | Read-only mode without a key |
| `ANTHROPIC_API_KEY` or `ANTHROPIC_ENV_FILE` | Free-form speech (common phrases work without it) |
| `WHISPER_MODEL` | Voice |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHATS` | Telegram signals. The bot must be an admin of the channel |
| `SIGNAL_DEFAULT_USD` | Size for calls that name none (shown on the lens as "size: your default") |

### Funding the testnet account (needed for fills)

1. Use an address that has deposited on Hyperliquid **mainnet**; the testnet faucet at https://app.hyperliquid-testnet.xyz/drip pays 1,000 mock USDC only to those.
2. Claim, then in the testnet app create an API wallet for Helios and put its key in `HL_PRIVATE_KEY` and the account address in `HL_ACCOUNT_ADDRESS`.
3. `pnpm test:live` then opens and closes a $12 ETH position and prints both order ids.

## Gestures

| Page | Tap | Double tap | Swipe | Hold |
|---|---|---|---|---|
| Positions | propose close 50 % | exit | pick position | speak |
| Confirm / signal | **send** | cancel | | speak "yes" / "no" |
| Result | back | back | | |

## Licence

MIT, Copyright (c) 2026 Nivesh Gajengi.
