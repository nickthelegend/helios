# Testing

All counts are from real runs on Nov 25, 2026 (Node 26.5, macOS). No test mocks an external API: the live suite talks to the real Hyperliquid testnet, the real Telegram Bot API, local whisper.cpp and Claude. Tests whose credential is missing are skipped with the exact item named, never passed.

| Suite | Command | Tests | Pass | Skip | Fail |
|---|---|---|---|---|---|
| core: intent parser | `pnpm --filter @helios/core test` | 9 | 9 | 0 | 0 |
| core: order builder (incl. sweep vs `@nktkas/hyperliquid` utils) | same | 9 | 9 | 0 | 0 |
| core: HUD layouts (firmware font metrics) | same | 7 | 7 | 0 | 0 |
| core: Telegram signal parser and card | same | 10 | 10 | 0 | 0 |
| server: unit (env, proposals, errors, WAV, Telegram updates) | `pnpm --filter @helios/server test` | 6 | 6 | 0 | 0 |
| server: live (testnet, Telegram, whisper, Claude) | `pnpm test:live` | 10 | 9 | 1 | 0 |
| **Total** | | **51** | **50** | **1** | **0** |

`pnpm test` runs the two offline suites (41 tests). `pnpm test:live` needs network.

## What the live suite proves

| Test | Result on Nov 25 |
|---|---|
| Testnet market data | BTC, ETH and 20+ perps with live marks from `metaAndAssetCtxs` |
| Account read | Signer `0x3DcFd39613C18b489aC3C69aBD950c4f0c6129cF`, value 0, no positions |
| Signed IOC order | Exchange reply: `User or API Wallet 0x3dcf…29cf does not exist.` Hyperliquid recovers the signer from the signature, so our own address in the reply shows the action hash and EIP-712 signature are valid. **Fill blocked: account unfunded.** If the account is funded, the same test opens a $12 ETH long, closes it and prints both order ids |
| Signed entry + SL + TP (`normalTpsl`) | Same reply, same signer: the trigger-order group is signed correctly |
| Telegram signal to priced plan | `BTC long 0.001 SL <mark-3%>` priced against the live BTC mark with one SL trigger |
| Telegram Bot API | No token: `Setup required: TELEGRAM_BOT_TOKEN …`. A bad token: Telegram's 401 surfaces as "TELEGRAM_BOT_TOKEN was rejected by Telegram" |
| Telegram channel live | **Skipped: BLOCKED on `TELEGRAM_BOT_TOKEN`** |
| whisper.cpp | macOS `say` speaks "Close half the long." into a file, ffmpeg converts it to the G2 format (16 kHz s16le mono), whisper returns "Close half the long." in about 1.2 s (ggml-small, CPU) |
| Claude intent | "uh, get me out of like half of that bitcoin thing" becomes `close BTC 0.5`; "send all my USDC to my friend" becomes `unknown` |
| HeliosApp end to end | Typed command to priced proposal to `confirm` to the exchange; the second confirm of the same id is refused ("already sent") |

## Simulator runs

Run with the official `@evenrealities/evenhub-simulator` 0.9.5 and its automation API (`--automation-port 9898`): inputs sent with `POST /api/input`, frames saved with `GET /api/screenshot/glasses`. Frames are in `docs/screens/` and in the build notes folder.

| Flow | Seen on the lens |
|---|---|
| Watch mode, real testnet address with 3 positions | Header equity and total uPnL; SOL/BTC/ETH rows; swipe moves the ▶ cursor and brightness |
| Tap in watch mode | "Watch-only. Setup required: HL_PRIVATE_KEY to trade" |
| Trade mode, unfunded key | "Testnet account not funded" notice with the faucet rule |
| Typed "long 20 dollars of ETH" | Confirm page: OPEN ETH LONG · $20, BUY 0.0119 ETH, worst price, notional, 30 s countdown |
| Double tap on confirm | "Cancelled · nothing was sent" |
| Pasted post "🟢 #ETH long $25 SL 1600 TP 1800" | Signal card: ETH LONG 0.0149 in large type, SL 1,600 · TP 1,800, worst fill |
| Tap on the signal card | Order sent; Hyperliquid's rejection shown in full, wrapped, "nothing was filled" |
| Long press | Simulator log: "No input devices available" on this Mac, so the lens shows "Mic unavailable"; voice is covered by the whisper test above |

Phone companion: checked at 375 px with Chrome device emulation (`scrollWidth == clientWidth == 375`, no horizontal overflow).

## Not yet tested (needs Nick)

- A real fill and close on testnet: needs a funded testnet account (faucet requires a mainnet deposit on the same address).
- A real Telegram channel post: needs `TELEGRAM_BOT_TOKEN` and the bot added as admin of a channel.
- Voice through the simulator or glasses: needs a working mic input (any Mac with a mic, or G2 hardware).
