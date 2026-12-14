import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMinimumNextBid,
  computeOutbidRebate,
  computePopcornEndsAt,
  type AuctionEngine,
} from "../src/engine/auctionEngine.js";
import { RivalAutoBidder } from "../src/engine/rivalBot.js";
import type { FiberCluster } from "../src/fiber/channels.js";
import {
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
});
