import { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { createLot, type AuctionLot } from "../api";

interface CreateLotModalProps {
  onCreated: (lot: AuctionLot) => void;
  onClose: () => void;
}

const IMAGE_CHOICES = [
  { label: "Holo Card Slab", url: "/lots/lot-holo-card.jpg" },
  { label: "1994 Walkman", url: "/lots/lot-walkman.jpg" },
  { label: "Detroit Jacket", url: "/lots/lot-jacket.jpg" },
];

export function CreateLotModal({ onCreated, onClose }: CreateLotModalProps) {
  const [title, setTitle] = useState("Signed 2001 Japanese Pikachu Promo");
  const [subtitle, setSubtitle] = useState(
    "Verified seller drop, ships from Jakarta within 24h"
  );
  const [sellerHandle, setSellerHandle] = useState("@drop.jakarta");
  const [sellerLocation, setSellerLocation] = useState("Jakarta, ID");
  const [startPriceUsd, setStartPriceUsd] = useState("6");
  const [minIncrementUsd, setMinIncrementUsd] = useState("2");
  const [rebatePct, setRebatePct] = useState("15");
  const [durationSecs, setDurationSecs] = useState("35");
  const [imageUrl, setImageUrl] = useState(IMAGE_CHOICES[0].url);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { lot } = await createLot({
        title,
        subtitle,
        category: "Live Drop",
        sellerHandle,
        sellerLocation,
        startPriceUsd: Number(startPriceUsd),
        minIncrementUsd: Number(minIncrementUsd),
        rebateBps: Math.round(Number(rebatePct) * 100),
        durationSecs: Number(durationSecs),
        imageUrl,
      });
      onCreated(lot);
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
      aria-label="Create new flash drop"
    >
      <div className="w-full max-w-lg rounded-xl border border-white/[0.12] bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-white">Launch 60-Second Drop</h3>
            <p className="text-xs text-zinc-400">
              Generate a zero-ghost Fiber Hold-Invoice link for IG Live, TikTok, or Discord.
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
          <div className="grid gap-1.5">
            <label htmlFor="lot-title" className="text-xs font-medium text-zinc-300">
              Lot title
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
              Item details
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
                City / Corridor
              </label>
              <input
                id="lot-loc"
                value={sellerLocation}
                onChange={(e) => setSellerLocation(e.target.value)}
                className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
                Step ($)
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
              <label htmlFor="lot-rebate" className="text-xs font-medium text-zinc-300">
                Rebate (%)
              </label>
              <input
                id="lot-rebate"
                type="number"
                min="5"
                max="30"
                value={rebatePct}
                onChange={(e) => setRebatePct(e.target.value)}
                className="tabular rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="lot-dur" className="text-xs font-medium text-zinc-300">
                Clock (s)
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

          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-zinc-300">Studio photo preset</span>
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
              {submitting ? "Launching..." : "Launch Drop"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
