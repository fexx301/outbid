import type {
  AppSnapshot,
  AutopilotPlan,
  BidderRole,
  ClaimPass,
  FulfillmentRecord,
  FulfillmentType,
  IncentiveMode,
  PaymentRail,
  RefusalCode,
  RefusalResult,
} from "../../server/src/types";

export type {
  AppSnapshot,
  AuctionLot,
  AutopilotPlan,
  BidderRole,
  BidRecord,
  BuyerSeatSummary,
  ChannelSnapshot,
  ClaimPass,
  ExternalPendingBid,
  FulfillmentRecord,
  FulfillmentStatus,
  FulfillmentType,
  IncentiveMode,
  PaymentRail,
  RebateEntry,
  RefusalCode,
  RefusalResult,
  RoomReaction,
  RoomSeatInfo,
  RoomSnapshot,
  RpcLogEntry,
  ShowMetrics,
} from "../../server/src/types";

export interface JoinedSession {
  sessionId: string;
  nickname: string;
  seat: BidderRole | "spectator";
  joinedAtMs: number;
  lastSeenMs: number;
}

export const SESSION_STORAGE_KEY = "outbid_session_v2";
export const SELLER_KEY_STORAGE_KEY = "outbid_seller_key";

/** Who is asking: the server reveals a winner's private claim data and seller-only routes from these. */
export function viewerIdentity(): { sessionId?: string; sellerKey?: string } {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    const sessionId = raw ? (JSON.parse(raw) as { sessionId?: string }).sessionId : undefined;
    const sellerKey = localStorage.getItem(SELLER_KEY_STORAGE_KEY) ?? undefined;
    return { sessionId, sellerKey };
  } catch {
    return {};
  }
}

/** For requests that cannot set headers (EventSource, plain links). */
export function withViewerQuery(path: string): string {
  const { sessionId, sellerKey } = viewerIdentity();
  const q = new URLSearchParams();
  if (sessionId) q.set("sessionId", sessionId);
  if (sellerKey) q.set("key", sellerKey);
  const qs = q.toString();
  return qs ? `${path}${path.includes("?") ? "&" : "?"}${qs}` : path;
}

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const { sessionId, sellerKey } = viewerIdentity();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (sessionId) headers["x-outbid-session"] = sessionId;
  if (sellerKey) headers["x-outbid-seller-key"] = sellerKey;
  const res = await fetch(url, { headers, ...init });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error ?? `Request failed (${res.status})`) as Error & {
      code?: string;
      details?: Record<string, unknown>;
    };
    err.code = data.code;
    err.details = data.details;
    throw err;
  }
  return data as T;
}

export function fetchState(): Promise<AppSnapshot> {
  return jsonReq<AppSnapshot>("/api/state");
}

export function joinRoom(opts: {
  sessionId?: string;
  nickname?: string;
  preferredSeat?: BidderRole | "spectator";
}) {
  return jsonReq<{ ok: true; session: JoinedSession; snapshot: AppSnapshot }>(
    "/api/room/join",
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

export function switchRoomSeat(opts: {
  sessionId: string;
  seat: BidderRole | "spectator";
  allowTakeover?: boolean;
}) {
  return jsonReq<{ ok: true; session: JoinedSession; snapshot: AppSnapshot }>(
    "/api/room/seat",
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

export function heartbeatRoom(sessionId: string) {
  return jsonReq<{ ok: true; active: boolean; session: JoinedSession | null }>(
    "/api/room/heartbeat",
    {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }
  );
}

export function leaveRoom(sessionId: string) {
  return jsonReq<{ ok: true }>("/api/room/leave", {
    method: "POST",
    body: JSON.stringify({ sessionId }),
  });
}

export function sendRoomReaction(opts: { sessionId?: string; emoji: string }) {
  return jsonReq<{ ok: true }>("/api/room/react", {
    method: "POST",
    body: JSON.stringify(opts),
  });
}

export function setActiveRoomLot(lotId: string) {
  return jsonReq<{ ok: true; snapshot: AppSnapshot }>("/api/room/active-lot", {
    method: "POST",
    body: JSON.stringify({ lotId }),
  });
}

export function setAutoAdvance(enabled: boolean) {
  return jsonReq<{ ok: true; autoAdvanceEnabled: boolean }>(
    "/api/room/auto-advance",
    {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }
  );
}

export function placeBid(opts: {
  lotId: string;
  bidderRole?: BidderRole;
  sessionId?: string;
  bidderLabel?: string;
  amountUsd: number;
  rail?: PaymentRail;
}) {
  return jsonReq<{
    ok: true;
    bid: AppSnapshot["lots"][number]["bids"][number];
    outbidRebate: AppSnapshot["lots"][number]["rebates"][number] | null;
    popcornExtended: boolean;
    snapshot: AppSnapshot;
  }>(`/api/lots/${encodeURIComponent(opts.lotId)}/bid`, {
    method: "POST",
    body: JSON.stringify({
      bidderRole: opts.bidderRole,
      sessionId: opts.sessionId,
      bidderLabel: opts.bidderLabel,
      amountUsd: opts.amountUsd,
      rail: opts.rail ?? "FIBER_RUSD",
    }),
  });
}

export function createExternalInvoice(opts: {
  lotId: string;
  amountUsd: number;
  bidderLabel?: string;
  rebateTarget?: string;
}) {
  return jsonReq<{
    ok: true;
    session: JoinedSession;
    pendingBid: AppSnapshot["lots"][number]["externalPendingBids"][number];
    externalPendingBids: AppSnapshot["lots"][number]["externalPendingBids"];
  }>(`/api/lots/${encodeURIComponent(opts.lotId)}/external-invoice`, {
    method: "POST",
    body: JSON.stringify({
      amountUsd: opts.amountUsd,
      bidderLabel: opts.bidderLabel,
      rebateTarget: opts.rebateTarget,
    }),
  });
}

export function toggleRivalBot(lotId: string, enabled: boolean) {
  return jsonReq<{ ok: true; rivalBotEnabled: boolean }>(
    `/api/lots/${encodeURIComponent(lotId)}/rival-bot`,
    { method: "POST", body: JSON.stringify({ enabled }) }
  );
}

export function triggerRivalNow(lotId: string) {
  return jsonReq<{ ok: true; triggered: boolean; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/trigger-rival`,
    { method: "POST" }
  );
}

export function strikeHammerNow(lotId: string) {
  return jsonReq<{ ok: true; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/settle`,
    { method: "POST" }
  );
}

export function resetLot(lotId: string, rebalance: boolean) {
  return jsonReq<{ ok: true; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/reset`,
    { method: "POST", body: JSON.stringify({ rebalance }) }
  );
}

export function resetShow(rebalance = true) {
  return jsonReq<{ ok: true; snapshot: AppSnapshot }>("/api/show/reset", {
    method: "POST",
    body: JSON.stringify({ rebalance }),
  });
}

export function createLot(input: {
  title: string;
  subtitle: string;
  category: string;
  sellerHandle: string;
  sellerLocation: string;
  fulfillmentType: FulfillmentType;
  digitalAssetTitle?: string;
  startPriceUsd: number;
  minIncrementUsd: number;
  incentiveMode: IncentiveMode;
  rebateBps: number;
  maxRebateBudgetUsd: number | null;
  durationSecs: number;
  imageUrl: string;
  activateNow?: boolean;
}) {
  return jsonReq<{ lot: AppSnapshot["lots"][number]; snapshot: AppSnapshot }>(
    "/api/lots",
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export function updateLotIncentives(
  lotId: string,
  opts: {
    incentiveMode?: IncentiveMode;
    rebateBps?: number;
    maxRebateBudgetUsd?: number | null;
  }
) {
  return jsonReq<{ ok: true; lot: AppSnapshot["lots"][number]; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/incentives`,
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

export function submitFulfillment(
  lotId: string,
  opts: {
    deliveryMethod: "shipping" | "pickup";
    recipientName: string;
    contactOrAddress: string;
  }
) {
  return jsonReq<{ ok: true; fulfillment: FulfillmentRecord; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/fulfillment/submit`,
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

export function dispatchFulfillment(lotId: string, trackingOrPickupNote?: string) {
  return jsonReq<{ ok: true; fulfillment: FulfillmentRecord; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/fulfillment/dispatch`,
    {
      method: "POST",
      body: JSON.stringify({ trackingOrPickupNote }),
    }
  );
}

export function redeemFulfillment(lotId: string, code: string) {
  return jsonReq<{ ok: true; fulfillment: FulfillmentRecord; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/fulfillment/redeem`,
    {
      method: "POST",
      body: JSON.stringify({ code }),
    }
  );
}

export function confirmFulfillment(lotId: string) {
  return jsonReq<{ ok: true; fulfillment: FulfillmentRecord; snapshot: AppSnapshot }>(
    `/api/lots/${encodeURIComponent(lotId)}/fulfillment/confirm`,
    { method: "POST" }
  );
}

export function runRefusalTest(code: RefusalCode) {
  return jsonReq<{ ok: true; result: RefusalResult; snapshot: AppSnapshot }>(
    `/api/refusals/${encodeURIComponent(code)}`,
    { method: "POST" }
  );
}

export function saveAutopilotPlan(opts: {
  sessionId?: string;
  bidderRole?: BidderRole;
  enabled: boolean;
  hardSpendCapUsd: number;
  maxWins: number;
  lotMaxBidsUsd: Record<string, number>;
}) {
  return jsonReq<{ ok: true; plan: AutopilotPlan; snapshot: AppSnapshot }>(
    "/api/autopilot/plan",
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

export function stopAutopilot(opts: {
  sessionId?: string;
  bidderRole?: BidderRole;
}) {
  return jsonReq<{ ok: true; plan: AutopilotPlan | null; snapshot: AppSnapshot }>(
    "/api/autopilot/stop",
    {
      method: "POST",
      body: JSON.stringify(opts),
    }
  );
}

function hexToUint8Array(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const buf = new ArrayBuffer(clean.length / 2);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function sha256BytesHex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return (
    "0x" +
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

export async function verifyClaimPassInBrowser(pass: ClaimPass): Promise<{
  preimageValid: boolean;
  manifestValid: boolean;
  hasSellerSignature: boolean;
  sellerSignatureValid: boolean;
  computedPreimageHash: string;
  computedManifestHash: string;
}> {
  const preimageBytes = hexToUint8Array(pass.paymentPreimage);
  const computedPreimageHash = await sha256BytesHex(preimageBytes);
  const preimageValid =
    computedPreimageHash.toLowerCase() === pass.paymentHash.toLowerCase();

  let computedManifestHash = "";
  let manifestValid = false;
  let manifestBytes: Uint8Array<ArrayBuffer> | null = null;
  if (pass.manifestPayload) {
    const encoded = new TextEncoder().encode(pass.manifestPayload);
    manifestBytes = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    manifestBytes.set(encoded);
    computedManifestHash = await sha256BytesHex(manifestBytes);
    manifestValid =
      computedManifestHash.toLowerCase() === pass.manifestSha256.toLowerCase();
  }

  const hasSellerSignature = Boolean(
    pass.sellerSignatureHex && pass.sellerPublicKeyJwk && manifestBytes
  );
  let sellerSignatureValid = false;
  if (hasSellerSignature && pass.sellerSignatureHex && pass.sellerPublicKeyJwk && manifestBytes) {
    try {
      const sigBytes = hexToUint8Array(pass.sellerSignatureHex);
      const pubKey = await crypto.subtle.importKey(
        "jwk",
        pass.sellerPublicKeyJwk as JsonWebKey,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      sellerSignatureValid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        pubKey,
        sigBytes,
        manifestBytes
      );
    } catch {
      sellerSignatureValid = false;
    }
  }

  return {
    preimageValid,
    manifestValid,
    hasSellerSignature,
    sellerSignatureValid,
    computedPreimageHash,
    computedManifestHash,
  };
}
