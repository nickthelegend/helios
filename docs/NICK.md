# Helios: what only Nick can do before Nov 29, 19:59 UTC

Deadline: **Sun Nov 29, 2026, 19:59 UTC** (Nov 30, 01:29 IST; 23:59 Dubai). Submit on https://dorahacks.io/hackathon/even-realities/detail.
Everything else is built and tested (67 tests: 65 pass, 2 skipped because the bot token is missing, 0 fail). These steps are in priority order. Each one says what it gains, so do as many as you can, starting at the top.

Never paste a key or token into a chat or a commit. They go only in `packages/server/.env`, which is gitignored.

## 1. Fund the testnet signer (about 10 min). The biggest gain: the first real fill

Address to fund (the lens, the phone and `pnpm start` all show it):

```
0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF
```

Amount: **100 mock USDC** on Hyperliquid **testnet**. Anything above about $30 works, since the demo orders are $12 to $25. This is test money, not real money.

Pick one:

- **A. You already have a Hyperliquid mainnet deposit on some wallet.** Open https://app.hyperliquid-testnet.xyz/drip with that wallet and claim the 1,000 mock USDC. Then, still in the testnet app, send 100 USDC to the address above (Portfolio, then Send). Nothing in Helios changes.
- **B. No wallet with a mainnet deposit.** The faucet only pays addresses that have deposited on Hyperliquid mainnet, so this needs **real money and your yes**: a USDC deposit on mainnet from a wallet you own (Hyperliquid states a **5 USDC minimum**; check the deposit screen). Then do A. The agents were told not to spend real money, so nothing has been deposited.
- **C. Someone with testnet funds** (a friend, or the Hyperliquid Discord) sends 100 testnet USDC to the address above.

Check it worked:

```bash
cd "/Volumes/Extreme SSD/Projects/grokbot/projects/helios"
pnpm test:live
```

Once funded, the "signed order" test prints `FILLED oid …` and `CLOSED oid …`: it opens a $12 ETH long and closes it again. The lens drops the "fund testnet account" notice on its own.

## 2. Telegram bot token (about 5 min). Unblocks the $1,000 Best Telegram integration prize

1. In Telegram, message **@BotFather**, send `/newbot`, and pick a name and a username ending in `bot`. Copy the token.
2. Put it in `packages/server/.env` as `TELEGRAM_BOT_TOKEN=<token>`.
3. Run `pnpm start`. The Telegram card on the phone page turns green: "Listening as @yourbot".
4. In Telegram, open your bot and send it any message. It replies with your chat id. Put that in `.env` as `TELEGRAM_ALLOWED_CHATS=<that id>` and restart.
5. Send it `BTC long 0.001 SL 85000` (the stop can be anything below the BTC mark). The signal card appears on the lens and the bot replies "on the glasses, waiting for a yes". Tap, and the bot replies under your message with the result.
6. Optional, for the channel version of the film: create a channel, add the bot as admin with "Post messages", and set `TELEGRAM_REPLIES=all` so the bot also replies there.
7. Record the passing tests: `TELEGRAM_TEST_CHAT=<your chat id> pnpm test:live`. The two Telegram skips should now pass.

## 3. A microphone for live voice (2 min, optional)

This Mac has no audio input (`npx evenhub-simulator --list-audio-input-devices` says "No input devices available"). Connect AirPods, or an iPhone as a Continuity mic, and run that command again to see the device. Then run `pnpm simulate`. A long press on the lens, or "Hold to speak" on the phone page at http://localhost:8787, records real speech.

## 4. Push the repo public (2 min). The rules require it

The repo is local only. It is on `main`, MIT-licensed, and tracks no secrets (`.env` is gitignored). There is no `nickthelegend/helios` on GitHub yet.

```bash
cd "/Volumes/Extreme SSD/Projects/grokbot/projects/helios"
git log --oneline                    # check what goes out
gh repo create nickthelegend/helios --public --source . --remote origin
git push -u origin main
```

## 5. Record the film (about 45 min)

The shot list and voice lines are in `research/films/helios/FILM-DRAFT.md`, section "Shots we can truly capture (Nov 26)". Film a fill or a Telegram order only after steps 1 and 2 have made them real. Without those steps, use the honest beats listed there: the rejection with the address to fund, the refused bad stop, and the cancel.

## 6. Submit on DoraHacks (10 min)

Copy the fields from `HACKATHON_SUBMISSION_FORM.md`. Tracks: **Crypto & DeFi** (Hyperliquid) and **Best Telegram integration**. Add the GitHub link and the video link. Change its "Status" section only for things that actually happened, such as a fill or a real Telegram post. Open the event page once before you submit. On Nov 26 it showed a human-verification wall to automated fetches, so the rules in the form were last read on Nov 25.
