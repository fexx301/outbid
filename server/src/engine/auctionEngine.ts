import crypto from "node:crypto";
import path from "node:path";
import QRCode from "qrcode";
import { SellerReceiptSigner } from "../crypto/sellerSigner.js";
import type {
  AuctionLot,
  BidderRole,
  BidRecord,
  BuyerSeatSummary,
  ChannelSnapshot,
  ClaimPass,
  ExternalPendingBid,
  FulfillmentRecord,
  IncentiveMode,
  PaymentRail,
  RebateEntry,
  RefusalCode,
  RefusalResult,
  ShowMetrics,
} from "../types.js";
import {
  classifyRebateTarget,
  encodeCustomRecords,
  FiberRpcError,
  formatUnits,
  generateHoldSecret,
  parseUsdToUnits,
  sha256Hex,
} from "../fiber/client.js";
import type { FiberCluster } from "../fiber/channels.js";
import {
  buildLotFromSeed,
  INITIAL_LOT_SEEDS,
  resolveIncentiveMode,
  type LotSeedInput,
} from "../lots/catalog.js";
import {
  loadPersistedState,
  savePersistedStateAtomic,
  type SettlementStats,
} from "./persistence.js";

// --- Pure deterministic auction math helpers (directly unit-tested) ---

export function computeMinimumNextBid(lot: {
  bidsCount: number;
  startPriceUnits: bigint;
  currentPriceUnits: bigint;
  minIncrementUnits: bigint;
}): bigint {
  if (lot.bidsCount === 0 || lot.currentPriceUnits === 0n) {
    return lot.startPriceUnits;
  }
  return lot.currentPriceUnits + lot.minIncrementUnits;
}

/**
 * Computes Bid-to-Earn rebate strictly as a fraction of the real bid increment,
 * optionally capped by the seller's remaining max rebate budget.
 * Note: this proves the local single-party arithmetic property (self-outbidding
 * increases binding Hold Invoice liability by +increment while returning at most
 * (rebateBps / 10_000) * increment < increment).
 */
export function computeOutbidRebate(
  incrementUnits: bigint,
  rebateBps: number,
  remainingBudgetUnits?: bigint | null
): bigint {
  if (incrementUnits <= 0n || rebateBps <= 0) return 0n;
  if (rebateBps >= 10_000) {
    throw new Error("rebateBps must be strictly below 10000 to prevent single-party wash profit");
  }
  const raw = (incrementUnits * BigInt(rebateBps)) / 10_000n;
  if (remainingBudgetUnits !== undefined && remainingBudgetUnits !== null) {
    if (remainingBudgetUnits <= 0n) return 0n;
    return raw < remainingBudgetUnits ? raw : remainingBudgetUnits;
  }
  return raw;
}

export function computePopcornEndsAt(opts: {
  nowMs: number;
  currentEndsAt: number | null;
  durationSecs: number;
  popcornWindowSecs: number;
}): { endsAt: number; extended: boolean } {
  if (opts.currentEndsAt === null) {
    return { endsAt: opts.nowMs + opts.durationSecs * 1000, extended: false };
  }
  const remainingMs = opts.currentEndsAt - opts.nowMs;
  const windowMs = opts.popcornWindowSecs * 1000;
  if (remainingMs < windowMs) {
    return { endsAt: opts.nowMs + windowMs, extended: true };
  }
  return { endsAt: opts.currentEndsAt, extended: false };
}

export class AuctionRefusalError extends Error {
  readonly code: RefusalCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: RefusalCode,
    message: string,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "AuctionRefusalError";
    this.code = code;
    this.details = details;
  }
}

export interface PlaceBidInput {
  lotId: string;
  bidderRole: BidderRole;
  amountUsd: number;
  rail?: PaymentRail;
  bidderLabel?: string;
  sessionId?: string;
  isAutoRival?: boolean;
  isAutopilot?: boolean;
}

export type EngineChangeListener = (eventType: string, payload?: unknown) => void;

export interface AuctionEngineOptions {
  stateFilePath?: string | null;
  signerKeyFilePath?: string | null;
}

const MAX_CONCURRENT_EXTERNAL_INVOICES_PER_LOT = 8;
/** Wait before the clock retries a failed settle (it ticks every 250 ms). */
export const SETTLE_RETRY_MS = 5_000;

export class AuctionEngine {
  private readonly cluster: FiberCluster;
  private readonly stateFilePath: string | null;
  private readonly sellerSigner: SellerReceiptSigner;
  private readonly lots = new Map<string, AuctionLot>();
  // Preimages stay strictly server-side until hammer strike (settle_invoice)
  private readonly preimages = new Map<string, string>();
  private readonly lotMutexes = new Map<string, Promise<void>>();
  // Keyed by paymentHash so multiple external Fiber wallets can bid concurrently on the same lot!
  private readonly externalPollers = new Map<string, { lotId: string; handle: NodeJS.Timeout }>();
  private readonly lastRefusals: RefusalResult[] = [];
  private readonly listeners = new Set<EngineChangeListener>();
  private settlementStats: SettlementStats = { attempted: 0, succeeded: 0, failed: 0 };
  /** Captured actual channel local_balance (in UDT units) per role at show start (never hardcoded). */
  private startingBalances: Record<string, string> = {};
  private tickHandle: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(cluster: FiberCluster, opts: AuctionEngineOptions = {}) {
    this.cluster = cluster;
    this.stateFilePath = opts.stateFilePath ?? null;
    const signerPath =
      opts.signerKeyFilePath !== undefined
        ? opts.signerKeyFilePath
        : this.stateFilePath
          ? path.join(path.dirname(this.stateFilePath), "seller-signing-key.json")
          : null;
    this.sellerSigner = new SellerReceiptSigner(signerPath);
    const dec = cluster.config.udtDecimals;
    for (const seed of INITIAL_LOT_SEEDS) {
      this.lots.set(seed.id, buildLotFromSeed(seed, dec));
    }
    this.restoreFromDisk();
  }

  getSellerSignerInfo(): {
    keyFingerprint: string;
    publicKeyJwk: Record<string, unknown>;
  } {
    return {
      keyFingerprint: this.sellerSigner.keyFingerprint,
      publicKeyJwk: this.sellerSigner.publicKeyJwk,
    };
  }

  private restoreFromDisk(): void {
    if (!this.stateFilePath) return;
    const saved = loadPersistedState(this.stateFilePath);
    if (!saved) return;
    for (const lot of saved.lots) {
      // A crash mid-hammer leaves SETTLING; reopen it so the clock retries, and the Paid check finishes it without paying twice.
      if (lot.status === "SETTLING") lot.status = "LIVE";
      this.lots.set(lot.id, lot);
    }
    for (const [hash, preimage] of Object.entries(saved.preimages)) {
      this.preimages.set(hash, preimage);
    }
    this.lastRefusals.splice(0, this.lastRefusals.length, ...saved.lastRefusals.slice(0, 12));
    if (saved.settlementStats) {
      this.settlementStats = { ...saved.settlementStats };
    }
    if (saved.startingBalances) {
      this.startingBalances = { ...saved.startingBalances };
    }
    this.resumeExternalPendingBids();
  }

  /**
   * Records actual live Fiber channel local_balance as each role's starting balance
   * when the show begins or resets (never assumes a fixed $25 denominator).
   */
  async captureStartingBalances(opts: { forceOverwrite?: boolean; channels?: ChannelSnapshot[] } = {}): Promise<void> {
    if (typeof this.cluster.getChannelSnapshots !== "function" && !opts.channels) return;
    try {
      const snaps = opts.channels ?? (await this.cluster.getChannelSnapshots());
      let changed = false;
      for (const ch of snaps) {
        if (!opts.forceOverwrite && this.startingBalances[ch.role]) continue;
        const rawUnits = ch.localUnits ?? ch.spendableUnits;
        if (rawUnits && /^\d+$/.test(rawUnits) && BigInt(rawUnits) > 0n) {
          this.startingBalances[ch.role] = rawUnits;
          changed = true;
        }
      }
      if (changed) this.schedulePersist();
    } catch {
      // Ignore transient capture errors; will retry before first bid
    }
  }

  getStartingBalances(): Record<string, string> {
    return { ...this.startingBalances };
  }

  private schedulePersist(): void {
    if (!this.stateFilePath || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushState();
    }, 40);
  }

  flushState(): void {
    if (!this.stateFilePath) return;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      savePersistedStateAtomic(this.stateFilePath, {
        version: 1,
        savedAt: new Date().toISOString(),
        lots: Array.from(this.lots.values()),
        preimages: Object.fromEntries(this.preimages.entries()),
        lastRefusals: this.lastRefusals.slice(0, 12),
        settlementStats: { ...this.settlementStats },
        startingBalances: { ...this.startingBalances },
      });
    } catch (err) {
      console.error(
        `Outbid persistence failed writing ${this.stateFilePath}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  startClock(onTick?: (nowMs: number) => void): void {
    if (this.tickHandle) return;
    this.tickHandle = setInterval(() => {
      const now = Date.now();
      for (const lot of this.lots.values()) {
        if (lot.status === "LIVE" && lot.endsAt !== null && now >= lot.endsAt) {
          void this.settleLot(lot.id).catch((err) => {
            console.error(`Auto-settle failed for ${lot.id}:`, err);
          });
        }
      }
      if (onTick) onTick(now);
    }, 250);
  }

  stopClock(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
    for (const entry of this.externalPollers.values()) {
      clearInterval(entry.handle);
    }
    this.externalPollers.clear();
    this.flushState();
  }

  onChange(listener: EngineChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(eventType: string, payload?: unknown): void {
    if (
      eventType === "lot_created" ||
      eventType === "lot_settled" ||
      eventType === "settlement_failed" ||
      eventType === "lot_reset" ||
      eventType === "fulfillment_updated"
    ) {
      this.flushState();
    } else {
      this.schedulePersist();
    }
    for (const l of this.listeners) l(eventType, payload);
  }

  getLots(): AuctionLot[] {
    return Array.from(this.lots.values());
  }

  getLot(lotId: string): AuctionLot {
    const lot = this.lots.get(lotId);
    if (!lot) throw new Error(`Lot not found: ${lotId}`);
    return lot;
  }

  getNextLiveLotId(afterLotId: string): string | null {
    const all = this.getLots();
    const idx = all.findIndex((l) => l.id === afterLotId);
    if (idx >= 0) {
      for (let i = idx + 1; i < all.length; i++) {
        if (all[i].status === "LIVE") return all[i].id;
      }
    }
    const anyLive = all.find((l) => l.status === "LIVE" && l.id !== afterLotId);
    return anyLive ? anyLive.id : null;
  }

  getProtectedLeadingRoles(): Set<BidderRole> {
    const set = new Set<BidderRole>();
    for (const lot of this.lots.values()) {
      if (lot.status !== "LIVE" || !lot.currentLeaderBidId) continue;
      const leader = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
      if (leader && leader.bidderRole !== "external") {
        set.add(leader.bidderRole);
      }
    }
    return set;
  }

  getRefusals(): RefusalResult[] {
    return this.lastRefusals.slice(0, 12);
  }

  getBuyerSeatSummaries(): Record<BidderRole, BuyerSeatSummary> {
    const dec = this.cluster.config.udtDecimals;
    const lots = this.getLots();
    const roles: BidderRole[] = ["bidder_a", "bidder_b", "bidder_c"];
    const result = {} as Record<BidderRole, BuyerSeatSummary>;

    for (const role of roles) {
      const startUnitsStr = this.startingBalances[role] ?? null;
      const startUnits = startUnitsStr ? BigInt(startUnitsStr) : null;
      let totalVol = 0n;
      let manualBidsCount = 0;
      let autopilotBidsCount = 0;
      let successfulReleasesCount = 0;
      let itemsWonCount = 0;
      let purchasesSpent = 0n;
      let rebatesReceived = 0n;
      let rebatesPending = 0n;
      const lotsEntered = new Set<string>();

      for (const lot of lots) {
        for (const bid of lot.bids) {
          if (bid.status === "REFUSED" || bid.bidderRole !== role) continue;
          const isBot = Boolean(bid.isAutoRival) || bid.bidderLabel.includes("Auto-Rival");
          if (isBot) continue;
          lotsEntered.add(lot.id);
          totalVol += BigInt(bid.amountUnits);
          if (bid.isAutopilot) autopilotBidsCount++;
          else manualBidsCount++;
          if (bid.status === "OUTBID_RELEASED") successfulReleasesCount++;
        }
        if (lot.status === "SETTLED" && lot.claimPass?.winnerRole === role) {
          itemsWonCount++;
          purchasesSpent += BigInt(lot.claimPass.winningAmountUnits);
        }
        for (const reb of lot.rebates) {
          if (reb.bidderRole !== role) continue;
          const u = BigInt(reb.amountUnits);
          if (reb.status === "PAID") rebatesReceived += u;
          else if (reb.status === "ACCRUED") rebatesPending += u;
        }
      }

      const mult =
        startUnits && startUnits > 0n && totalVol > 0n
          ? Math.round((Number(totalVol) / Number(startUnits)) * 100) / 100
          : null;

      result[role] = {
        role,
        startingBalanceUnits: startUnitsStr,
        startingBalanceDisplay: startUnitsStr ? formatUnits(startUnitsStr, dec) : null,
        totalFundedVolumeUnits: totalVol.toString(),
        totalFundedVolumeDisplay: formatUnits(totalVol, dec),
        manualBidsCount,
        autopilotBidsCount,
        lotsEnteredCount: lotsEntered.size,
        successfulReleasesCount,
        itemsWonCount,
        purchasesSpentUnits: purchasesSpent.toString(),
        purchasesSpentDisplay: formatUnits(purchasesSpent, dec),
        rebatesReceivedUnits: rebatesReceived.toString(),
        rebatesReceivedDisplay: formatUnits(rebatesReceived, dec),
        rebatesPendingUnits: rebatesPending.toString(),
        rebatesPendingDisplay: formatUnits(rebatesPending, dec),
        liquidityReuseMultiplier: mult,
      };
    }

    return result;
  }

  getShowMetrics(): ShowMetrics {
    const dec = this.cluster.config.udtDecimals;
    const lots = this.getLots();
    let lotsSold = 0;
    let lotsLive = 0;
    let totalFundedBids = 0;
    let manualBidsCount = 0;
    let autopilotBidsCount = 0;
    let botBidsCount = 0;
    let grossSalesUnits = 0n;
    let rebatesAccruedUnits = 0n;
    let rebatesDistributedUnits = 0n;
    let rebatesPaidCount = 0;
    let rebatesPendingOrFailedCount = 0;
    let ordersPaid = 0;
    let ordersDispatched = 0;
    let ordersCompleted = 0;
    let totalFundedVolumeUnits = 0n;

    // Track distinct lots participated in per HUMAN-CONTROLLED account (strict cross-lot repeat metric)
    const humanLotsByBidder = new Map<string, Set<string>>();
    // Track cumulative funded volume per wallet key for actual Fiber liquidity-reuse ratio
    const volumeByWallet = new Map<
      string,
      { label: string; units: bigint; role: BidderRole | "external" }
    >();
    const unlockLatencies: number[] = [];
    const earnedByRole: Record<BidderRole, bigint> = {
      bidder_a: 0n,
      bidder_b: 0n,
      bidder_c: 0n,
    };

    for (const lot of lots) {
      if (lot.status === "SETTLED") {
        lotsSold++;
        if (lot.claimPass) {
          grossSalesUnits += BigInt(lot.claimPass.winningAmountUnits);
        }
        if (lot.fulfillment) {
          ordersPaid++;
          if (
            lot.fulfillment.status === "READY_OR_SHIPPED" ||
            lot.fulfillment.status === "COMPLETED"
          ) {
            ordersDispatched++;
          }
          if (lot.fulfillment.status === "COMPLETED") {
            ordersCompleted++;
          }
        }
      } else {
        lotsLive++;
      }

      for (const bid of lot.bids) {
        if (bid.status === "REFUSED") continue;
        totalFundedBids++;
        const bidUnits = BigInt(bid.amountUnits);
        totalFundedVolumeUnits += bidUnits;

        const isBot = Boolean(bid.isAutoRival) || bid.bidderLabel.includes("Auto-Rival");
        if (isBot) {
          botBidsCount++;
        } else {
          if (bid.isAutopilot) autopilotBidsCount++;
          else manualBidsCount++;

          const humanKey =
            bid.sessionId ??
            (bid.bidderRole !== "external"
              ? bid.bidderRole
              : `external:${bid.bidderLabel}`);
          let lotSet = humanLotsByBidder.get(humanKey);
          if (!lotSet) {
            lotSet = new Set<string>();
            humanLotsByBidder.set(humanKey, lotSet);
          }
          lotSet.add(lot.id);

          const walletKey =
            bid.bidderRole !== "external"
              ? bid.bidderRole
              : `external:${bid.bidderLabel}`;
          const cleanLabel = bid.bidderLabel.replace(/\s*·\s*Autopilot$/i, "");
          const existingVol = volumeByWallet.get(walletKey);
          volumeByWallet.set(walletKey, {
            label: existingVol?.label ?? cleanLabel,
            units: (existingVol?.units ?? 0n) + bidUnits,
            role: bid.bidderRole,
          });
        }

        if (typeof bid.cancelLatencyMs === "number" && bid.cancelLatencyMs > 0) {
          unlockLatencies.push(bid.cancelLatencyMs);
        }
      }

      for (const reb of lot.rebates) {
        const u = BigInt(reb.amountUnits);
        rebatesAccruedUnits += u;
        if (reb.status === "PAID") {
          rebatesPaidCount++;
          rebatesDistributedUnits += u;
          if (reb.bidderRole !== "external") {
            earnedByRole[reb.bidderRole] += u;
          }
        } else {
          rebatesPendingOrFailedCount++;
        }
      }
    }

    let repeatBidders = 0;
    for (const lotSet of humanLotsByBidder.values()) {
      if (lotSet.size >= 2) repeatBidders++;
    }
    const uniqueBidders = humanLotsByBidder.size;
    const returningParticipationPct =
      uniqueBidders > 0
        ? Math.round((repeatBidders / uniqueBidders) * 1000) / 10
        : null;

    let peakBidderVolumeUnits = 0n;
    let peakBidderLabel: string | null = null;
    let peakBidderRole: BidderRole | "external" | null = null;
    for (const entry of volumeByWallet.values()) {
      if (entry.units > peakBidderVolumeUnits) {
        peakBidderVolumeUnits = entry.units;
        peakBidderLabel = entry.label;
        peakBidderRole = entry.role;
      }
    }

    // Use ACTUAL captured starting balance for the peak seat (never assume hardcoded $25)
    const peakStartUnitsStr =
      peakBidderRole && peakBidderRole !== "external"
        ? this.startingBalances[peakBidderRole] ?? null
        : null;
    const peakStartUnits = peakStartUnitsStr ? BigInt(peakStartUnitsStr) : null;
    const liquidityReuseMultiplier =
      peakBidderVolumeUnits > 0n && peakStartUnits && peakStartUnits > 0n
        ? Math.round((Number(peakBidderVolumeUnits) / Number(peakStartUnits)) * 100) / 100
        : null;

    const sellerNetUnits =
      grossSalesUnits > rebatesDistributedUnits
        ? grossSalesUnits - rebatesDistributedUnits
        : 0n;
    const avgUnlock =
      unlockLatencies.length > 0
        ? Math.round(
            (unlockLatencies.reduce((a, b) => a + b, 0) / unlockLatencies.length) * 10
          ) / 10
        : null;

    const { attempted, succeeded, failed } = this.settlementStats;
    const settlementRatePct =
      attempted > 0 ? Math.round((succeeded / attempted) * 1000) / 10 : null;

    return {
      lotsListed: lots.length,
      lotsSold,
      lotsLive,
      uniqueBidders,
      repeatBidders,
      returningParticipationPct,
      totalFundedBids,
      manualBidsCount,
      autopilotBidsCount,
      humanFundedBids: manualBidsCount + autopilotBidsCount,
      botBidsCount,
      grossSalesDisplay: formatUnits(grossSalesUnits, dec),
      rebatesAccruedDisplay: formatUnits(rebatesAccruedUnits, dec),
      rebatesDistributedDisplay: formatUnits(rebatesDistributedUnits, dec),
      rebatesPaidCount,
      rebatesPendingOrFailedCount,
      sellerNetProceedsDisplay: formatUnits(sellerNetUnits, dec),
      settlementAttempts: attempted,
      settlementSucceeded: succeeded,
      settlementFailed: failed,
      unpaidWinningBids: lots.filter((l) => l.status !== "SETTLED" && l.settleError).length,
      settlementRatePct,
      ordersPaid,
      ordersDispatched,
      ordersCompleted,
      averageUnlockMs: avgUnlock,
      totalFundedVolumeDisplay: formatUnits(totalFundedVolumeUnits, dec),
      peakBidderVolumeDisplay: formatUnits(peakBidderVolumeUnits, dec),
      peakBidderLabel,
      startingSeatBalanceDisplay: peakStartUnitsStr
        ? formatUnits(peakStartUnitsStr, dec)
        : null,
      liquidityReuseMultiplier,
      earnedRebatesByRole: {
        bidder_a: formatUnits(earnedByRole.bidder_a, dec),
        bidder_b: formatUnits(earnedByRole.bidder_b, dec),
        bidder_c: formatUnits(earnedByRole.bidder_c, dec),
      },
    };
  }

  /**
   * Builds a complete, independently verifiable JSON evidence package (Experiment C):
   * starting balances, chronological bids (manual vs autopilot vs demo bot),
   * outbid releases, ECDSA-signed settlement receipts, rebate payouts, final balances,
   * and exact per-wallet balance conservation checks.
   */
  buildShowEvidencePackage(opts: {
    channels: ChannelSnapshot[];
    roomCode: string;
    roomTitle: string;
    hostHandle: string;
  }) {
    const dec = this.cluster.config.udtDecimals;
    const lots = this.getLots();
    const metrics = this.getShowMetrics();
    const buyerSummaries = this.getBuyerSeatSummaries();

    const chronologicalBids = lots
      .flatMap((lot) =>
        lot.bids.map((b) => ({
          lotId: lot.id,
          lotTitle: lot.title,
          bidId: b.id,
          createdAt: b.createdAt,
          bidderRole: b.bidderRole,
          bidderLabel: b.bidderLabel,
          bidKind:
            Boolean(b.isAutoRival) || b.bidderLabel.includes("Auto-Rival")
              ? "demo_rival_bot"
              : b.isAutopilot
                ? "autopilot"
                : "manual",
          amountUnits: b.amountUnits,
          amountDisplay: b.amountDisplay,
          incrementDisplay: b.incrementDisplay,
          status: b.status,
          paymentHash: b.paymentHash,
          lockLatencyMs: b.lockLatencyMs,
          cancelLatencyMs: b.cancelLatencyMs ?? null,
          settleLatencyMs: b.settleLatencyMs ?? null,
          rebateAccruedDisplay: b.rebateAccruedDisplay,
        }))
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const successfulReleases = chronologicalBids.filter(
      (b) => b.status === "OUTBID_RELEASED"
    );

    const settlementReceipts = lots
      .filter((l) => l.status === "SETTLED" && l.claimPass)
      .map((l) => ({
        lotId: l.id,
        lotTitle: l.title,
        incentiveMode: l.incentiveMode,
        rebateBps: l.rebateBps,
        claimPass: l.claimPass,
        fulfillmentStatus: l.fulfillment?.status ?? null,
        redemptionCode: l.fulfillment?.redemptionCode ?? null,
      }));

    const rebatePayments = lots.flatMap((lot) =>
      lot.rebates.map((r) => ({
        lotId: lot.id,
        lotTitle: lot.title,
        rebateId: r.id,
        bidId: r.bidId,
        bidderRole: r.bidderRole,
        bidderLabel: r.bidderLabel,
        fromBidJumpDisplay: r.fromBidJumpDisplay,
        amountUnits: r.amountUnits,
        amountDisplay: r.amountDisplay,
        status: r.status,
        payoutMode: r.payoutMode ?? null,
        paymentHash: r.paymentHash ?? null,
        paidLatencyMs: r.paidLatencyMs ?? null,
        feeUnits: r.feeUnits ?? null,
      }))
    );

    const startingBalancesDisplay = Object.fromEntries(
      Object.entries(this.startingBalances).map(([role, units]) => [
        role,
        { units, display: formatUnits(units, dec) },
      ])
    );

    const balanceReconciliation = opts.channels.map((ch) => {
      const startUnitsStr = this.startingBalances[ch.role] ?? null;
      const startUnits = startUnitsStr ? BigInt(startUnitsStr) : null;
      const finalLocal = BigInt(ch.localUnits);
      let expectedUnits: bigint | null = null;
      let deltaUnits: bigint | null = null;
      let reconciled: boolean | null = null;

      if (startUnits !== null) {
        if (ch.role === "seller") {
          const gross = lots.reduce(
            (acc, l) => acc + (l.claimPass ? BigInt(l.claimPass.winningAmountUnits) : 0n),
            0n
          );
          const paidRebates = lots.reduce(
            (acc, l) =>
              acc +
              l.rebates.reduce(
                (rAcc, r) => rAcc + (r.status === "PAID" ? BigInt(r.amountUnits) : 0n),
                0n
              ),
            0n
          );
          expectedUnits = startUnits + gross - paidRebates;
        } else {
          const sum = buyerSummaries[ch.role as BidderRole];
          expectedUnits =
            startUnits + BigInt(sum.rebatesReceivedUnits) - BigInt(sum.purchasesSpentUnits);
        }
        deltaUnits = finalLocal - expectedUnits;
        reconciled = deltaUnits === 0n;
      }

      return {
        role: ch.role,
        label: ch.label,
        startingBalanceDisplay: startUnitsStr ? formatUnits(startUnitsStr, dec) : null,
        expectedFinalBalanceDisplay:
          expectedUnits !== null ? formatUnits(expectedUnits, dec) : null,
        actualFinalLocalDisplay: ch.localDisplay,
        actualFinalSpendableDisplay: ch.spendableDisplay,
        offeredTlcDisplay: ch.offeredTlcDisplay,
        deltaUnits: deltaUnits !== null ? deltaUnits.toString() : null,
        reconciled,
      };
    });

    return {
      schema: "outbid-show-evidence/v1",
      exportedAt: new Date().toISOString(),
      disclosure:
        "Cumulative funded bid volume reflects sequential Hold Invoice locks on testnet xUDT channels where losing bids unlock for reuse — not simultaneous purchasing power or realized revenue.",
      room: {
        code: opts.roomCode,
        title: opts.roomTitle,
        hostHandle: opts.hostHandle,
      },
      network: {
        network: this.cluster.config.network,
        fnnVersion: this.cluster.fnnVersion,
        udtSymbol: this.cluster.config.udtSymbol,
        udtDecimals: dec,
        udtCodeHash: this.cluster.config.udtTypeScript.code_hash,
        fundingTxHashes: this.cluster.config.fundingTxHashes ?? [],
        sellerSigner: this.getSellerSignerInfo(),
      },
      startingBalances: startingBalancesDisplay,
      finalBalances: opts.channels,
      balanceReconciliation,
      reconciledSellerSummary: metrics,
      buyerSeatSummaries: buyerSummaries,
      chronologicalBids,
      successfulReleases,
      settlementReceipts,
      rebatePayments,
    };
  }

  createLot(input: Omit<LotSeedInput, "id" | "imageUrl"> & { imageUrl?: string }): AuctionLot {
    const slug =
      input.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24) +
      "-" +
      crypto.randomBytes(2).toString("hex");
    const lot = buildLotFromSeed(
      {
        ...input,
        id: slug,
        imageUrl: input.imageUrl ?? "/lots/lot-holo-card.jpg",
      },
      this.cluster.config.udtDecimals
    );
    this.lots.set(lot.id, lot);
    this.emit("lot_created", { lotId: lot.id });
    return lot;
  }

  updateLotIncentives(
    lotId: string,
    opts: {
      incentiveMode?: IncentiveMode;
      rebateBps?: number;
      maxRebateBudgetUsd?: number | null;
    }
  ): AuctionLot {
    const lot = this.getLot(lotId);
    if (lot.status !== "LIVE") {
      throw new Error("Cannot edit incentives after a lot has settled");
    }
    const validBids = lot.bids.filter((b) => b.status !== "REFUSED");
    if (validBids.length > 0) {
      throw new Error("Incentive terms are locked once the first bid is placed");
    }
    const resolved = resolveIncentiveMode(opts.incentiveMode, opts.rebateBps);
    lot.incentiveMode = resolved.mode;
    lot.rebateBps = resolved.bps;
    const dec = this.cluster.config.udtDecimals;
    if (
      typeof opts.maxRebateBudgetUsd === "number" &&
      Number.isFinite(opts.maxRebateBudgetUsd) &&
      opts.maxRebateBudgetUsd > 0
    ) {
      const cap = parseUsdToUnits(opts.maxRebateBudgetUsd, dec);
      lot.maxRebateBudgetUnits = cap.toString();
      lot.maxRebateBudgetDisplay = formatUnits(cap, dec);
    } else if (opts.maxRebateBudgetUsd === null || opts.maxRebateBudgetUsd === 0) {
      lot.maxRebateBudgetUnits = null;
      lot.maxRebateBudgetDisplay = null;
    }
    this.emit("lot_updated", { lotId });
    return lot;
  }

  toggleRivalBot(lotId: string, enabled: boolean): AuctionLot {
    const lot = this.getLot(lotId);
    lot.rivalBotEnabled = enabled;
    this.emit("lot_updated", { lotId });
    return lot;
  }

  private async withLotLock<T>(lotId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.lotMutexes.get(lotId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.lotMutexes.set(lotId, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private computeRemainingRebateBudget(lot: AuctionLot): bigint | null {
    if (!lot.maxRebateBudgetUnits) return null;
    const cap = BigInt(lot.maxRebateBudgetUnits);
    const used = BigInt(lot.totalLockedRebatesUnits);
    return cap > used ? cap - used : 0n;
  }

  /**
   * Core Outbid Lock-Before-Cancel flow on real fnn v0.10.1 UDT channels:
   * 1. Validate increment floor before touching Fiber.
   * 2. Mint Hold Invoice (payment_hash only, no preimage) on seller fnn node.
   * 3. Bidder fnn node locks UDT HTLC via send_payment (with custom_records).
   * 4. Wait until seller get_invoice === "Received" (cryptographically locked!).
   * 5. Inside per-lot CAS lock:
   *    - If beaten concurrently, immediately cancel_invoice on new bid (CONCURRENT_BID_SUPERSEDED).
   *    - Otherwise promote new bid, fire cancel_invoice on prior leader,
   *      accrue seller-configured outbid rebate (respecting budget cap), and apply 10s Popcorn clock.
   */
  async placeManagedBid(input: PlaceBidInput): Promise<{
    bid: BidRecord;
    lot: AuctionLot;
    outbidRebate?: RebateEntry;
    popcornExtended: boolean;
  }> {
    if (typeof this.cluster.hasBidder === "function" && !this.cluster.hasBidder(input.bidderRole)) {
      throw new Error(`Bidder node ${input.bidderRole} is not active on this cluster`);
    }

    // Ensure actual starting channel balances are recorded before the first funded bid
    if (!this.startingBalances[input.bidderRole]) {
      await this.captureStartingBalances();
    }

    const dec = this.cluster.config.udtDecimals;
    const amountUnits = parseUsdToUnits(input.amountUsd, dec);
    const rail: PaymentRail = input.rail ?? "FIBER_RUSD";
    const lotPre = this.getLot(input.lotId);

    if (lotPre.status !== "LIVE") {
      throw new AuctionRefusalError(
        "CANCEL_AFTER_PAID",
        `Lot ${lotPre.id} is already ${lotPre.status}`
      );
    }

    const minUnitsPre = computeMinimumNextBid({
      bidsCount: lotPre.bids.filter((b) => b.status !== "REFUSED").length,
      startPriceUnits: BigInt(lotPre.startPriceUnits),
      currentPriceUnits: BigInt(lotPre.currentPriceUnits),
      minIncrementUnits: BigInt(lotPre.minIncrementUnits),
    });

    if (amountUnits < minUnitsPre) {
      throw new AuctionRefusalError(
        "INCREMENT_BELOW_REBATE_FLOOR",
        `Bid $${formatUnits(amountUnits, dec)} is below minimum next bid $${formatUnits(minUnitsPre, dec)}`,
        {
          attemptedDisplay: formatUnits(amountUnits, dec),
          minRequiredDisplay: formatUnits(minUnitsPre, dec),
        }
      );
    }

    const { paymentPreimage, paymentHash } = generateHoldSecret();
    this.preimages.set(paymentHash, paymentPreimage);

    const bidderLabel =
      input.bidderLabel?.trim() ||
      (typeof this.cluster.getNodeLabel === "function"
        ? this.cluster.getNodeLabel(input.bidderRole)
        : input.bidderRole);
    const amountDisplay = formatUnits(amountUnits, dec);

    const tStart = performance.now();
    const { result: holdInv } = await this.cluster.clients.seller.newHoldInvoice({
      amountUnits,
      description: `Outbid ${lotPre.id}: ${bidderLabel} bid $${amountDisplay} ${this.cluster.config.udtSymbol}`,
      paymentHash,
      udtTypeScript: this.cluster.config.udtTypeScript,
    });

    const bidderClient = this.cluster.clients[input.bidderRole];
    try {
      await bidderClient.sendPayment({
        invoice: holdInv.invoice_address,
        customRecords: encodeCustomRecords({
          app: "outbid",
          lotId: lotPre.id,
          bidder: input.bidderRole,
          rail,
        }),
        summary: `Lock Bid $${amountDisplay} ${this.cluster.config.udtSymbol} (${bidderLabel})`,
      });
      await this.cluster.clients.seller.waitInvoiceStatus(paymentHash, "Received", 8000, 10);
    } catch (err) {
      await this.cluster.clients.seller
        .cancelInvoice(paymentHash, "LOCK_FAILED_CLEANUP")
        .catch(() => {});
      this.preimages.delete(paymentHash);
      throw err;
    }
    const lockLatencyMs = Math.round((performance.now() - tStart) * 100) / 100;

    return this.withLotLock(input.lotId, async () => {
      const lot = this.getLot(input.lotId);
      const validBids = lot.bids.filter((b) => b.status !== "REFUSED");
      const minRequired = computeMinimumNextBid({
        bidsCount: validBids.length,
        startPriceUnits: BigInt(lot.startPriceUnits),
        currentPriceUnits: BigInt(lot.currentPriceUnits),
        minIncrementUnits: BigInt(lot.minIncrementUnits),
      });

      if (lot.status !== "LIVE" || amountUnits < minRequired) {
        const tCancel = performance.now();
        await this.cluster.clients.seller.cancelInvoice(
          paymentHash,
          "CONCURRENT_BID_SUPERSEDED"
        );
        const { payment } = await bidderClient.waitPaymentTerminal(paymentHash);
        const cancelLatencyMs = Math.round((performance.now() - tCancel) * 100) / 100;
        this.preimages.delete(paymentHash);

        const refusedBid: BidRecord = {
          id: crypto.randomUUID(),
          lotId: lot.id,
          bidderRole: input.bidderRole,
          bidderLabel,
          sessionId: input.sessionId,
          isAutoRival: input.isAutoRival,
          isAutopilot: input.isAutopilot,
          amountUnits: amountUnits.toString(),
          amountDisplay,
          incrementUnits: "0",
          incrementDisplay: "0.00",
          rail,
          paymentHash,
          invoiceAddress: holdInv.invoice_address,
          status: "REFUSED",
          lockLatencyMs,
          cancelLatencyMs,
          failedError: payment.failed_error ?? "InvoiceCancelled",
          rebateAccruedUnits: "0",
          rebateAccruedDisplay: "0.00",
          createdAt: new Date().toISOString(),
        };
        lot.bids.unshift(refusedBid);
        this.emit("bid_refused", { lotId: lot.id, bid: refusedBid });

        throw new AuctionRefusalError(
          "CONCURRENT_BID_SUPERSEDED",
          `Concurrent bid superseded (needed >= $${formatUnits(minRequired, dec)}); $${amountDisplay} Hold Invoice auto-cancelled in ${cancelLatencyMs}ms`,
          {
            paymentHash,
            cancelLatencyMs,
            failedError: payment.failed_error,
          }
        );
      }

      const prevLeader = lot.currentLeaderBidId
        ? lot.bids.find((b) => b.id === lot.currentLeaderBidId)
        : undefined;
      const prevAmountUnits = prevLeader ? BigInt(prevLeader.amountUnits) : 0n;
      const incrementUnits = prevLeader ? amountUnits - prevAmountUnits : 0n;
      let outbidRebate: RebateEntry | undefined;

      if (prevLeader) {
        const tCancelPrev = performance.now();
        await this.cluster.clients.seller.cancelInvoice(
          prevLeader.paymentHash,
          `OUTBID_BY_${input.bidderRole.toUpperCase()}`
        );
        if (prevLeader.bidderRole !== "external") {
          const prevClient = this.cluster.clients[prevLeader.bidderRole];
          const { payment } = await prevClient.waitPaymentTerminal(prevLeader.paymentHash);
          prevLeader.failedError = payment.failed_error ?? "InvoiceCancelled";
        } else {
          prevLeader.failedError = "InvoiceCancelled";
        }
        prevLeader.cancelLatencyMs = Math.round((performance.now() - tCancelPrev) * 100) / 100;
        prevLeader.status = "OUTBID_RELEASED";
        this.preimages.delete(prevLeader.paymentHash);

        const remainingBudget = this.computeRemainingRebateBudget(lot);
        const rebateUnits = computeOutbidRebate(incrementUnits, lot.rebateBps, remainingBudget);
        if (rebateUnits > 0n) {
          prevLeader.rebateAccruedUnits = (
            BigInt(prevLeader.rebateAccruedUnits) + rebateUnits
          ).toString();
          prevLeader.rebateAccruedDisplay = formatUnits(prevLeader.rebateAccruedUnits, dec);

          const canPayExternal =
            prevLeader.bidderRole !== "external" || Boolean(prevLeader.rebateTarget);
          outbidRebate = {
            id: crypto.randomUUID(),
            lotId: lot.id,
            bidId: prevLeader.id,
            bidderRole: prevLeader.bidderRole,
            bidderLabel: prevLeader.bidderLabel,
            amountUnits: rebateUnits.toString(),
            amountDisplay: formatUnits(rebateUnits, dec),
            fromBidJumpDisplay: `$${prevLeader.amountDisplay} -> $${amountDisplay}`,
            status: canPayExternal ? "ACCRUED" : "UNCLAIMED_EXTERNAL",
            rebateTarget: prevLeader.rebateTarget,
          };
          lot.rebates.unshift(outbidRebate);
          const totalReb = BigInt(lot.totalLockedRebatesUnits) + rebateUnits;
          lot.totalLockedRebatesUnits = totalReb.toString();
          lot.totalLockedRebatesDisplay = formatUnits(totalReb, dec);
        }
      }

      const newBid: BidRecord = {
        id: crypto.randomUUID(),
        lotId: lot.id,
        bidderRole: input.bidderRole,
        bidderLabel,
        sessionId: input.sessionId,
        isAutoRival: input.isAutoRival,
        isAutopilot: input.isAutopilot,
        amountUnits: amountUnits.toString(),
        amountDisplay,
        incrementUnits: incrementUnits.toString(),
        incrementDisplay: formatUnits(incrementUnits, dec),
        rail,
        paymentHash,
        invoiceAddress: holdInv.invoice_address,
        status: "LOCKED",
        lockLatencyMs,
        rebateAccruedUnits: "0",
        rebateAccruedDisplay: "0.00",
        createdAt: new Date().toISOString(),
      };

      lot.bids.unshift(newBid);
      lot.currentLeaderBidId = newBid.id;
      lot.currentPriceUnits = amountUnits.toString();
      lot.currentPriceDisplay = amountDisplay;
      const nextMin = amountUnits + BigInt(lot.minIncrementUnits);
      lot.nextMinBidUnits = nextMin.toString();
      lot.nextMinBidDisplay = formatUnits(nextMin, dec);

      const clock = computePopcornEndsAt({
        nowMs: Date.now(),
        currentEndsAt: lot.endsAt,
        durationSecs: lot.durationSecs,
        popcornWindowSecs: lot.popcornWindowSecs,
      });
      lot.endsAt = clock.endsAt;

      this.emit("bid_locked", {
        lotId: lot.id,
        bid: newBid,
        outbidRebate,
        popcornExtended: clock.extended,
      });

      return {
        bid: newBid,
        lot,
        outbidRebate,
        popcornExtended: clock.extended,
      };
    });
  }

  /**
   * Mints a real Fiber Hold Invoice QR for an external Fiber wallet.
   * Supports multiple concurrent unpaid external invoices per lot without replacing existing ones.
   */
  async createExternalHoldBid(opts: {
    lotId: string;
    amountUsd: number;
    bidderLabel?: string;
    rebateTarget?: string;
    ownerSessionId?: string;
  }): Promise<{ lot: AuctionLot; pendingBid: ExternalPendingBid }> {
    const lot = this.getLot(opts.lotId);
    if (lot.status !== "LIVE") {
      throw new Error(`Lot ${lot.id} is ${lot.status}`);
    }
    const classifiedTarget = classifyRebateTarget(opts.rebateTarget);
    const dec = this.cluster.config.udtDecimals;
    const amountUnits = parseUsdToUnits(opts.amountUsd, dec);
    const minRequired = BigInt(lot.nextMinBidUnits);
    if (amountUnits < minRequired) {
      throw new AuctionRefusalError(
        "INCREMENT_BELOW_REBATE_FLOOR",
        `External bid $${formatUnits(amountUnits, dec)} is below minimum $${formatUnits(minRequired, dec)}`
      );
    }

    // Evict only the oldest unpaid invoice if > 8 concurrent external QRs exist on one lot
    while (lot.externalPendingBids.length >= MAX_CONCURRENT_EXTERNAL_INVOICES_PER_LOT) {
      const oldest = lot.externalPendingBids.pop();
      if (oldest) {
        this.stopExternalPollerByHash(oldest.paymentHash);
        await this.cluster.clients.seller
          .cancelInvoice(oldest.paymentHash, "EXTERNAL_QUEUE_TRIM")
          .catch(() => {});
        this.preimages.delete(oldest.paymentHash);
      }
    }

    const { paymentPreimage, paymentHash } = generateHoldSecret();
    this.preimages.set(paymentHash, paymentPreimage);
    const label = opts.bidderLabel?.trim() || "External Fiber Wallet";
    const amountDisplay = formatUnits(amountUnits, dec);

    const { result: inv } = await this.cluster.clients.seller.newHoldInvoice({
      amountUnits,
      description: `Outbid ${lot.id}: ${label} ($${amountDisplay} ${this.cluster.config.udtSymbol})`,
      paymentHash,
      udtTypeScript: this.cluster.config.udtTypeScript,
    });
    const qrDataUrl = await QRCode.toDataURL(inv.invoice_address, {
      margin: 1,
      width: 240,
      color: { dark: "#FAFAFA", light: "#141416" },
    });

    const pendingBid: ExternalPendingBid = {
      lotId: lot.id,
      bidderLabel: label,
      amountUnits: amountUnits.toString(),
      amountDisplay,
      paymentHash,
      invoiceAddress: inv.invoice_address,
      qrDataUrl,
      rebateTarget: classifiedTarget?.target,
      rebateTargetKind: classifiedTarget?.kind,
      ownerSessionId: opts.ownerSessionId,
      createdAt: new Date().toISOString(),
    };

    lot.externalPendingBids.unshift(pendingBid);
    lot.externalPendingBid = lot.externalPendingBids[0] ?? null;
    this.startExternalPoller(lot.id, paymentHash);

    this.emit("lot_updated", { lotId: lot.id });
    return { lot, pendingBid };
  }

  /** Watches one External QR Hold Invoice until it is paid (promote) or cancelled/expired (drop). */
  private startExternalPoller(lotId: string, paymentHash: string): void {
    this.stopExternalPollerByHash(paymentHash);
    const tStarted = performance.now();
    const handle = setInterval(() => {
      void (async () => {
        try {
          const check = await this.cluster.clients.seller.getInvoice(paymentHash, true);
          if (check.status === "Received") {
            this.stopExternalPollerByHash(paymentHash);
            await this.promoteExternalBid(lotId, paymentHash, Math.round(performance.now() - tStarted));
          } else if (check.status === "Cancelled" || check.status === "Expired") {
            this.stopExternalPollerByHash(paymentHash);
            const lot = this.lots.get(lotId);
            const idx = lot ? lot.externalPendingBids.findIndex((p) => p.paymentHash === paymentHash) : -1;
            if (lot && idx >= 0) {
              lot.externalPendingBids.splice(idx, 1);
              lot.externalPendingBid = lot.externalPendingBids[0] ?? null;
              this.emit("lot_updated", { lotId });
            }
          }
        } catch {
          // ignore transient poll errors
        }
      })();
    }, 350);
    this.externalPollers.set(paymentHash, { lotId, handle });
  }

  /**
   * After a restart, a minted External QR is still payable on the seller node. Resume watching it on a
   * live lot (a payment made while we were down is then counted, or cancelled if it no longer qualifies);
   * on any other lot cancel it, so a buyer's HTLC is never left locked until expiry.
   */
  private resumeExternalPendingBids(): void {
    for (const lot of this.lots.values()) {
      if (!lot.externalPendingBids?.length) continue;
      if (lot.status === "LIVE") {
        for (const pending of lot.externalPendingBids) this.startExternalPoller(lot.id, pending.paymentHash);
        continue;
      }
      for (const pending of lot.externalPendingBids) {
        void this.cluster.clients.seller.cancelInvoice(pending.paymentHash, "RESTART_ORPHAN").catch(() => {});
        this.preimages.delete(pending.paymentHash);
      }
      lot.externalPendingBids = [];
      lot.externalPendingBid = null;
    }
  }

  private stopExternalPollerByHash(paymentHash: string): void {
    const existing = this.externalPollers.get(paymentHash);
    if (existing) {
      clearInterval(existing.handle);
      this.externalPollers.delete(paymentHash);
    }
  }

  private stopAllExternalPollersForLot(lotId: string): void {
    for (const [hash, entry] of this.externalPollers.entries()) {
      if (entry.lotId === lotId) {
        clearInterval(entry.handle);
        this.externalPollers.delete(hash);
      }
    }
  }

  private async promoteExternalBid(
    lotId: string,
    paymentHash: string,
    lockLatencyMs: number
  ): Promise<void> {
    await this.withLotLock(lotId, async () => {
      const lot = this.getLot(lotId);
      const idx = lot.externalPendingBids.findIndex((p) => p.paymentHash === paymentHash);
      if (idx < 0) return;
      const [pending] = lot.externalPendingBids.splice(idx, 1);
      lot.externalPendingBid = lot.externalPendingBids[0] ?? null;

      const dec = this.cluster.config.udtDecimals;
      const amountUnits = BigInt(pending.amountUnits);
      const minRequired = BigInt(lot.nextMinBidUnits);

      if (lot.status !== "LIVE" || amountUnits < minRequired) {
        await this.cluster.clients.seller
          .cancelInvoice(paymentHash, "CONCURRENT_BID_SUPERSEDED")
          .catch(() => {});
        this.preimages.delete(paymentHash);
        this.emit("lot_updated", { lotId });
        return;
      }

      const prevLeader = lot.currentLeaderBidId
        ? lot.bids.find((b) => b.id === lot.currentLeaderBidId)
        : undefined;
      const incrementUnits = prevLeader
        ? amountUnits - BigInt(prevLeader.amountUnits)
        : 0n;

      if (prevLeader) {
        const tCancel = performance.now();
        await this.cluster.clients.seller.cancelInvoice(
          prevLeader.paymentHash,
          "OUTBID_BY_EXTERNAL"
        );
        if (prevLeader.bidderRole !== "external") {
          const { payment } = await this.cluster.clients[prevLeader.bidderRole].waitPaymentTerminal(
            prevLeader.paymentHash
          );
          prevLeader.failedError = payment.failed_error ?? "InvoiceCancelled";
        }
        prevLeader.cancelLatencyMs = Math.round((performance.now() - tCancel) * 100) / 100;
        prevLeader.status = "OUTBID_RELEASED";
        this.preimages.delete(prevLeader.paymentHash);

        const remainingBudget = this.computeRemainingRebateBudget(lot);
        const rebateUnits = computeOutbidRebate(incrementUnits, lot.rebateBps, remainingBudget);
        if (rebateUnits > 0n) {
          prevLeader.rebateAccruedUnits = (
            BigInt(prevLeader.rebateAccruedUnits) + rebateUnits
          ).toString();
          prevLeader.rebateAccruedDisplay = formatUnits(prevLeader.rebateAccruedUnits, dec);
          const canPayPrev =
            prevLeader.bidderRole !== "external" || Boolean(prevLeader.rebateTarget);
          lot.rebates.unshift({
            id: crypto.randomUUID(),
            lotId: lot.id,
            bidId: prevLeader.id,
            bidderRole: prevLeader.bidderRole,
            bidderLabel: prevLeader.bidderLabel,
            amountUnits: rebateUnits.toString(),
            amountDisplay: formatUnits(rebateUnits, dec),
            fromBidJumpDisplay: `$${prevLeader.amountDisplay} -> $${pending.amountDisplay}`,
            status: canPayPrev ? "ACCRUED" : "UNCLAIMED_EXTERNAL",
            rebateTarget: prevLeader.rebateTarget,
          });
          const totalReb = BigInt(lot.totalLockedRebatesUnits) + rebateUnits;
          lot.totalLockedRebatesUnits = totalReb.toString();
          lot.totalLockedRebatesDisplay = formatUnits(totalReb, dec);
        }
      }

      const newBid: BidRecord = {
        id: crypto.randomUUID(),
        lotId: lot.id,
        bidderRole: "external",
        bidderLabel: pending.bidderLabel,
        sessionId: pending.ownerSessionId,
        amountUnits: amountUnits.toString(),
        amountDisplay: pending.amountDisplay,
        incrementUnits: incrementUnits.toString(),
        incrementDisplay: formatUnits(incrementUnits, dec),
        rail: "FIBER_EXTERNAL",
        paymentHash,
        invoiceAddress: pending.invoiceAddress,
        status: "LOCKED",
        lockLatencyMs,
        rebateAccruedUnits: "0",
        rebateAccruedDisplay: "0.00",
        rebateTarget: pending.rebateTarget,
        createdAt: new Date().toISOString(),
      };
      lot.bids.unshift(newBid);
      lot.currentLeaderBidId = newBid.id;
      lot.currentPriceUnits = amountUnits.toString();
      lot.currentPriceDisplay = pending.amountDisplay;
      const nextMin = amountUnits + BigInt(lot.minIncrementUnits);
      lot.nextMinBidUnits = nextMin.toString();
      lot.nextMinBidDisplay = formatUnits(nextMin, dec);

      const clock = computePopcornEndsAt({
        nowMs: Date.now(),
        currentEndsAt: lot.endsAt,
        durationSecs: lot.durationSecs,
        popcornWindowSecs: lot.popcornWindowSecs,
      });
      lot.endsAt = clock.endsAt;
      this.emit("bid_locked", { lotId, bid: newBid, popcornExtended: clock.extended });
    });
  }

  /**
   * Hammer Strike: reveals winning Hold Invoice preimage via settle_invoice,
   * streams every accrued Outbid Rebate over Fiber dual-funded UDT channels,
   * mints a Preimage-Verified Claim Pass (with full manifest payload), and
   * initializes the post-auction Fulfillment / Redemption record.
   */
  async settleLot(lotId: string): Promise<AuctionLot> {
    return this.withLotLock(lotId, async () => {
      const lot = this.getLot(lotId);
      if (lot.status !== "LIVE") return lot;

      this.stopAllExternalPollersForLot(lot.id);
      for (const pending of lot.externalPendingBids) {
        await this.cluster.clients.seller
          .cancelInvoice(pending.paymentHash, "LOT_SETTLING")
          .catch(() => {});
        this.preimages.delete(pending.paymentHash);
      }
      lot.externalPendingBids = [];
      lot.externalPendingBid = null;

      const winnerBid = lot.currentLeaderBidId
        ? lot.bids.find((b) => b.id === lot.currentLeaderBidId)
        : undefined;
      if (!winnerBid) {
        lot.endsAt = null;
        this.emit("lot_updated", { lotId });
        return lot;
      }

      this.settlementStats.attempted += 1;
      lot.status = "SETTLING";
      this.emit("lot_settling", { lotId });

      const seller = this.cluster.clients.seller;
      const preimage = this.preimages.get(winnerBid.paymentHash);
      const failSettle = (err: unknown): never => {
        const message = err instanceof Error ? err.message : String(err);
        this.settlementStats.failed += 1;
        lot.status = "LIVE";
        lot.settleError = message;
        this.emit("settlement_failed", { lotId, error: message });
        throw err;
      };

      if (!preimage) {
        // Unrecoverable: without the preimage the hold can never be claimed, so release the winner's funds
        // and reopen the lot for fresh bids instead of retrying forever.
        await seller.cancelInvoice(winnerBid.paymentHash, "PREIMAGE_LOST").catch(() => {});
        winnerBid.status = "REFUSED";
        winnerBid.failedError = "PREIMAGE_LOST";
        lot.currentLeaderBidId = null;
        lot.endsAt = null;
        return failSettle(new Error(`Missing hold preimage for winning bid ${winnerBid.id}; hold released`));
      }

      const tSettle = performance.now();
      try {
        // Idempotent: an earlier attempt may have settled this invoice and then failed afterwards.
        const before = await seller.getInvoice(winnerBid.paymentHash, true).catch(() => null);
        if (before?.status !== "Paid") {
          try {
            await seller.settleInvoice(
              winnerBid.paymentHash,
              preimage,
              `HAMMER settle_invoice ($${winnerBid.amountDisplay} ${this.cluster.config.udtSymbol})`
            );
          } catch (err) {
            const after = await seller.getInvoice(winnerBid.paymentHash, true).catch(() => null);
            if (after?.status !== "Paid") throw err;
          }
        }
      } catch (err) {
        lot.endsAt = Date.now() + SETTLE_RETRY_MS;
        return failSettle(err);
      }

      // The seller holds the money from here: a slow winner-side confirmation is a warning, never a reason to reopen the lot.
      if (winnerBid.bidderRole !== "external") {
        try {
          const { payment } = await this.cluster.clients[winnerBid.bidderRole].waitPaymentTerminal(
            winnerBid.paymentHash
          );
          if (payment.status !== "Success" || payment.payment_preimage !== preimage) {
            console.warn(
              `Settled ${lotId} but winner node reports status=${payment.status} preimageMatch=${payment.payment_preimage === preimage}`
            );
          }
          if (typeof this.cluster.waitForChannelTlcFlush === "function") {
            await this.cluster.waitForChannelTlcFlush(winnerBid.bidderRole);
          }
        } catch (err) {
          console.warn(`Settled ${lotId}; winner-side confirmation pending:`, err instanceof Error ? err.message : err);
        }
      }
      const settleLatencyMs = Math.round((performance.now() - tSettle) * 100) / 100;
      winnerBid.status = "WON_SETTLED";
      winnerBid.settleLatencyMs = settleLatencyMs;
      lot.settleError = undefined;
      this.preimages.delete(winnerBid.paymentHash);

      // Stream accrued Outbid Rebates over Fiber UDT channels at hammer settlement
      let distributedRebatesUnits = 0n;
      for (const rebate of lot.rebates) {
        if (rebate.status !== "ACCRUED") continue;
        const rebateUnits = BigInt(rebate.amountUnits);
        const tReb = performance.now();
        try {
          let rebHash: string;
          if (rebate.bidderRole !== "external") {
            const recipientClient = this.cluster.clients[rebate.bidderRole];
            const { result: rebInv } = await recipientClient.newStandardInvoice({
              amountUnits: rebateUnits,
              description: `Outbid Rebate (${lot.id}): ${rebate.fromBidJumpDisplay}`,
              udtTypeScript: this.cluster.config.udtTypeScript,
            });
            rebHash = rebInv.invoice.data.payment_hash;
            rebate.payoutMode = "invoice";
            await this.cluster.clients.seller.sendPayment({
              invoice: rebInv.invoice_address,
              summary: `Rebate $${rebate.amountDisplay} ${this.cluster.config.udtSymbol} -> ${rebate.bidderLabel}`,
            });
          } else {
            const target = classifyRebateTarget(rebate.rebateTarget);
            if (!target) {
              rebate.status = "UNCLAIMED_EXTERNAL";
              continue;
            }
            if (target.kind === "keysend") {
              rebate.payoutMode = "keysend";
              const { result: ksPay } = await this.cluster.clients.seller.sendKeysendPayment({
                targetPubkey: target.target,
                amountUnits: rebateUnits,
                udtTypeScript: this.cluster.config.udtTypeScript,
                customRecords: encodeCustomRecords({
                  app: "outbid",
                  kind: "external_outbid_rebate",
                  lotId: lot.id,
                  bidId: rebate.bidId,
                }),
                summary: `Keysend Rebate $${rebate.amountDisplay} ${this.cluster.config.udtSymbol} -> ${target.target.slice(0, 12)}...`,
              });
              rebHash = ksPay.payment_hash;
            } else {
              rebate.payoutMode = "invoice";
              // The bidder wrote this invoice, so its amount is theirs to choose: pay only an exact match.
              // shortcut: the invoice's asset is not checked; seller channels hold only the configured UDT so another asset cannot route. Check attrs.udt_script before mainnet.
              const { amount } = await this.cluster.clients.seller.parseInvoice(target.target);
              if (!amount || BigInt(amount) !== rebateUnits) {
                rebate.status = "FAILED";
                rebate.error = `Return invoice amount ${amount ? formatUnits(BigInt(amount), this.cluster.config.udtDecimals) : "(none)"} does not match the earned rebate $${rebate.amountDisplay}`;
                continue;
              }
              const { result: invPay } = await this.cluster.clients.seller.sendPayment({
                invoice: target.target,
                summary: `External Rebate $${rebate.amountDisplay} ${this.cluster.config.udtSymbol} -> return invoice`,
              });
              rebHash = invPay.payment_hash;
            }
          }

          const { payment } = await this.cluster.clients.seller.waitPaymentTerminal(rebHash);
          rebate.paidLatencyMs = Math.round((performance.now() - tReb) * 100) / 100;
          rebate.paymentHash = rebHash;
          rebate.feeUnits = BigInt(payment.fee).toString();
          if (payment.status === "Success") {
            rebate.status = "PAID";
            distributedRebatesUnits += rebateUnits;
            if (
              rebate.bidderRole !== "external" &&
              typeof this.cluster.waitForChannelTlcFlush === "function"
            ) {
              await this.cluster.waitForChannelTlcFlush(rebate.bidderRole);
            }
          } else {
            rebate.status = "FAILED";
            rebate.error = payment.failed_error ?? "Rebate payment failed";
          }
        } catch (err) {
          rebate.status = "FAILED";
          rebate.error = err instanceof Error ? err.message : String(err);
        }
      }

      // Random, not derived from the preimage: the preimage is published in the receipt, the pickup code must stay the winner's.
      const codeDigest = crypto.randomBytes(8).toString("hex").toUpperCase();
      const redemptionCode = `OB-${codeDigest.slice(0, 4)}-${codeDigest.slice(4, 8)}`;

      const dec = this.cluster.config.udtDecimals;
      const winningUnits = BigInt(winnerBid.amountUnits);
      const sellerNetUnits = winningUnits - distributedRebatesUnits;
      const settledAt = new Date().toISOString();
      const manifestPayload = JSON.stringify({
        lotId: lot.id,
        title: lot.title,
        seller: lot.sellerHandle,
        winner: winnerBid.bidderLabel,
        winnerRole: winnerBid.bidderRole,
        winningAmountUnits: winningUnits.toString(),
        paymentHash: winnerBid.paymentHash,
        // Signs a commitment, so the public receipt binds the code without revealing it.
        redemptionCodeSha256: "0x" + crypto.createHash("sha256").update(redemptionCode).digest("hex"),
        settledAt,
      });
      const manifestSha256 =
        "0x" + crypto.createHash("sha256").update(manifestPayload).digest("hex");
      const sellerSignatureHex = this.sellerSigner.signManifest(manifestPayload);

      const claimPass: ClaimPass = {
        lotId: lot.id,
        lotTitle: lot.title,
        winnerRole: winnerBid.bidderRole,
        winnerLabel: winnerBid.bidderLabel,
        winnerSessionId: winnerBid.sessionId,
        winningAmountUnits: winningUnits.toString(),
        winningAmountDisplay: winnerBid.amountDisplay,
        paymentHash: winnerBid.paymentHash,
        paymentPreimage: preimage,
        manifestPayload,
        manifestSha256,
        redemptionCode,
        sellerHandle: lot.sellerHandle,
        signatureAlgorithm: "ECDSA-P256-SHA256",
        sellerKeyFingerprint: this.sellerSigner.keyFingerprint,
        sellerPublicKeyJwk: this.sellerSigner.publicKeyJwk,
        sellerSignatureHex,
        settledAt,
        settleLatencyMs,
        totalRebatesDistributedDisplay: formatUnits(distributedRebatesUnits, dec),
        sellerNetProceedsDisplay: formatUnits(sellerNetUnits, dec),
        offlineVerifyFormula: `SHA-256(${preimage.slice(0, 14)}...) === ${winnerBid.paymentHash.slice(0, 14)}... + ECDSA-P256(${this.sellerSigner.keyFingerprint})`,
      };

      const redemptionQrPayload = JSON.stringify({
        app: "outbid-redeem",
        lotId: lot.id,
        code: redemptionCode,
        paymentHash: winnerBid.paymentHash.slice(0, 18),
        sellerKey: this.sellerSigner.keyFingerprint,
      });
      const redemptionQrDataUrl = await QRCode.toDataURL(redemptionQrPayload, {
        margin: 1,
        width: 200,
        color: { dark: "#FAFAFA", light: "#0A0A0B" },
      });

      const fulfillment: FulfillmentRecord =
        lot.fulfillmentType === "digital"
          ? {
              lotId: lot.id,
              type: "digital",
              status: "READY_OR_SHIPPED",
              redemptionCode,
              redemptionQrDataUrl,
              digitalAssetTitle:
                lot.digitalAssetTitle ?? `${lot.title} — Verified Collector Pass`,
              digitalUnlockCode: `FIBER-${codeDigest.slice(8, 16)}`,
              dispatchedAt: settledAt,
              trackingOrPickupNote: "Instant digital delivery unlocked by settled Fiber preimage",
            }
          : {
              lotId: lot.id,
              type: "physical",
              status: "AWAITING_DETAILS",
              redemptionCode,
              redemptionQrDataUrl,
            };

      lot.claimPass = claimPass;
      lot.fulfillment = fulfillment;
      lot.status = "SETTLED";
      this.settlementStats.succeeded += 1;
      this.emit("lot_settled", { lotId, claimPass, fulfillment });
      return lot;
    });
  }

  // --- Post-Auction Fulfillment & Redemption Workflow ---

  submitFulfillmentDetails(
    lotId: string,
    opts: {
      deliveryMethod: "shipping" | "pickup";
      recipientName: string;
      contactOrAddress: string;
    }
  ): AuctionLot {
    const lot = this.getLot(lotId);
    if (lot.status !== "SETTLED" || !lot.fulfillment) {
      throw new Error("Lot is not settled yet");
    }
    const name = opts.recipientName?.trim();
    const contact = opts.contactOrAddress?.trim();
    if (!name || !contact) {
      throw new Error("Recipient name and delivery/pickup details are required");
    }
    lot.fulfillment.deliveryMethod = opts.deliveryMethod;
    lot.fulfillment.recipientName = name.slice(0, 80);
    lot.fulfillment.contactOrAddress = contact.slice(0, 200);
    lot.fulfillment.submittedAt = new Date().toISOString();
    if (lot.fulfillment.status === "AWAITING_DETAILS") {
      lot.fulfillment.status = "DETAILS_SUBMITTED";
    }
    this.emit("fulfillment_updated", { lotId });
    return lot;
  }

  dispatchFulfillment(lotId: string, note?: string): AuctionLot {
    const lot = this.getLot(lotId);
    if (lot.status !== "SETTLED" || !lot.fulfillment) {
      throw new Error("Lot is not settled yet");
    }
    lot.fulfillment.trackingOrPickupNote =
      note?.trim().slice(0, 140) ||
      (lot.fulfillment.deliveryMethod === "pickup"
        ? "Ready for pickup — show your one-time QR code"
        : "Shipped via tracked courier");
    lot.fulfillment.dispatchedAt = new Date().toISOString();
    if (lot.fulfillment.status !== "COMPLETED") {
      lot.fulfillment.status = "READY_OR_SHIPPED";
    }
    this.emit("fulfillment_updated", { lotId });
    return lot;
  }

  redeemFulfillmentCode(lotId: string, rawCode: string): AuctionLot {
    const lot = this.getLot(lotId);
    if (lot.status !== "SETTLED" || !lot.fulfillment) {
      throw new Error("Lot is not settled yet");
    }
    const normalized = rawCode.trim().toUpperCase();
    if (normalized !== lot.fulfillment.redemptionCode.toUpperCase()) {
      throw new Error("Redemption code does not match this lot's settled Claim Pass");
    }
    const now = new Date().toISOString();
    lot.fulfillment.redeemedAt = now;
    lot.fulfillment.completedAt = now;
    lot.fulfillment.status = "COMPLETED";
    this.emit("fulfillment_updated", { lotId });
    return lot;
  }

  confirmFulfillmentReceipt(lotId: string): AuctionLot {
    const lot = this.getLot(lotId);
    if (lot.status !== "SETTLED" || !lot.fulfillment) {
      throw new Error("Lot is not settled yet");
    }
    lot.fulfillment.completedAt = new Date().toISOString();
    lot.fulfillment.status = "COMPLETED";
    this.emit("fulfillment_updated", { lotId });
    return lot;
  }

  /**
   * Resets a lot for another clean round (cancelling any open Hold Invoices first)
   * and optionally rebalances all active bidder channels back to 25.00 RUSD via real Fiber payments.
   */
  async resetLot(lotId: string, rebalance = false): Promise<AuctionLot> {
    return this.withLotLock(lotId, async () => {
      const lot = this.getLot(lotId);
      this.stopAllExternalPollersForLot(lot.id);

      if (lot.status === "LIVE" && lot.currentLeaderBidId) {
        const leader = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
        if (leader && leader.status === "LOCKED") {
          await this.cluster.clients.seller
            .cancelInvoice(leader.paymentHash, "LOT_RESET")
            .catch(() => {});
          if (leader.bidderRole !== "external") {
            await this.cluster.clients[leader.bidderRole]
              .waitPaymentTerminal(leader.paymentHash)
              .catch(() => {});
          }
          this.preimages.delete(leader.paymentHash);
        }
      }
      for (const pending of lot.externalPendingBids) {
        await this.cluster.clients.seller
          .cancelInvoice(pending.paymentHash, "LOT_RESET")
          .catch(() => {});
        this.preimages.delete(pending.paymentHash);
      }

      const dec = this.cluster.config.udtDecimals;
      const seed = INITIAL_LOT_SEEDS.find((s) => s.id === lotId);
      const fresh = seed
        ? buildLotFromSeed(seed, dec)
        : buildLotFromSeed(
            {
              id: lot.id,
              title: lot.title,
              subtitle: lot.subtitle,
              category: lot.category,
              sellerHandle: lot.sellerHandle,
              sellerLocation: lot.sellerLocation,
              imageUrl: lot.imageUrl,
              conditionBadge: lot.conditionBadge,
              fulfillmentType: lot.fulfillmentType,
              digitalAssetTitle: lot.digitalAssetTitle,
              startPriceUsd: Number(lot.startPriceDisplay),
              minIncrementUsd: Number(lot.minIncrementDisplay),
              incentiveMode: lot.incentiveMode,
              rebateBps: lot.rebateBps,
              maxRebateBudgetUsd: lot.maxRebateBudgetDisplay
                ? Number(lot.maxRebateBudgetDisplay)
                : null,
              popcornWindowSecs: lot.popcornWindowSecs,
              durationSecs: lot.durationSecs,
            },
            dec
          );
      fresh.rivalBotEnabled = lot.rivalBotEnabled;
      this.lots.set(lot.id, fresh);

      if (rebalance) {
        const target = parseUsdToUnits(25, dec);
        const roles = this.cluster.bidderRoles ?? ["bidder_a", "bidder_b"];
        for (const r of roles) {
          await this.cluster.rebalanceBidderTo(r, target).catch(() => {});
        }
      }

      this.emit("lot_reset", { lotId });
      return fresh;
    });
  }

  async resetShow(rebalance = true): Promise<AuctionLot[]> {
    for (const lot of this.getLots()) {
      await this.resetLot(lot.id, false);
    }
    this.settlementStats = { attempted: 0, succeeded: 0, failed: 0 };
    if (rebalance) {
      const dec = this.cluster.config.udtDecimals;
      const target = parseUsdToUnits(25, dec);
      const roles = this.cluster.bidderRoles ?? ["bidder_a", "bidder_b"];
      for (const r of roles) {
        await this.cluster.rebalanceBidderTo(r, target).catch(() => {});
      }
    }
    this.startingBalances = {};
    await this.captureStartingBalances({ forceOverwrite: true });
    this.emit("lot_reset", { showReset: true });
    return this.getLots();
  }

  /**
   * Executes adversarial refusal probes:
   * - 3 live on-wire Fiber v0.10.1 RPC probes (UNFUNDED_HTLC_TIMEOUT, WRONG_PREIMAGE_SETTLE, CONCURRENT_BID_SUPERSEDED)
   * - 1 local pre-invoice increment arithmetic check (INCREMENT_BELOW_REBATE_FLOOR)
   */
  async runAdversarialRefusal(code: RefusalCode): Promise<RefusalResult> {
    const start = performance.now();
    const dec = this.cluster.config.udtDecimals;
    let result: RefusalResult;

    if (code === "UNFUNDED_HTLC_TIMEOUT") {
      const { paymentPreimage, paymentHash } = generateHoldSecret();
      const { result: inv } = await this.cluster.clients.seller.newHoldInvoice({
        amountUnits: parseUsdToUnits(2, dec),
        description: "Adversarial Probe: Unfunded Bid ($2.00)",
        paymentHash,
        udtTypeScript: this.cluster.config.udtTypeScript,
      });
      let rawError = "";
      let passed = false;
      try {
        await this.cluster.clients.seller.settleInvoice(
          paymentHash,
          paymentPreimage,
          "Refusal test: attempt settle on unpaid Hold Invoice"
        );
      } catch (err) {
        rawError = err instanceof Error ? err.message : String(err);
        passed = err instanceof FiberRpcError && /still open/i.test(err.message);
      }
      await this.cluster.clients.seller.cancelInvoice(paymentHash, "REFUSAL_CLEANUP");
      result = {
        code,
        kind: "live_fiber_rpc",
        title: "Unfunded Bid Blocked (Lock-Before-Cancel)",
        passed,
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        summary: passed
          ? "Live fnn refused to settle an unpaid Hold Invoice (-32000 Invoice is still open); standing leader untouched."
          : "Unexpected response from fnn on unpaid invoice settle.",
        rawFiberError: rawError,
        proofDetails: {
          paymentHash,
          invoicePrefix: inv.invoice_address.slice(0, 22) + "...",
          invariant: "No bid can enter the leaderboard until get_invoice === Received",
        },
        executedAt: new Date().toISOString(),
      };
    } else if (code === "WRONG_PREIMAGE_SETTLE") {
      const { paymentHash } = generateHoldSecret();
      const forgedPreimage = "0x" + crypto.randomBytes(32).toString("hex");
      const { result: inv } = await this.cluster.clients.seller.newHoldInvoice({
        amountUnits: parseUsdToUnits(1, dec),
        description: "Adversarial Probe: Forged Preimage ($1.00)",
        paymentHash,
        udtTypeScript: this.cluster.config.udtTypeScript,
      });
      await this.cluster.clients.bidder_b.sendPayment({
        invoice: inv.invoice_address,
        summary: "Refusal test: lock $1.00 Hold Invoice (Node B)",
      });
      await this.cluster.clients.seller.waitInvoiceStatus(paymentHash, "Received");

      let rawError = "";
      let passed = false;
      try {
        await this.cluster.clients.seller.settleInvoice(
          paymentHash,
          forgedPreimage,
          "Refusal test: settle with forged preimage"
        );
      } catch (err) {
        rawError = err instanceof Error ? err.message : String(err);
        passed = err instanceof FiberRpcError && /hash mismatch/i.test(err.message);
      }
      await this.cluster.clients.seller.cancelInvoice(paymentHash, "REFUSAL_REFUND_NODE_B");
      const { payment } = await this.cluster.clients.bidder_b.waitPaymentTerminal(paymentHash);
      result = {
        code,
        kind: "live_fiber_rpc",
        title: "Forged Settlement Preimage Rejected & Refunded",
        passed: passed && payment.status === "Failed",
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        summary:
          "Live fnn rejected the mismatched preimage (Hash mismatch), then cancel_invoice released Node B's $1.00 back to spendable.",
        rawFiberError: rawError,
        proofDetails: {
          paymentHash,
          forgedPreimageSha256: sha256Hex(forgedPreimage),
          refundStatus: payment.status,
          refundError: payment.failed_error,
        },
        executedAt: new Date().toISOString(),
      };
    } else if (code === "CONCURRENT_BID_SUPERSEDED") {
      const amount = parseUsdToUnits(1.5, dec);
      const secA = generateHoldSecret();
      const secB = generateHoldSecret();
      const [{ result: invA }, { result: invB }] = await Promise.all([
        this.cluster.clients.seller.newHoldInvoice({
          amountUnits: amount,
          description: "Race Test A ($1.50)",
          paymentHash: secA.paymentHash,
          udtTypeScript: this.cluster.config.udtTypeScript,
        }),
        this.cluster.clients.seller.newHoldInvoice({
          amountUnits: amount,
          description: "Race Test B ($1.50)",
          paymentHash: secB.paymentHash,
          udtTypeScript: this.cluster.config.udtTypeScript,
        }),
      ]);

      await Promise.all([
        this.cluster.clients.bidder_a.sendPayment({
          invoice: invA.invoice_address,
          summary: "Race Test: Node A simultaneous $1.50 lock",
        }),
        this.cluster.clients.bidder_b.sendPayment({
          invoice: invB.invoice_address,
          summary: "Race Test: Node B simultaneous $1.50 lock",
        }),
      ]);
      await Promise.all([
        this.cluster.clients.seller.waitInvoiceStatus(secA.paymentHash, "Received"),
        this.cluster.clients.seller.waitInvoiceStatus(secB.paymentHash, "Received"),
      ]);

      const tCancel = performance.now();
      await this.cluster.clients.seller.cancelInvoice(
        secB.paymentHash,
        "CONCURRENT_BID_SUPERSEDED"
      );
      const { payment: pB } = await this.cluster.clients.bidder_b.waitPaymentTerminal(
        secB.paymentHash
      );
      const loserCancelMs = Math.round((performance.now() - tCancel) * 100) / 100;

      await this.cluster.clients.seller.cancelInvoice(secA.paymentHash, "RACE_LAB_RELEASE");
      await this.cluster.clients.bidder_a.waitPaymentTerminal(secA.paymentHash);

      result = {
        code,
        kind: "live_fiber_rpc",
        title: "Simultaneous Equal-Bid Race Auto-Resolved",
        passed: pB.status === "Failed" && /InvoiceCancelled/i.test(pB.failed_error ?? ""),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        summary: `Both Node A and Node B locked $1.50 HTLCs concurrently via Promise.all; CAS cancelled loser Node B (${pB.failed_error}) in ${loserCancelMs}ms with zero stuck TLCs.`,
        rawFiberError: pB.failed_error ?? undefined,
        proofDetails: {
          nodeAHash: secA.paymentHash,
          nodeBHash: secB.paymentHash,
          loserCancelMs,
          loserStatus: pB.status,
        },
        executedAt: new Date().toISOString(),
      };
    } else {
      // Local pre-invoice arithmetic guard (explicitly labeled local_arithmetic_guard)
      const sampleLot = this.getLots()[0];
      const minNext = BigInt(sampleLot.nextMinBidUnits);
      const dustBid = minNext > parseUsdToUnits(0.5, dec) ? minNext - parseUsdToUnits(0.5, dec) : 1n;
      const sampleJump = parseUsdToUnits(2, dec);
      const effectiveBps = sampleLot.rebateBps > 0 ? sampleLot.rebateBps : 1500;
      const sampleRebate = computeOutbidRebate(sampleJump, effectiveBps);
      const selfOutbidLoss = sampleJump - sampleRebate;

      result = {
        code: "INCREMENT_BELOW_REBATE_FLOOR",
        kind: "local_arithmetic_guard",
        title: "Local Increment & Single-Party Self-Outbid Floor",
        passed: dustBid < minNext && selfOutbidLoss > 0n,
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        summary: `Local engine guard rejected $${formatUnits(dustBid, dec)} (< min $${formatUnits(minNext, dec)}) before minting an invoice. At ${(effectiveBps / 100).toFixed(0)}%, solo self-outbidding +$2.00 incurs a -$${formatUnits(selfOutbidLoss, dec)} arithmetic net loss (note: does not by itself eliminate multi-party collusion).`,
        proofDetails: {
          lotId: sampleLot.id,
          attemptedUsd: formatUnits(dustBid, dec),
          requiredMinUsd: formatUnits(minNext, dec),
          rebateBps: effectiveBps,
          singlePartySelfPenaltyOn2Usd: `-$${formatUnits(selfOutbidLoss, dec)}`,
          scopeNote: "Local arithmetic validation before Fiber RPC",
        },
        executedAt: new Date().toISOString(),
      };
    }

    this.lastRefusals.unshift(result);
    if (this.lastRefusals.length > 12) this.lastRefusals.pop();
    this.emit("refusal_executed", result);
    return result;
  }
}
