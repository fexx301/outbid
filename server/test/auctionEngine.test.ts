import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  AuctionEngine,
  computeMinimumNextBid,
  computeOutbidRebate,
  computePopcornEndsAt,
} from "../src/engine/auctionEngine.js";
import { RivalAutoBidder } from "../src/engine/rivalBot.js";
import { RoomManager } from "../src/engine/roomSessions.js";
import {
  loadPersistedState,
  savePersistedStateAtomic,
} from "../src/engine/persistence.js";
import type { FiberCluster } from "../src/fiber/channels.js";
import {
  classifyRebateTarget,
  encodeCustomRecords,
  formatUnits,
  generateHoldSecret,
  parseUsdToUnits,
  sha256Hex,
} from "../src/fiber/client.js";

describe("Outbid deterministic auction invariants", () => {
  it("computes minimum next bid for opening bid vs subsequent bids", () => {
    const start = parseUsdToUnits(10);
    const inc = parseUsdToUnits(2);

    assert.equal(
      computeMinimumNextBid({
        bidsCount: 0,
        startPriceUnits: start,
        currentPriceUnits: 0n,
        minIncrementUnits: inc,
      }),
      start
    );

    assert.equal(
      computeMinimumNextBid({
        bidsCount: 1,
        startPriceUnits: start,
        currentPriceUnits: parseUsdToUnits(10),
        minIncrementUnits: inc,
      }),
      parseUsdToUnits(12)
    );
  });

  it("enforces wash-bid strict loss invariant: rebate < increment for all valid bps", () => {
    const jump = parseUsdToUnits(2);
    const rebate = computeOutbidRebate(jump, 1500); // 15%
    assert.equal(formatUnits(rebate), "0.30");
    assert.ok(jump - rebate > 0n, "self-outbid must incur strictly positive net cost");
    assert.equal(formatUnits(jump - rebate), "1.70");

    assert.throws(() => computeOutbidRebate(jump, 10_000));
    assert.equal(computeOutbidRebate(0n, 1500), 0n);
  });

  it("applies 10-second Popcorn Anti-Snipe clock extension accurately", () => {
    const t0 = 1_700_000_000_000;
    const first = computePopcornEndsAt({
      nowMs: t0,
      currentEndsAt: null,
      durationSecs: 35,
      popcornWindowSecs: 10,
    });
    assert.equal(first.extended, false);
    assert.equal(first.endsAt, t0 + 35_000);

    // Bid with 20s remaining -> no extension
    const mid = computePopcornEndsAt({
      nowMs: t0 + 15_000,
      currentEndsAt: first.endsAt,
      durationSecs: 35,
      popcornWindowSecs: 10,
    });
    assert.equal(mid.extended, false);
    assert.equal(mid.endsAt, first.endsAt);

    // Sniper bid with 3s remaining -> extends to now + 10s
    const snipe = computePopcornEndsAt({
      nowMs: t0 + 32_000,
      currentEndsAt: first.endsAt,
      durationSecs: 35,
      popcornWindowSecs: 10,
    });
    assert.equal(snipe.extended, true);
    assert.equal(snipe.endsAt, t0 + 42_000);
  });

  it("binds hold invoice preimages to SHA-256 payment hashes cleanly", () => {
    const { paymentPreimage, paymentHash } = generateHoldSecret();
    assert.equal(paymentPreimage.length, 66);
    assert.equal(paymentHash.length, 66);
    assert.equal(sha256Hex(paymentPreimage), paymentHash);
  });

  it("encodes Fiber v0.10.1 custom_records with flat 0x-prefixed u32 keys", () => {
    const rec = encodeCustomRecords({ lotId: "holo-dragon-96", bidder: "bidder_a" });
    assert.ok(rec["0x1"]?.startsWith("0x"));
    const decoded = JSON.parse(Buffer.from(rec["0x1"].slice(2), "hex").toString("utf8"));
    assert.equal(decoded.lotId, "holo-dragon-96");
  });

  it("allows manual Rival Bid Now (force: true) even when auto-rival is OFF", async () => {
    const calls: Array<{ lotId: string; bidderRole: string; amountUsd: number }> = [];
    const lot = {
      id: "holo-dragon-96",
      status: "LIVE",
      rivalBotEnabled: false,
      currentLeaderBidId: "bid-1",
      nextMinBidUnits: parseUsdToUnits(14).toString(),
      bids: [{ id: "bid-1", bidderRole: "bidder_a" }],
    };
    const stubEngine = {
      getLot: () => lot,
      placeManagedBid: async (arg: { lotId: string; bidderRole: string; amountUsd: number }) => {
        calls.push(arg);
      },
    } as unknown as AuctionEngine;
    const stubCluster = {
      config: { udtDecimals: 8 },
      getChannelSnapshots: async () => [
        { role: "bidder_b", spendableUnits: parseUsdToUnits(25).toString() },
      ],
    } as unknown as FiberCluster;

    const bot = new RivalAutoBidder(stubEngine, stubCluster);
    assert.equal(await bot.tryCounterBid("holo-dragon-96"), false);
    assert.equal(calls.length, 0);

    assert.equal(await bot.tryCounterBid("holo-dragon-96", { force: true }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bidderRole, "bidder_b");
    assert.equal(calls[0].amountUsd, 14);
  });

  it("persists created drops and settled Claim Passes atomically across engine restarts", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-state-"));
    const stateFile = path.join(tmpDir, "state.json");
      const stubCluster = {
        config: { udtDecimals: 8, udtSymbol: "RUSD" },
        bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      } as unknown as FiberCluster;

    try {
      const engine1 = new AuctionEngine(stubCluster, { stateFilePath: stateFile });
      const created = engine1.createLot({
        title: "2026 CKB Genesis Cap",
        subtitle: "Limited drop",
        category: "Streetwear",
        sellerHandle: "@ckb.jakarta",
        sellerLocation: "Jakarta, ID",
        conditionBadge: "DS",
        startPriceUsd: 15,
        minIncrementUsd: 3,
        rebateBps: 1500,
        durationSecs: 45,
        popcornWindowSecs: 10,
      });

      // Simulate a settled Claim Pass on holo-dragon-96
      const dragon = engine1.getLot("holo-dragon-96");
      dragon.status = "SETTLED";
      dragon.claimPass = {
        lotId: dragon.id,
        lotTitle: dragon.title,
        winnerRole: "bidder_a",
        winnerLabel: "Judge Wallet (Node A)",
        winningAmountUnits: parseUsdToUnits(16).toString(),
        winningAmountDisplay: "16.00",
        paymentHash: "0x" + "11".repeat(32),
        paymentPreimage: "0x" + "22".repeat(32),
        manifestPayload: "{\"lotId\":\"holo-dragon-96\"}",
        manifestSha256: "0x" + "33".repeat(32),
        settledAt: new Date().toISOString(),
        settleLatencyMs: 6.1,
        totalRebatesDistributedDisplay: "0.60",
        sellerNetProceedsDisplay: "15.40",
        offlineVerifyFormula: "SHA-256(0x2222...) === 0x1111...",
      };
      engine1.flushState();

      // Reload into a brand-new AuctionEngine instance (simulating Fly container restart)
      const engine2 = new AuctionEngine(stubCluster, { stateFilePath: stateFile });
      const reloadedCustom = engine2.getLot(created.id);
      assert.equal(reloadedCustom.title, "2026 CKB Genesis Cap");
      assert.equal(reloadedCustom.startPriceDisplay, "15.00");

      const reloadedDragon = engine2.getLot("holo-dragon-96");
      assert.equal(reloadedDragon.status, "SETTLED");
      assert.equal(reloadedDragon.claimPass?.winningAmountDisplay, "16.00");
      assert.equal(reloadedDragon.claimPass?.paymentPreimage, "0x" + "22".repeat(32));

      // Verify SETTLING recovery on reload
      const raw = loadPersistedState(stateFile);
      assert.ok(raw);
      raw.lots[0].status = "SETTLING";
      savePersistedStateAtomic(stateFile, raw);
      const recovered = loadPersistedState(stateFile);
      assert.equal(recovered?.lots[0].status, "LIVE");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("classifies External QR return pubkeys (keysend) vs Fiber invoices and rejects malformed targets", () => {
    const barePubkey = "03" + "ef".repeat(32);
    const prefixedPubkey = "0x02" + "ab".repeat(32);
    const inv = "fibt12000000001p26498vrt58czxzat8almj8f3uxghv5hr";

    assert.equal(classifyRebateTarget(""), null);
    assert.deepEqual(classifyRebateTarget(barePubkey), { target: barePubkey, kind: "keysend" });
    assert.deepEqual(classifyRebateTarget(prefixedPubkey), { target: prefixedPubkey, kind: "keysend" });
    assert.deepEqual(classifyRebateTarget(inv), { target: inv, kind: "invoice" });
    assert.throws(() => classifyRebateTarget("not-a-pubkey-or-invoice"));
  });

  it("streams live Fiber keysend rebate at hammer strike for outbid external bidders with a return pubkey", async () => {
    const keysendCalls: Array<{ targetPubkey: string; amountUnits: bigint }> = [];
    const extPubkey = "0x03" + "cd".repeat(32);
    const winSecret = generateHoldSecret();
    const ksHash = "0x" + "99".repeat(32);

    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      clients: {
        seller: {
          settleInvoice: async () => ({ result: {}, durationMs: 5 }),
          sendKeysendPayment: async (opts: { targetPubkey: string; amountUnits: bigint }) => {
            keysendCalls.push({ targetPubkey: opts.targetPubkey, amountUnits: opts.amountUnits });
            return { result: { payment_hash: ksHash, status: "Inflight", fee: "0x0" }, durationMs: 12 };
          },
          waitPaymentTerminal: async () => ({
            payment: { payment_hash: ksHash, status: "Success", fee: "0x0" },
            elapsedMs: 14,
          }),
        },
        bidder_a: {
          waitPaymentTerminal: async () => ({
            payment: {
              payment_hash: winSecret.paymentHash,
              payment_preimage: winSecret.paymentPreimage,
              status: "Success",
              fee: "0x0",
            },
            elapsedMs: 8,
          }),
        },
      },
    } as unknown as FiberCluster;

    const engine = new AuctionEngine(stubCluster, { stateFilePath: null });
    const lot = engine.getLot("holo-dragon-96");
    const winBidId = "win-bid-1";
    lot.bids.push({
      id: winBidId,
      lotId: lot.id,
      bidderRole: "bidder_a",
      bidderLabel: "Judge Wallet (Node A)",
      amountUnits: parseUsdToUnits(14).toString(),
      amountDisplay: "14.00",
      incrementUnits: parseUsdToUnits(2).toString(),
      incrementDisplay: "2.00",
      rail: "FIBER_RUSD",
      paymentHash: winSecret.paymentHash,
      invoiceAddress: "fibt14...",
      status: "LOCKED",
      lockLatencyMs: 30,
      rebateAccruedUnits: "0",
      rebateAccruedDisplay: "0.00",
      createdAt: new Date().toISOString(),
    });
    lot.currentLeaderBidId = winBidId;
    lot.currentPriceUnits = parseUsdToUnits(14).toString();
    lot.currentPriceDisplay = "14.00";
    lot.rebates.push({
      id: "ext-reb-1",
      lotId: lot.id,
      bidId: "ext-bid-1",
      bidderRole: "external",
      bidderLabel: "External Fiber Wallet",
      amountUnits: parseUsdToUnits(0.3).toString(),
      amountDisplay: "0.30",
      fromBidJumpDisplay: "$12.00 -> $14.00",
      status: "ACCRUED",
      rebateTarget: extPubkey,
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-ks-"));
    const sf = path.join(tmpDir, "state.json");
    try {
      savePersistedStateAtomic(sf, {
        version: 1,
        savedAt: new Date().toISOString(),
        lots: [lot],
        preimages: { [winSecret.paymentHash]: winSecret.paymentPreimage },
        lastRefusals: [],
      });
      const reloaded = new AuctionEngine(stubCluster, { stateFilePath: sf });
      const settled = await reloaded.settleLot("holo-dragon-96");
      assert.equal(settled.status, "SETTLED");
      assert.equal(keysendCalls.length, 1);
      assert.equal(keysendCalls[0].targetPubkey, extPubkey);
      assert.equal(formatUnits(keysendCalls[0].amountUnits), "0.30");
      assert.equal(settled.rebates[0].status, "PAID");
      assert.equal(settled.rebates[0].payoutMode, "keysend");
      assert.equal(settled.claimPass?.totalRebatesDistributedDisplay, "0.30");
      assert.equal(settled.claimPass?.sellerNetProceedsDisplay, "13.70");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("allocates 3 independent multiplayer bidder seats, routes 4th visitor to spectator, and protects leading seats from stale pruning", () => {
    const room = new RoomManager({
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      initialLotId: "holo-dragon-96",
    });
    const t0 = 1_700_000_000_000;
    const ada = room.join({ nickname: "Ada", nowMs: t0 });
    const tobi = room.join({ nickname: "Tobi", nowMs: t0 + 100 });
    const femi = room.join({ nickname: "Femi", nowMs: t0 + 200 });
    const fourth = room.join({ nickname: "Maya", nowMs: t0 + 300 });

    assert.equal(ada.seat, "bidder_a");
    assert.equal(tobi.seat, "bidder_b");
    assert.equal(femi.seat, "bidder_c");
    assert.equal(fourth.seat, "spectator");
    assert.equal(room.getActiveHumanSeatCount(t0 + 400), 3);

    // After 4 minutes idle, Seat 1 is protected because bidder_a is leading, while Seat 2 is reclaimed
    const newcomer = room.join({
      nickname: "Sora",
      nowMs: t0 + 240_000,
      protectedRoles: new Set(["bidder_a"]),
    });
    assert.equal(newcomer.seat, "bidder_b");
    assert.equal(room.getNicknameForRole("bidder_a", "fallback"), "Ada");
  });

  it("enforces seller-controlled incentive modes and max rebate budget cap", () => {
    const jump = parseUsdToUnits(4);
    assert.equal(formatUnits(computeOutbidRebate(jump, 0)), "0.00"); // Classic
    assert.equal(formatUnits(computeOutbidRebate(jump, 500)), "0.20"); // Boost 5%
    assert.equal(formatUnits(computeOutbidRebate(jump, 1500)), "0.60"); // Supercharge 15%
    // Budget cap clamps a $0.60 rebate down to $0.25 remaining
    assert.equal(
      formatUnits(computeOutbidRebate(jump, 1500, parseUsdToUnits(0.25))),
      "0.25"
    );
    assert.equal(
      formatUnits(computeOutbidRebate(jump, 1500, 0n)),
      "0.00"
    );
  });

  it("keeps multiple concurrent External QR hold invoices active simultaneously without overwriting earlier QRs", async () => {
    let invoiceSeq = 0;
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      clients: {
        seller: {
          newHoldInvoice: async ({ paymentHash }: { paymentHash: string }) => {
            invoiceSeq++;
            return {
              result: {
                invoice_address: `fibt12concurrent${invoiceSeq}${"a".repeat(24)}`,
                invoice: { currency: "Fibt", amount: "0x1", data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] } },
              },
              durationMs: 2,
            };
          },
          getInvoice: async () => ({ status: "Open" }),
          cancelInvoice: async () => ({ result: {}, durationMs: 1 }),
        },
      },
    } as unknown as FiberCluster;

    const engine = new AuctionEngine(stubCluster, { stateFilePath: null });
    try {
      await engine.createExternalHoldBid({ lotId: "holo-dragon-96", amountUsd: 10, bidderLabel: "Wallet 1" });
      await engine.createExternalHoldBid({ lotId: "holo-dragon-96", amountUsd: 12, bidderLabel: "Wallet 2" });
      await engine.createExternalHoldBid({ lotId: "holo-dragon-96", amountUsd: 14, bidderLabel: "Wallet 3" });

      const lot = engine.getLot("holo-dragon-96");
      assert.equal(lot.externalPendingBids.length, 3);
      assert.deepEqual(
        lot.externalPendingBids.map((b) => b.bidderLabel),
        ["Wallet 3", "Wallet 2", "Wallet 1"]
      );
    } finally {
      engine.stopClock();
    }
  });

  it("completes physical & digital post-hammer fulfillment, verifies manifest hash, and derives accurate show metrics", async () => {
    const winPhys = generateHoldSecret();
    const winDig = generateHoldSecret();
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      clients: {
        seller: {
          settleInvoice: async () => ({ result: {}, durationMs: 6 }),
        },
        bidder_a: {
          waitPaymentTerminal: async (hash: string) => ({
            payment: {
              payment_hash: hash,
              payment_preimage: hash === winPhys.paymentHash ? winPhys.paymentPreimage : winDig.paymentPreimage,
              status: "Success",
              fee: "0x0",
            },
            elapsedMs: 5,
          }),
        },
      },
    } as unknown as FiberCluster;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-fulfill-"));
    const sf = path.join(tmpDir, "state.json");
    try {
      const seedEngine = new AuctionEngine(stubCluster, { stateFilePath: null });
      const phys = seedEngine.getLot("holo-dragon-96");
      phys.bids.push({
        id: "b-phys-1",
        lotId: phys.id,
        bidderRole: "bidder_a",
        bidderLabel: "Ada",
        sessionId: "sess-ada",
        amountUnits: parseUsdToUnits(14).toString(),
        amountDisplay: "14.00",
        incrementUnits: "0",
        incrementDisplay: "0.00",
        rail: "FIBER_RUSD",
        paymentHash: winPhys.paymentHash,
        invoiceAddress: "fibt14...",
        status: "LOCKED",
        lockLatencyMs: 25,
        rebateAccruedUnits: "0",
        rebateAccruedDisplay: "0.00",
        createdAt: new Date().toISOString(),
      });
      phys.currentLeaderBidId = "b-phys-1";
      phys.currentPriceUnits = parseUsdToUnits(14).toString();
      phys.currentPriceDisplay = "14.00";

      const dig = seedEngine.getLot("fiber-vip-pass-01");
      dig.bids.push({
        id: "b-dig-1",
        lotId: dig.id,
        bidderRole: "bidder_a",
        bidderLabel: "Ada",
        sessionId: "sess-ada",
        amountUnits: parseUsdToUnits(8).toString(),
        amountDisplay: "8.00",
        incrementUnits: "0",
        incrementDisplay: "0.00",
        rail: "FIBER_RUSD",
        paymentHash: winDig.paymentHash,
        invoiceAddress: "fibt8...",
        status: "LOCKED",
        lockLatencyMs: 20,
        rebateAccruedUnits: "0",
        rebateAccruedDisplay: "0.00",
        createdAt: new Date().toISOString(),
      });
      dig.currentLeaderBidId = "b-dig-1";
      dig.currentPriceUnits = parseUsdToUnits(8).toString();
      dig.currentPriceDisplay = "8.00";

      savePersistedStateAtomic(sf, {
        version: 1,
        savedAt: new Date().toISOString(),
        lots: seedEngine.getLots(),
        preimages: {
          [winPhys.paymentHash]: winPhys.paymentPreimage,
          [winDig.paymentHash]: winDig.paymentPreimage,
        },
        lastRefusals: [],
      });

      const engine = new AuctionEngine(stubCluster, { stateFilePath: sf });
      const settledPhys = await engine.settleLot("holo-dragon-96");
      assert.equal(settledPhys.fulfillment?.status, "AWAITING_DETAILS");
      assert.ok(settledPhys.fulfillment?.redemptionCode.startsWith("OB-"));
      assert.ok(settledPhys.claimPass?.manifestPayload);
      assert.equal(engine.getNextLiveLotId("holo-dragon-96"), "walkman-wm94");

      // Physical fulfillment workflow
      engine.submitFulfillmentDetails("holo-dragon-96", {
        deliveryMethod: "pickup",
        recipientName: "Ada",
        contactOrAddress: "@ada_tcg",
      });
      assert.equal(engine.getLot("holo-dragon-96").fulfillment?.status, "DETAILS_SUBMITTED");
      engine.dispatchFulfillment("holo-dragon-96", "Ready at booth B2");
      assert.equal(engine.getLot("holo-dragon-96").fulfillment?.status, "READY_OR_SHIPPED");
      assert.throws(() => engine.redeemFulfillmentCode("holo-dragon-96", "OB-WRONG"));
      engine.redeemFulfillmentCode("holo-dragon-96", settledPhys.fulfillment!.redemptionCode);
      assert.equal(engine.getLot("holo-dragon-96").fulfillment?.status, "COMPLETED");

      // Digital lot unlocks instant delivery immediately on hammer
      const settledDig = await engine.settleLot("fiber-vip-pass-01");
      assert.equal(settledDig.fulfillment?.type, "digital");
      assert.equal(settledDig.fulfillment?.status, "READY_OR_SHIPPED");
      assert.ok(settledDig.fulfillment?.digitalUnlockCode?.startsWith("FIBER-"));

      // Show metrics accurately reconcile both sales + repeat bidder count
      const metrics = engine.getShowMetrics();
      assert.equal(metrics.lotsSold, 2);
      assert.equal(metrics.uniqueBidders, 1);
      assert.equal(metrics.repeatBidders, 1);
      assert.equal(metrics.grossSalesDisplay, "22.00");
      assert.equal(metrics.unpaidWinningBids, 0);
      assert.equal(metrics.ordersPaid, 2);
      assert.equal(metrics.ordersDispatched, 2);
      assert.equal(metrics.ordersCompleted, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
