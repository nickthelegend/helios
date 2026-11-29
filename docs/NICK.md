# Helios: Nick's 10-minute morning list (due Sun Nov 29, 19:59 UTC)

Deadline: **19:59 UTC** = Nov 30 01:29 IST = 23:59 Dubai. Submit at https://dorahacks.io/hackathon/even-realities/detail
("Submit Build"). The repo is already public: https://github.com/nickthelegend/helios. A film that needs nothing from you
is already cut: `film/out/helios-film.mp4` (1:42, honest: every order is rejected because the account is unfunded).
Steps 1 and 2 turn it into the winning version. The verdict and scores are in [JUDGE.md](JUDGE.md): **6.6 now,
about 8.0 after steps 1–3.**

Never paste a key or token into a chat or a commit. They go only in `packages/server/.env` (gitignored).

## 1. Fund the testnet signer (3 min if you have a wallet that has deposited on Hyperliquid mainnet)

Send **100 mock USDC on Hyperliquid testnet** to:

```
0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF
```

How: open https://app.hyperliquid-testnet.xyz/drip with a wallet that has deposited on Hyperliquid **mainnet**, claim
the 1,000 mock USDC, then in the testnet app Portfolio → Send 100 USDC to the address above. This is test money.
If none of your wallets has a mainnet deposit, the faucet refuses; a mainnet deposit (5 USDC minimum) is real money, so
it's your call. Without it, skip to step 2: the film stays the honest "rejected" version.

## 2. Telegram bot token (3 min)

1. In Telegram, message **@BotFather**: `/newbot`, any name, a username ending in `bot`. Copy the token.
2. In `packages/server/.env` set `TELEGRAM_BOT_TOKEN=<token>`.
3. `pnpm start`, then send your bot any message: it replies with your chat id. Set `TELEGRAM_ALLOWED_CHATS=<that id>`
   in `.env`, stop the server (Ctrl-C).

## 3. One command records the live beats and re-cuts the film (about 4 min, mostly waiting)

```bash
cd "/Volumes/Extreme SSD/Projects/grokbot/projects/helios" && pnpm film
```

It starts the server and the official simulator, then films each beat from the real app: the live positions, the spoken
order → confirm → tap (FILLED with the order id once funded), "close half the long" (only when funded), the signal card,
and the refusals. **When it prints `>>> Send this to your Helios bot in Telegram now`, send your bot exactly
the exact line it prints (e.g. `BTC long 0.001 SL 58300`; the stop is 4 % under the live BTC mark) from your phone.** The card appears on the lens, the script taps yes, and the bot replies
under your message with the order ids. Then it re-cuts the film to what actually happened (filled lines only if
Hyperliquid filled, the Telegram line only if the message came from Telegram) and renders `film/out/helios-film.mp4`.
It kills everything it starts. Optional: screenshot the bot's reply in Telegram for the README.

Then check the passing live tests: `TELEGRAM_TEST_CHAT=<your chat id> pnpm test:live` (should be 11/11).

## 4. Upload the film (2 min)

Upload `film/out/helios-film.mp4` to YouTube as **Unlisted** (or Drive, "anyone with the link"). Copy the link.

## 5. Submit on DoraHacks (5 min): every field, ready to paste

| Field | Paste this |
|---|---|
| Build name | Helios |
| One-liner / tagline | Your Hyperliquid testnet positions on G2 glasses: say "close half the long", tap once, done. |
| Track | **Crypto & DeFi** (Hyperliquid). If there is a second-track or special-prize box: **Best Telegram integration** |
| GitHub | https://github.com/nickthelegend/helios |
| Demo video | your link from step 4 |
| Description | copy the "Short description" section of [HACKATHON_SUBMISSION_FORM.md](../HACKATHON_SUBMISSION_FORM.md) (problem, who, how) |
| What existed before Nov 23 | Nothing. The repository was created on Nov 25, 2026; open-source libraries are listed in the README. |
| Status / honest limits | copy the "Status" section of the form. **If step 1 worked**, replace the "Fills: none yet" line with "Fills: real Hyperliquid testnet fills, order ids in the film". **If step 2 worked**, replace the Telegram line with "Telegram: a real message to the bot became an entry + SL order, and the bot replied under it". Change nothing that didn't happen |
| Feature requests (optional) | the 5 in the form's "Feature requests" section |
| How did you hear about it | your answer (name a community here if one sent you; it earns them the community award points) |
| Team | you |

Open the event page once before you submit, in case a field changed. Submission rule recap: public repo + README
(done), video ≤ 3 min (1:42), description, testnet only (yes), no secrets in the repo (audited Nov 29: none).

## If you only have 5 minutes
Upload `film/out/helios-film.mp4` as it is and submit with the form text unchanged. It is honest and complete; it just
can't show a fill or a Telegram message.
