# Testing

All counts are from real runs on Nov 26, 2026 (Node 26.5, macOS). No test mocks an external API: the live suite talks to the real Hyperliquid testnet, the real Telegram Bot API, local whisper.cpp and Claude. The HTTP tests run a real Helios server on a local port; the signing tests use fresh secp256k1 keys. Tests whose credential is missing are skipped with the exact item named, never passed.

| Suite | Command | Tests | Pass | Skip | Fail |
|---|---|---|---|---|---|
| core: intent parser | `pnpm --filter @helios/core test` | 9 | 9 | 0 | 0 |
| core: order builder (incl. sweep vs `@nktkas/hyperliquid` utils) | same | 9 | 9 | 0 | 0 |
| core: HUD layouts vs the official Even Hub display limits and firmware glyphs | same | 9 | 9 | 0 | 0 |
| core: Telegram signal parser and card | same | 10 | 10 | 0 | 0 |
| server: env, proposals, errors, WAV, Telegram updates | `pnpm --filter @helios/server test` | 6 | 6 | 0 | 0 |
| server: signature recovery checks | same | 4 | 4 | 0 | 0 |
| server: Telegram two-way (DM allowlist, chat-id pairing, outcome replies, expiry) | same | 5 | 5 | 0 | 0 |
| server: HTTP guard (real local server: cross-site, CORS, DNS rebinding) | same | 4 | 4 | 0 | 0 |
| server: live (testnet, Telegram, whisper, Claude) | `pnpm test:live` | 11 | 9 | 2 | 0 |
| **Total** | | **67** | **65** | **2** | **0** |

`pnpm test` runs the offline suites (56 tests). `pnpm test:live` needs network. The two skips are both **BLOCKED on `TELEGRAM_BOT_TOKEN`** (and `TELEGRAM_TEST_CHAT` for the reply test).

## Display limits checked on every layout

From https://hub.evenrealities.com/docs/build/display (read Nov 26, 2026). Every page in `packages/core/src/hud.ts` is run through `test/fits.ts`:

| Limit | Check |
|---|---|
| Canvas 576 × 288 | every container inside it |
| ≤ 8 text, ≤ 4 image, ≤ 12 total, one `isEventCapture` | counted |
| `containerName` ≤ 16 chars, unique | checked |
| Image containers ≤ 288 × 144 (min 20) | the signal card is two 288 × 144 halves |
| `textColor` 0–4, `borderWidth` 0–5, `borderRadius` 0–10, `paddingLength` 0–32 | checked |
| Text ≤ 1,000 chars on create/rebuild | checked |
| One firmware font; missing glyphs are dropped silently | every character must have a glyph in `@evenrealities/pretext`; emoji and other unsupported characters from Telegram, speech or exchange errors are mapped or removed first (`lensSafe`) |
| No wrap by accident | `measureTextWrap` line count equals the intended lines |
| No concurrent image sends | `Lens` serialises `updateImageRawData` calls |

## What the live suite proves

| Test | Result (re-run Nov 26) |
|---|---|
| Testnet market data | BTC, ETH and 20+ perps with live marks from `metaAndAssetCtxs` |
| Account read | Signer `0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF`, value 0, no positions |
| Signed IOC order | Two recovery checks. Before sending, the signature is recovered locally with viem and must equal the signer (it did). After: the exchange replied `User or API Wallet 0x3dcf…29cf does not exist.`; Hyperliquid recovers the signer from the signature, and Helios compares that address with its own, so this is "account not funded", not "bad signature". The lens shows `Setup required: fund testnet account 0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF`. **Fill blocked: account unfunded.** If the account is funded, the same test opens a $12 ETH long, closes it and prints both order ids |
| Signed entry + SL + TP (`normalTpsl`) | Same reply, same signer: the trigger-order group is signed correctly |
| Telegram signal to priced plan | `BTC long 0.001 SL <mark-3%>` priced against the live BTC mark with one SL trigger |
| Telegram Bot API | No token: `Setup required: TELEGRAM_BOT_TOKEN …`. A bad token: Telegram's 401 surfaces as "TELEGRAM_BOT_TOKEN was rejected by Telegram" |
| Telegram bot live (getMe + long polling) | **Skipped: BLOCKED on `TELEGRAM_BOT_TOKEN`** |
| Telegram reply lands in a real chat | **Skipped: BLOCKED on `TELEGRAM_BOT_TOKEN` and `TELEGRAM_TEST_CHAT`** |
| whisper.cpp | macOS `say` speaks "Close half the long." into a file, ffmpeg converts it to the G2 format (16 kHz s16le mono), whisper returns "Close half the long." in about 1.1 s (ggml-small, CPU) |
| Claude intent | "uh, get me out of like half of that bitcoin thing" becomes `close BTC 0.5`; "send all my USDC to my friend" becomes `unknown` |
| HeliosApp end to end | Typed command to priced proposal to `confirm` to the exchange; the second confirm of the same id is refused ("already sent") |

## Simulator runs

Run with the official `@evenrealities/evenhub-simulator` 0.9.5 and its automation API (`--automation-port 9898`): inputs sent with `POST /api/input`, frames saved with `GET /api/screenshot/glasses`. Frames are in `docs/screens/` and in the build notes folder.

| Flow | Seen on the lens |
|---|---|
| Watch mode, real testnet address with 3 positions | Header equity and total uPnL; SOL/BTC/ETH rows; swipe moves the ▶ cursor and brightness |
| Tap in watch mode | "Watch-only. Setup required: HL_PRIVATE_KEY to trade" |
| Trade mode, unfunded key | "SETUP REQUIRED: FUND TESTNET ACCOUNT" with the full address and the faucet rule (`docs/screens/01-setup-fund-address.png`) |
| Typed "long 20 dollars of ETH" | Confirm page: OPEN ETH LONG · $20, BUY 0.0119 ETH, worst price, notional, 30 s countdown |
| Double tap on confirm | "Cancelled · nothing was sent" |
| Pasted post "🟢 #ETH long $25 SL 1600 TP 1800" | Signal card: ETH LONG 0.0149 in large type, SL 1,600 · TP 1,800, worst fill |
| Tap on the signal card or confirm | Order signed (recovered locally), sent; "REJECTED BY HYPERLIQUID · Setup required: fund testnet account 0x3DcF…29cF … nothing was filled" (`07-rejected-unfunded.png`) |
| Pasted post with emoji "🟢🚀 #ETH long $25 SL 1600 TP 1900" | Signal card; the emoji never reach the lens (`03c-signal-emoji-post.png`) |
| Long press | `evenhub-simulator --list-audio-input-devices`: "No input devices available" on this Mac, so the lens shows "Mic unavailable · Use Hold to speak on the phone, or type" (`08-mic-unavailable.png`); voice is covered by the whisper test above |

Phone companion (headless Chrome over CDP, Nov 26): at 375 px and 768 px `scrollWidth == clientWidth`, and no element outside the lens mirror extends past the viewport. Driven flows: typed "long 20 dollars of ETH" → confirm → Tap → the fund-this-address rejection on the mirror and in the activity log; "Hold to speak" on a machine with no mic → "No microphone found on this device" on the phone and "Mic unavailable" on the lens; server stopped → red "Can't reach the Helios server" banner, server restarted → banner clears and the lens recovers without a tap.

## Not yet tested (needs Nick)

- A real fill and close on testnet: needs a funded testnet account (faucet requires a mainnet deposit on the same address).
- A real Telegram call and the reply under it: needs `TELEGRAM_BOT_TOKEN` (DM the bot, or add it to a channel as admin).
- Voice through the simulator, the phone's "Hold to speak", or glasses: needs a mic input (AirPods or an iPhone as Continuity mic work for the simulator; this Mac has none).
- Event rules re-check: on Nov 26 the DoraHacks page answered automated fetches with a human-verification wall, so the event rules quoted in HACKATHON_SUBMISSION_FORM.md are the ones read from the page on Nov 25.

## Nov 29, 2026 re-run

- `pnpm test`: 56 pass, 0 fail. These now include checks that a typed command is labelled "typed" and that the page after a yes says "sending to Hyperliquid".
- `pnpm film` ran end to end against Hyperliquid testnet and the official simulator:
  - `read`: watch mode on a public testnet account with BTC, SOL and ETH open.
  - `order`: the recorded command "Long 30 dollars of ETH." was transcribed by whisper.cpp as `Long 30 dollars of ETH.`, priced, confirmed by a simulator tap and **rejected by Hyperliquid: account unfunded**.
  - `signal`: a pasted test post was rejected the same way.
  - `refuse`: the stop on the wrong side was refused by the server, and a double tap cancelled the order.
  - Every process the run started was stopped.
