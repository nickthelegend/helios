# Helios

**Your Hyperliquid testnet positions on Even Realities G2 glasses. Say "close half the long", tap once, done.**

Helios puts the one thing a trader checks a hundred times a session (open positions and PnL) on the G2 lens, and lets you act on it in seconds without taking out your phone:

- **Read:** equity, unrealised PnL and up to three positions on the 576 × 288 display, refreshed every 4 s from Hyperliquid testnet.
- **Write by voice:** hold the temple, say *"close half the long"*, *"long 20 dollars of ETH"* or *"yes"*. Speech is transcribed by whisper.cpp on your own server; free-form phrases go to Claude Haiku and come back as a schema-checked intent.
- **Write by tap:** swipe to pick a position; one tap proposes closing half of it. Every order shows on a confirm screen (exact size, side, worst price, notional, 30 s countdown). Tap or say "yes" to send, double-tap or say "no" to drop it.
- **Telegram signals, both ways:** a trade call posted in your signal channel or sent to your Helios bot in a DM, e.g. `BTC long 0.01 SL 64000`, is parsed, priced against the live mark, and shown on the lens in big type with its stop-loss. A yes or a tap sends the entry plus a reduce-only SL/TP group to Hyperliquid testnet; the order id and fill come back on the lens, and the bot replies under the original message with the outcome (filled with order ids and signal-to-fill time, rejected, skipped or expired).

| Positions (live testnet data, watch mode) | Telegram signal card |
|---|---|
| ![positions](docs/screens/02b-positions-select-btc.png) | ![signal](docs/screens/03b-signal-card-eth-sl-tp.png) |
| **Voice/typed order to confirm** | **Exchange reply on the lens** |
| ![confirm](docs/screens/04-confirm-typed-order.png) | ![rejected](docs/screens/07-rejected-unfunded.png) |
| **Setup required, with the address to fund** | **No mic input: the lens says what to do** |
| ![setup](docs/screens/01-setup-fund-address.png) | ![mic](docs/screens/08-mic-unavailable.png) |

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
| Signed orders to Hyperliquid testnet (IOC entry, close, SL/TP `normalTpsl` group) | Every signature is recovered locally before sending, and the exchange's recovered address is checked on every rejection. They reach the exchange with a valid signature and are **rejected because the account is unfunded**: the lens says `Setup required: fund testnet account 0x3DcF…` |
| Testnet funds | **BLOCKED.** The faucet only pays addresses that have deposited on Hyperliquid mainnet |
| Local STT (whisper.cpp) and Claude intents | Work (live tests) |
| Voice through the simulator or the phone's "Hold to speak" | Built. The build Mac has no audio input device, so voice is tested with recorded speech; both paths show a clear "no microphone" state |
| Telegram in (channel posts, allowlisted DMs/groups) and out (outcome replies, chat-id pairing) | Code and tests done; **BLOCKED** on `TELEGRAM_BOT_TOKEN` |
| G2 display limits (container counts, image 288 × 144, names, brightness, glyph coverage) | Checked on every page by tests against the official Even Hub display docs |

## How it works

```
 G2 glasses ──BLE── Even app WebView ── packages/glasses ──HTTP/SSE── packages/server ──► Hyperliquid testnet
 (display, mic,                          (lens renderer,              (key in .env, proposals,   Telegram Bot API
  touch, R1 ring)                         phone companion)             whisper.cpp, Claude)
```

- **packages/core**: pure TypeScript. Intent parser (rules first), Telegram signal parser, order builder (tick/lot rounding cross-checked against the Hyperliquid SDK, 5 % IOC limit, $10 minimum, notional cap), and every HUD page measured with the firmware font so no line wraps by accident.
- **packages/server**: Node 23.6+ runs the TypeScript directly. Holds the signing key, prices proposals, keeps them single-use for 30 s, and is the only process that talks to Hyperliquid. Missing credentials show as `Setup required: …` on the lens and the phone.
- **packages/glasses**: the Even Hub web app. Text pages update in place (`textContainerUpgrade`); the signal card draws the order in large type on a canvas and sends it as two image containers, because the G2 font has one size.

Safety: testnet only (`HL_NETWORK` other than `testnet` refuses to start), every order needs an explicit yes, closes are reduce-only, opens are capped (`HELIOS_MAX_NOTIONAL_USD`, default $1,000), and the key never reaches the glasses or the phone. Every order signature is recovered locally and refused if it is not the configured signer. Telegram: channel posts can be limited to an allowlist, and private chats or groups are read only when `TELEGRAM_ALLOWED_CHATS` names them (an unlisted DM is only told its chat id). The server has no wildcard CORS: it answers only localhost, IP-literal or `HELIOS_PUBLIC_HOST` hosts, and refuses a POST from any other site, so a web page cannot confirm your pending order.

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
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHATS` | Telegram signals. Channel: add the bot as admin. DM: message the bot once, it replies with your chat id; add that id to `TELEGRAM_ALLOWED_CHATS` |
| `TELEGRAM_REPLIES` | `dm` (default: reply under calls in DMs and groups), `all` (also in channels; needs "post messages"), `off` |
| `HELIOS_PUBLIC_HOST`, `HELIOS_ALLOWED_ORIGINS` | Serving through a tunnel hostname, or a packaged `.ehpk` calling from another origin |
| `SIGNAL_DEFAULT_USD` | Size for calls that name none (shown on the lens as "size: your default") |

### Funding the testnet account (needed for fills)

The lens, the phone and the server log all name the address to fund. Two ways:

- **Send mock USDC to the Helios signer.** From any funded testnet account, send 100 mock USDC (Send / USDC transfer in https://app.hyperliquid-testnet.xyz) to the address shown. Nothing to reconfigure.
- **Or use your own account.** With an address that has deposited on Hyperliquid **mainnet**, claim 1,000 mock USDC at https://app.hyperliquid-testnet.xyz/drip, create an API wallet for Helios in the testnet app, put its key in `HL_PRIVATE_KEY` and your address in `HL_ACCOUNT_ADDRESS`.

Then `pnpm test:live` opens and closes a $12 ETH position and prints both order ids.

## The demo film

`pnpm film` records every beat from the real app (the Helios server, the official Even Hub simulator, Hyperliquid
testnet), then cuts and renders `film/out/helios-film.mp4` with [HyperFrames](https://github.com/heygen-com/hyperframes).

- `scripts/record-beats.mjs` drives the simulator through its automation API and saves the lens and phone frames as they were. It also writes what the exchange answered to `film/beats/beats.json`.
- `film/cut.py` picks the voice lines from that file. "Filled" is spoken only if Hyperliquid filled the order, and the Telegram line only if the message came from Telegram.
- Frames are trimmed or held, never edited.
- The voice is local Chatterbox. The spoken commands are recorded audio sent to `/api/voice`, because the build Mac has no microphone.
- The music is synthesized by `film/music.py`.

How Helios scores against the event's rubric, and why: [docs/JUDGE.md](docs/JUDGE.md).

## Gestures

| Page | Tap | Double tap | Swipe | Hold |
|---|---|---|---|---|
| Positions | propose close 50 % | exit | pick position | speak (or "Hold to speak" on the phone) |
| Confirm / signal | **send** | cancel | | speak "yes" / "no" |
| Result | back | back | | |

## Licence

MIT, Copyright (c) 2026 Nivesh Gajengi.
