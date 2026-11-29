# Helios: judged against the event (Nov 29 2026, 07:30 UTC)

**Verdict: KEEP, but it only wins if the testnet signer is funded.** Without a fill, Helios is one of three or four
Hyperliquid entries in this event whose orders are signed and then rejected for lack of funds. With a fill and the
Telegram bot live, it is one of very few entries where a Telegram trade call becomes a real Hyperliquid testnet order
with its stop-loss, confirmed on the lens. That is worth the 15 minutes Nick needs in the morning.

Scores are Claude's, on what a judge can check today. Nothing is rounded up.

## The event (read live on dorahacks.io/hackathon/even-realities/detail, Nov 29 07:10 UTC)
- Deadline **Nov 29 23:59 Dubai = 19:59 UTC**. Required: a public repo with a README that explains setup and says what existed before Nov 23, a **demo video up to 3 min** (simulator or G2), and a short description (problem, who, how, track). Optional: up to 5 feature requests, a `.ehpk` build.
- Prizes ($10,000 in USDT on TON): Grand Prize $2,000 + 2 G2; 1st in each of 4 tracks $1,250 + 1–2 G2; 2nd $375; **Best Telegram integration $1,000** (any track); community award up to $500. **One cash prize per project** (the highest it places in).
- Judging: **Usefulness on G2 30 %**, **Read and write 25 %**, **Technical execution 20 %**, **UX for display and voice 15 %**, **Business potential and safety 10 %**. Top 20 pitch in Discord on Dec 1.
- Rules that matter here: build during Nov 23–29 (Helios's repo was created Nov 25); testnet, paper or read-only only; no secrets in the repo; up to 2 tracks if the app really connects apps from both.

## The field
209 builds: Messaging & News 95, **Crypto & DeFi 56**, AI & Work 31, Exchanges & Stocks 27. Most Crypto entries are
read-only tickers or Polymarket paper bets. The ones closest to Helios:

| Entry | What it shows | Fill? |
|---|---|---|
| Position Glance | the same pitch: "close half my BTC long", reduce-only, tap to confirm; optional Telegram confirm | "demo mode is the default and everything is labelled simulated" |
| HL Paper Trader | Hyperliquid prices, Whisper voice orders, two-way Telegram confirms, hosted on Railway, YouTube demo | paper ($10k practice account) |
| Lookout | the one position that needs you, stop or close by tap/hold, pairing by agent approval, hosted demo | **none: unfunded testnet wallet** |
| HyperGlance | positions + PnL, Indonesian voice order, one tap | **none: deposits never credited**, video shows ORDER FAILED |
| Sightline G2, PulseHUD, GlanceDesk (oneupped), EdgeGlass | Telegram + Hyperliquid/Polymarket HUDs | paper or testnet hedges |

So "Hyperliquid positions + voice close + tap confirm" is crowded. What only Helios has: a **Telegram signal post turned
into an entry plus a reduce-only SL/TP group on Hyperliquid testnet**, with the bot replying under the call with order
ids and signal-to-fill time, local whisper.cpp, Claude for odd phrasing, and every order signature recovered before it
leaves. All of that is invisible to a judge until there is one fill and one real Telegram round trip.

## Score now (no help from Nick; the film made today with honest beats)

| Criterion (weight) | Score | Why |
|---|---|---|
| Usefulness on G2 (30 %) | 7 | a real trading-session moment, a glance and a word; the Telegram signal card is the strongest single screen in the field we saw |
| Read and write (25 %) | 5 | read is live testnet data; write is signed, checked and sent, but **every order is rejected (unfunded)**; voice is shown with recorded speech, not a person speaking to glasses |
| Technical execution (20 %) | 7 | 67 tests, no mocked APIs, signature recovery, display limits checked on every page; "works end to end" stops at the exchange's rejection |
| UX for display and voice (15 %) | 7.5 | firmware-font-measured pages, big-type signal card, clear setup and mic-missing states, phone companion at 375 px |
| Business potential and safety (10 %) | 8 | signal followers are a real paying audience; testnet guard, caps, reduce-only closes, single-use proposals, no cross-site requests, key never on the phone |
| **Weighted** | **6.6** | |

Odds now: a top-20 finalist place is possible; 1st or 2nd in Crypto & DeFi is unlikely (about 1 in 10), because
judges will rank entries with a working write path above one whose write path ends in "rejected".

## Score after Nick's two morning steps (fund the signer, add the bot token) and the live beats recorded

| Criterion (weight) | Score | Change |
|---|---|---|
| Usefulness on G2 (30 %) | 8 | a real Telegram call lands on the lens and becomes an order |
| Read and write (25 %) | 8 | voice/tap → FILLED with order ids; a signal → entry + SL filled in seconds |
| Technical execution (20 %) | 8.5 | end to end on a real exchange and a real bot, live suite 11/11 |
| UX for display and voice (15 %) | 7.5 | unchanged |
| Business potential and safety (10 %) | 8 | unchanged |
| **Weighted** | **8.0** | |

Odds then: a strong finalist; a real chance at 1st or 2nd in Crypto & DeFi or the Telegram prize (very few entries
fill a real order from a Telegram call). Not 9: no glasses, and voice is still not a person talking to the lens.

## What keeps it below 9 (and who can fix it)
| Gap | Fix | Who |
|---|---|---|
| No fill | 100 testnet USDC to `0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF` | **Nick** (faucet needs a wallet with a Hyperliquid mainnet deposit) |
| Telegram never ran on a real bot | `TELEGRAM_BOT_TOKEN` from @BotFather | **Nick** |
| Voice not spoken live | a microphone on the Mac (AirPods), or G2 | Nick (optional) |
| No hardware | G2 | nobody today |
| No public repo, no film | push; film | Claude (today) |

## The film (`pnpm film`, 1:42)
Cut 1 was rendered and judged, then re-cut. The review found three product bugs, all fixed and tested: the lens said
"transcribing…" after a yes, it labelled typed commands as heard, and the funded close would have been under
Hyperliquid's $10 minimum.

- **Film as it stands: 6.5.** It is honest, clean and starts on the live product, but its climax is "rejected, nothing filled".
- **After steps 1–3: about 8.5.** It shows real fills and a real Telegram message, with no re-edit: `film/cut.py` picks its lines from what the exchange and Telegram actually answered.
