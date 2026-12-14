import type {
  AppSnapshot,
  BidderRole,
  PaymentRail,
  RefusalCode,
  RefusalResult,
} from "../../server/src/types";

export type {
  AppSnapshot,
  AuctionLot,
  BidderRole,
  BidRecord,
  ChannelSnapshot,
  ClaimPass,
  ExternalPendingBid,
  PaymentRail,
  RebateEntry,
  RefusalCode,
  RefusalResult,
  RpcLogEntry,
} from "../../server/src/types";

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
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

export function placeBid(opts: {
  lotId: string;
  bidderRole: BidderRole;
  amountUsd: number;
  rail: PaymentRail;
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
      amountUsd: opts.amountUsd,
      rail: opts.rail,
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
    externalPendingBid: AppSnapshot["lots"][number]["externalPendingBid"];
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
  return jsonReq<{ ok: true; snapshot: AppSnapshot }>(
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

export function createLot(input: {
  title: string;
  subtitle: string;
  category: string;
  sellerHandle: string;
  sellerLocation: string;
  startPriceUsd: number;
  minIncrementUsd: number;
  rebateBps: number;
  durationSecs: number;
  imageUrl: string;
}) {
  return jsonReq<{ lot: AppSnapshot["lots"][number] }>("/api/lots", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function runRefusalTest(code: RefusalCode) {
  return jsonReq<{ ok: true; result: RefusalResult; snapshot: AppSnapshot }>(
    `/api/refusals/${encodeURIComponent(code)}`,
    { method: "POST" }
  );
}

export async function verifyPreimageInBrowser(
  preimageHex: string,
  expectedHashHex: string
): Promise<{ valid: boolean; computedHex: string }> {
  const clean = preimageHex.startsWith("0x") ? preimageHex.slice(2) : preimageHex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const computedHex =
    "0x" +
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  return {
    valid: computedHex.toLowerCase() === expectedHashHex.toLowerCase(),
    computedHex,
  };
}
