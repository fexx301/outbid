export type FiberNodeRole = "seller" | "bidder_a" | "bidder_b" | "bidder_c";
export type BidderRole = "bidder_a" | "bidder_b" | "bidder_c";

export const ALL_BIDDER_ROLES: readonly BidderRole[] = [
  "bidder_a",
  "bidder_b",
  "bidder_c",
] as const;

export interface UdtTypeScript {
  code_hash: string;
  hash_type: "type" | "data" | "data1" | "data2";
  args: string;
}

export interface FiberNodeEndpoint {
  name: FiberNodeRole;
  label: string;
  rpcUrl: string;
  fiberPort?: number;
  address?: string;
  pubkey?: string;
}

export interface FiberRuntimeConfig {
  network: "devnet" | "testnet" | "mainnet";
  currency: "Fibd" | "Fibt" | "Fibb";
  ckbRpcUrl: string;
  ckbExplorerBase?: string;
  udtSymbol: string;
  udtDecimals: number;
  isOfficialRusd?: boolean;
  udtTypeScript: UdtTypeScript;
  fundingTxHash?: string;
  fundingTxHashes?: string[];
  nodes: {
    seller: FiberNodeEndpoint;
    bidder_a: FiberNodeEndpoint;
    bidder_b: FiberNodeEndpoint;
    bidder_c?: FiberNodeEndpoint;
  };
  channels?: Record<
    string,
    {
      channelId: string;
      outpoint: string | null;
      bidderFundingRusd: number;
      sellerFundingRusd: number;
    }
  >;
}

export interface RpcLogEntry {
  id: string;
  timestamp: string;
  role: FiberNodeRole;
  method: string;
  durationMs: number;
  ok: boolean;
  summary: string;
  paramsPreview: Record<string, unknown>;
  resultPreview?: Record<string, unknown>;
  error?: string;
}

export interface ChannelSnapshot {
  role: FiberNodeRole;
  label: string;
  pubkey: string;
  peerPubkey: string;
  channelId: string;
  outpoint: string | null;
  stateName: string;
  udtSymbol: string;
  localUnits: string;
  remoteUnits: string;
  offeredTlcUnits: string;
  receivedTlcUnits: string;
  spendableUnits: string;
  localDisplay: string;
  remoteDisplay: string;
  offeredTlcDisplay: string;
  receivedTlcDisplay: string;
  spendableDisplay: string;
}

export type PaymentRail = "FIBER_RUSD" | "FIBER_EXTERNAL";
export type LotStatus = "LIVE" | "SETTLING" | "SETTLED";
export type IncentiveMode = "classic" | "boost" | "supercharge" | "custom";
export type FulfillmentType = "physical" | "digital";
export type FulfillmentStatus =
  | "AWAITING_DETAILS"
  | "DETAILS_SUBMITTED"
  | "READY_OR_SHIPPED"
  | "COMPLETED";

export type BidStatus =
  | "LOCKED"
  | "OUTBID_RELEASED"
  | "WON_SETTLED"
  | "REFUSED";

export interface BidRecord {
  id: string;
  lotId: string;
  bidderRole: BidderRole | "external";
  bidderLabel: string;
  sessionId?: string;
  isAutoRival?: boolean;
  isAutopilot?: boolean;
  amountUnits: string;
  amountDisplay: string;
  incrementUnits: string;
  incrementDisplay: string;
  rail: PaymentRail;
  paymentHash: string;
  invoiceAddress: string;
  status: BidStatus;
  lockLatencyMs: number;
  cancelLatencyMs?: number;
  settleLatencyMs?: number;
  failedError?: string;
  rebateAccruedUnits: string;
  rebateAccruedDisplay: string;
  rebateTarget?: string;
  createdAt: string;
}

export interface RebateEntry {
  id: string;
  lotId: string;
  bidId: string;
  bidderRole: BidderRole | "external";
  bidderLabel: string;
  amountUnits: string;
  amountDisplay: string;
  fromBidJumpDisplay: string;
  status: "ACCRUED" | "PAID" | "UNCLAIMED_EXTERNAL" | "FAILED";
  payoutMode?: "invoice" | "keysend";
  rebateTarget?: string;
  paymentHash?: string;
  paidLatencyMs?: number;
  feeUnits?: string;
  error?: string;
}

export interface ClaimPass {
  lotId: string;
  lotTitle: string;
  winnerRole: BidderRole | "external";
  winnerLabel: string;
  winnerSessionId?: string;
  winningAmountUnits: string;
  winningAmountDisplay: string;
  paymentHash: string;
  paymentPreimage: string;
  manifestPayload: string;
  manifestSha256: string;
  redemptionCode?: string;
  sellerHandle?: string;
  signatureAlgorithm?: "ECDSA-P256-SHA256";
  sellerKeyFingerprint?: string;
  sellerPublicKeyJwk?: Record<string, unknown>;
  sellerSignatureHex?: string;
  settledAt: string;
  settleLatencyMs: number;
  totalRebatesDistributedDisplay: string;
  sellerNetProceedsDisplay: string;
  offlineVerifyFormula: string;
}

export interface FulfillmentRecord {
  lotId: string;
  type: FulfillmentType;
  status: FulfillmentStatus;
  redemptionCode: string;
  redemptionQrDataUrl: string;
  digitalAssetTitle?: string;
  digitalUnlockCode?: string;
  deliveryMethod?: "shipping" | "pickup";
  recipientName?: string;
  contactOrAddress?: string;
  trackingOrPickupNote?: string;
  submittedAt?: string;
  dispatchedAt?: string;
  redeemedAt?: string;
  completedAt?: string;
}

export interface ExternalPendingBid {
  lotId: string;
  bidderLabel: string;
  amountUnits: string;
  amountDisplay: string;
  paymentHash: string;
  invoiceAddress: string;
  qrDataUrl: string;
  rebateTarget?: string;
  rebateTargetKind?: "keysend" | "invoice";
  /** Room session of the browser that minted this QR; it owns the bid if it wins. */
  ownerSessionId?: string;
  createdAt: string;
}

export interface AuctionLot {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  sellerHandle: string;
  sellerLocation: string;
  imageUrl: string;
  conditionBadge: string;
  fulfillmentType: FulfillmentType;
  digitalAssetTitle?: string;
  startPriceUnits: string;
  startPriceDisplay: string;
  minIncrementUnits: string;
  minIncrementDisplay: string;
  incentiveMode: IncentiveMode;
  rebateBps: number; // 0 = Classic, 500 = Boost (5%), 1500 = Supercharge (15%), custom 0..2500
  maxRebateBudgetUnits: string | null;
  maxRebateBudgetDisplay: string | null;
  popcornWindowSecs: number;
  durationSecs: number;
  endsAt: number | null;
  status: LotStatus;
  currentLeaderBidId: string | null;
  currentPriceUnits: string;
  currentPriceDisplay: string;
  nextMinBidUnits: string;
  nextMinBidDisplay: string;
  totalLockedRebatesUnits: string;
  totalLockedRebatesDisplay: string;
  bids: BidRecord[];
  rebates: RebateEntry[];
  claimPass: ClaimPass | null;
  fulfillment: FulfillmentRecord | null;
  rivalBotEnabled: boolean;
  /** Set while the winning bid is unpaid after a failed settle; cleared once it settles. */
  settleError?: string;
  externalPendingBids: ExternalPendingBid[];
  /** Backwards-compatible alias for the most recently created external pending invoice. */
  externalPendingBid: ExternalPendingBid | null;
}

export type RefusalCode =
  | "UNFUNDED_HTLC_TIMEOUT"
  | "WRONG_PREIMAGE_SETTLE"
  | "CONCURRENT_BID_SUPERSEDED"
  | "INCREMENT_BELOW_REBATE_FLOOR"
  | "CANCEL_AFTER_PAID";

export interface RefusalResult {
  code: RefusalCode;
  kind: "live_fiber_rpc" | "local_arithmetic_guard";
  title: string;
  passed: boolean;
  latencyMs: number;
  summary: string;
  rawFiberError?: string;
  proofDetails: Record<string, unknown>;
  executedAt: string;
}

export interface RoomSeatInfo {
  role: BidderRole;
  nodeLabel: string;
  occupied: boolean;
  sessionId?: string;
  nickname: string;
  lastSeenMs?: number;
}

export interface RoomReaction {
  id: string;
  emoji: string;
  sender: string;
  createdAtMs: number;
}

export interface RoomSnapshot {
  code: string;
  title: string;
  hostHandle: string;
  onlineCount: number;
  spectatorCount: number;
  activeLotId: string;
  autoAdvanceEnabled: boolean;
  nextAdvanceAt: number | null;
  seats: RoomSeatInfo[];
  recentReactions: RoomReaction[];
}

export interface AutopilotPlan {
  role: BidderRole;
  nickname: string;
  enabled: boolean;
  hardSpendCapUsd: number;
  hardSpendCapDisplay: string;
  spentUsd: number;
  spentDisplay: string;
  remainingCapDisplay: string;
  maxWins: number;
  winsCount: number;
  lotMaxBidsUsd: Record<string, number>;
  combinedMaxUsd: number;
  bidsPlacedCount: number;
  lastActionNote: string;
  updatedAt: string;
}

export interface BuyerSeatSummary {
  role: BidderRole;
  startingBalanceUnits: string | null;
  startingBalanceDisplay: string | null;
  totalFundedVolumeUnits: string;
  totalFundedVolumeDisplay: string;
  manualBidsCount: number;
  autopilotBidsCount: number;
  lotsEnteredCount: number;
  successfulReleasesCount: number;
  itemsWonCount: number;
  purchasesSpentUnits: string;
  purchasesSpentDisplay: string;
  rebatesReceivedUnits: string;
  rebatesReceivedDisplay: string;
  rebatesPendingUnits: string;
  rebatesPendingDisplay: string;
  liquidityReuseMultiplier: number | null;
}

export interface ShowMetrics {
  lotsListed: number;
  lotsSold: number;
  lotsLive: number;
  /** Distinct human-controlled bidder accounts (manual or Autopilot-authorized; excludes demo Auto-Rival bot). */
  uniqueBidders: number;
  /** Distinct human-controlled accounts participating across >= 2 distinct lots. */
  repeatBidders: number;
  /** Percentage of human-controlled accounts participating across >= 2 distinct lots. */
  returningParticipationPct: number | null;
  totalFundedBids: number;
  /** Direct human-clicked bids (excludes Autopilot and Auto-Rival). */
  manualBidsCount: number;
  /** Human-authorized deterministic Autopilot bids. */
  autopilotBidsCount: number;
  /** Combined non-bot human-owned bids (manualBidsCount + autopilotBidsCount). */
  humanFundedBids: number;
  /** Demonstration Auto-Rival bot bids. */
  botBidsCount: number;
  grossSalesDisplay: string;
  rebatesAccruedDisplay: string;
  rebatesDistributedDisplay: string;
  rebatesPaidCount: number;
  rebatesPendingOrFailedCount: number;
  sellerNetProceedsDisplay: string;
  /** Derived directly from actual settle_invoice outcomes (never hardcoded). */
  settlementAttempts: number;
  settlementSucceeded: number;
  settlementFailed: number;
  unpaidWinningBids: number;
  settlementRatePct: number | null;
  ordersPaid: number;
  ordersDispatched: number;
  ordersCompleted: number;
  averageUnlockMs: number | null;
  totalFundedVolumeDisplay: string;
  peakBidderVolumeDisplay: string;
  peakBidderLabel: string | null;
  /** Actual captured starting balance for the peak seat (null if uncaptured / external wallet). */
  startingSeatBalanceDisplay: string | null;
  liquidityReuseMultiplier: number | null;
  earnedRebatesByRole: Record<BidderRole, string>;
}

export interface AppSnapshot {
  network: {
    mode: "live_fiber";
    network: FiberRuntimeConfig["network"];
    currency: FiberRuntimeConfig["currency"];
    udtSymbol: string;
    udtDecimals: number;
    udtCodeHash: string;
    udtArgs: string;
    fnnVersion: string;
    assetKind: "official_rusd" | "testnet_xudt";
    assetDisclosure: string;
    fundingTxHash?: string;
    fundingTxHashes?: string[];
    ckbExplorerBase?: string;
    bidderSeatsCount: number;
    sellerKeyFingerprint: string;
    sellerPublicKeyJwk: Record<string, unknown>;
  };
  room: RoomSnapshot;
  showMetrics: ShowMetrics;
  buyerSummaries: Record<BidderRole, BuyerSeatSummary>;
  autopilotPlans: AutopilotPlan[];
  lots: AuctionLot[];
  channels: ChannelSnapshot[];
  rpcLogs: RpcLogEntry[];
  lastRefusals: RefusalResult[];
  serverTimeMs: number;
}
