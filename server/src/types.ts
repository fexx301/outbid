export type FiberNodeRole = "seller" | "bidder_a" | "bidder_b";
export type BidderRole = "bidder_a" | "bidder_b";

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
  udtTypeScript: UdtTypeScript;
  fundingTxHash?: string;
  nodes: Record<FiberNodeRole, FiberNodeEndpoint>;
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

export type PaymentRail = "FIBER_RUSD" | "FIBER_EXTERNAL" | "BTC_LN_CCH_SIM";
export type LotStatus = "LIVE" | "SETTLING" | "SETTLED";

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
  amountUnits: string;
  amountDisplay: string;
  incrementUnits: string;
  incrementDisplay: string;
  rail: PaymentRail;
  cchQuoteNote?: string;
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
  winningAmountUnits: string;
  winningAmountDisplay: string;
  paymentHash: string;
  paymentPreimage: string;
  manifestSha256: string;
  settledAt: string;
  settleLatencyMs: number;
  totalRebatesDistributedDisplay: string;
  sellerNetProceedsDisplay: string;
  offlineVerifyFormula: string;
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
  startPriceUnits: string;
  startPriceDisplay: string;
  minIncrementUnits: string;
  minIncrementDisplay: string;
  rebateBps: number; // e.g., 1500 = 15% of bid increment
  popcornWindowSecs: number; // e.g., 10s anti-snipe reset
  durationSecs: number;
  endsAt: number | null; // epoch ms, starts ticking on first bid (or explicit start)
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
  rivalBotEnabled: boolean;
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
  title: string;
  passed: boolean;
  latencyMs: number;
  summary: string;
  rawFiberError?: string;
  proofDetails: Record<string, unknown>;
  executedAt: string;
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
    fundingTxHash?: string;
    ckbExplorerBase?: string;
  };
  lots: AuctionLot[];
  channels: ChannelSnapshot[];
  rpcLogs: RpcLogEntry[];
  lastRefusals: RefusalResult[];
  serverTimeMs: number;
}
