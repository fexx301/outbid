import { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import {
  createLot,
  type AppSnapshot,
  type AuctionLot,
  type FulfillmentType,
  type IncentiveMode,
} from "../api";

interface CreateLotModalProps {
  defaultHostHandle?: string;
  onCreated: (lot: AuctionLot, snapshot: AppSnapshot) => void;
  onClose: () => void;
}

const IMAGE_CHOICES = [
  { label: "Holo Card Slab", url: "/lots/lot-holo-card.jpg" },
  { label: "1994 Walkman", url: "/lots/lot-walkman.jpg" },
  { label: "Detroit Jacket", url: "/lots/lot-jacket.jpg" },
];

const INCENTIVE_PRESETS: Array<{
  mode: IncentiveMode;
  title: string;
  desc: string;
  bps: number;
}> = [
  { mode: "classic", title: "Classic · 0%", desc: "Keep 100% of hammer", bps: 0 },
  { mode: "boost", title: "Boost · 5%", desc: "Share 5% of jumps", bps: 500 },
  { mode: "supercharge", title: "Supercharge · 15%", desc: "Max bid velocity", bps: 1500 },
  { mode: "custom", title: "Custom", desc: "Set your own %", bps: 1000 },
];

export function CreateLotModal({
  defaultHostHandle = "@karta.jakarta",
  onCreated,
  onClose,
}: CreateLotModalProps) {
  const [title, setTitle] = useState("Signed 2001 Japanese Pikachu Promo");
  const [subtitle, setSubtitle] = useState(
    "Mint collector slab · ships tracked or in-person pickup"
  );
  const [sellerHandle, setSellerHandle] = useState(defaultHostHandle);
  const [sellerLocation, setSellerLocation] = useState("Jakarta, ID");
  const [fulfillmentType, setFulfillmentType] = useState<FulfillmentType>("physical");
  const [startPriceUsd, setStartPriceUsd] = useState("8");
  const [minIncrementUsd, setMinIncrementUsd] = useState("2");
  const [incentiveMode, setIncentiveMode] = useState<IncentiveMode>("boost");
  const [customPct, setCustomPct] = useState("10");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState("3");
  const [durationSecs, setDurationSecs] = useState("35");
  const [imageUrl, setImageUrl] = useState(IMAGE_CHOICES[0].url);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectivePct =
    incentiveMode === "classic"
      ? 0
      : incentiveMode === "boost"
        ? 5
        : incentiveMode === "supercharge"
          ? 15
          : Math.max(0, Math.min(25, Number(customPct) || 0));

  // Illustrative seller payout preview assuming 4 competitive jumps above opening bid
  const startNum = Math.max(1, Number(startPriceUsd) || 8);
  const stepNum = Math.max(0.5, Number(minIncrementUsd) || 2);
  const projectedHammer = startNum + stepNum * 4;
  const rawRebates = (projectedHammer - startNum) * (effectivePct / 100);
  const capNum = Number(maxBudgetUsd);
  const cappedRebates =
    effectivePct === 0
      ? 0
      : Number.isFinite(capNum) && capNum > 0
        ? Math.min(rawRebates, capNum)
        : rawRebates;
  const projectedNet = projectedHammer - cappedRebates;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { lot, snapshot } = await createLot({
        title,
        subtitle,
        category: fulfillmentType === "digital" ? "Digital Pass" : "Live Drop",
        sellerHandle,
        sellerLocation: fulfillmentType === "digital" ? "Instant Download" : sellerLocation,
        fulfillmentType,
        digitalAssetTitle:
          fulfillmentType === "digital"
            ? `${title} (Verified Digital Pass)`
            : undefined,
        startPriceUsd: Number(startPriceUsd),
        minIncrementUsd: Number(minIncrementUsd),
        incentiveMode,
        rebateBps: Math.round(effectivePct * 100),
        maxRebateBudgetUsd:
          effectivePct > 0 && Number(maxBudgetUsd) > 0 ? Number(maxBudgetUsd) : null,
        durationSecs: Number(durationSecs),
        imageUrl,
        activateNow: true,
      });
      onCreated(lot, snapshot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Add item to show"
    >
      <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-xl border border-white/[0.12] bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-white">Add Item to Live Show</h3>
            <p className="text-xs text-zinc-400">
              Configure pricing, fulfillment type, and optional Bid-to-Earn rebate cap.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2 text-zinc-400 hover:text-white"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-1">
            <button
              type="button"
              onClick={() => setFulfillmentType("physical")}
              className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                fulfillmentType === "physical"
                  ? "bg-white text-[#0A0A0B]"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Physical Item (Ship / Pickup QR)
            </button>
            <button
              type="button"
              onClick={() => setFulfillmentType("digital")}
              className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                fulfillmentType === "digital"
                  ? "bg-white text-[#0A0A0B]"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Digital Pass (Instant Delivery)
            </button>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="lot-title" className="text-xs font-medium text-zinc-300">
              Item title
            </label>
            <input
              id="lot-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="lot-subtitle" className="text-xs font-medium text-zinc-300">
              Short description
            </label>
            <input
              id="lot-subtitle"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <label htmlFor="lot-handle" className="text-xs font-medium text-zinc-300">
                Seller handle
              </label>
              <input
                id="lot-handle"
                value={sellerHandle}
                onChange={(e) => setSellerHandle(e.target.value)}
                className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="lot-loc" className="text-xs font-medium text-zinc-300">
                {fulfillmentType === "digital" ? "Delivery" : "City / Region"}
              </label>
              <input
                id="lot-loc"
                disabled={fulfillmentType === "digital"}
                value={fulfillmentType === "digital" ? "Instant Download" : sellerLocation}
                onChange={(e) => setSellerLocation(e.target.value)}
                className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <label htmlFor="lot-start" className="text-xs font-medium text-zinc-300">
                Start ($)
              </label>
              <input
                id="lot-start"
                type="number"
                min="1"
                max="20"
                step="0.5"
                value={startPriceUsd}
                onChange={(e) => setStartPriceUsd(e.target.value)}
                className="tabular rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="lot-inc" className="text-xs font-medium text-zinc-300">
                Bid Step ($)
              </label>
              <input
                id="lot-inc"
                type="number"
                min="0.5"
                max="10"
                step="0.5"
                value={minIncrementUsd}
                onChange={(e) => setMinIncrementUsd(e.target.value)}
                className="tabular rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="lot-dur" className="text-xs font-medium text-zinc-300">
                Clock (sec)
              </label>
              <input
                id="lot-dur"
                type="number"
                min="15"
                max="120"
                value={durationSecs}
                onChange={(e) => setDurationSecs(e.target.value)}
                className="tabular rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Seller-Controlled Auction Incentives */}
          <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#0A0A0B] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Auction Incentives (Seller Controlled)
              </span>
              <span className="font-mono text-[11px] text-emerald-400">
                {effectivePct}% of price jumps
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {INCENTIVE_PRESETS.map((p) => (
                <button
                  key={p.mode}
                  type="button"
                  onClick={() => setIncentiveMode(p.mode)}
                  className={`rounded-lg border p-2 text-left transition ${
                    incentiveMode === p.mode
                      ? "border-emerald-500 bg-emerald-500/12 text-white"
                      : "border-white/[0.08] bg-[#121215] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <div className="text-xs font-semibold">{p.title}</div>
                  <div className="mt-0.5 text-[10px] text-zinc-400">{p.desc}</div>
                </button>
              ))}
            </div>

            {effectivePct > 0 && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                {incentiveMode === "custom" && (
                  <div className="grid gap-1">
                    <label htmlFor="lot-custom-pct" className="text-[11px] text-zinc-400">
                      Custom rebate % (0–25)
                    </label>
                    <input
                      id="lot-custom-pct"
                      type="number"
                      min="0"
                      max="25"
                      value={customPct}
                      onChange={(e) => setCustomPct(e.target.value)}
                      className="tabular rounded-lg border border-white/[0.12] bg-[#121215] px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                )}
                <div className="grid gap-1">
                  <label htmlFor="lot-budget-cap" className="text-[11px] text-zinc-400">
                    Max rebate budget cap ($)
                  </label>
                  <input
                    id="lot-budget-cap"
                    type="number"
                    min="0"
                    max="50"
                    step="0.5"
                    value={maxBudgetUsd}
                    onChange={(e) => setMaxBudgetUsd(e.target.value)}
                    placeholder="No cap"
                    className="tabular rounded-lg border border-white/[0.12] bg-[#121215] px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px]">
              <span className="text-zinc-400">
                Example at 4 jumps (${projectedHammer.toFixed(2)} hammer):
              </span>
              <span className="font-mono text-white">
                You keep{" "}
                <span className="font-semibold text-emerald-400">
                  ${projectedNet.toFixed(2)}
                </span>{" "}
                (rebates ${cappedRebates.toFixed(2)})
              </span>
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-zinc-300">Item photo</span>
            <div className="grid grid-cols-3 gap-2">
              {IMAGE_CHOICES.map((img) => (
                <button
                  key={img.url}
                  type="button"
                  onClick={() => setImageUrl(img.url)}
                  className={`btn-press overflow-hidden rounded-lg border text-left ${
                    imageUrl === img.url
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-white/[0.08] bg-[#0A0A0B]"
                  }`}
                >
                  <img
                    src={img.url}
                    alt={img.label}
                    className="h-14 w-full object-cover"
                  />
                  <div className="px-2 py-1 text-[11px] text-zinc-300">{img.label}</div>
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-press rounded-lg border border-white/[0.1] px-4 py-2 text-xs font-medium text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400 disabled:opacity-50"
            >
              <Plus size={14} weight="bold" />
              {submitting ? "Adding..." : "Publish to Live Show"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
