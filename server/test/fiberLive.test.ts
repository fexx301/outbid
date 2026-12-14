import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { FiberCluster, loadFiberRuntimeConfig } from "../src/fiber/channels.js";
import { AuctionEngine, AuctionRefusalError } from "../src/engine/auctionEngine.js";
import { formatUnits, parseUsdToUnits, sha256Hex } from "../src/fiber/client.js";

const ROOT_DIR = path.resolve(import.meta.dirname, "../..");

describe("Outbid live 3-node fnn v0.10.1 integration suite", () => {
  let cluster: FiberCluster;
  let engine: AuctionEngine;

  before(async () => {
    const cfg = loadFiberRuntimeConfig(ROOT_DIR);
    cluster = new FiberCluster(cfg);
    await cluster.connect();
    engine = new AuctionEngine(cluster);
    // Ensure clean 25.00 RUSD bidder channels before running live suite
    const target = parseUsdToUnits(25, cfg.udtDecimals);
    await cluster.rebalanceBidderTo("bidder_a", target);
    await cluster.rebalanceBidderTo("bidder_b", target);
  });

  after(() => {
    engine?.stopClock();
  });

  it("executes Lock-Before-Cancel, zero stacked holds ($12+$16 > $25), settle_invoice, and 15% RUSD rebates live", async () => {
    const lotId = "holo-dragon-96";

    // 1. Bidder A opens at $12.00 RUSD (on a $25.00 channel -> $13.00 spendable left)
    const b1 = await engine.placeManagedBid({
      lotId,
      bidderRole: "bidder_a",
      amountUsd: 12,
      rail: "FIBER_RUSD",
    });
    assert.equal(b1.bid.status, "LOCKED");
    assert.ok(b1.bid.lockLatencyMs < 500, `lock latency ${b1.bid.lockLatencyMs}ms`);

    const snapsAfterB1 = await cluster.getChannelSnapshots();
    const snapA1 = snapsAfterB1.find((s) => s.role === "bidder_a")!;
    assert.equal(snapA1.offeredTlcDisplay, "12.00");
    assert.equal(snapA1.spendableDisplay, "13.00");

    // 2. Bidder B outbids at $14.00 RUSD -> immediately cancels A's $12.00 Hold Invoice & accrues $0.30 rebate!
    const b2 = await engine.placeManagedBid({
      lotId,
      bidderRole: "bidder_b",
      amountUsd: 14,
      rail: "FIBER_RUSD",
    });
    assert.equal(b2.bid.status, "LOCKED");
    assert.equal(b2.outbidRebate?.amountDisplay, "0.30");

    const snapsAfterB2 = await cluster.getChannelSnapshots();
    const snapA2 = snapsAfterB2.find((s) => s.role === "bidder_a")!;
    assert.equal(snapA2.offeredTlcDisplay, "0.00");
    assert.equal(snapA2.spendableDisplay, "25.00");

    // 3. Bidder A immediately counter-bids $16.00 RUSD (12 + 16 = 28 > 25 total channel balance!)
    const b3 = await engine.placeManagedBid({
      lotId,
      bidderRole: "bidder_a",
      amountUsd: 16,
      rail: "FIBER_RUSD",
    });
    assert.equal(b3.bid.status, "LOCKED");
    assert.equal(b3.outbidRebate?.amountDisplay, "0.30");

    // 4. Reject sub-minimum increment deterministically
    await assert.rejects(
      () =>
        engine.placeManagedBid({
          lotId,
          bidderRole: "bidder_b",
          amountUsd: 16.5,
        }),
      (err: unknown) =>
        err instanceof AuctionRefusalError &&
        err.code === "INCREMENT_BELOW_REBATE_FLOOR"
    );

    // 5. Strike Hammer -> settle_invoice reveals preimage & streams $0.30 rebate to A and $0.30 to B!
    const settled = await engine.settleLot(lotId);
    assert.equal(settled.status, "SETTLED");
    assert.ok(settled.claimPass);
    assert.equal(
      sha256Hex(settled.claimPass.paymentPreimage),
      settled.claimPass.paymentHash
    );
    assert.equal(settled.claimPass.totalRebatesDistributedDisplay, "0.60");
    assert.equal(settled.claimPass.sellerNetProceedsDisplay, "15.40");

    // Verify exact channel balance conservation:
    // Bidder A started 25.00, won at -16.00, earned +0.30 rebate => 9.30 RUSD!
    // Bidder B started 25.00, outbid twice, earned +0.30 rebate => 25.30 RUSD!
    const snapsFinal = await cluster.getChannelSnapshots();
    const snapAF = snapsFinal.find((s) => s.role === "bidder_a")!;
    const snapBF = snapsFinal.find((s) => s.role === "bidder_b")!;
    assert.equal(snapAF.spendableDisplay, "9.30");
    assert.equal(snapBF.spendableDisplay, "25.30");
    assert.equal(
      formatUnits(BigInt(snapAF.localUnits) + BigInt(snapBF.localUnits)),
      "34.60"
    );

    // Reset + rebalance back to 25.00 / 25.00 for clean state
    await engine.resetLot(lotId, true);
  });

  it("passes all 4 live fnn v0.10.1 adversarial refusal probes", async () => {
    const codes = [
      "UNFUNDED_HTLC_TIMEOUT",
      "WRONG_PREIMAGE_SETTLE",
      "CONCURRENT_BID_SUPERSEDED",
      "INCREMENT_BELOW_REBATE_FLOOR",
    ] as const;

    for (const code of codes) {
      const res = await engine.runAdversarialRefusal(code);
      assert.equal(res.passed, true, `Refusal ${code} failed: ${res.summary}`);
    }
  });
});
