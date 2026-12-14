import type { FiberCluster } from "../fiber/channels.js";
import { formatUnits } from "../fiber/client.js";
import type { BidderRole } from "../types.js";
import type { AuctionEngine } from "./auctionEngine.js";
import type { RoomManager } from "./roomSessions.js";

/**
 * Optional Solo Judge Auto-Rival: drives REAL fnn v0.10.1 Hold Invoices from an
 * unoccupied bidder node 2.1s after a solo bidder leads, so a single reviewer can
 * still test outbid unlocks without needing a second phone. Automatically steps
 * aside whenever >= 2 human participants are seated in the room.
 */
export class RivalAutoBidder {
  private readonly engine: AuctionEngine;
  private readonly cluster: FiberCluster;
  private readonly room?: RoomManager;
  private readonly pendingTimers = new Map<string, NodeJS.Timeout>();
  private readonly maxRivalBidsPerLot = 2;

  constructor(engine: AuctionEngine, cluster: FiberCluster, room?: RoomManager) {
    this.engine = engine;
    this.cluster = cluster;
    this.room = room;
  }

  attach(): () => void {
    return this.engine.onChange((eventType, payload) => {
      if (eventType === "lot_reset" || eventType === "lot_settled") {
        const lotId = (payload as { lotId?: string })?.lotId;
        if (lotId) this.cancelPending(lotId);
        return;
      }

      if (eventType !== "bid_locked") return;
      const data = payload as {
        lotId?: string;
        bid?: { bidderRole: string; bidderLabel?: string };
      };
      if (!data?.lotId || !data.bid) return;
      // Do not counter-bid our own auto-rival bids
      if (data.bid.bidderLabel?.includes("Auto-Rival")) return;

      // In live multiplayer (>= 2 seated humans), step aside cleanly!
      if (this.room && this.room.getActiveHumanSeatCount() >= 2) return;

      const lot = this.engine.getLot(data.lotId);
      if (!lot.rivalBotEnabled || lot.status !== "LIVE") return;

      const rivalCount = lot.bids.filter(
        (b) => b.bidderLabel.includes("Auto-Rival") && b.status !== "REFUSED"
      ).length;
      if (rivalCount >= this.maxRivalBidsPerLot) return;

      this.cancelPending(lot.id);
      const timer = setTimeout(() => {
        this.pendingTimers.delete(lot.id);
        void this.tryCounterBid(lot.id);
      }, 2100);
      this.pendingTimers.set(lot.id, timer);
    });
  }

  private cancelPending(lotId: string): void {
    const t = this.pendingTimers.get(lotId);
    if (t) {
      clearTimeout(t);
      this.pendingTimers.delete(lotId);
    }
  }

  async tryCounterBid(lotId: string, opts: { force?: boolean } = {}): Promise<boolean> {
    try {
      const lot = this.engine.getLot(lotId);
      if (lot.status !== "LIVE") return false;
      if (!opts.force && !lot.rivalBotEnabled) return false;
      const leader = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
      if (!opts.force && !leader) return false;

      const leaderRole =
        leader && leader.bidderRole !== "external"
          ? (leader.bidderRole as BidderRole)
          : undefined;
      let targetRole: BidderRole | null = this.room
        ? this.room.pickUnoccupiedRole(leaderRole)
        : leaderRole === "bidder_b"
          ? "bidder_a"
          : "bidder_b";

      if (!targetRole) return false;
      if (leaderRole && targetRole === leaderRole) {
        targetRole = leaderRole === "bidder_b" ? "bidder_a" : "bidder_b";
      }

      const nextUnits = BigInt(lot.nextMinBidUnits);
      const snapshots = await this.cluster.getChannelSnapshots();
      const bSnap = snapshots.find((s) => s.role === targetRole);
      if (!bSnap || BigInt(bSnap.spendableUnits) < nextUnits) return false;

      const nextUsd = Number(formatUnits(nextUnits, this.cluster.config.udtDecimals));
      const seatNum = targetRole === "bidder_a" ? "1" : targetRole === "bidder_b" ? "2" : "3";
      await this.engine.placeManagedBid({
        lotId: lot.id,
        bidderRole: targetRole,
        amountUsd: nextUsd,
        rail: "FIBER_RUSD",
        bidderLabel: `Auto-Rival (Seat ${seatNum})`,
        isAutoRival: true,
      });
      return true;
    } catch (err) {
      console.warn(
        `RivalAutoBidder skipped counter-bid on ${lotId}:`,
        err instanceof Error ? err.message : err
      );
      return false;
    }
  }

  dispose(): void {
    for (const t of this.pendingTimers.values()) clearTimeout(t);
    this.pendingTimers.clear();
  }
}
