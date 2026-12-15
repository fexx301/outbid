# Outbid — Scaling Architecture & Operating Economics

> **Purpose:** This document directly answers the commercial and architectural questions venture and technical judges ask about taking **Outbid Live** from a 4-node CKB Pudge Testnet hackathon demo to real recurring shows with 100+ concurrent viewers.

---

## 1. Proposed Production Architecture for 100+ Viewers

### Does every bidder need their own VPS Fiber node?
**No.** In the hackathon demo (`https://outbid-fiber.fly.dev`), Seats 1–3 run on 3 managed testnet `fnn` nodes strictly so judges can test multi-phone live bidding in under 15 seconds with zero wallet installation.

In the **proposed production architecture**, Outbid uses a **Hub-and-Spoke Browser Light Node + LSP (Liquidity Service Provider)** topology:

```text
  100+ Buyers (Browser / Mobile WASM Light Nodes via @nervosnetwork/fiber-js + JoyID Passkeys)
        │  (1 reusable channel per buyer ↔ LSP, NOT 1 channel per seller)
        ▼
  Outbid / Ecosystem Fiber LSP Hub(s)  (High-liquidity UDT routing nodes)
        │  (1–2 high-capacity channels per seller)
        ▼
  Seller Outbid Node  (Multi-tenant managed or self-hosted fnn node)
```

### Why the proposed architecture minimizes active channel holds
A common misconception is that 100 viewers bidding on 1 item requires 100 simultaneous locked HTLCs. Because Outbid enforces **Lock-Before-Cancel** inside a per-lot compare-and-swap (CAS) mutex, the proposed architecture targets hundreds of concurrent viewers while minimizing active payment holds (production concurrency and routing capacity remain to be benchmarked):

1. **Steady-state locked HTLCs per active lot = `1`** (the current highest bidder).
2. During a competitive handoff, at most `2` HTLCs overlap for **~100–250 ms** (new bidder locks → server immediately calls `cancel_invoice` on the previous leader → previous HTLC settles back to spendable across both Buyer and LSP hops).
3. If 10 buyers click Bid in the same second, the CAS lock promotes the highest/first valid bid and immediately cancels the 9 superseded Hold Invoices (`CONCURRENT_BID_SUPERSEDED`), freeing all 9 HTLC slots within ~200 ms.
4. Across a **20-lot Friday night show**, a buyer with a single `$50` Fiber channel funded once to the LSP can bid in all 20 auctions without waiting for card authorizations to clear and without opening a new channel for each seller.

### Liquidity & Onboarding Path (Two Stages)

| Stage | Target Audience | Buyer Wallet & Onboarding | Seller Inbound Liquidity |
|---|---|---|---|
| **Stage 1: Beachhead Wedge (Months 1–6)** | Independent collectible sellers (TCG, vinyl, sneakers, digital passes) already running weekly auctions in Telegram / Discord communities with crypto-compatible buyers. | JoyID WebAuthn passkey + `@nervosnetwork/fiber-js` browser light node (or any External Fiber wallet via QR). Fund once with USDI / RUSD. | Outbid LSP opens a single inbound UDT channel to the seller (JIT liquidity backed by rolling settlement volume or a refundable seller deposit). |
| **Stage 2: Mainstream Live Commerce (Months 6+)** | IG Live, TikTok Live, and WhatsApp collectible sellers whose audiences have never heard of CKB. | Embedded passkey wallet + fiat-to-stablecoin on-ramp (QRIS / Apple Pay / card-to-USDI) abstracted as an **"Outbid Show Balance"** — zero seed phrases, zero visible CKB gas. | Automated LSP liquidity rebalancing + instant off-ramp to seller's local bank/stablecoin treasury after show close. |

---

## 2. Operating Cost Breakdown (Unit Economics)

All numbers below distinguish **verified protocol mechanics** from **illustrative production infrastructure estimates**:

| Cost Line | Mechanism | Estimated Production Cost | Notes |
|---|---|---:|---|
| **Losing / Outbid Bids** | Off-chain Fiber Hold Invoice `cancel_invoice` | **$0.00** | Zero L1 gas, zero card auth fees, zero stuck holds. |
| **Settled Winning Bid (Direct or 2-Hop LSP)** | Off-chain `settle_invoice` | **$0.00 – $0.02** | `0x0` direct channel fee observed on testnet; ~1–5 bps typical LSP routing fee on a `$50` hammer. |
| **CKB L1 Channel Open + Cooperative Close** | 2 L1 transactions amortized over 100s of shows | **< $0.005 / tx** | Requires ~99–142 CKB cell capacity lock per UDT channel, **100% refundable** upon cooperative close. |
| **Seller Node & Room Hosting** | Multi-tenant app + `fnn` cluster (Fly.io / VPS) | **~$0.50 – $1.50 / active seller / mo** | A single `$20/mo` 4 GB RAM instance serves 15–40 concurrent seller rooms; dedicated `fnn` hosting for high-volume sellers is `~$10/mo`. |
| **ECDSA Receipt Signing & Fulfillment Storage** | Local P-256 signing + Postgres/volume state | **Negligible (< $0.01 / show)** | Portable offline-verifiable JSON receipts require zero on-chain writes. |

---

## 3. Take-Rate Comparison vs. Existing Live-Auction Platforms

Consider a typical independent collectible seller running a weekly **20-item show averaging `$50/item` (`$1,000` gross sales)**:

| Platform / Workflow | Fee Structure | Seller Cost on `$1,000` Show | Unpaid Winner Risk | Buyer Multi-Lot Hold Friction |
|---|---|---:|---|---|
| **Whatnot** *(public seller pricing)* | ~8% commission + 2.9% + $0.30 processing | **~$115.00** (~11.5%) | Declined cards documented in Whatnot Help Center | Card charges/holds per won/bid item |
| **Manual Chat Auction + Stripe / PayPal** | 2.9% + $0.30 invoice + manual DM chasing | **~$35.00** + 1–3 hrs chasing + relisting | **High** (unfunded chat claims) | Manual payment link after every lot |
| **L1 On-Chain Escrow Auction** | L1 gas on every bid + refund + claim | Variable gas + UX friction | Low (escrowed) | High — losing bids pay gas & expose wallet balances |
| **Outbid Live (Proposed Pricing)** | **$19/mo Pro Studio + 1.5% settled volume** *(or 2.0% pay-as-you-go)* | **$15.00 – $20.00** (1.5%–2.0%) | **Requires funded bids before leaderboard acceptance** | **No stacked holds** — off-chain liquidity reuse + Autopilot |

At a **2.0% platform take-rate** (roughly **1/5th of Whatnot's effective take-rate**), a single seller running 4 weekly `$1,000` shows generates **$80/month** in gross platform revenue against **< $2/month** in amortized hosting + L1 open/close overhead (~95%+ gross margin before fiat on-ramp pass-through costs).

---

## 4. Seller Incentive & Rebate Economics (Break-Even Analysis)

Outbid never forces sellers to give away margin. Sellers choose per-lot incentives before publishing:

- **Classic (`0%` rebate):** Seller keeps 100% of hammer proceeds (minus proposed platform fee) while still requiring funded bids before leaderboard acceptance, supporting fast cross-lot liquidity reuse, and enabling Autopilot.
- **Boost (`5%` of bid increments)** — optional dollar **Max Rebate Budget Cap** (e.g., `$3.00`).
- **Supercharge (`15%` of bid increments)** — optional dollar **Max Rebate Budget Cap** (e.g., `$5.00`).
- **Custom (`0%–25%`)** — full seller control with live pre-publish payout preview.

### Exact Break-Even Math
For an auction starting at $P_0$ and settling at $P_f$ with uncapped rebate fraction $r \in [0, 0.25]$:

$$\text{Total Rebates} = r \cdot (P_f - P_0)$$
$$\text{Seller Net Proceeds} = P_f - r \cdot (P_f - P_0) = P_0 + (1 - r)(P_f - P_0)$$

To earn **more net money** than a `0%` Classic auction clearing at $P_{\text{classic}}$, the rebate only needs to lift the price increase $(P_f - P_0)$ by:

| Seller Incentive Tier | Rebate Rate ($r$) | Required Price-Jump Lift to Break Even | Example (`$10` start, `$30` Classic finish) |
|---|---:|---:|---|
| **Classic** | `0%` | `0.0%` | Clears `$30` → Seller nets **`$30.00`** |
| **Boost** | `5%` | **`+5.3%`** | One extra `$2` bid (`$32`) → Rebates `$1.10` → Seller nets **`$30.90`** (`+$0.90` ahead!) |
| **Supercharge (uncapped)** | `15%` | **`+17.6%`** | Clears `$36` (+3 bids) → Rebates `$3.90` → Seller nets **`$32.10`** (`+$2.10` ahead!) |
| **Supercharge (`$2.50` cap)** | `15%` capped | **Fixed max `$2.50`** | Clears `$34` (+2 bids) → Rebates capped at `$2.50` → Seller nets **`$31.50`** (`+$1.50` ahead!) |

### Bounded Anti-Abuse Disclosure
- **Single-party self-outbidding:** Strictly unprofitable by construction (`rebateBps < 10_000`), because raising your own bid by $+\Delta$ binds you to pay $+\Delta$ while returning at most $r \cdot \Delta < \Delta$ (`net loss = (1 - r) * Δ`).
- **Multi-party collusion:** Arithmetic rebates alone do not make every hypothetical multi-party collusion scheme mathematically impossible. Outbid bounds seller downside through **(1)** optional `Max Rebate Budget Cap`, **(2)** seller ability to select `Classic 0%` or `Boost 5%`, and **(3)** real economic risk that honest bidders stop bidding, leaving a colluding account locked into paying the full settled hammer price.

---

## 5. Why Fiber Network (Not Just Another Payment Rail)

Over a single auction, instant cancellation is a nice UX detail. Over a **20-lot live show with Outbid Autopilot**, instant reusable off-chain purchasing power is the core product unlock:

- **One `$25` balance → `$60–$100+` in cumulative funded bids** across consecutive lots without stacked holds or gas fees.
- **Native UDT stablecoin channels** (Pudge Testnet xUDT in this demo; direct config swap to mainnet USDI/RUSD) eliminate BTC/CKB volatility during an auction.
- **Deterministic cross-lot Autopilot** lets busy collectors set per-lot limits totaling 2–3× their wallet balance under a strict hard spending cap, relying on sub-second Fiber Hold Invoice unlocks to automatically redeploy liquidity whenever they are outbid.
