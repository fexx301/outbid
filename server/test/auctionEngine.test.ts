import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  AuctionEngine,
  computeMinimumNextBid,
  computeOutbidRebate,
  computePopcornEndsAt,
  SETTLE_RETRY_MS,
} from "../src/engine/auctionEngine.js";
import { AutopilotManager } from "../src/engine/autopilot.js";
import { RivalAutoBidder } from "../src/engine/rivalBot.js";
import { RoomManager } from "../src/engine/roomSessions.js";
import { redactLot, redactSnapshot } from "../src/engine/redact.js";
import { SellerReceiptSigner } from "../src/crypto/sellerSigner.js";
import { createRateLimiter } from "../src/rateLimit.js";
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
          getInvoice: async () => ({ status: "Received" }),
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

  it("pays a return-invoice rebate only when the invoice amount equals the earned rebate", async () => {
    const winSecret = generateHoldSecret();
    const exactInvoice = "fibt" + "a".repeat(40);
    const greedyInvoice = "fibt" + "b".repeat(40);
    const paid: string[] = [];
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      clients: {
        seller: {
          getInvoice: async () => ({ status: "Received" }),
          settleInvoice: async () => ({ result: {}, durationMs: 5 }),
          parseInvoice: async (inv: string) => ({
            amount: "0x" + (inv === exactInvoice ? parseUsdToUnits(0.3) : parseUsdToUnits(15)).toString(16),
          }),
          sendPayment: async (opts: { invoice: string }) => {
            paid.push(opts.invoice);
            return { result: { payment_hash: "0x" + "77".repeat(32) }, durationMs: 9 };
          },
          waitPaymentTerminal: async () => ({
            payment: { payment_hash: "0x" + "77".repeat(32), status: "Success", fee: "0x0" },
            elapsedMs: 9,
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
    lot.bids.push({
      id: "win",
      lotId: lot.id,
      bidderRole: "bidder_a",
      bidderLabel: "Ada",
      amountUnits: parseUsdToUnits(14).toString(),
      amountDisplay: "14.00",
      incrementUnits: "0",
      incrementDisplay: "0.00",
      rail: "FIBER_RUSD",
      paymentHash: winSecret.paymentHash,
      invoiceAddress: "fibt14...",
      status: "LOCKED",
      lockLatencyMs: 30,
      rebateAccruedUnits: "0",
      rebateAccruedDisplay: "0.00",
      createdAt: new Date().toISOString(),
    });
    lot.currentLeaderBidId = "win";
    (engine as unknown as { preimages: Map<string, string> }).preimages.set(
      winSecret.paymentHash,
      winSecret.paymentPreimage
    );
    for (const [id, target] of [["greedy", greedyInvoice], ["exact", exactInvoice]]) {
      lot.rebates.push({
        id,
        lotId: lot.id,
        bidId: `ext-${id}`,
        bidderRole: "external",
        bidderLabel: id,
        amountUnits: parseUsdToUnits(0.3).toString(),
        amountDisplay: "0.30",
        fromBidJumpDisplay: "$12.00 -> $14.00",
        status: "ACCRUED",
        rebateTarget: target,
      });
    }

    const settled = await engine.settleLot(lot.id);
    assert.equal(settled.status, "SETTLED");
    assert.deepEqual(paid, [exactInvoice]);
    assert.equal(settled.rebates.find((r) => r.id === "greedy")?.status, "FAILED");
    assert.match(settled.rebates.find((r) => r.id === "greedy")?.error ?? "", /does not match/);
    assert.equal(settled.rebates.find((r) => r.id === "exact")?.status, "PAID");
  });

  it("settles idempotently: never reopens a paid lot, backs off real failures, and releases a lost preimage", async () => {
    const mk = (seller: Record<string, unknown>, winnerWait: () => Promise<unknown>) => {
      const secret = generateHoldSecret();
      const stubCluster = {
        config: {
          udtDecimals: 8,
          udtSymbol: "RUSD",
          udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
        },
        clients: { seller, bidder_a: { waitPaymentTerminal: winnerWait } },
      } as unknown as FiberCluster;
      const engine = new AuctionEngine(stubCluster, { stateFilePath: null });
      const lot = engine.getLot("holo-dragon-96");
      lot.bids.push({
        id: "win",
        lotId: lot.id,
        bidderRole: "bidder_a",
        bidderLabel: "Ada",
        amountUnits: parseUsdToUnits(14).toString(),
        amountDisplay: "14.00",
        incrementUnits: "0",
        incrementDisplay: "0.00",
        rail: "FIBER_RUSD",
        paymentHash: secret.paymentHash,
        invoiceAddress: "fibt14...",
        status: "LOCKED",
        lockLatencyMs: 30,
        rebateAccruedUnits: "0",
        rebateAccruedDisplay: "0.00",
        createdAt: new Date().toISOString(),
      });
      lot.currentLeaderBidId = "win";
      (engine as unknown as { preimages: Map<string, string> }).preimages.set(
        secret.paymentHash,
        secret.paymentPreimage
      );
      return { engine, lot, secret };
    };

    // 1. settle_invoice succeeds but the winner node never confirms: still SETTLED, not reopened
    let status = "Received";
    const a = mk(
      {
        getInvoice: async () => ({ status }),
        settleInvoice: async () => {
          status = "Paid";
          return { result: {}, durationMs: 5 };
        },
      },
      async () => {
        throw new Error("timed out waiting for terminal status");
      }
    );
    assert.equal((await a.engine.settleLot(a.lot.id)).status, "SETTLED");
    assert.ok(a.lot.claimPass?.redemptionCode);

    // 2. An earlier attempt already settled it: no second settle_invoice, receipt still issued
    let settleCalls = 0;
    const b = mk(
      {
        getInvoice: async () => ({ status: "Paid" }),
        settleInvoice: async () => {
          settleCalls++;
          throw new Error("invoice can not be settled, current status: Paid");
        },
      },
      async () => ({ payment: { status: "Success", fee: "0x0" }, elapsedMs: 1 })
    );
    assert.equal((await b.engine.settleLot(b.lot.id)).status, "SETTLED");
    assert.equal(settleCalls, 0);

    // 3. A real failure (money never moved): lot stays LIVE, retry waits SETTLE_RETRY_MS, then recovers
    let failNext = true;
    let paid = false;
    const c = mk(
      {
        getInvoice: async () => ({ status: paid ? "Paid" : "Received" }),
        settleInvoice: async () => {
          if (failNext) throw new Error("node unreachable");
          paid = true;
          return { result: {}, durationMs: 5 };
        },
      },
      async () => ({ payment: { status: "Success", fee: "0x0" }, elapsedMs: 1 })
    );
    const t0 = Date.now();
    await assert.rejects(() => c.engine.settleLot(c.lot.id), /node unreachable/);
    assert.equal(c.lot.status, "LIVE");
    assert.ok((c.lot.endsAt ?? 0) >= t0 + SETTLE_RETRY_MS, "retry must back off, not fire every clock tick");
    assert.equal(c.engine.getShowMetrics().unpaidWinningBids, 1);
    failNext = false;
    assert.equal((await c.engine.settleLot(c.lot.id)).status, "SETTLED");
    assert.equal(c.lot.settleError, undefined);
    assert.equal(c.engine.getShowMetrics().unpaidWinningBids, 0);

    // 4. Lost preimage: release the winner's hold and reopen the lot instead of looping forever
    const cancelled: string[] = [];
    const d = mk(
      {
        getInvoice: async () => ({ status: "Received" }),
        settleInvoice: async () => ({ result: {}, durationMs: 5 }),
        cancelInvoice: async (hash: string) => {
          cancelled.push(hash);
          return { result: {}, durationMs: 1 };
        },
      },
      async () => ({ payment: { status: "Failed", fee: "0x0" }, elapsedMs: 1 })
    );
    (d.engine as unknown as { preimages: Map<string, string> }).preimages.clear();
    await assert.rejects(() => d.engine.settleLot(d.lot.id), /Missing hold preimage/);
    assert.deepEqual(cancelled, [d.secret.paymentHash]);
    assert.equal(d.lot.currentLeaderBidId, null);
    assert.equal(d.lot.endsAt, null);
    assert.equal(d.lot.bids[0].status, "REFUSED");

    // 5. A crash mid-hammer persisted SETTLING: restart reopens it for the clock to finish
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-settling-"));
    try {
      const sf = path.join(tmpDir, "state.json");
      savePersistedStateAtomic(sf, {
        version: 1,
        savedAt: new Date().toISOString(),
        lots: [{ ...c.lot, status: "SETTLING", claimPass: null, fulfillment: null }],
        preimages: {},
        lastRefusals: [],
      });
      const reloaded = new AuctionEngine({ config: { udtDecimals: 8 } } as unknown as FiberCluster, {
        stateFilePath: sf,
      });
      assert.equal(reloaded.getLot("holo-dragon-96").status, "LIVE");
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

  it("never lets the rival bot or a stale Autopilot plan spend from another person's seat", async () => {
    const room = new RoomManager({
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      initialLotId: "holo-dragon-96",
    });
    const ada = room.join({ nickname: "Ada" });
    room.join({ nickname: "Tobi" });
    assert.equal(room.pickUnoccupiedRole("bidder_a"), "bidder_c");
    room.join({ nickname: "Femi" });
    assert.equal(room.pickUnoccupiedRole("bidder_a"), null);

    const stubEngine = {
      getLot: () => ({ id: "holo-dragon-96", status: "LIVE", bids: [], currentLeaderBidId: null }),
      onChange: () => () => {},
    } as unknown as AuctionEngine;
    const autopilot = new AutopilotManager(stubEngine, {} as FiberCluster, room);
    autopilot.savePlan({
      role: "bidder_a",
      ownerSessionId: ada.sessionId,
      enabled: true,
      hardSpendCapUsd: 25,
      maxWins: 1,
      lotMaxBidsUsd: { "holo-dragon-96": 14 },
    });
    room.leave(ada.sessionId);
    const maya = room.join({ nickname: "Maya", preferredSeat: "bidder_a" });
    assert.equal(maya.seat, "bidder_a");
    assert.equal(await autopilot.evaluateRoleForLot("bidder_a", "holo-dragon-96"), false);
    assert.equal(autopilot.getPlan("bidder_a")?.enabled, false);
    assert.match(autopilot.getPlan("bidder_a")?.lastActionNote ?? "", /changed hands/);

    // Seat session ids are bearer tokens: each viewer sees only their own
    const snap = { room: room.getSnapshot(), lots: [] } as unknown as Parameters<typeof redactSnapshot>[0];
    const seen = redactSnapshot(snap, { sessionId: maya.sessionId, isSeller: false });
    assert.deepEqual(
      seen.room.seats.map((seat) => seat.sessionId),
      [maya.sessionId, undefined, undefined]
    );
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

  it("ties a paid External QR bid to the session that minted it, visible only to that session", async () => {
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      clients: {
        seller: {
          newHoldInvoice: async ({ paymentHash }: { paymentHash: string }) => ({
            result: {
              invoice_address: `fibt1owned${"a".repeat(24)}`,
              invoice: { currency: "Fibt", amount: "0x1", data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] } },
            },
            durationMs: 2,
          }),
          getInvoice: async () => ({ status: "Received" }),
          cancelInvoice: async () => ({ result: {}, durationMs: 1 }),
        },
      },
    } as unknown as FiberCluster;

    const engine = new AuctionEngine(stubCluster, { stateFilePath: null });
    try {
      await engine.createExternalHoldBid({
        lotId: "holo-dragon-96",
        amountUsd: 10,
        bidderLabel: "Wendy's wallet",
        ownerSessionId: "sess-wendy",
      });
      const pendingView = redactLot(engine.getLot("holo-dragon-96"), { isSeller: false });
      assert.equal(pendingView.externalPendingBids[0].ownerSessionId, undefined);

      for (let i = 0; i < 40 && !engine.getLot("holo-dragon-96").currentLeaderBidId; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const lot = engine.getLot("holo-dragon-96");
      const leader = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
      assert.equal(leader?.bidderRole, "external");
      assert.equal(leader?.sessionId, "sess-wendy");
      assert.equal(redactLot(lot, { sessionId: "sess-other", isSeller: false }).bids[0].sessionId, undefined);
      assert.equal(redactLot(lot, { sessionId: "sess-wendy", isSeller: false }).bids[0].sessionId, "sess-wendy");
    } finally {
      engine.stopClock();
    }
  });

  it("after a restart, counts an External QR paid while down and cancels QRs on lots that are no longer live", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-restart-"));
    const stateFile = path.join(tmpDir, "state.json");
    let invoiceStatus = "Open";
    const cancelled: Array<{ hash: string; reason: string }> = [];
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      clients: {
        seller: {
          newHoldInvoice: async ({ paymentHash }: { paymentHash: string }) => ({
            result: {
              invoice_address: `fibt1restart${paymentHash.slice(2, 10)}${"a".repeat(24)}`,
              invoice: { currency: "Fibt", amount: "0x1", data: { timestamp: "0x1", payment_hash: paymentHash, attrs: [] } },
            },
            durationMs: 2,
          }),
          getInvoice: async () => ({ status: invoiceStatus }),
          cancelInvoice: async (hash: string, reason: string) => {
            cancelled.push({ hash, reason });
            return { result: {}, durationMs: 1 };
          },
        },
      },
    } as unknown as FiberCluster;

    try {
      const before = new AuctionEngine(stubCluster, { stateFilePath: stateFile });
      const { pendingBid: live } = await before.createExternalHoldBid({
        lotId: "holo-dragon-96",
        amountUsd: 10,
        bidderLabel: "Wendy's wallet",
        ownerSessionId: "sess-wendy",
      });
      before.getLot("walkman-wm94").status = "LIVE";
      const { pendingBid: stale } = await before.createExternalHoldBid({ lotId: "walkman-wm94", amountUsd: 8 });
      before.getLot("walkman-wm94").status = "SETTLED";
      before.flushState();
      before.stopClock(); // the process dies; nothing cancels the QRs

      invoiceStatus = "Received"; // Wendy pays while the server is down
      const after = new AuctionEngine(stubCluster, { stateFilePath: stateFile });
      try {
        for (let i = 0; i < 40 && !after.getLot("holo-dragon-96").currentLeaderBidId; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const lot = after.getLot("holo-dragon-96");
        const leader = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
        assert.equal(leader?.paymentHash, live.paymentHash);
        assert.equal(leader?.sessionId, "sess-wendy");
        assert.equal(lot.externalPendingBids.length, 0);

        assert.deepEqual(cancelled, [{ hash: stale.paymentHash, reason: "RESTART_ORPHAN" }]);
        assert.equal(after.getLot("walkman-wm94").externalPendingBids.length, 0);
      } finally {
        after.stopClock();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rate-limits per client in a fixed window and resets after it", () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 6, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 6; i++) assert.equal(limiter.take("1.2.3.4").ok, true);
    const blocked = limiter.take("1.2.3.4");
    assert.equal(blocked.ok, false);
    assert.equal(blocked.retryAfterMs, 60_000);
    assert.equal(limiter.take("5.6.7.8").ok, true);
    t = 60_000;
    assert.equal(limiter.take("1.2.3.4").ok, true);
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
          getInvoice: async () => ({ status: "Received" }),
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
      assert.equal(metrics.returningParticipationPct, 100);
      assert.equal(metrics.grossSalesDisplay, "22.00");
      assert.equal(metrics.settlementAttempts, 2);
      assert.equal(metrics.settlementSucceeded, 2);
      assert.equal(metrics.settlementFailed, 0);
      assert.equal(metrics.unpaidWinningBids, 0);
      assert.equal(metrics.settlementRatePct, 100);
      assert.equal(metrics.ordersPaid, 2);
      assert.equal(metrics.ordersDispatched, 2);
      assert.equal(metrics.ordersCompleted, 1);
      // Verify ECDSA-P256 seller signature binds manifest & a commitment to the redemptionCode
      assert.ok(settledPhys.claimPass?.sellerSignatureHex);
      assert.ok(settledPhys.claimPass?.sellerPublicKeyJwk);
      assert.equal(
        SellerReceiptSigner.verifyWithJwk(
          settledPhys.claimPass!.manifestPayload,
          settledPhys.claimPass!.sellerSignatureHex!,
          settledPhys.claimPass!.sellerPublicKeyJwk as Record<string, unknown>
        ),
        true
      );
      const code = settledPhys.fulfillment!.redemptionCode;
      assert.ok(!settledPhys.claimPass!.manifestPayload.includes(code), "public receipt must not reveal the pickup code");
      assert.equal(
        JSON.parse(settledPhys.claimPass!.manifestPayload).redemptionCodeSha256,
        "0x" + crypto.createHash("sha256").update(code).digest("hex")
      );
      assert.notEqual(
        code.slice(3).replace("-", ""),
        crypto
          .createHash("sha256")
          .update(`${settledPhys.claimPass!.paymentPreimage}:${settledPhys.id}`)
          .digest("hex")
          .slice(0, 8)
          .toUpperCase(),
        "pickup code must not be derivable from the published preimage"
      );

      // Strangers see neither the pickup code nor the delivery details; the winner and seller do
      const stranger = redactLot(settledPhys, { sessionId: "sess-stranger", isSeller: false });
      assert.equal(stranger.claimPass?.redemptionCode, undefined);
      assert.equal(stranger.claimPass?.winnerSessionId, undefined);
      assert.equal(stranger.fulfillment?.redemptionCode, "");
      assert.equal(stranger.fulfillment?.redemptionQrDataUrl, "");
      assert.equal(stranger.fulfillment?.contactOrAddress, undefined);
      assert.equal(stranger.fulfillment?.recipientName, undefined);
      assert.ok(stranger.bids.every((b) => b.sessionId === undefined));
      const winnerSession = settledPhys.claimPass!.winnerSessionId;
      assert.ok(winnerSession, "winning bid must record its owning session");
      const winnerView = redactLot(settledPhys, { sessionId: winnerSession, isSeller: false });
      assert.equal(winnerView.fulfillment?.redemptionCode, code);
      assert.equal(winnerView.fulfillment?.contactOrAddress, "@ada_tcg");
      const sellerView = redactLot(settledPhys, { isSeller: true });
      assert.equal(sellerView.fulfillment?.contactOrAddress, "@ada_tcg");
      assert.equal(sellerView.claimPass?.redemptionCode, code);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("persists ECDSA-P256 seller signing key and rejects tampered receipts", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-signer-"));
    const keyFile = path.join(tmpDir, "seller-signing-key.json");
    try {
      const signer1 = new SellerReceiptSigner(keyFile);
      const signer2 = new SellerReceiptSigner(keyFile);
      assert.equal(signer1.keyFingerprint, signer2.keyFingerprint);

      const manifest = JSON.stringify({
        lotId: "holo-dragon-96",
        winner: "Ada",
        winningAmountUnits: "1600000000",
        redemptionCode: "OB-1234-ABCD",
      });
      const sig = signer1.signManifest(manifest);
      assert.equal(sig.length, 130); // 0x + 64-byte IEEE-P1363 hex
      assert.equal(signer2.verifyManifest(manifest, sig), true);

      // Tampering with winner or amount must fail ECDSA verification
      const tampered = manifest.replace("Ada", "Mallory");
      assert.equal(signer2.verifyManifest(tampered, sig), false);
      assert.equal(
        SellerReceiptSigner.verifyWithJwk(
          manifest,
          "0x" + "00".repeat(64),
          signer2.publicKeyJwk as Record<string, unknown>
        ),
        false
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("derives unpaidWinningBids from real settlement failures and counts repeatBidders strictly across distinct human lots", async () => {
    const secret = generateHoldSecret();
    const stubCluster = {
      config: {
        udtDecimals: 8,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      bidderRoles: ["bidder_a", "bidder_b", "bidder_c"],
      clients: {
        seller: {
          getInvoice: async () => ({ status: "Received" }),
          settleInvoice: async () => {
            throw new Error("Simulated Fiber settle_invoice failure");
          },
        },
      },
    } as unknown as FiberCluster;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "outbid-metrics-"));
    const sf = path.join(tmpDir, "state.json");
    try {
      const seed = new AuctionEngine(stubCluster, { stateFilePath: null });
      const lot1 = seed.getLot("holo-dragon-96");
      // Same human places 2 bids on Lot 1 (must NOT count as cross-lot repeat bidder!)
      // Plus an Auto-Rival bot bid (must NOT count in human uniqueBidders!)
      lot1.bids.push(
        {
          id: "h-2",
          lotId: lot1.id,
          bidderRole: "bidder_a",
          bidderLabel: "Ada",
          sessionId: "sess-ada",
          amountUnits: parseUsdToUnits(14).toString(),
          amountDisplay: "14.00",
          incrementUnits: parseUsdToUnits(2).toString(),
          incrementDisplay: "2.00",
          rail: "FIBER_RUSD",
          paymentHash: secret.paymentHash,
          invoiceAddress: "fibt14",
          status: "LOCKED",
          lockLatencyMs: 22,
          rebateAccruedUnits: "0",
          rebateAccruedDisplay: "0.00",
          createdAt: new Date().toISOString(),
        },
        {
          id: "bot-1",
          lotId: lot1.id,
          bidderRole: "bidder_b",
          bidderLabel: "Auto-Rival (Seat 2)",
          isAutoRival: true,
          amountUnits: parseUsdToUnits(12).toString(),
          amountDisplay: "12.00",
          incrementUnits: parseUsdToUnits(2).toString(),
          incrementDisplay: "2.00",
          rail: "FIBER_RUSD",
          paymentHash: "0x" + "aa".repeat(32),
          invoiceAddress: "fibt12",
          status: "OUTBID_RELEASED",
          lockLatencyMs: 25,
          cancelLatencyMs: 55,
          rebateAccruedUnits: "0",
          rebateAccruedDisplay: "0.00",
          createdAt: new Date().toISOString(),
        },
        {
          id: "h-1",
          lotId: lot1.id,
          bidderRole: "bidder_a",
          bidderLabel: "Ada",
          sessionId: "sess-ada",
          amountUnits: parseUsdToUnits(10).toString(),
          amountDisplay: "10.00",
          incrementUnits: "0",
          incrementDisplay: "0.00",
          rail: "FIBER_RUSD",
          paymentHash: "0x" + "bb".repeat(32),
          invoiceAddress: "fibt10",
          status: "OUTBID_RELEASED",
          lockLatencyMs: 20,
          cancelLatencyMs: 60,
          rebateAccruedUnits: "0",
          rebateAccruedDisplay: "0.00",
          createdAt: new Date().toISOString(),
        }
      );
      lot1.currentLeaderBidId = "h-2";
      lot1.currentPriceUnits = parseUsdToUnits(14).toString();
      lot1.currentPriceDisplay = "14.00";

      savePersistedStateAtomic(sf, {
        version: 1,
        savedAt: new Date().toISOString(),
        lots: seed.getLots(),
        preimages: { [secret.paymentHash]: secret.paymentPreimage },
        lastRefusals: [],
      });

      const engine = new AuctionEngine(stubCluster, { stateFilePath: sf });
      const before = engine.getShowMetrics();
      assert.equal(before.uniqueBidders, 1, "Auto-Rival bot must be excluded from human uniqueBidders");
      assert.equal(before.repeatBidders, 0, "2 bids on 1 lot must NOT count as cross-lot repeat bidder");
      assert.equal(before.returningParticipationPct, 0);
      assert.equal(before.manualBidsCount, 2);
      assert.equal(before.autopilotBidsCount, 0);
      assert.equal(before.humanFundedBids, 2);
      assert.equal(before.botBidsCount, 1);
      assert.equal(before.settlementAttempts, 0);
      assert.equal(before.settlementRatePct, null);

      await assert.rejects(() => engine.settleLot("holo-dragon-96"), /Simulated Fiber settle_invoice failure/);
      assert.equal(engine.getLot("holo-dragon-96").status, "LIVE", "Lot recovers cleanly from failed settle");

      const after = engine.getShowMetrics();
      assert.equal(after.settlementAttempts, 1);
      assert.equal(after.settlementSucceeded, 0);
      assert.equal(after.settlementFailed, 1);
      assert.equal(after.unpaidWinningBids, 1, "unpaidWinningBids must reflect real settlement failure");
      assert.equal(after.settlementRatePct, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runs Deterministic Cross-Lot Outbid Autopilot enforcing lotMaxBid, hardSpendCap, maxWins, and multi-lot liquidity reuse", async () => {
    const dec = 8;
    const balances: Record<string, bigint> = {
      bidder_a: parseUsdToUnits(25, dec),
      bidder_b: parseUsdToUnits(40, dec), // Intentionally NOT $25 to verify captured starting balances!
    };
    const lockedByHash = new Map<string, { role: string; amount: bigint }>();

    const stubCluster = {
      config: {
        udtDecimals: dec,
        udtSymbol: "RUSD",
        udtTypeScript: { code_hash: "0x" + "11".repeat(32), hash_type: "type", args: "0x01" },
      },
      fnnVersion: "0.10.1",
      bidderRoles: ["bidder_a", "bidder_b"],
      hasBidder: (r: string) => r === "bidder_a" || r === "bidder_b",
      getNodeLabel: (r: string) => (r === "bidder_a" ? "Seat 1" : "Seat 2"),
      getChannelSnapshots: async () =>
        (["bidder_a", "bidder_b"] as const).map((role) => {
          let locked = 0n;
          for (const entry of lockedByHash.values()) {
            if (entry.role === role) locked += entry.amount;
          }
          const spendable = balances[role] - locked;
          return {
            role,
            label: role,
            localUnits: balances[role].toString(),
            localDisplay: formatUnits(balances[role], dec),
            offeredTlcUnits: locked.toString(),
            offeredTlcDisplay: formatUnits(locked, dec),
            spendableUnits: spendable.toString(),
            spendableDisplay: formatUnits(spendable, dec),
          };
        }),
      clients: {
        seller: {
          newHoldInvoice: async ({ amountUnits, paymentHash }: { amountUnits: bigint; paymentHash: string }) => {
            lockedByHash.set(paymentHash, { role: "", amount: amountUnits });
            return {
              result: {
                invoice_address: `inv:${paymentHash}`,
                invoice: { data: { payment_hash: paymentHash } },
              },
              durationMs: 2,
            };
          },
          waitInvoiceStatus: async () => ({ status: "Received" }),
          cancelInvoice: async (paymentHash: string) => {
            lockedByHash.delete(paymentHash);
            return { result: {}, durationMs: 2 };
          },
          getInvoice: async () => ({ status: "Received" }),
          settleInvoice: async (paymentHash: string) => {
            const entry = lockedByHash.get(paymentHash);
            if (entry && entry.role) {
              balances[entry.role] -= entry.amount;
            }
            lockedByHash.delete(paymentHash);
            return { result: {}, durationMs: 4 };
          },
          sendPayment: async () => ({ result: { payment_hash: "0x" + "77".repeat(32) }, durationMs: 3 }),
          waitPaymentTerminal: async (paymentHash: string) => ({
            payment: { payment_hash: paymentHash, status: "Success", fee: "0x0" },
            elapsedMs: 3,
          }),
        },
        bidder_a: {
          sendPayment: async ({ invoice }: { invoice: string }) => {
            const hash = invoice.replace("inv:", "");
            const cur = lockedByHash.get(hash);
            if (cur) cur.role = "bidder_a";
            return { result: { payment_hash: hash, status: "Inflight" }, durationMs: 3 };
          },
          newStandardInvoice: async () => ({
            result: { invoice_address: "reb-a", invoice: { data: { payment_hash: "0x" + "88".repeat(32) } } },
            durationMs: 2,
          }),
          waitPaymentTerminal: async (hash: string) => ({
            payment: {
              payment_hash: hash,
              payment_preimage: preimageMapForTest.get(hash),
              status: lockedByHash.has(hash) ? "Failed" : "Success",
              failed_error: "InvoiceCancelled",
              fee: "0x0",
            },
            elapsedMs: 3,
          }),
        },
        bidder_b: {
          sendPayment: async ({ invoice }: { invoice: string }) => {
            const hash = invoice.replace("inv:", "");
            const cur = lockedByHash.get(hash);
            if (cur) cur.role = "bidder_b";
            return { result: { payment_hash: hash, status: "Inflight" }, durationMs: 3 };
          },
          newStandardInvoice: async () => ({
            result: { invoice_address: "reb-b", invoice: { data: { payment_hash: "0x" + "89".repeat(32) } } },
            durationMs: 2,
          }),
          waitPaymentTerminal: async (hash: string) => ({
            payment: {
              payment_hash: hash,
              payment_preimage: preimageMapForTest.get(hash),
              status: lockedByHash.has(hash) ? "Failed" : "Success",
              failed_error: "InvoiceCancelled",
              fee: "0x0",
            },
            elapsedMs: 3,
          }),
        },
      },
    } as unknown as FiberCluster;

    // Intercept settleInvoice preimage so waitPaymentTerminal returns matching preimage
    const preimageMapForTest = new Map<string, string>();
    const origSettle = stubCluster.clients.seller.settleInvoice;
    stubCluster.clients.seller.settleInvoice = async (hash: string, preimage: string) => {
      preimageMapForTest.set(hash, preimage);
      return origSettle(hash, preimage);
    };

    const engine = new AuctionEngine(stubCluster, { stateFilePath: null });
    const room = new RoomManager({
      bidderRoles: ["bidder_a", "bidder_b"],
      initialLotId: "holo-dragon-96",
    });
    room.join({ nickname: "Ada", preferredSeat: "bidder_a" });
    room.join({ nickname: "Tobi", preferredSeat: "bidder_b" });

    const autopilot = new AutopilotManager(engine, stubCluster, room, { delayMs: 5 });
    const detach = autopilot.attach();

    try {
      // Configure Ada with $74 combined lot targets across all 4 lots under a strict $25 hard cap & maxWins=1
      autopilot.savePlan({
        role: "bidder_a",
        nickname: "Ada",
        enabled: true,
        hardSpendCapUsd: 25,
        maxWins: 1,
        lotMaxBidsUsd: {
          "holo-dragon-96": 14,    // Lot 1 (start $10, step $2) -> bids $10, $14 then stops
          "walkman-wm94": 20,      // Lot 2 (start $14, step $2) -> bids $14 then stops
          "detroit-canvas-98": 22, // Lot 3 (start $18, step $2) -> bids $18 then stops
          "fiber-vip-pass-01": 18, // Lot 4 (start $6, step $1)  -> wins at $6!
        },
      });

      // Lot 1: Ada opens $10, Tobi $12, Ada $14, Tobi $16 (> Ada's $14 max -> stops cleanly)
      await autopilot.evaluateRoleForLot("bidder_a", "holo-dragon-96");
      await engine.placeManagedBid({ lotId: "holo-dragon-96", bidderRole: "bidder_b", amountUsd: 12, bidderLabel: "Tobi" });
      await autopilot.evaluateRoleForLot("bidder_a", "holo-dragon-96");
      await engine.placeManagedBid({ lotId: "holo-dragon-96", bidderRole: "bidder_b", amountUsd: 16, bidderLabel: "Tobi" });
      const overMax = await autopilot.evaluateRoleForLot("bidder_a", "holo-dragon-96");
      assert.equal(overMax, false, "Autopilot must stop when next min exceeds lot max ($18 > $14)");

      // Lot 2: Ada's $25 balance unlocked immediately -> bids $14, Tobi bids $22 (> Ada's $20 max)
      await autopilot.evaluateRoleForLot("bidder_a", "walkman-wm94");
      await engine.placeManagedBid({ lotId: "walkman-wm94", bidderRole: "bidder_b", amountUsd: 22, bidderLabel: "Tobi" });
      assert.equal(await autopilot.evaluateRoleForLot("bidder_a", "walkman-wm94"), false);

      // Lot 3: Ada reuses $25 again -> bids $18, Tobi bids $24 (> Ada's $22 max)
      await autopilot.evaluateRoleForLot("bidder_a", "detroit-canvas-98");
      await engine.placeManagedBid({ lotId: "detroit-canvas-98", bidderRole: "bidder_b", amountUsd: 24, bidderLabel: "Tobi" });
      assert.equal(await autopilot.evaluateRoleForLot("bidder_a", "detroit-canvas-98"), false);

      // Lot 4: Ada's $25 balance STILL intact -> bids $6 and wins Lot 4!
      assert.equal(await autopilot.evaluateRoleForLot("bidder_a", "fiber-vip-pass-01"), true);
      await engine.settleLot("fiber-vip-pass-01");

      const plan = autopilot.getPlan("bidder_a")!;
      assert.equal(plan.winsCount, 1);
      assert.equal(plan.spentUsd, 6);
      assert.equal(plan.enabled, false, "Autopilot auto-pauses cleanly after hitting maxWins=1");
      assert.equal(plan.bidsPlacedCount, 5); // $10 + $14 + $8 + $12 + $6 = $50 funded from $25 wallet!

      // Check Tobi ($74 manual from $40 captured start = 1.85x) & Ada ($50 autopilot from $25 captured start = 2.00x)
      const metrics = engine.getShowMetrics();
      assert.equal(metrics.totalFundedVolumeDisplay, "124.00");
      assert.equal(metrics.manualBidsCount, 4);
      assert.equal(metrics.autopilotBidsCount, 5);
      assert.equal(metrics.botBidsCount, 0);
      assert.equal(metrics.peakBidderVolumeDisplay, "74.00");
      assert.equal(metrics.startingSeatBalanceDisplay, "40.00", "Must use actual captured $40 starting balance, never hardcoded $25");
      assert.equal(metrics.liquidityReuseMultiplier, 1.85);
      assert.equal(metrics.repeatBidders, 2);

      // Verify per-seat BuyerSpendingSummary & downloadable Show Evidence reconciliation
      const buyerSummaries = engine.getBuyerSeatSummaries();
      assert.equal(buyerSummaries.bidder_a.startingBalanceDisplay, "25.00");
      assert.equal(buyerSummaries.bidder_a.totalFundedVolumeDisplay, "50.00");
      assert.equal(buyerSummaries.bidder_a.liquidityReuseMultiplier, 2);
      assert.equal(buyerSummaries.bidder_a.autopilotBidsCount, 5);
      assert.equal(buyerSummaries.bidder_a.manualBidsCount, 0);
      assert.equal(buyerSummaries.bidder_a.successfulReleasesCount, 4);
      assert.equal(buyerSummaries.bidder_a.itemsWonCount, 1);
      assert.equal(buyerSummaries.bidder_a.purchasesSpentDisplay, "6.00");

      const channelsNow = await stubCluster.getChannelSnapshots();
      const evidence = engine.buildShowEvidencePackage({
        channels: channelsNow as unknown as Parameters<typeof engine.buildShowEvidencePackage>[0]["channels"],
        roomCode: "7K2P",
        roomTitle: "Friday Night Collectibles",
        hostHandle: "@karta.jakarta",
      });
      assert.equal(evidence.schema, "outbid-show-evidence/v1");
      assert.equal(evidence.chronologicalBids.length, 9);
      assert.equal(evidence.successfulReleases.length, 5);
      assert.equal(evidence.settlementReceipts.length, 1);
      const adaRecon = evidence.balanceReconciliation.find((r) => r.role === "bidder_a");
      assert.equal(adaRecon?.reconciled, true);
      assert.equal(adaRecon?.startingBalanceDisplay, "25.00");
      assert.equal(adaRecon?.actualFinalLocalDisplay, "19.00");
    } finally {
      detach();
      autopilot.dispose();
    }
  });
});
