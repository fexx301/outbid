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
});
