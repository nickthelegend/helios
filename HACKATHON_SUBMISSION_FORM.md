# Heads Up: Even Realities Hackathon: submission fields

Event: https://dorahacks.io/hackathon/even-realities/detail
Deadline: **Nov 29, 2026, 23:59 Dubai (19:59 UTC)**. Build week Nov 23–29.

> Before submitting, Nick: follow `docs/NICK.md` (fund the testnet signer, add a Telegram bot token, run `pnpm film`, upload, submit). The repo is public. Until a fill and a real Telegram call have happened, keep the "Status" section below as it is; do not edit it to claim fills. Rules re-read on the event page on Nov 29, 07:10 UTC (tracks, judging weights, submission requirements unchanged).

## Project name
Helios

## One-liner
Your Hyperliquid testnet positions on G2 glasses: say "close half the long", tap once, and it's done.

## Track
- Main track: **02 · Crypto & DeFi** (app: Hyperliquid)
- Second track / special prize: **Best Telegram integration** (Telegram channel trade calls become one-tap orders on the lens)

## Short description (problem, who, how)
**Problem.** During a trading session you check the same thing a hundred times: are my positions up or down, and should I cut one. Each check means unlocking a phone and opening an exchange app, and acting on a Telegram trade call means copying numbers by hand while the price moves.

**Who.** Active perp traders on Hyperliquid, and people who follow Telegram signal channels.

**How.** Say "close half the long" and it's on screen before anything moves. Helios shows equity, unrealised PnL and your open positions on the G2 lens, refreshed every 4 s. Swipe to pick a position; one tap proposes closing half. Or hold the temple and say "close half the long" or "long 20 dollars of ETH"; speech is transcribed on your own server with whisper.cpp, and unusual phrasing goes to Claude Haiku, which returns a schema-checked intent. When your Telegram signal channel posts a call like "BTC long 0.01 SL 64000", or you forward one to your Helios bot, the lens shows the exact parsed order in large type with its stop-loss, priced against the live mark. Every order waits on a 30-second confirm screen: tap or say "yes" to send, double-tap or say "no" to drop it. The order id and fill come back on the lens, and the bot replies under the Telegram message with what happened: filled with order ids and signal-to-fill time, rejected, skipped or expired.

The key stays on the user's Helios server, never on the phone or the glasses. Every order signature is recovered locally before it is sent. Testnet only, closes are reduce-only, opens are capped, the server refuses requests from other web pages, and nothing is sent without an explicit yes.

## Status (honest, update only after it happens)
- Live Hyperliquid testnet reads, signed orders, local signature recovery: working.
- Fills: none yet. Orders are rejected by Hyperliquid because the testnet signer is unfunded (the faucet needs a mainnet deposit on the same address).
- Telegram: in and out are built and tested offline; no real bot token yet, so no real channel post has been shown.
- Voice: whisper.cpp and Claude intents work on recorded speech; the build Mac has no microphone, so live voice has not been filmed.
- Simulator only; no G2 hardware.

## Demo video
(Nick's upload of `film/out/helios-film.mp4`; 1:42, official Even Hub simulator, live Hyperliquid testnet. Made by `pnpm film` from the real app: no staged frames)

## Repository
https://github.com/nickthelegend/helios

## What existed before Nov 23
Nothing. The repository was created on Nov 25, 2026. It uses the Even Hub SDK, simulator and pretext font metrics, the `@nktkas/hyperliquid` SDK, viem, the Anthropic SDK and whisper.cpp unchanged (listed in the README).

## Read and write in one line
Read: positions and PnL at a glance. Write: one tap or a short phrase ("close half", "yes"), with the exact order on screen before it is sent.

## Feature requests for the APIs we used (optional, up to 5)
1. **Even Hub SDK:** a larger font size (or a "display" text style) for one key number per page; today big type means drawing a canvas and sending it as images.
2. **Even Hub SDK:** an on-device speech-to-text option for short commands, so every app does not need its own STT server.
3. **Even Hub simulator:** a way to feed a WAV file into `audioEvent` from the automation API, so voice flows can be tested without a mic.
4. **Hyperliquid:** a testnet faucet path for new developers that does not require a mainnet deposit (for example a GitHub-authenticated drip).
5. **Telegram Bot API:** a read-only "follow a public channel" permission for bots that are not channel admins.

## Packaged build (optional)
`pnpm --filter @helios/glasses pack` produces `helios.ehpk` (needs `@evenrealities/evenhub-cli`; set the real server origin in `app.json` `network.whitelist` first).

---

## Demo script (≤ 3:00, beat by beat)

Recorded in the official Even Hub simulator, lens and phone side by side, real Hyperliquid testnet. Every number on screen is live. If a beat cannot be done live (no funds, no token), it is left out rather than staged.

| Time | Beat | On screen | Voice-over |
|---|---|---|---|
| 0:00–0:12 | Hook, product first | Lens: positions page, BTC row selected, PnL ticking | "This is my Hyperliquid account, on my glasses. No phone." |
| 0:12–0:30 | The problem | Same lens, phone in pocket | "In a session I check this a hundred times, and acting on it means unlocking a phone, opening an app, finding the position. Helios makes it a glance and a word." |
| 0:30–0:55 | Read | Swipe down: cursor moves SOL → BTC → ETH; header equity and total PnL | "Equity and unrealised PnL up top. Swipe to pick a position. That's the read." |
| 0:55–1:25 | Write by voice | Hold the temple, "close half the long" → listening → heard line → confirm page with size, worst price, countdown → say "yes" → FILLED, order id, fill price → positions page shows half the size | "Hold, speak, and the exact order is on screen before anything is sent. Yes. Filled, with the order id, in a few seconds." |
| 1:25–1:40 | Write by tap | Select ETH, tap → confirm "Close 50% of ETH long" → tap → filled | "No voice? One tap proposes closing half. One more sends it." |
| 1:40–2:20 | Telegram | Phone: a post appears in the signal channel (or a DM to the bot) "BTC long 0.001 SL …". Lens jumps to the signal card: BTC LONG 0.001 in big type, SL, mark, worst fill → "yes" → filled with entry and SL order ids, "signal to fill 6.2 s"; in Telegram the bot's reply appears under the post with the same order ids | "When my signal channel posts a call, it lands on the lens, priced at the live mark with its stop. I say yes. Entry and stop-loss are on Hyperliquid testnet in seconds, and the bot answers under the call with the order ids." |
| 2:20–2:40 | Safety | Double tap on a proposal → Cancelled; a wrong-side stop post → "Stop-loss is above entry for a long" | "Nothing goes out without a yes. Bad calls are refused. Closes are reduce-only, opens are capped, the key never leaves my server." |
| 2:40–3:00 | Close | Phone companion at 375 px, activity log with the fills | "Helios. Read your positions, act in a word. Open source, testnet today." |

Recording notes:
- Real output only. If anything sensitive appears (an address you do not want shown), cover it with a visible box, do not edit text.
- Lens frames come from `GET /api/screenshot/glasses` or a screen recording of the simulator window; the phone side is the simulator webview.
- The two beats marked filled need a funded testnet account; the Telegram beat needs the bot token. Without them, film the honest version (exchange rejection on the lens) or drop the beat.
