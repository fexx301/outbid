import type { AuctionLot } from "../types.js";
import { formatUnits, parseUsdToUnits } from "../fiber/client.js";

export interface LotSeedInput {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  sellerHandle: string;
  sellerLocation: string;
  imageUrl: string;
  conditionBadge: string;
  startPriceUsd: number;
  minIncrementUsd: number;
  rebateBps?: number;
  popcornWindowSecs?: number;
  durationSecs?: number;
}

export function buildLotFromSeed(seed: LotSeedInput, decimals = 8): AuctionLot {
  const startUnits = parseUsdToUnits(seed.startPriceUsd, decimals);
  const incUnits = parseUsdToUnits(seed.minIncrementUsd, decimals);
  const startDisp = formatUnits(startUnits, decimals);
  const incDisp = formatUnits(incUnits, decimals);

  return {
    id: seed.id,
    title: seed.title,
    subtitle: seed.subtitle,
    category: seed.category,
    sellerHandle: seed.sellerHandle,
    sellerLocation: seed.sellerLocation,
    imageUrl: seed.imageUrl,
    conditionBadge: seed.conditionBadge,
    startPriceUnits: startUnits.toString(),
    startPriceDisplay: startDisp,
    minIncrementUnits: incUnits.toString(),
    minIncrementDisplay: incDisp,
    rebateBps: seed.rebateBps ?? 1500, // 15% of bid increment paid to outbid bidder
    popcornWindowSecs: seed.popcornWindowSecs ?? 10,
    durationSecs: seed.durationSecs ?? 35,
    endsAt: null,
    status: "LIVE",
    currentLeaderBidId: null,
    currentPriceUnits: "0",
    currentPriceDisplay: "0.00",
    nextMinBidUnits: startUnits.toString(),
    nextMinBidDisplay: startDisp,
    totalLockedRebatesUnits: "0",
    totalLockedRebatesDisplay: "0.00",
    bids: [],
    rebates: [],
    claimPass: null,
    rivalBotEnabled: true,
    externalPendingBid: null,
  };
}

export const INITIAL_LOT_SEEDS: LotSeedInput[] = [
  {
    id: "holo-dragon-96",
    title: "1996 Holo Dragon #006 Slab",
    subtitle: "Emerald-gold holo foil, PSA-grade acrylic case, first-run print",
    category: "TCG Breaks",
    sellerHandle: "@karta.jakarta",
    sellerLocation: "Jakarta, ID",
    imageUrl: "/lots/lot-holo-card.jpg",
    conditionBadge: "Mint 9 Slab",
    startPriceUsd: 10,
    minIncrementUsd: 2,
    rebateBps: 1500,
    popcornWindowSecs: 10,
    durationSecs: 35,
  },
  {
    id: "walkman-wm94",
    title: "1994 Brushed Aluminum Walkman",
    subtitle: "Serviced belt drive, smoke-grey window, sealed chrome 90 tape",
    category: "Retro Hardware",
    sellerHandle: "@analog.manila",
    sellerLocation: "Manila, PH",
    imageUrl: "/lots/lot-walkman.jpg",
    conditionBadge: "Tested Working",
    startPriceUsd: 8,
    minIncrementUsd: 1,
    rebateBps: 1500,
    popcornWindowSecs: 10,
    durationSecs: 30,
  },
  {
    id: "detroit-canvas-98",
    title: "Vintage Charcoal Detroit Jacket (L)",
    subtitle: "Heavy faded duck canvas, aged brass zip, blanket lining",
    category: "Archive Vintage",
    sellerHandle: "@archive.lagos",
    sellerLocation: "Lagos, NG",
    imageUrl: "/lots/lot-jacket.jpg",
    conditionBadge: "1998 Fade",
    startPriceUsd: 12,
    minIncrementUsd: 2,
    rebateBps: 1500,
    popcornWindowSecs: 10,
    durationSecs: 40,
  },
];
