import type { AppSnapshot, AuctionLot, ClaimPass, FulfillmentRecord } from "../types.js";

export interface Viewer {
  sessionId?: string;
  isSeller: boolean;
}

/** The winner (by the session that placed the winning bid) or the seller. */
export function canSeeWinnerPrivate(lot: AuctionLot, viewer: Viewer): boolean {
  if (viewer.isSeller) return true;
  const owner = lot.claimPass?.winnerSessionId;
  return Boolean(owner && viewer.sessionId && owner === viewer.sessionId);
}

const ownOnly = (id: string | undefined, viewer: Viewer) =>
  id && id === viewer.sessionId ? id : undefined;

export function redactClaimPass(pass: ClaimPass, showPrivate: boolean, viewer: Viewer): ClaimPass {
  return {
    ...pass,
    winnerSessionId: ownOnly(pass.winnerSessionId, viewer),
    redemptionCode: showPrivate ? pass.redemptionCode : undefined,
  };
}

function redactFulfillment(f: FulfillmentRecord, showPrivate: boolean): FulfillmentRecord {
  if (showPrivate) return f;
  return {
    ...f,
    redemptionCode: "",
    redemptionQrDataUrl: "",
    digitalUnlockCode: undefined,
    recipientName: undefined,
    contactOrAddress: undefined,
    trackingOrPickupNote: undefined,
  };
}

export function redactLot(lot: AuctionLot, viewer: Viewer): AuctionLot {
  const showPrivate = canSeeWinnerPrivate(lot, viewer);
  return {
    ...lot,
    bids: lot.bids.map((b) => ({ ...b, sessionId: ownOnly(b.sessionId, viewer) })),
    externalPendingBids: lot.externalPendingBids.map((p) => ({
      ...p,
      ownerSessionId: ownOnly(p.ownerSessionId, viewer),
    })),
    externalPendingBid: lot.externalPendingBid
      ? { ...lot.externalPendingBid, ownerSessionId: ownOnly(lot.externalPendingBid.ownerSessionId, viewer) }
      : null,
    claimPass: lot.claimPass ? redactClaimPass(lot.claimPass, showPrivate, viewer) : null,
    fulfillment: lot.fulfillment ? redactFulfillment(lot.fulfillment, showPrivate) : null,
  };
}

/**
 * Session ids act as bearer tokens for seats, so viewers only ever see their own;
 * pickup codes and delivery details go only to the lot's winner and the seller.
 */
export function redactSnapshot(snap: AppSnapshot, viewer: Viewer): AppSnapshot {
  return {
    ...snap,
    room: {
      ...snap.room,
      seats: snap.room.seats.map((seat) => ({ ...seat, sessionId: ownOnly(seat.sessionId, viewer) })),
    },
    lots: snap.lots.map((lot) => redactLot(lot, viewer)),
  };
}
