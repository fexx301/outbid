import { useMemo, useState } from "react";
import { Check, Lightning, Pause, ShieldCheck, X } from "@phosphor-icons/react";
import {
  saveAutopilotPlan,
  stopAutopilot,
  type AppSnapshot,
  type AuctionLot,
  type AutopilotPlan,
  type BidderRole,
  type JoinedSession,
} from "../api";

interface AutopilotModalProps {
  lots: AuctionLot[];
  session: JoinedSession;
  role: BidderRole;
  availableBalanceDisplay: string;
  udtSymbol: string;
  existingPlan: AutopilotPlan | null;
  onSnapshot: (snap: AppSnapshot) => void;
  onClose: () => void;
}

export function AutopilotModal({
  lots,
  session,
  role,
  availableBalanceDisplay,
  udtSymbol,
  existingPlan,
  onSnapshot,
  onClose,
}: AutopilotModalProps) {
  const liveLots = useMemo(() => lots.filter((l) => l.status === "LIVE"), [lots]);
  const availNum = Math.max(1, Math.floor(Number(availableBalanceDisplay) || 25));

  const [lotInputs, setLotInputs] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const lot of liveLots) {
      const prev = existingPlan?.lotMaxBidsUsd?.[lot.id];
      if (prev && prev > 0) {
        init[lot.id] = String(prev);
      } else {
        const start = Number(lot.nextMinBidDisplay);
        const suggested = Math.min(availNum, Math.round((start + Number(lot.minIncrementDisplay) * 2) * 100) / 100);
        init[lot.id] = String(suggested);
      }
    }
    return init;
  });

  const [hardSpendCap, setHardSpendCap] = useState<string>(
    String(existingPlan?.hardSpendCapUsd ?? availNum)
  );
  const [maxWins, setMaxWins] = useState<number>(existingPlan?.maxWins ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const combinedMaxUsd = useMemo(() => {
    let sum = 0;
    for (const lot of liveLots) {
      const v = Number(lotInputs[lot.id]);
      if (Number.isFinite(v) && v > 0) sum += v;
    }
    return Math.round(sum * 100) / 100;
  }, [liveLots, lotInputs]);

  const capNum = Number(hardSpendCap) || 0;

  const applyDemoPreset = () => {
    const presetTargets = [20, 18, 22, 16];
    const next: Record<string, string> = {};
    liveLots.forEach((lot, idx) => {
      const target = presetTargets[idx] ?? Math.min(20, Number(lot.nextMinBidDisplay) + 6);
      next[lot.id] = String(Math.min(availNum, target));
    });
    setLotInputs(next);
    setHardSpendCap(String(availNum));
    setMaxWins(1);
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const lotMaxBidsUsd: Record<string, number> = {};
      for (const lot of liveLots) {
        const v = Number(lotInputs[lot.id]);
        if (Number.isFinite(v) && v > 0) {
          lotMaxBidsUsd[lot.id] = v;
        }
      }
      if (Object.keys(lotMaxBidsUsd).length === 0) {
        throw new Error("Set a max bid above $0 on at least one live lot.");
      }
      const res = await saveAutopilotPlan({
        sessionId: session.sessionId,
        bidderRole: role,
        enabled: true,
        hardSpendCapUsd: Math.max(1, Number(hardSpendCap) || availNum),
        maxWins,
        lotMaxBidsUsd,
      });
      onSnapshot(res.snapshot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePause = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await stopAutopilot({
        sessionId: session.sessionId,
        bidderRole: role,
      });
      onSnapshot(res.snapshot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Outbid Autopilot Plan"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-emerald-500/35 bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-emerald-400">
              <Lightning size={13} weight="fill" />
              Deterministic Cross-Lot Autopilot
            </div>
            <h2 className="mt-2 text-xl font-bold tracking-tight text-white">
              My Auction Plan
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Set max bids across multiple lots under one hard spend limit. Whenever you're
              outbid, Fiber unlocks your balance and Autopilot reuses it automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Autopilot modal"
            className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2 text-zinc-400 hover:text-white"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <form onSubmit={handleEnable} className="mt-5 space-y-4">
          {/* Balance & Quick Preset Header */}
          <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#0A0A0B] px-3.5 py-2.5">
            <div>
              <div className="text-[11px] text-zinc-400">Available Fiber Balance</div>
              <div className="tabular font-mono text-base font-bold text-white">
                ${availableBalanceDisplay}{" "}
                <span className="text-xs font-normal text-emerald-400">{udtSymbol}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={applyDemoPreset}
              className="btn-press rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              Load 4-Lot Reuse Preset
            </button>
          </div>

          {/* Per-Lot Max Bids */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-200">Per-Lot Max Bid (leave blank or 0 to skip)</span>
              <span className="font-mono text-[11px] text-zinc-500">{liveLots.length} live lots</span>
            </div>
            {liveLots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 py-5 text-center text-xs text-zinc-500">
                All lots in this show have settled. Reset or add a new lot to run Autopilot.
              </div>
            ) : (
              <div className="space-y-2">
                {liveLots.map((lot) => (
                  <div
                    key={lot.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0B] px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <img
                        src={lot.imageUrl}
                        alt={lot.title}
                        className="h-9 w-9 shrink-0 rounded-md border border-white/10 object-cover"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">
                          {lot.title}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-400">
                          Next min ${lot.nextMinBidDisplay} · Step +${lot.minIncrementDisplay}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono text-xs text-zinc-500">$</span>
                      <input
                        type="number"
                        min="0"
                        max="500"
                        step="1"
                        value={lotInputs[lot.id] ?? ""}
                        onChange={(e) =>
                          setLotInputs((prev) => ({ ...prev, [lot.id]: e.target.value }))
                        }
                        placeholder="Skip"
                        className="w-20 rounded-lg border border-white/[0.12] bg-[#121215] px-2.5 py-1.5 text-right font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hard Spend Limit + Max Wins */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-zinc-300">
                Hard Spending Limit ($)
              </label>
              <input
                type="number"
                required
                min="1"
                max="1000"
                step="1"
                value={hardSpendCap}
                onChange={(e) => setHardSpendCap(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 font-mono text-sm font-semibold text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-300">
                Stop Bidding After
              </label>
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                {[1, 2, 4].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setMaxWins(w)}
                    className={`rounded-lg border py-2 font-mono text-xs font-semibold ${
                      maxWins === w
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                        : "border-white/[0.1] bg-[#0A0A0B] text-zinc-400 hover:text-white"
                    }`}
                  >
                    {w === 4 ? "Any" : `${w} win${w > 1 ? "s" : ""}`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Purchasing Power Reuse Summary */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300">Combined Lot Maximums</span>
              <span className="tabular font-mono font-bold text-white">
                ${combinedMaxUsd.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300">Hard Spending Limit</span>
              <span className="tabular font-mono font-bold text-emerald-400">
                ${capNum.toFixed(2)}
                {capNum > 0 && combinedMaxUsd > capNum && (
                  <span className="ml-1.5 text-[10px] text-emerald-300">
                    ({(combinedMaxUsd / capNum).toFixed(1)}× purchasing power)
                  </span>
                )}
              </span>
            </div>
            <div className="space-y-1 border-t border-white/[0.08] pt-2 text-[11px] text-zinc-300">
              <div className="flex items-center gap-1.5">
                <Check size={12} weight="bold" className="text-emerald-400" />
                Never exceeds your ${capNum.toFixed(2)} hard spending cap
              </div>
              <div className="flex items-center gap-1.5">
                <Check size={12} weight="bold" className="text-emerald-400" />
                Instantly reuses Fiber funds unlocked by outbids across consecutive lots
              </div>
              <div className="flex items-center gap-1.5">
                <ShieldCheck size={12} weight="bold" className="text-emerald-400" />
                100% deterministic engine rules (no LLM) — pause anytime
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/35 bg-red-950/35 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2">
            {existingPlan?.enabled && (
              <button
                type="button"
                disabled={busy}
                onClick={handlePause}
                className="btn-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#0A0A0B] px-4 py-3 text-xs font-semibold text-zinc-200 hover:border-red-400/50 hover:text-white"
              >
                <Pause size={14} weight="bold" />
                Pause
              </button>
            )}
            <button
              type="submit"
              disabled={busy || liveLots.length === 0}
              className="btn-press inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-[#0A0A0B] hover:bg-emerald-400 disabled:opacity-50"
            >
              <Lightning size={16} weight="fill" />
              {busy
                ? "Arming Autopilot..."
                : existingPlan?.enabled
                  ? "Update Autopilot Plan"
                  : "Enable Outbid Autopilot"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
