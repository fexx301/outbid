import type {
  AuctionLot,
  FulfillmentType,
  IncentiveMode,
} from "../types.js";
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
  fulfillmentType?: FulfillmentType;
  digitalAssetTitle?: string;
  startPriceUsd: number;
  minIncrementUsd: number;
  incentiveMode?: IncentiveMode;
  rebateBps?: number;
  maxRebateBudgetUsd?: number | null;
  popcornWindowSecs?: number;
  durationSecs?: number;
}

export function resolveIncentiveMode(
  mode?: IncentiveMode,
  rebateBps?: number
): { mode: IncentiveMode; bps: number } {
  if (mode === "classic") return { mode: "classic", bps: 0 };
  if (mode === "boost") return { mode: "boost", bps: 500 };
  if (mode === "supercharge") return { mode: "supercharge", bps: 1500 };
  const clamped = Math.max(0, Math.min(2500, Math.round(rebateBps ?? 1500)));
  if (clamped === 0) return { mode: "classic", bps: 0 };
  if (clamped === 500) return { mode: "boost", bps: 500 };
  if (clamped === 1500) return { mode: "supercharge", bps: 1500 };
  return { mode: "custom", bps: clamped };
}

export function buildLotFromSeed(seed: LotSeedInput, decimals = 8): AuctionLot {
  const startUnits = parseUsdToUnits(seed.startPriceUsd, decimals);
  const incUnits = parseUsdToUnits(seed.minIncrementUsd, decimals);
  const startDisp = formatUnits(startUnits, decimals);
  const incDisp = formatUnits(incUnits, decimals);
  const incentive = resolveIncentiveMode(seed.incentiveMode, seed.rebateBps);

  const hasCap =
    typeof seed.maxRebateBudgetUsd === "number" &&
    Number.isFinite(seed.maxRebateBudgetUsd) &&
    seed.maxRebateBudgetUsd > 0;
  const maxBudgetUnits = hasCap
    ? parseUsdToUnits(seed.maxRebateBudgetUsd!, decimals).toString()
    : null;
  const maxBudgetDisplay = hasCap
    ? formatUnits(maxBudgetUnits!, decimals)
    : null;

  return {
    id: seed.id,
    title: seed.title,
    subtitle: seed.subtitle,
    category: seed.category,
    sellerHandle: seed.sellerHandle,
    sellerLocation: seed.sellerLocation,
    imageUrl: seed.imageUrl,
    conditionBadge: seed.conditionBadge,
    fulfillmentType: seed.fulfillmentType ?? "physical",
    digitalAssetTitle: seed.digitalAssetTitle,
    startPriceUnits: startUnits.toString(),
    startPriceDisplay: startDisp,
    minIncrementUnits: incUnits.toString(),
    minIncrementDisplay: incDisp,
    incentiveMode: incentive.mode,
    rebateBps: incentive.bps,
    maxRebateBudgetUnits: maxBudgetUnits,
    maxRebateBudgetDisplay: maxBudgetDisplay,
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
    fulfillment: null,
    rivalBotEnabled: false, // Multi-human default; solo judges can toggle Guided Solo Auto-Rival on with 1 click
    externalPendingBids: [],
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
    fulfillmentType: "physical",
    startPriceUsd: 10,
    minIncrementUsd: 2,
    incentiveMode: "supercharge",
    rebateBps: 1500,
    maxRebateBudgetUsd: 5,
    popcornWindowSecs: 10,
    durationSecs: 35,
  },
  {
    id: "walkman-wm94",
    title: "1994 Brushed Aluminum Walkman",
    subtitle: "Serviced belt drive, smoke-grey window, sealed chrome 90 tape",
    category: "Retro Hardware",
    sellerHandle: "@karta.jakarta",
    sellerLocation: "Jakarta, ID",
    imageUrl: "/lots/lot-walkman.jpg",
    conditionBadge: "Tested Working",
    fulfillmentType: "physical",
    startPriceUsd: 8,
    minIncrementUsd: 1,
    incentiveMode: "boost",
    rebateBps: 500,
    maxRebateBudgetUsd: 3,
    popcornWindowSecs: 10,
    durationSecs: 30,
  },
  {
    id: "detroit-canvas-98",
    title: "Vintage Charcoal Detroit Jacket (L)",
    subtitle: "Heavy faded duck canvas, aged brass zip, blanket lining",
    category: "Archive Vintage",
    sellerHandle: "@karta.jakarta",
    sellerLocation: "Jakarta, ID",
    imageUrl: "/lots/lot-jacket.jpg",
    conditionBadge: "1998 Fade",
    fulfillmentType: "physical",
    startPriceUsd: 12,
    minIncrementUsd: 2,
    incentiveMode: "classic",
    rebateBps: 0,
    maxRebateBudgetUsd: null,
    popcornWindowSecs: 10,
    durationSecs: 40,
  },
  {
    id: "fiber-vip-pass-01",
    title: "Fiber Genesis VIP Break Pass #01",
    subtitle: "Instant digital collector pass + high-res signed certificate unlocked on hammer",
    category: "Digital Pass",
    sellerHandle: "@karta.jakarta",
    sellerLocation: "Instant Download",
    imageUrl: "/lots/lot-holo-card.jpg",
    conditionBadge: "Instant Digital",
    fulfillmentType: "digital",
    digitalAssetTitle: "Outbid Fiber Genesis VIP Pass #01 (Verified SVG Certificate)",
    startPriceUsd: 6,
    minIncrementUsd: 1,
    incentiveMode: "boost",
    rebateBps: 500,
    maxRebateBudgetUsd: 2,
    popcornWindowSecs: 10,
    durationSecs: 30,
  },
];
