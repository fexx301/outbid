# Outbid

**Live Hosted Demo (CKB Pudge Testnet · Fiber `v0.10.1`):** **[https://outbid-fiber.fly.dev](https://outbid-fiber.fly.dev)**

- **Pudge Testnet xUDT (`RUSD`) Mint & Funding TX:** [0x7c696a3f…9d274d0](https://pudge.explorer.nervos.org/transaction/0x7c696a3f1606e3f29fb2b3a8082115f524d207b1ca9874faf0f495d249d274d0)
- **Dual-Funded Channel A (`25.00` ↔ `15.00 RUSD`):** [0x9ec2e652…4cbe6f9a](https://pudge.explorer.nervos.org/transaction/0x9ec2e65256a29c6a2fdd1f26ad6ac5ebf7ff0612235c15607a42ce864cbe6f9a)
- **Dual-Funded Channel B (`25.00` ↔ `15.00 RUSD`):** [0x6f4a0625…466133a5](https://pudge.explorer.nervos.org/transaction/0x6f4a062551ed7ef575848d9758185ef8524443d48761598a3a61231c466133a5)

**Win the drop, or get paid in milliseconds when you're outbid.**

Independent live-stream and group-chat collector sellers across IG Live, TikTok Live, Discord, Telegram, and WhatsApp lose **30%–50% of flash auction wins to "Joy Miners" / Bid-and-Run ghost bidders**. Card pre-authorizations stack cumulative holds on a buyer's bank account for 3–7 business days; L1/EVM auction contracts burn gas on losing bids and expose every bidder's remaining bankroll publicly on a block explorer.

Most auction tools chase ghost winners after the stream ends. **Outbid turns every bid into a live Nervos Fiber Network stablecoin Hold Invoice (`payment_hash` without preimage):**

1. **Zero ghost bids (Lock-Before-Cancel):** No bid hits the leaderboard until the seller's `fnn` node confirms `get_invoice === Received` on a real UDT HTLC.
2. **Sub-100ms zero-fee outbid unlock (`cancel_invoice`):** The moment a higher Hold Invoice locks, `cancel_invoice` fails the previous leader's HTLC (`InvoiceCancelled`) and immediately restores 100% of their spendable channel capacity (~17 ms on local devnet; ~74 ms on live hosted CKB Pudge Testnet)—proving zero stacked holds (e.g., bidding `$12` then `$16` on a `$25` channel without ever locking `$28`).
3. **Bid-to-Earn 15% outbid rebates:** Every outbid bidder accrues 15% of the bid increment above their bid, streamed automatically over dual-funded Fiber UDT channels (`0x0` fee) the millisecond `settle_invoice` strikes the hammer. Self-outbidding strictly loses 85% of the increment.
4. **Offline-verifiable Claim Pass:** At `00:00` (with a 10-second Popcorn Anti-Snipe reset), `settle_invoice` reveals the winning 32-byte `payment_preimage`, verifiable in any browser via WebCrypto `SHA-256(payment_preimage) === payment_hash`.

---

## Live vs. Simulated Disclosure

| Component | Status | Evidence & Notes |
|---|---|---|
| CKB chain & Fiber nodes (`fnn v0.10.1`) | **LIVE** | 3 real `fnn Fiber v0.10.1` nodes (`seller`, `bidder_a`, `bidder_b`) on CKB (`ckb 0.210.0` local devnet with Fiber RISC-V contracts, or CKB Pudge Testnet via `.env`). |
| Dual-funded UDT stablecoin channels (`RUSD`) | **LIVE** | Real `open_channel` (`25.00 RUSD`) + `accept_channel(funding_amount = 15.00 RUSD)` giving instant two-way liquidity for both bids and outbid rebates. |
| Hold Invoices (`new_invoice` with `payment_hash` only) | **LIVE** | Real `send_payment` (with `custom_records`) → `get_invoice === Received` (~20–26 ms local devnet; ~30–72 ms hosted Pudge Testnet). |
| Instant outbid release (`cancel_invoice`) | **LIVE** | Real `cancel_invoice` rolling back `Received` HTLCs (`InvoiceCancelled` in ~17 ms devnet / ~74 ms hosted Pudge Testnet; `$12 -> $16` on a `$25` channel verified live). |
| Hammer settlement (`settle_invoice`) & 15% rebates | **LIVE** | Real preimage reveal (~6–18 ms) + off-chain `send_payment` rebate burst (`$0.30 RUSD`, fee `0x0`, ~65–92 ms) for both managed bidders and external Fiber wallets (via `keysend: true` return pubkey or return invoice) + WebCrypto `SHA-256` Claim Pass verification. |
| Atomic state persistence (`/data/state.json`) | **LIVE** | Created custom drops, bid history, active hold preimages, settled Claim Passes, and refusal logs persist atomically across container restarts on Fly.io's persistent volume. |
| Mobile Drop & OBS Browser Source Overlay (`?view=mobile`, `?view=overlay`) | **LIVE** | Interactive 9:16 buyer mobile live-drop view wired to live Fiber HTLCs plus a drop-in OBS/TikTok LIVE Studio lower-third widget synced via SSE. |
| Adversarial Refusal Lab (4 live checks) | **LIVE** | Clickable UI controls calling real `fnn` nodes (`Invoice is still open`, `Hash mismatch`, parallel `Promise.all` race `InvoiceCancelled`, wash-bid floor). |
| BTC Lightning (`CCH`) Cross-Asset Bid Tab | **SIMULATED QUOTE** | Explicitly badged `SIMULATED BTC-LN CCH QUOTE · SETTLES VIA LIVE FIBER UDT HTLC` unless connected to a live Bitcoin Signet LND peer. |
| Physical shipping / courier webhooks | **OUT OF SCOPE** | Issues a cryptographically signed Claim Pass bound to `payment_preimage` rather than calling DHL/J&T shipping APIs. |

---

## Why Fiber Network Is Load-Bearing

| Fiber / CKB Capability | What Breaks Without It |
|---|---|
| UDT Stablecoin Channels (`funding_udt_type_script`, `udt_type_script`) | Bitcoin Lightning channels only route volatile sats; live-stream sellers price drops in stable dollars (`$10`, `$16 RUSD`). |
| Hold Invoices + `cancel_invoice` on `Received` TLCs | Debit card pre-auths stack across re-bids and freeze funds for 3–7 days; L1 escrows charge gas on losing bids and stall 10-second sniper clocks. |
| Dual-Funded Channels (`accept_channel` `funding_amount`) | Enables the seller node to stream `$0.30` zero-fee outbid rebates back over the exact same channel at hammer time. |
| Off-Chain Channel Privacy | On-chain EVM/Solana auction contracts expose every bidder's exact wallet balance on block explorers mid-auction, destroying bankroll privacy. |
| `settle_invoice` Preimage Reveal + `custom_records` | Binds payment settlement, lot metadata, and the offline-verifiable Claim Pass into one atomic cryptographic step. |

---

## Observed `fnn v0.10.1` Findings (From Live Probe)

All six findings were observed directly against native `fnn Fiber v0.10.1 (d9b6bbd)` and are encoded into [server/src/fiber/client.ts](server/src/fiber/client.ts) and [server/src/fiber/channels.ts](server/src/fiber/channels.ts):

1. `rpc/invoice.rs` doc comment says `cancel_invoice` only cancels `Open` invoices, whereas `network.rs:4937-4952` cancels `Received` Hold Invoices when no preimage is stored and dispatches `SettleHoldTlcSet` (`InvoiceCancelled` confirmed live in 16.76 ms).
2. `list_channels` keeps `local_balance` unchanged while an outgoing Hold Invoice HTLC is locked and reports the lock in `offered_tlc_balance`; spendable balance is `local_balance - offered_tlc_balance`.
3. Release `fnn v0.10.1` enforces `final_expiry_delta >= 9_600_000` ms (`0x927c00`).
4. `node_info` returns `pubkey` (not `node_id`), and `list_channels` uses PascalCase `state_name` (`"ChannelReady"`).
5. `send_payment` `custom_records` requires flat `0x`-prefixed hex u32 keys (`{"0x1": "0x..."}`).
6. Dual-funded UDT channels work natively when the accepting node omits `auto_accept_amount` and calls `accept_channel` with `funding_amount`.

---

## 60-Second Judge Path

1. Open the app on **1996 Holo Dragon #006 Slab** (`Judge (Node A)` starts with **`$25.00 RUSD` spendable**).
2. Click **`Lock Bid $10.00 RUSD`** (or jump `+$2` to **`$12.00`**) → watch `Locked HTLC` jump to `$12.00` and `Spendable` drop to `$13.00` in ~25 ms.
3. Wait 2 seconds (with **Rival Bot: ON**, or click **`Rival Bid Now`**) → Rival `Node B` locks `$14.00 RUSD` → watch the emerald **`OUTBID & UNLOCKED IN ~17ms`** banner flash as your `$12.00` restores to `$25.00` Spendable **and `+$0.30 RUSD` rebate accrues**.
4. Immediately click **`Lock Bid $16.00 RUSD`** (`$12 + $16 = $28 > $25` total channel balance — proving zero stacked holds live!).
5. Click **`Strike Hammer`** (or let the 10-second Popcorn countdown reach `00:00`) → `settle_invoice` reveals the winning preimage, streams real `$0.30` zero-fee RUSD rebates to outbid bidders, and opens the **Claim Pass** where **`Verify SHA-256 Preimage Locally`** runs WebCrypto `SHA-256(preimage) === payment_hash`.
6. Scroll to the **Live Adversarial Refusal Lab** and click all 4 attacks while watching the live `fnn v0.10.1` JSON-RPC stream.
7. Toggle **`Mobile / OBS`** in the header to test the 9:16 buyer live-stream view and launch the standalone **`?view=overlay`** OBS Browser Source widget, or switch to **`External QR`** to mint a self-custody Hold Invoice armed with a Fiber `keysend` return pubkey.

---

## Running Locally & Verifying Tests

```bash
npm install

# 1. Deterministic unit tests (wash-bid math, popcorn timer, SHA-256 binding)
npm run test:unit

# 2. Live 3-node fnn v0.10.1 + ckb 0.210.0 integration suite (boots devnet, runs tests, tears down)
npm run test:live

# 3. Run full app locally against 3 live Fiber nodes
# Terminal 1: keep 3-node CKB + Fiber devnet running
npm run fiber:up

# Terminal 2: build & start Outbid on http://127.0.0.1:3000
npm run build && npm start
```

### Deploying Against CKB Pudge Testnet (`RUSD`)

Generate 3 fresh `ckt1...` addresses, fund them with testnet CKB (`https://faucet.nervos.org`) and testnet `RUSD`, then copy `.env.example` to `.env` with `FIBER_NETWORK=testnet`, `FIBER_CURRENCY=Fibt`, your 3 `fnn` RPC URLs, and Pudge `RUSD` script parameters:

```bash
npm run testnet:keys
```
