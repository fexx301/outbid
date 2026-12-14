# Outbid — *Bid more. Lock less.*

**Outbid turns any group chat into a live auction house where every accepted bid is funded, losing bidders can immediately reuse their money, and sellers get paid when the hammer falls.**

> **One `$25` testnet wallet. `$78` in cumulative funded bids. Four consecutive auctions. One winning purchase.**
> *(Measured live on CKB Pudge Testnet `fnn v0.10.1` channels — cumulative sequential Hold Invoice volume where losing bids unlock for reuse, not simultaneous purchasing power or realized revenue. Reproducible JSON evidence package: [docs/evidence-4lot-pudge-testnet.json](docs/evidence-4lot-pudge-testnet.json).)*

- **Live Hosted Demo (CKB Pudge Testnet · Fiber `v0.10.1`):** **[https://outbid-fiber.fly.dev](https://outbid-fiber.fly.dev)**
- **Shareable Multiplayer Show Room:** **[https://outbid-fiber.fly.dev/drop/7K2P](https://outbid-fiber.fly.dev/drop/7K2P)**
- **Live Reproducible Evidence Export API:** **[https://outbid-fiber.fly.dev/api/evidence/export](https://outbid-fiber.fly.dev/api/evidence/export)**
- **Scaling Architecture & Operating Economics:** **[docs/ECONOMICS.md](docs/ECONOMICS.md)**
- **Pudge Testnet xUDT (`RUSD` test asset) Mint & Funding TXs:** [0x7c696a3f…49d274d0](https://pudge.explorer.nervos.org/transaction/0x7c696a3f1606e3f29fb2b3a8082115f524d207b1ca9874faf0f495d249d274d0) · [0xd4489185…bb86f1ae](https://pudge.explorer.nervos.org/transaction/0xd44891857b75fbd4fdcd4fbb8aea15bba482c4d4def8bee4b6b4ac25bb86f1ae)
- **Dual-Funded Channel A (`Seat 1 · 25.00 ↔ 15.00 RUSD`):** [0x9ec2e652…4cbe6f9a](https://pudge.explorer.nervos.org/transaction/0x9ec2e65256a29c6a2fdd1f26ad6ac5ebf7ff0612235c15607a42ce864cbe6f9a)
- **Dual-Funded Channel B (`Seat 2 · 25.00 ↔ 15.00 RUSD`):** [0x6f4a0625…466133a5](https://pudge.explorer.nervos.org/transaction/0x6f4a062551ed7ef575848d9758185ef8524443d48761598a3a61231c466133a5)
- **Dual-Funded Channel C (`Seat 3 · 25.00 ↔ 15.00 RUSD`):** [0x53e89c42…cde982a7](https://pudge.explorer.nervos.org/transaction/0x53e89c42c786c4993a1a7f22b1c11a2dc08d300aa13c5c5fbd26d2a7cde982a7)

---

## The Problem & Product Thesis

Independent collectible sellers running recurring flash auctions in Telegram, Discord, Instagram Live, and TikTok Live deal with two persistent payment failures:

1. **Unpaid & declined winning bids:** Chat-based "claim/mine" auctions leave sellers chasing winners manually after the stream and relisting unpaid items; even centralized card-based auction marketplaces like [Whatnot document recurring declined and failed auction payments](https://help.whatnot.com/hc/en-us/articles/37362462405261-Fix-a-payment-issue-or-declined-payment).
2. **Stacked payment holds across consecutive lots:** Debit/card pre-authorizations can hold funds across multiple losing bids for days, while L1 auction smart contracts charge gas on losing bids and expose every bidder's wallet balance publicly mid-auction.

**Outbid Live** solves both with Nervos Fiber Network Hold Invoices (`payment_hash` without preimage):

- **Three cleanly separated experiences:**
  1. **Live Drop (default `/` & `/drop/7K2P`):** Consumer-first multiplayer buyer & spectator room. Scan the room QR, pick a nickname, join an independent funded testnet seat (`Seat 1–3`), compete live with crowd reactions, configure **Deterministic Cross-Lot Outbid Autopilot** (per-lot maxes under a hard spending cap & max-wins limit that automatically reuses unlocked Fiber funds across consecutive lots), and carry your available balance into the next lot.
  2. **Seller Studio (`?view=seller`):** Add physical or instant-digital items to a continuous show, choose seller-controlled incentive tiers (**Classic 0% · Boost 5% · Supercharge 15% · Custom + Max Rebate Budget Cap** with pre-publish payout previews), monitor **100% event-derived show telemetry** (actual settlement rate, cross-lot human return rate separated from Auto-Rival bids, confirmed rebate payouts, and live Fiber Liquidity Reuse ratio), launch the clean OBS/TikTok broadcast overlay (`?view=overlay`), and fulfill paid orders (shipping tracking + one-time in-person pickup QR verification).
  3. **Fiber Inspector (`?view=inspector`):** One click away for technical judges — live 4-node dual-funded Channel HUD, Guided Judge Playground, concurrent External Fiber Wallet QR invoices (up to 8 simultaneous open QRs per lot + `keysend` return pubkey rebates), Adversarial Refusal Suite, and raw `fnn v0.10.1` JSON-RPC stream.
- **Seller-Signed Portable Receipts (`ECDSA P-256`):** Every settled hammer mints a portable JSON receipt whose canonical manifest (`lotId`, `title`, `seller`, `winner`, `amount`, `paymentHash`, `redemptionCode`, `settledAt`) is signed by the seller's persisted **ECDSA P-256** key (IEEE P1363 format), verifiable 100% offline in browser WebCrypto alongside `SHA-256(payment_preimage) === payment_hash`.
- **Continuous multi-lot shows:** When a lot settles, Outbid generates a shareable win/participation card, unlocks fulfillment (digital certificate download or physical shipping/pickup QR), and automatically advances the room to the next lot while carrying every participant's unlocked Fiber purchasing power forward.
- **Prior art & differentiation:** Outbid's optional outbid-rebate mechanic builds on the [GBM Bid-to-Earn auction](https://equippo-demo.gbm.auction/terms-of-use) concept, adapted to off-chain Nervos Fiber payment channels so losing bids unlock quickly without gas fees, without stacked card holds, and without exposing bidder balances on-chain across an entire multi-lot show.
- **Scaling & Unit Economics:** See **[docs/ECONOMICS.md](docs/ECONOMICS.md)** for the 100+ viewer `@nervosnetwork/fiber-js` WASM + JoyID + LSP routing architecture, CKB L1 amortized cost breakdown, Whatnot (~11.5%) vs. Outbid (1.5–2.0%) take-rate comparison, and seller rebate break-even math.

---

## Explicit Live vs. Bounded Disclosure

Every interactive feature in the hosted application runs live against real `fnn Fiber v0.10.1` nodes on CKB Pudge Testnet (no simulated payment tabs remain in the app). The exact scope and boundaries of what is proven:

| Component | Status | Exact Technical Scope & Boundaries |
|---|---|---|
| CKB chain & Fiber nodes (`fnn v0.10.1`) | **LIVE** | 4 real `fnn Fiber v0.10.1` nodes (`seller`, `bidder_a`, `bidder_b`, `bidder_c`) on CKB Pudge Testnet (or local `ckb 0.210.0` devnet). |
| Channel asset (`RUSD` label) | **LIVE TESTNET xUDT** | Hosted Pudge deployment uses a **seller-minted CKB Pudge Testnet xUDT test asset** labelled `RUSD` (`scripts/setup-testnet.mjs`, TX `0x7c696a3f...`). It uses the exact same `funding_udt_type_script` / `udt_type_script` Fiber xUDT path and swaps directly to official mainnet/testnet `USDI`/`RUSD` via config without code changes. |
| Multiplayer bidder seats (`Seat 1–3`) | **LIVE MANAGED TESTNET WALLETS** | For zero-friction multi-phone judging, each quick-join seat maps to its own dedicated live Pudge Testnet `fnn` node and dual-funded UDT channel (`$25.00` bidder / `$15.00` seller). Self-custodial users can also bid concurrently via **External Fiber Wallet QR** (up to 8 simultaneous open Hold Invoices per lot). Production passkey/self-custody onboarding (`@nervosnetwork/fiber-js` + JoyID) is the planned post-hackathon wallet layer. |
| Funded Hold-Invoice locks & outbid release | **LIVE** | Every accepted bid confirms `get_invoice === Received` on the seller's `fnn` node before entering the leaderboard, eliminating unpaid winning bids (other commerce risks such as physical shipping disputes are addressed via fulfillment confirmation rather than HTLCs alone). When outbid, `cancel_invoice` releases the prior HTLC (`InvoiceCancelled`). Observed unlock latency was ~17 ms on local devnet and ~68–74 ms on hosted Pudge Testnet (depends on network/node conditions). |
| Seller-controlled outbid rebates | **LIVE (SETTLED AT HAMMER)** | Rebates (`Classic 0%`, `Boost 5%`, `Supercharge 15%`, or `Custom` with an optional dollar budget cap) **accrue** when a bidder is outbid and **settle over Fiber at hammer strike** (`send_payment` invoice or `keysend: true`, `0x0` observed direct-channel fee). |
| Seller-signed receipt & fulfillment | **LIVE** | `settle_invoice` reveals the 32-byte `payment_preimage`, and the seller's persisted **ECDSA P-256** key signs the canonical manifest (`lotId`, `seller`, `winner`, `amount`, `paymentHash`, `redemptionCode`, `settledAt`). The browser independently verifies all three offline via WebCrypto (`SHA-256(preimage)`, `SHA-256(manifest)`, and `ECDSA-P256` signature) and exports a portable `.json` receipt. Digital drops unlock an instant downloadable verified SVG Collector Pass; physical drops flow through `Paid → Details Submitted → Shipped / Pickup QR → Completed` persisted atomically to `/data/state.json`. |
| Cross-lot Outbid Autopilot | **LIVE (DETERMINISTIC)** | Zero-LLM deterministic purchasing-power manager: seated bidders set per-lot maximums (combined targets may exceed wallet balance) under one hard spending cap & max-wins limit. When outbid, released Fiber liquidity automatically funds counter-bids or upcoming lots. |
| Event-derived seller & buyer analytics | **LIVE (ZERO HARDCODED METRICS)** | `unpaidWinningBids` and `settlementRatePct` are derived directly from actual `settle_invoice` outcomes; `manualBidsCount`, `autopilotBidsCount`, and `botBidsCount` (Auto-Rival) are reported separately; `repeatBidders` counts strictly distinct human-controlled accounts bidding across `>= 2` distinct lots; Fiber Liquidity Reuse divides cumulative volume by each wallet's **actual captured starting channel balance** (never hardcoded), and `GET /api/evidence/export` exports the full verifiable show audit log. |
| Adversarial Refusal Suite | **3 LIVE RPC + 1 LOCAL GUARD** | 3 probes execute directly against live `fnn v0.10.1` nodes (`Invoice is still open`, `Hash mismatch` + refund, parallel `Promise.all` race `InvoiceCancelled`). The 4th check (`INCREMENT_BELOW_REBATE_FLOOR`) is a **local pre-invoice arithmetic guard** verifying sub-minimum rejection and single-party self-outbid net loss (it does not claim to rule out every multi-party collusion game). |
| Native video hosting & carrier APIs | **OUT OF SCOPE** | Outbid embeds alongside IG Live, TikTok, YouTube, or Discord via `?view=overlay` rather than competing with video platforms, and tracks seller shipping notes / in-person pickup QR codes without third-party courier webhooks. |

---

## Decisive 3-Phone Multiplayer Test (Try It Live)

1. Open **[https://outbid-fiber.fly.dev](https://outbid-fiber.fly.dev)** on Phone/Browser 1 → click **Join Drop** → enter `Ada` (claims **Seat 1 · Node A**, `$25.00` live Fiber channel).
2. Tap **Invite QR** and scan **[https://outbid-fiber.fly.dev/drop/7K2P](https://outbid-fiber.fly.dev/drop/7K2P)** on Phone 2 (`Tobi` → **Seat 2 · Node B**) and Phone 3 (`Femi` → **Seat 3 · Node C**).
3. Bid live against each other on **Lot 1 (1996 Holo Dragon #006 Slab)** — watch outbid funds become available again immediately (`cancel_invoice`) and re-bid across `$10 → $12 → $14 → $16` with zero stacked holds.
4. Let the 10-second Popcorn clock finish (or strike hammer in **Seller Studio**) → watch rebates settle to outbid bidders, submit delivery details or verify the one-time pickup QR (`OB-XXXX-XXXX`), download a shareable Result Card PNG, and continue into **Lot 2** (or **Lot 4**, the instant-download **Fiber Genesis VIP Pass**) with every participant's balance carried forward.
5. Open **Seller Studio** to inspect real event-derived show revenue, repeat bidders, and paid order status — then click **Fiber Inspector** to verify live 4-node channel balances, Pudge Explorer TX links, concurrent External QR invoices, and the raw `fnn v0.10.1` JSON-RPC stream.

*(Testing solo on one screen? Toggle **"Testing solo? Auto-Rival: ON"** inside the Live Drop room or click **"Run 2s Outbid Proof"** inside Fiber Inspector.)*

---

## Observed `fnn v0.10.1` Engineering Findings

Encoded directly into [server/src/fiber/client.ts](server/src/fiber/client.ts) and [server/src/fiber/channels.ts](server/src/fiber/channels.ts):

1. `cancel_invoice` cancels `Received` Hold Invoices when no preimage is stored and dispatches `SettleHoldTlcSet` (`InvoiceCancelled`), freeing `offered_tlc_balance` immediately.
2. `list_channels` keeps `local_balance` unchanged during outgoing HTLC locks and reports them in `offered_tlc_balance`; real spendable capacity is `local_balance - offered_tlc_balance`.
3. Release `fnn v0.10.1` enforces `final_expiry_delta >= 9_600_000` ms (`0x927c00`).
4. `node_info` returns bare 66-hex compressed secp256k1 `pubkey` (`02.../03...`, no `0x` prefix), and `send_payment` with `keysend: true` + `udt_type_script` accepts both bare and `0x`-prefixed pubkeys.
5. `send_payment` `custom_records` requires flat `0x`-prefixed hex u32 keys (`{"0x1": "0x..."}`).
6. Dual-funded UDT channels work cleanly when the accepting node omits `auto_accept_amount` and calls `accept_channel` with `funding_amount`.

---

## Running Locally & Verifying Tests

```bash
npm install

# 1. Deterministic unit, Autopilot, ECDSA & reconciliation tests
npm run test:unit

# 2. Offline zero-dependency verification of the recorded 4-lot Pudge Testnet show evidence (18/18 checks)
node scripts/verify-evidence.mjs docs/evidence-4lot-pudge-testnet.json

# 2. Live 4-node fnn v0.10.1 + ckb 0.210.0 devnet integration suite
npm run test:live

# 3. Run full app locally against 4 live Fiber nodes
npm run fiber:up      # Terminal 1
npm run build && npm start  # Terminal 2 -> http://127.0.0.1:3000
```
