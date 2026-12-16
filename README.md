<div align="center">

<img src="docs/media/hero-banner.svg" alt="Outbid — Bid more. Lock less." width="100%" />

<br />

**Turn any group chat into a live auction house where every accepted bid is funded, losing bidders immediately reuse their balance, and sellers get paid when the hammer falls.**

<p>
  <a href="https://outbid-fiber.fly.dev"><strong>Try Live Auction</strong></a> ·
  <a href="https://outbid-fiber.fly.dev/drop/7K2P"><strong>Join Multiplayer</strong></a> ·
  <a href="docs/evidence-4lot-pudge-testnet.json"><strong>Verify Evidence</strong></a> ·
  <a href="docs/ECONOMICS.md"><strong>Economics</strong></a>
</p>

<img src="docs/media/outbid-live-demo.gif" alt="Outbid live multiplayer bidding, ~65ms outbid unlock, and ECDSA-signed settlement on CKB Pudge Testnet" width="100%" />

<br />

| $25.00 | $78.00 | 3.12× | 4 / 4 |
| :---: | :---: | :---: | :---: |
| **Captured starting balance** | **Cumulative funded bids** | **Liquidity reuse** | **Auctions settled** |

<sub>Recorded live on CKB Pudge Testnet (<code>fnn v0.10.1</code>) using seller-issued test xUDT assets. <code>$78.00</code> reflects sequential cumulative funded bids where losing bids unlock for reuse — not simultaneous purchasing power or realized revenue. Independently reproducible via <code>node scripts/verify-evidence.mjs</code>.</sub>

</div>

---

## The Problem

Independent collectible sellers running live flash auctions in Telegram, Discord, Instagram Live, and TikTok Live face two recurring payment failures:

1. **Unfunded bids and post-auction chasing:** Chat-based "claim / mine" auctions rely on informal promises, leaving sellers chasing winners via DM and relisting unpaid items. Even centralized card-based auction platforms such as [Whatnot document recurring declined and failed auction payments](https://help.whatnot.com/hc/en-us/articles/37362462405261-Fix-a-payment-issue-or-declined-payment).
2. **Trapped buyer liquidity across consecutive lots:** Debit and card authorizations can freeze losing bidders' funds across multiple lots for days, while L1 on-chain escrow contracts charge gas on losing bids and expose bidders' balances publicly mid-auction.

**Outbid** binds every accepted bid to a live **Nervos Fiber Network Hold Invoice** (`payment_hash` without revealing the preimage). When someone outbids you, the seller node cancels your prior Hold Invoice (`cancel_invoice`) — releasing your funds off-chain with zero gas so the same wallet can immediately bid again or roll into the next lot.

---

## Try It in 60 Seconds

### Option A — 3-Phone Live Multiplayer (Recommended)
1. Open **[outbid-fiber.fly.dev/drop/7K2P](https://outbid-fiber.fly.dev/drop/7K2P)** on Device 1, tap **Join Drop**, and enter a display name (claims funded Pudge Testnet **Seat 1**).
2. Tap **Invite QR** and scan the room link from Devices 2 and 3 (**Seats 2 & 3** — each backed by its own live `fnn v0.10.1` channel).
3. Bid against each other on **Lot 1** (`1996 Holo Dragon #006 Slab`). Watch outbid funds become available again in ~60–75 ms, carry into **Lots 2–4**, unlock the instant digital pass on **Lot 4**, and click **Verify Receipt** for local WebCrypto verification.

### Option B — Solo Reviewer Mode (One Screen)
1. Open **[outbid-fiber.fly.dev](https://outbid-fiber.fly.dev)**, claim **Seat 1**, and toggle **"Testing solo? Auto-Rival: ON"** inside the bidding card (or open **Fiber Inspector** → **Run 2s Outbid Proof**).
2. Place a bid and watch an unoccupied Fiber node counter-bid automatically so you can observe the live unlock, rebate accrual, and settlement flow solo.

---

## How a Real Buyer Joins

The three quick-join seats in the hosted demo are **managed testnet nodes** we run so judges can try multiplayer bidding on three phones without installing anything. A real buyer does not use them. There are two paths.

### Today — bring your own Fiber wallet (External QR)

1. Open **Fiber Inspector** (`?view=inspector`) → **Concurrent External Fiber Wallet QR**. Add a label and, optionally, a rebate target: a node pubkey (`02…`/`03…`, paid by `keysend`) or a `fibt…` invoice.
2. Tap **Mint Concurrent Hold Invoice**. Outbid mints a live Hold Invoice for the current minimum bid and shows it as a QR.
3. Pay it from your own `fnn` node. Your wallet needs a channel that can route the auction's UDT to the seller's node.
4. The bid counts only once Fiber reports the invoice `Received`. Your funds stay locked as an HTLC in **your own channel**, never in an Outbid account. If you are outbid, the seller node calls `cancel_invoice` and the HTLC returns to you. If you win, the hammer settles it, and an outbid rebate goes to your rebate target.
5. The browser that minted the QR owns the bid. If it wins, only that browser (and the seller) sees the pickup code and can submit delivery details.

A lot can hold up to **8 open External QRs** at once; past that, the oldest unpaid one is cancelled. **Honest status:** verified on a local `fnn v0.10.1` devnet, and on **Pudge Testnet on 16 Dec 2026** from an independent `fnn v0.10.1` node on a separate machine (run by the builder, not one of the demo seats). That node opened its own 25/15 RUSD channel to the hosted seller node, paid External QRs on the live site, was outbid and released twice on Lot 1 (receiving two `keysend` rebates), and won Lot 2 at $10 with its Hold Invoice settled to the seller (its `send_payment` returned `Success` with the preimage). The hosted seller node's p2p port is not public yet, so that node connected through a private tunnel to the Fly machine; a public listener is needed before outside wallets can open channels directly. It has not yet been paid by a third-party wallet.

### Who funds the channels

| Side | Hosted demo | Production plan ([docs/ECONOMICS.md](docs/ECONOMICS.md)) |
|---|---|---|
| **Buyer** | Each managed seat has a dual-funded `$25` channel to the seller. | The buyer funds **one** channel to an Outbid/ecosystem LSP once and reuses it across every seller and show. No channel per seller. |
| **Seller** | The seller pre-funds `$15` on each seat channel. This is the outbound side that pays rebates. | The LSP opens one inbound UDT channel to the seller (JIT liquidity, backed by settlement volume or a refundable deposit). |
| **On-chain cost** | One CKB L1 open per channel. | Open and cooperative close are each `< $0.005` per transaction, amortised over many shows. Each UDT channel locks ~99–142 CKB of cell capacity, refunded on cooperative close. |

### Planned — no `fnn` node needed

A browser light node (`@nervosnetwork/fiber-js`) with a JoyID passkey is the first step: a buyer funds once with USDI/RUSD, with no seed phrase. For audiences who have never heard of CKB, the next step is an embedded wallet with a fiat on-ramp, shown simply as an "Outbid Show Balance". Neither is built yet; see **Live vs. Planned Capabilities** below.

## One Budget. Four Auctions.

Over a single auction, fast cancellation is a smooth UX detail. Across a multi-lot live show, **immediately reusable off-chain purchasing power** becomes a new product category.

With **Deterministic Cross-Lot Outbid Autopilot** (zero LLM, pure engine rules), a buyer configures per-lot maximums across an entire show under **one hard spending cap** and a **maximum wins limit**. Whenever they are outbid, Fiber releases their balance and Autopilot redeploys it automatically on the same or upcoming lots.

In our archived 4-lot Pudge Testnet run ([docs/evidence-4lot-pudge-testnet.json](docs/evidence-4lot-pudge-testnet.json)), **Ada** started with a captured **$25.00** balance, armed Autopilot across all 4 lots under a **$25.00** hard cap (`maxWins: 1`), and competed against two other seated bidders:

| Auction | Incentive Mode | Ada's Funded Bids | Outcome | Ada's Settled Rebates | Balance After Lot |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Lot 1 · 1996 Holo Dragon #006 Slab** | Supercharge `15%` | `$10 + $14 + $18 = $42.00` | Outbid & Released | `+$0.90` | `$25.90` |
| **Lot 2 · 1994 Brushed Aluminum Walkman** | Boost `5%` | `$8 + $10 = $18.00` | Outbid & Released | `+$0.10` | `$26.00` |
| **Lot 3 · Vintage Charcoal Detroit Jacket** | Classic `0%` | `$12.00` | Outbid & Released | `$0.00` | `$26.00` |
| **Lot 4 · Fiber Genesis VIP Break Pass** | Boost `5%` | `$6.00` | **Won (Auto-Paused)** | `$0.00` | **`$20.00`** |
| **Show Total** | — | **`$78.00` (`3.12×`)** | **6 releases · 1 win** | **`+$1.00`** | **`$20.00` (`$6.00` spent)** |

<p align="center">
  <img src="docs/media/autopilot-plan.png" alt="Outbid Autopilot — My Auction Plan modal configuring 4-lot maximums under a $25 hard spend limit" width="88%" />
</p>

> Every seated buyer also sees a live **Your Auction Plan / Your Show Results** ledger directly inside the Live Drop room showing starting balance, cumulative funded bids, currently locked amount, purchases, rebates received, capital reuse multiple, pause reason, and a one-click **Pause Autopilot Immediately** button.

---

## Buyer & Seller Experience

Outbid separates the consumer room, seller operations, and technical inspection into three dedicated views: **Live Drop** (`/`), **Seller Studio** (`?view=seller`), and **Fiber Inspector** (`?view=inspector`), plus a transparent **OBS / TikTok LIVE Broadcast Overlay** (`?view=overlay`). Seller actions (creating or resetting lots, ending a contested lot, incentives, dispatch) need the seller key (`OUTBID_SELLER_KEY`, opened once as `?view=seller&key=…`); buyers can still replay a finished show (once no auction is mid-flight and every submitted order is completed) and end a lot in solo mode.

### Live Buyer Room (Desktop & Mobile)

<table>
  <tr>
    <td width="73%" valign="top">
      <img src="docs/media/desktop-live-room.png" alt="Outbid Live Drop desktop buyer room showing 3 seated participants, live countdown, and 68.8ms outbid unlock banner" width="100%" />
      <p align="center"><sub><strong>Desktop Live Drop</strong> — 3 active seats, live countdown, <code>68.8ms</code> outbid release banner, Autopilot strip, and multi-lot lineup.</sub></p>
    </td>
    <td width="27%" valign="top">
      <img src="docs/media/mobile-buyer-view.png" alt="Outbid Live Drop mobile 390px buyer view" width="100%" />
      <p align="center"><sub><strong>Mobile (390px)</strong> — Join via QR, see live seats &amp; balance, bid cleanly on phone.</sub></p>
    </td>
  </tr>
</table>

### Seller Studio & Portable ECDSA-P256 Receipts

<table>
  <tr>
    <td width="55%" valign="top">
      <img src="docs/media/seller-studio.png" alt="Outbid Seller Studio showing event-calculated net proceeds, settlement rate, bid breakdown, liquidity reuse, and order fulfillment" width="100%" />
      <p align="center"><sub><strong>Seller Studio</strong> — Metrics calculated from recorded auction events: net proceeds, settlement rate, manual vs. autopilot vs. rival breakdown, incentive tiers (<code>Classic 0%</code> / <code>Boost 5%</code> / <code>Supercharge 15%</code> + budget cap), and shipping / pickup QR fulfillment.</sub></p>
    </td>
    <td width="45%" valign="top">
      <img src="docs/media/ecdsa-receipt.png" alt="Seller-Signed Settlement Receipt modal verified locally via browser WebCrypto" width="100%" />
      <p align="center"><sub><strong>Seller-Signed Receipt</strong> — Local browser WebCrypto verification of <code>SHA-256(preimage)</code>, <code>SHA-256(manifest)</code>, and <code>ECDSA-P256</code> seller signature + portable <code>.json</code> export.</sub></p>
    </td>
  </tr>
</table>

---

## Why Fiber Network

| Capability | Group Chat + DMs | Card Marketplaces (e.g. Whatnot) | L1 On-Chain Escrow | **Outbid on Nervos Fiber** |
| :--- | :--- | :--- | :--- | :--- |
| **Funded bid gate** | Unfunded claims | Post-win card charge (can decline) | Escrowed on-chain | **Hold Invoice confirmed (`Received`) before leaderboard** |
| **Losing bid release** | N/A | Pre-auth holds can stack for days | L1 tx + gas required | **Off-chain `cancel_invoice` (~60–75 ms observed, $0 gas)** |
| **Multi-lot capital reuse** | Manual | Constrained by stacked holds | Gas per bid/refund | **Same `$25` wallet drove `$78` across 4 lots (`3.12×`)** |
| **Bidder privacy** | Public chat | Platform database | Public wallet balances on-chain | **Channel balances stay off-chain between peers** |
| **Stablecoin pricing** | Fiat / transfer | Fiat (~11.5% total fees) | Gas-heavy ERC-20 | **Native UDT channels (xUDT testnet → mainnet USDI/RUSD)** |
| **Outbid micro-rebates** | Impractical | Not supported | Gas exceeds sub-dollar rebates | **Optional `0% / 5% / 15%` settled over Fiber (`0x0` direct fee)** |

> **Prior art acknowledgment:** Outbid's optional outbid-rebate mechanic builds on the [GBM Bid-to-Earn auction](https://equippo-demo.gbm.auction/terms-of-use) concept, adapted for fast reusable off-chain Fiber HTLCs and seller-controlled budget caps.

---

## Architecture & Payment Lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant A as Seat 1 (Ada · fnn)
    participant S as Seller Room Engine + fnn
    participant B as Seat 2 (Tobi · fnn)

    Note over A,B: Lock-Before-Cancel inside per-lot CAS mutex
    A->>S: Place funded bid ($10.00)
    S-->>A: new_invoice(payment_hash only — preimage held server-side)
    A->>S: send_payment (locks $10.00 UDT HTLC)
    S->>S: Confirm get_invoice === Received → Promote Ada ($10.00)

    B->>S: Counter-bid ($12.00)
    S-->>B: new_invoice(payment_hash B)
    B->>S: send_payment (locks $12.00 UDT HTLC)
    S->>S: Confirm get_invoice(B) === Received
    S->>A: cancel_invoice(A) → InvoiceCancelled (~63ms unlock!)
    Note over A: $10.00 immediately spendable again + $0.30 rebate accrued

    Note over S,B: Hammer Strike (Popcorn clock expires or Seller settles)
    S->>B: settle_invoice(B, preimage_B) → Payment finalized
    S->>A: send_payment ($0.30 accrued outbid rebate · 0x0 direct fee)
    S->>B: Mint ECDSA-P256 Seller-Signed Receipt + Fulfillment / Digital Pass
```

---

## Verified Experiment Results

Every show can be exported as a self-contained JSON audit log (`GET /api/evidence/export?download=1`). The archived 4-lot Pudge Testnet run ([docs/evidence-4lot-pudge-testnet.json](docs/evidence-4lot-pudge-testnet.json)) is independently verified from raw event records — **without trusting precomputed summary fields** — by our zero-dependency script:

```bash
node scripts/verify-evidence.mjs docs/evidence-4lot-pudge-testnet.json
```

**Verified output (`25/25` independent checks passed, `0` failures):**
- **4/4 Settled Receipts:** Every lot's `SHA-256(payment_preimage) === payment_hash`, `SHA-256(manifestPayload) === manifest_sha256` (binding `lotId`, `winnerRole`, `winningAmountUnits`, `paymentHash`, `redemptionCode`; receipts issued after this run sign `sha256(redemptionCode)` instead, so the public receipt no longer reveals the pickup code), and `ECDSA-P256` seller signature (`ecdsa-p256:b7ed41c929888b46`) verified locally.
- **Bid Attribution Recalculated from Raw Events:** `13` funded bids (`6 manual · 7 autopilot · 0 demo_rival_bot`), `3` bidder seats, all operated by the builder in this recorded run (`2` of them bid across `≥ 2` distinct lots)), `63.3 ms` average unlock latency across `9` releases, `$160.00` total show bid volume.
- **Exact 4-Node UDT Supply & Channel Conservation (`$120.00 === $120.00`, `0` locked TLCs):**

| Node | Captured Start | Purchases | Paid Rebates | Computed Final | Actual `fnn` Final | Delta |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Seller** | `$45.00` | `+$51.00` gross | `-$1.65` (8 paid) | `$94.35` | **`$94.35`** | `0` |
| **Seat 1 (Ada · Autopilot)** | `$25.00` | `-$6.00` | `+$1.00` | `$20.00` | **`$20.00`** | `0` |
| **Seat 2 (Tobi)** | `$25.00` | `-$20.00` | `+$0.60` | `$5.60` | **`$5.60`** | `0` |
| **Seat 3 (Femi)** | `$25.00` | `-$25.00` | `+$0.05` | `$0.05` | **`$0.05`** | `0` |

---

## Economics & Distribution

See **[docs/ECONOMICS.md](docs/ECONOMICS.md)** for the full proposed business model, unit cost breakdown, and scaling blueprint:

- **Proposed production architecture for 100+ viewers:** Buyers do **not** run VPS nodes. In the proposed architecture, buyers run browser/mobile light nodes (`@nervosnetwork/fiber-js` WASM + JoyID passkeys) connected to a shared Fiber LSP hub (`Buyer ↔ LSP ↔ Seller`). The proposed architecture targets hundreds of concurrent viewers while minimizing active payment holds. Production concurrency and routing capacity remain to be benchmarked.
- **Proposed pricing vs. incumbents:** Proposed `$19/mo Pro Studio + 1.5% settled volume` (or `2.0%` pay-as-you-go) vs. Whatnot's ~`11.5%` combined commission and card fees (`~8% + 2.9% + $0.30`).
- **Seller-controlled rebate math:** Sellers default to **Classic (`0%`)** or opt into **Boost (`5%`)** / **Supercharge (`15%`)** with an optional dollar **Max Rebate Budget Cap** — at `5%`, a single extra `$2` bid on a `$30` item leaves the seller ahead on net proceeds.
- **Initial wedge:** Independent TCG, vinyl, vintage streetwear, and digital-collectible sellers already running recurring weekly drops inside Telegram and Discord communities with crypto-compatible buyers.

---

## Live vs. Planned Capabilities

All payment operations in the hosted app use live `fnn v0.10.1` Fiber nodes on CKB Pudge Testnet (no simulated payment tabs remain in the application).

| Component | Status | Scope & Honest Disclosure |
| :--- | :---: | :--- |
| **CKB & Fiber cluster (`fnn v0.10.1`)** | **Live** | 4 real `fnn Fiber v0.10.1` nodes (`seller`, `bidder_a`, `bidder_b`, `bidder_c`) on CKB Pudge Testnet. |
| **Channel asset (`RUSD` label)** | **Live Testnet xUDT** | Hosted demo uses a **seller-minted CKB Pudge Testnet xUDT test asset** labelled `RUSD` (`scripts/setup-testnet.mjs`). Mainnet `USDI`/`RUSD` would use the same `funding_udt_type_script` / `udt_type_script` path with a different config; mainnet is untested. |
| **Multiplayer seats & External QR** | **Live Managed Testnet + Self-Custodial QR** | Quick-join Seats 1–3 map to dedicated managed testnet `fnn` nodes (`$25` / `$15` dual-funded channels) for instant multi-phone testing. Self-custodial Fiber wallets can also bid concurrently via **External QR** (up to 8 open Hold Invoices per lot + `keysend` return pubkey rebates). The browser that mints an External QR owns that bid: if it wins, only that browser (and the seller) sees the pickup code and can submit delivery details. Verified on a local `fnn v0.10.1` devnet, and on Pudge Testnet from an independent builder-run node on a separate machine (outbid, released, rebated and a settled win, 16 Dec 2026); not yet paid by a third-party wallet. |
| **Funded bid gate & outbid release** | **Live** | Requires funded bids (`get_invoice === Received`) before leaderboard acceptance; outbid releases run live `cancel_invoice` (`~63–75 ms` observed on hosted testnet; network-dependent). |
| **Outbid Autopilot & rebates** | **Live (Deterministic)** | Zero-LLM cross-lot rules engine. Seller-configured rebates (`0% / 5% / 15% / Custom + cap`) accrue on outbid and settle over Fiber at hammer strike. |
| **Receipt verification & fulfillment** | **Live** | Local verification of `SHA-256(preimage)`, `SHA-256(manifest)`, and `ECDSA-P256` seller signature in browser WebCrypto + downloadable `.json` receipts; physical shipping / one-time pickup QR (`OB-...`) and instant SVG digital pass delivery persisted to `/data/state.json`. |
| **Adversarial refusal suite** | **3 Live RPC + 1 Local Guard** | 3 probes execute directly against live `fnn` nodes (`Invoice is still open`, `Hash mismatch`, parallel `Promise.all` race `InvoiceCancelled`). The 4th check (`INCREMENT_BELOW_REBATE_FLOOR`) is a local pre-invoice arithmetic guard verifying sub-minimum rejection and single-party self-outbid loss (does not claim to eliminate all multi-party collusion). |
| **Show analytics & evidence export** | **Live** | Metrics calculated from recorded auction events (captured starting balances, actual settlement outcomes, split `manual` / `autopilot` / `demo_rival_bot` counts). |
| **Browser WASM wallets & fiat on-ramp** | **Planned** | `@nervosnetwork/fiber-js` + JoyID passkey self-custody, LSP JIT liquidity routing, and fiat on-ramps are planned post-hackathon (detailed in [docs/ECONOMICS.md](docs/ECONOMICS.md)). |

---

## Local Development & Tests

### Zero-Binary Verification (Node.js 22+ Only)

```bash
npm install

# 1. Run deterministic unit, Autopilot, ECDSA & reconciliation test suite (22/22 tests)
npm run test:unit

# 2. Independently recalculate & verify the archived 4-lot Pudge Testnet run (25/25 checks)
node scripts/verify-evidence.mjs docs/evidence-4lot-pudge-testnet.json

# 3. Build TypeScript server + React frontend
npm run build
```

### Live 4-Node Local Devnet (Requires `ckb` + `fnn` Binaries)

To run the local Fiber cluster, install **[CKB `v0.210.0+`](https://github.com/nervosnetwork/ckb/releases)** (`ckb` in `PATH`) and **[Fiber Network Node `v0.10.1`](https://github.com/nervosnetwork/fiber/releases)** (`fnn` in `PATH`). **Use either Workflow A or Workflow B separately** — do not run `npm run test:live` while `npm run fiber:up` is active, because `test:live` stops, recreates, and tears down its own local devnet.

#### Workflow A — Run the Interactive Local App (2 terminals)
```bash
# Terminal 1 — boot local ckb devnet + 4 dual-funded fnn UDT nodes
npm run fiber:up

# Terminal 2 — build and start the web app at http://127.0.0.1:3000 (if port 3000 is taken: PORT=3100 npm start)
npm run build && npm start
```

#### Workflow B — Run the Self-Contained Live RPC Integration Suite (standalone)
```bash
# Stop any running fiber:up session first; this script creates and tears down its own devnet (2 live tests)
npm run test:live
```

---

## Technical Evidence Appendix

<details>
<summary><strong>1. CKB Pudge Testnet Explorer Proof Transactions</strong></summary>

<br />

- **xUDT (`RUSD` test asset) Mint & Funding TXs:**
  - [`0x7c696a3f1606e3f29fb2b3a8082115f524d207b1ca9874faf0f495d249d274d0`](https://pudge.explorer.nervos.org/transaction/0x7c696a3f1606e3f29fb2b3a8082115f524d207b1ca9874faf0f495d249d274d0)
  - [`0xd44891857b75fbd4fdcd4fbb8aea15bba482c4d4def8bee4b6b4ac25bb86f1ae`](https://pudge.explorer.nervos.org/transaction/0xd44891857b75fbd4fdcd4fbb8aea15bba482c4d4def8bee4b6b4ac25bb86f1ae)
- **Dual-Funded Channel A (`Seat 1 · bidder_a 25.00 ↔ seller 15.00`):**
  - [`0x9ec2e65256a29c6a2fdd1f26ad6ac5ebf7ff0612235c15607a42ce864cbe6f9a`](https://pudge.explorer.nervos.org/transaction/0x9ec2e65256a29c6a2fdd1f26ad6ac5ebf7ff0612235c15607a42ce864cbe6f9a)
- **Dual-Funded Channel B (`Seat 2 · bidder_b 25.00 ↔ seller 15.00`):**
  - [`0x6f4a062551ed7ef575848d9758185ef8524443d48761598a3a61231c466133a5`](https://pudge.explorer.nervos.org/transaction/0x6f4a062551ed7ef575848d9758185ef8524443d48761598a3a61231c466133a5)
- **Dual-Funded Channel C (`Seat 3 · bidder_c 25.00 ↔ seller 15.00`):**
  - [`0x53e89c42c786c4993a1a7f22b1c11a2dc08d300aa13c5c5fbd26d2a7cde982a7`](https://pudge.explorer.nervos.org/transaction/0x53e89c42c786c4993a1a7f22b1c11a2dc08d300aa13c5c5fbd26d2a7cde982a7)

</details>

<details>
<summary><strong>2. Observed <code>fnn v0.10.1</code> Protocol & Engineering Findings</strong></summary>

<br />

Encoded directly into [server/src/fiber/client.ts](server/src/fiber/client.ts) and [server/src/fiber/channels.ts](server/src/fiber/channels.ts):

1. `cancel_invoice` cancels `Received` Hold Invoices when no preimage is stored and dispatches `SettleHoldTlcSet` (`InvoiceCancelled`), freeing `offered_tlc_balance` immediately.
2. `list_channels` keeps `local_balance` unchanged during outgoing HTLC locks and reports them in `offered_tlc_balance`; real spendable capacity is `local_balance - offered_tlc_balance`.
3. Sender-side `get_payment` returns `Success` as soon as the preimage arrives (~15–25 ms before the recipient node finishes committing `RevokeAndAck` into `local_balance`); flushing `received_tlc_balance === 0` (`waitForChannelTlcFlush`) eliminates transient intermediate balance lag.
4. Release `fnn v0.10.1` enforces `final_expiry_delta >= 9_600_000` ms (`0x927c00`).
5. `node_info` returns bare 66-hex compressed secp256k1 `pubkey` (`02.../03...`, no `0x` prefix), and `send_payment` with `keysend: true` + `udt_type_script` accepts both bare and `0x`-prefixed pubkeys.
6. `send_payment` `custom_records` requires flat `0x`-prefixed hex u32 keys (`{"0x1": "0x..."}`).
7. Dual-funded UDT channels establish cleanly when the accepting node omits `auto_accept_amount` and calls `accept_channel` with explicit `funding_amount`.

</details>

<details>
<summary><strong>3. Key HTTP & SSE Endpoints</strong></summary>

<br />

- `GET /api/health` — Cluster health, `fnnVersion`, active channels, bidder seat count, and `sellerKeyFingerprint`
- `GET /api/state` & `GET /api/stream` — Full snapshot & real-time Server-Sent Events stream
- `GET /api/evidence/export?download=1` — Reproducible JSON show evidence package (`outbid-show-evidence/v1`)
- `POST /api/room/join`, `/api/room/seat`, `/api/room/react`, `/api/room/active-lot` — Live multiplayer presence & multi-lot stage control
- `POST /api/autopilot/plan`, `/api/autopilot/stop` — Deterministic cross-lot Outbid Autopilot controls
- `POST /api/lots/:lotId/bid`, `/api/lots/:lotId/external-invoice`, `/api/lots/:lotId/settle` — Hold Invoice bidding & hammer settlement
- `POST /api/lots/:lotId/fulfillment/{submit,dispatch,redeem,confirm}` & `GET /api/lots/:lotId/digital-pass` — Physical & digital post-hammer fulfillment
- `POST /api/refusals/:code` — Live adversarial refusal probes

</details>
