import type { FiberCluster } from "../fiber/channels.js";
import { formatUnits } from "../fiber/client.js";
import type { AutopilotPlan, BidderRole, ClaimPass } from "../types.js";
import type { AuctionEngine } from "./auctionEngine.js";
import type { RoomManager } from "./roomSessions.js";

export interface SaveAutopilotPlanInput {
  role: BidderRole;
  /** Session that armed the plan; the plan stops bidding once someone else holds the seat. */
  ownerSessionId?: string;
  nickname?: string;
  enabled: boolean;
  hardSpendCapUsd: number;
  maxWins: number;
  lotMaxBidsUsd: Record<string, number>;
}

const MAX_AUTOPILOT_BIDS_PER_LOT = 24;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmt2(n: number): string {
  return Math.max(0, round2(n)).toFixed(2);
}

/**
 * Deterministic Cross-Lot Outbid Autopilot (Zero LLM).
 * Manages a bidder's purchasing power across an entire multi-lot show:
 * - Combined per-lot maximums can intentionally exceed starting Fiber balance
 * - Hard spending limit is strictly enforced across won lots
 * - Whenever outbid, released Fiber liquidity is immediately reusable on the same or next lot
 * - Stops automatically once maxWins or hardSpendCap is reached
 */
export class AutopilotManager {
  private readonly engine: AuctionEngine;
  private readonly cluster: FiberCluster;
  private readonly room?: RoomManager;
  private readonly onUpdate?: () => void;
  private readonly delayMs: number;
  private readonly plans = new Map<BidderRole, AutopilotPlan>();
  private readonly timers = new Map<BidderRole, NodeJS.Timeout>();
  private readonly inFlight = new Set<BidderRole>();
  // Kept out of AutopilotPlan because plans are broadcast to every viewer.
  private readonly owners = new Map<BidderRole, string>();

  constructor(
    engine: AuctionEngine,
    cluster: FiberCluster,
    room?: RoomManager,
    opts: { onUpdate?: () => void; delayMs?: number } = {}
  ) {
    this.engine = engine;
    this.cluster = cluster;
    this.room = room;
    this.onUpdate = opts.onUpdate;
    this.delayMs = opts.delayMs ?? 1100;
  }

  attach(): () => void {
    return this.engine.onChange((eventType, payload) => {
      if (eventType === "lot_reset") {
        const data = payload as { lotId?: string; showReset?: boolean } | undefined;
        if (data?.showReset) {
          this.resetAllProgress();
        } else {
          this.cancelAllTimers();
          if (data?.lotId && this.room?.activeLotId === data.lotId) {
            this.scheduleAllEnabledForLot(data.lotId);
          }
        }
        return;
      }

      if (eventType === "lot_settled") {
        const data = payload as { lotId?: string; claimPass?: ClaimPass } | undefined;
        const cp = data?.claimPass;
        if (cp && cp.winnerRole !== "external") {
          const plan = this.plans.get(cp.winnerRole);
          if (plan) {
            plan.winsCount += 1;
            plan.spentUsd = round2(plan.spentUsd + Number(cp.winningAmountDisplay));
            plan.spentDisplay = fmt2(plan.spentUsd);
            plan.remainingCapDisplay = fmt2(plan.hardSpendCapUsd - plan.spentUsd);
            if (plan.winsCount >= plan.maxWins) {
              plan.enabled = false;
              plan.lastActionNote = `Won ${cp.lotTitle} ($${cp.winningAmountDisplay}) — reached max ${plan.maxWins} win(s), Autopilot paused`;
            } else if (plan.hardSpendCapUsd - plan.spentUsd < 1) {
              plan.enabled = false;
              plan.lastActionNote = `Won ${cp.lotTitle} ($${cp.winningAmountDisplay}) — hard spend cap $${plan.hardSpendCapDisplay} reached`;
            } else {
              plan.lastActionNote = `Won ${cp.lotTitle} ($${cp.winningAmountDisplay}) — $${plan.remainingCapDisplay} cap left for upcoming lots`;
            }
            plan.updatedAt = new Date().toISOString();
            this.cancelTimer(cp.winnerRole);
            this.onUpdate?.();
          }
        }
        return;
      }

      if (eventType === "bid_locked") {
        const data = payload as { lotId?: string; bid?: { bidderRole?: string } } | undefined;
        if (!data?.lotId) return;
        for (const plan of this.plans.values()) {
          if (!plan.enabled) continue;
          if (data.bid?.bidderRole === plan.role) continue;
          if ((plan.lotMaxBidsUsd[data.lotId] ?? 0) > 0) {
            this.scheduleRoleForLot(plan.role, data.lotId);
          }
        }
      }
    });
  }

  onActiveLotChanged(lotId: string): void {
    this.scheduleAllEnabledForLot(lotId);
  }

  getPlans(): AutopilotPlan[] {
    return Array.from(this.plans.values());
  }

  getPlan(role: BidderRole): AutopilotPlan | null {
    return this.plans.get(role) ?? null;
  }

  savePlan(input: SaveAutopilotPlanInput): AutopilotPlan {
    const hardSpendCapUsd = Math.min(1000, Math.max(1, round2(Number(input.hardSpendCapUsd) || 25)));
    const maxWins = Math.min(20, Math.max(1, Math.floor(Number(input.maxWins) || 2)));
    const sanitizedLots: Record<string, number> = {};
    let combinedMaxUsd = 0;

    for (const [lotId, rawVal] of Object.entries(input.lotMaxBidsUsd ?? {})) {
      const val = round2(Number(rawVal));
      if (Number.isFinite(val) && val > 0) {
        sanitizedLots[lotId] = Math.min(1000, val);
        combinedMaxUsd = round2(combinedMaxUsd + sanitizedLots[lotId]);
      }
    }

    const existing = this.plans.get(input.role);
    const spentUsd = existing ? existing.spentUsd : 0;
    const winsCount = existing ? existing.winsCount : 0;
    const bidsPlacedCount = existing ? existing.bidsPlacedCount : 0;
    const nickname =
      input.nickname?.trim() ||
      existing?.nickname ||
      this.room?.getNicknameForRole(input.role, input.role) ||
      input.role;

    const canEnable =
      input.enabled &&
      winsCount < maxWins &&
      spentUsd < hardSpendCapUsd &&
      Object.keys(sanitizedLots).length > 0;

    const plan: AutopilotPlan = {
      role: input.role,
      nickname,
      enabled: canEnable,
      hardSpendCapUsd,
      hardSpendCapDisplay: fmt2(hardSpendCapUsd),
      spentUsd,
      spentDisplay: fmt2(spentUsd),
      remainingCapDisplay: fmt2(hardSpendCapUsd - spentUsd),
      maxWins,
      winsCount,
      lotMaxBidsUsd: sanitizedLots,
      combinedMaxUsd,
      bidsPlacedCount,
      lastActionNote: canEnable
        ? `Armed across ${Object.keys(sanitizedLots).length} lot(s) · $${fmt2(combinedMaxUsd)} combined targets under $${fmt2(hardSpendCapUsd)} hard cap`
        : Object.keys(sanitizedLots).length === 0
          ? "Set at least one lot max bid to arm Autopilot"
          : "Autopilot saved (paused)",
      updatedAt: new Date().toISOString(),
    };

    this.plans.set(input.role, plan);
    if (input.ownerSessionId) this.owners.set(input.role, input.ownerSessionId);
    else this.owners.delete(input.role);
    this.cancelTimer(input.role);
    this.onUpdate?.();

    if (canEnable) {
      const targetLotId =
        this.room?.activeLotId ??
        this.engine.getLots().find((l) => l.status === "LIVE" && sanitizedLots[l.id])?.id;
      if (targetLotId && sanitizedLots[targetLotId]) {
        this.scheduleRoleForLot(input.role, targetLotId, Math.min(400, this.delayMs));
      }
    }

    return plan;
  }

  stopPlan(role: BidderRole): AutopilotPlan | null {
    const plan = this.plans.get(role);
    this.cancelTimer(role);
    if (!plan) return null;
    plan.enabled = false;
    plan.lastActionNote = "Paused by bidder";
    plan.updatedAt = new Date().toISOString();
    this.onUpdate?.();
    return plan;
  }

  resetAllProgress(): void {
    this.cancelAllTimers();
    for (const plan of this.plans.values()) {
      plan.enabled = false;
      plan.spentUsd = 0;
      plan.spentDisplay = "0.00";
      plan.remainingCapDisplay = plan.hardSpendCapDisplay;
      plan.winsCount = 0;
      plan.bidsPlacedCount = 0;
      plan.lastActionNote = "Show reset — re-arm Autopilot when ready";
      plan.updatedAt = new Date().toISOString();
    }
    this.onUpdate?.();
  }

  private scheduleAllEnabledForLot(lotId: string): void {
    for (const plan of this.plans.values()) {
      if (plan.enabled && (plan.lotMaxBidsUsd[lotId] ?? 0) > 0) {
        this.scheduleRoleForLot(plan.role, lotId);
      }
    }
  }

  private scheduleRoleForLot(role: BidderRole, lotId: string, overrideDelayMs?: number): void {
    this.cancelTimer(role);
    const delay = overrideDelayMs ?? this.delayMs;
    const timer = setTimeout(() => {
      this.timers.delete(role);
      void this.evaluateRoleForLot(role, lotId);
    }, delay);
    this.timers.set(role, timer);
  }

  private cancelTimer(role: BidderRole): void {
    const t = this.timers.get(role);
    if (t) {
      clearTimeout(t);
      this.timers.delete(role);
    }
  }

  private cancelAllTimers(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  async evaluateRoleForLot(role: BidderRole, lotId: string): Promise<boolean> {
    if (this.inFlight.has(role)) return false;
    const plan = this.plans.get(role);
    if (!plan || !plan.enabled) return false;

    this.inFlight.add(role);
    try {
      const lot = this.engine.getLot(lotId);
      if (lot.status !== "LIVE") return false;

      if (plan.winsCount >= plan.maxWins) {
        plan.enabled = false;
        plan.lastActionNote = `Reached max ${plan.maxWins} win(s) — Autopilot paused`;
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const leader = lot.currentLeaderBidId
        ? lot.bids.find((b) => b.id === lot.currentLeaderBidId)
        : undefined;
      if (leader && leader.bidderRole === role) {
        return false;
      }

      const owner = this.owners.get(role);
      if (owner && this.room && this.room.getSessionIdForRole(role) !== owner) {
        plan.enabled = false;
        plan.lastActionNote = "Seat changed hands — Autopilot paused";
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const lotMaxUsd = plan.lotMaxBidsUsd[lotId];
      if (!lotMaxUsd || lotMaxUsd <= 0) return false;

      const autopilotBidsOnLot = lot.bids.filter(
        (b) => b.isAutopilot && b.status !== "REFUSED"
      ).length;
      if (autopilotBidsOnLot >= MAX_AUTOPILOT_BIDS_PER_LOT) {
        plan.lastActionNote = `Safety throttle reached on ${lot.title}`;
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const dec = this.cluster.config.udtDecimals;
      const nextMinUnits = BigInt(lot.nextMinBidUnits);
      const nextMinUsd = Number(formatUnits(nextMinUnits, dec));

      if (nextMinUsd > lotMaxUsd + 1e-6) {
        plan.lastActionNote = `Stopped on ${lot.title}: next $${fmt2(nextMinUsd)} exceeds lot max $${fmt2(lotMaxUsd)} — funds stay ready for next lot`;
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const remainingCap = round2(plan.hardSpendCapUsd - plan.spentUsd);
      if (nextMinUsd > remainingCap + 1e-6) {
        plan.lastActionNote = `Hard cap protected on ${lot.title}: $${fmt2(nextMinUsd)} exceeds $${fmt2(remainingCap)} remaining budget`;
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const channels = await this.cluster.getChannelSnapshots();
      const ch = channels.find((c) => c.role === role);
      if (!ch || BigInt(ch.spendableUnits) < nextMinUnits) {
        plan.lastActionNote = `Waiting for released Fiber liquidity ($${ch?.spendableDisplay ?? "0.00"} < $${fmt2(nextMinUsd)})`;
        plan.updatedAt = new Date().toISOString();
        this.onUpdate?.();
        return false;
      }

      const displayNick =
        this.room?.getNicknameForRole(role, plan.nickname) ?? plan.nickname;
      plan.nickname = displayNick;

      await this.engine.placeManagedBid({
        lotId: lot.id,
        bidderRole: role,
        amountUsd: nextMinUsd,
        rail: "FIBER_RUSD",
        bidderLabel: `${displayNick} · Autopilot`,
        sessionId: this.room?.getSessionIdForRole(role),
        isAutopilot: true,
      });

      plan.bidsPlacedCount += 1;
      plan.lastActionNote = `Locked $${fmt2(nextMinUsd)} on ${lot.title} (lot max $${fmt2(lotMaxUsd)} · $${fmt2(remainingCap)} cap left)`;
      plan.updatedAt = new Date().toISOString();
      this.onUpdate?.();
      return true;
    } catch (err) {
      plan.lastActionNote = `Autopilot paused on ${lotId}: ${err instanceof Error ? err.message : String(err)}`;
      plan.updatedAt = new Date().toISOString();
      this.onUpdate?.();
      return false;
    } finally {
      this.inFlight.delete(role);
    }
  }

  dispose(): void {
    this.cancelAllTimers();
  }
}
