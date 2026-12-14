import { useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  Check,
  CheckCircle,
  Copy,
  DownloadSimple,
  Gavel,
  MonitorPlay,
  Package,
  Play,
  Plus,
  QrCode,
  Truck,
} from "@phosphor-icons/react";
import {
  dispatchFulfillment,
  redeemFulfillment,
  resetShow,
  setActiveRoomLot,
  setAutoAdvance,
  strikeHammerNow,
  updateLotIncentives,
  type AppSnapshot,
  type IncentiveMode,
} from "../api";

interface SellerStudioViewProps {
  snapshot: AppSnapshot;
  onSnapshot: (snap: AppSnapshot) => void;
  onOpenCreate: () => void;
  onOpenShare: () => void;
  onLaunchOverlay: () => void;
  onInspectLot: (lotId: string) => void;
}

export function SellerStudioView({
  snapshot,
  onSnapshot,
  onOpenCreate,
  onOpenShare,
  onLaunchOverlay,
  onInspectLot,
}: SellerStudioViewProps) {
  const { showMetrics, lots, room, network } = snapshot;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedObs, setCopiedObs] = useState(false);
  const [shippingNotes, setShippingNotes] = useState<Record<string, string>>({});
  const [redeemInputs, setRedeemInputs] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeLot = lots.find((l) => l.id === room.activeLotId) ?? lots[0];
  const obsUrl = `${window.location.origin}/?lot=${encodeURIComponent(activeLot?.id ?? "")}&view=overlay`;
  const settledLots = lots.filter((l) => l.status === "SETTLED");

  const handleCopyObs = async () => {
    await navigator.clipboard.writeText(obsUrl);
    setCopiedObs(true);
    setTimeout(() => setCopiedObs(false), 1800);
  };

  const handleSetActive = async (lotId: string) => {
    setBusyId(`stage:${lotId}`);
    setError(null);
    try {
      const res = await setActiveRoomLot(lotId);
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleIncentiveQuickSet = async (lotId: string, mode: IncentiveMode) => {
    setBusyId(`inc:${lotId}`);
    setError(null);
    try {
      const cap = mode === "classic" ? null : mode === "boost" ? 3 : 5;
      const res = await updateLotIncentives(lotId, {
        incentiveMode: mode,
        maxRebateBudgetUsd: cap,
      });
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSettle = async (lotId: string) => {
    setBusyId(`settle:${lotId}`);
    setError(null);
    try {
      const res = await strikeHammerNow(lotId);
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDispatch = async (lotId: string) => {
    setBusyId(`dispatch:${lotId}`);
    setError(null);
    try {
      const res = await dispatchFulfillment(lotId, shippingNotes[lotId]);
      onSnapshot(res.snapshot);
      setFeedback("Order marked shipped / ready for pickup.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRedeem = async (lotId: string) => {
    const code = redeemInputs[lotId]?.trim();
    if (!code) return;
    setBusyId(`redeem:${lotId}`);
    setError(null);
    try {
      const res = await redeemFulfillment(lotId, code);
      onSnapshot(res.snapshot);
      setRedeemInputs((prev) => ({ ...prev, [lotId]: "" }));
      setFeedback("Redemption code verified — order marked COMPLETED.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleResetShow = async () => {
    setBusyId("reset-show");
    setError(null);
    try {
      const res = await resetShow(true);
      onSnapshot(res.snapshot);
      setFeedback("All lots reset and all 3 testnet bidder channels rebalanced to $25.00.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Studio Header */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#121215] p-5 sm:flex-row sm:items-center">
        <div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
            Seller Studio · {room.hostHandle} · Room {room.code} · {network.sellerKeyFingerprint}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
            {room.title}
          </h1>
          <p className="mt-0.5 text-sm text-zinc-400">
            Every metric below is derived live from settled Fiber Hold Invoices and recorded bids.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/evidence/export?download=1"
            className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-emerald-500/40 hover:text-white"
          >
            <DownloadSimple size={14} weight="bold" className="text-emerald-400" />
            Export Evidence (.json)
          </a>
          <button
            type="button"
            onClick={onOpenShare}
            className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3.5 py-2 text-xs font-medium text-white hover:border-emerald-500/40"
          >
            <QrCode size={14} weight="bold" className="text-emerald-400" />
            Share Room QR
          </button>
          <button
            type="button"
            onClick={onOpenCreate}
            className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
          >
            <Plus size={14} weight="bold" />
            Add Item to Show
          </button>
        </div>
      </div>

      {/* Real Event-Derived Show Performance Dashboard (Zero Hardcoded Values) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4">
          <div className="text-xs text-zinc-400">Seller Net Proceeds</div>
          <div className="tabular mt-1 font-mono text-2xl font-bold text-emerald-400">
            ${showMetrics.sellerNetProceedsDisplay}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
            Gross ${showMetrics.grossSalesDisplay} · {showMetrics.rebatesPaidCount} rebates paid (${showMetrics.rebatesDistributedDisplay})
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4">
          <div className="text-xs text-zinc-400">Settlement Rate</div>
          <div className="tabular mt-1 font-mono text-2xl font-bold text-white">
            {showMetrics.settlementRatePct !== null
              ? `${showMetrics.settlementRatePct}%`
              : "—"}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
            {showMetrics.settlementSucceeded}/{showMetrics.settlementAttempts} settled · {showMetrics.unpaidWinningBids} failed
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4">
          <div className="text-xs text-zinc-400">Human Bidders (Multi-Lot)</div>
          <div className="tabular mt-1 font-mono text-2xl font-bold text-white">
            {showMetrics.uniqueBidders}
            <span className="ml-1.5 text-sm font-medium text-emerald-400">
              ({showMetrics.repeatBidders} across 2+ lots)
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
            {showMetrics.returningParticipationPct !== null
              ? `${showMetrics.returningParticipationPct}% return · `
              : ""}
            {showMetrics.manualBidsCount} manual · {showMetrics.autopilotBidsCount} auto · {showMetrics.botBidsCount} rival
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4">
          <div className="text-xs text-zinc-400">Orders Completed</div>
          <div className="tabular mt-1 font-mono text-2xl font-bold text-white">
            {showMetrics.ordersCompleted} / {showMetrics.ordersPaid}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
            {showMetrics.ordersDispatched} shipped or unlocked · {showMetrics.lotsSold}/{showMetrics.lotsListed} lots sold
          </div>
        </div>
      </div>

      {/* Fiber Liquidity Reuse Banner (derived from actual captured starting balance) */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-950/12 px-4 py-3 sm:flex-row sm:items-center">
        <div className="text-xs text-zinc-300">
          <span className="font-semibold text-white">Fiber Liquidity Reuse:</span>{" "}
          {showMetrics.liquidityReuseMultiplier !== null &&
          showMetrics.peakBidderLabel &&
          showMetrics.startingSeatBalanceDisplay ? (
            <>
              <span className="font-mono font-bold text-emerald-400">
                ${showMetrics.startingSeatBalanceDisplay}
              </span>{" "}
              captured starting balance drove{" "}
              <span className="font-mono font-bold text-white">
                ${showMetrics.peakBidderVolumeDisplay}
              </span>{" "}
              in cumulative testnet bids by{" "}
              <span className="text-white">{showMetrics.peakBidderLabel}</span> (
              <span className="font-mono font-bold text-emerald-400">
                {showMetrics.liquidityReuseMultiplier}×
              </span>{" "}
              reuse, no stacked holds).
            </>
          ) : (
            "Run multi-lot bidding to measure live purchasing-power reuse across consecutive lots from each seat's captured starting balance."
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-zinc-400">
          <span>Show Volume: ${showMetrics.totalFundedVolumeDisplay}</span>
          <span>·</span>
          <span>
            Avg Unlock: {showMetrics.averageUnlockMs !== null ? `${showMetrics.averageUnlockMs}ms` : "—"}
          </span>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-2.5 text-xs text-emerald-300">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-500/35 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT 7 COLS: Show Queue + Seller Incentive Controls */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">
              Show Queue &amp; Seller Incentive Controls
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void setAutoAdvance(!room.autoAdvanceEnabled)}
                className={`btn-press rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  room.autoAdvanceEnabled
                    ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-300"
                    : "border-white/[0.1] bg-[#121215] text-zinc-400"
                }`}
              >
                Auto-Advance Queue: {room.autoAdvanceEnabled ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleResetShow}
                className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121215] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-50"
              >
                <ArrowCounterClockwise size={13} weight="bold" />
                {busyId === "reset-show" ? "Resetting..." : "Reset Show"}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {lots.map((lot, idx) => {
              const isOnStage = lot.id === room.activeLotId;
              const hasBids = lot.bids.some((b) => b.status !== "REFUSED");
              return (
                <div
                  key={lot.id}
                  className={`rounded-xl border p-4 ${
                    isOnStage
                      ? "border-emerald-500/45 bg-emerald-950/12"
                      : "border-white/[0.08] bg-[#121215]"
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={lot.imageUrl}
                        alt={lot.title}
                        className="h-14 w-14 shrink-0 rounded-lg border border-white/10 object-cover"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] text-zinc-500">
                            LOT {idx + 1}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                              lot.status === "SETTLED"
                                ? "bg-zinc-800 text-zinc-300"
                                : isOnStage
                                  ? "bg-emerald-500 text-[#0A0A0B]"
                                  : "bg-white/10 text-zinc-200"
                            }`}
                          >
                            {lot.status === "SETTLED"
                              ? "SOLD"
                              : isOnStage
                                ? "ON STAGE"
                                : "QUEUED"}
                          </span>
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-300">
                            {lot.fulfillmentType === "digital" ? "Digital" : "Physical"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-white">
                          {lot.title}
                        </div>
                        <div className="font-mono text-xs text-zinc-400">
                          {hasBids
                            ? `Current $${lot.currentPriceDisplay}`
                            : `Start $${lot.startPriceDisplay}`}{" "}
                          · Step +${lot.minIncrementDisplay} ·{" "}
                          <span className="text-emerald-400">
                            {lot.rebateBps === 0
                              ? "Classic 0%"
                              : `${lot.rebateBps / 100}% rebate${lot.maxRebateBudgetDisplay ? ` ($${lot.maxRebateBudgetDisplay} cap)` : ""}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!isOnStage && lot.status === "LIVE" && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => handleSetActive(lot.id)}
                          className="btn-press inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <Play size={12} weight="fill" />
                          Put On Stage
                        </button>
                      )}
                      {lot.status === "LIVE" && hasBids && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => handleSettle(lot.id)}
                          className="btn-press inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
                        >
                          <Gavel size={12} weight="bold" />
                          Strike Hammer
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onInspectLot(lot.id)}
                        className="btn-press rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white"
                      >
                        Open
                      </button>
                    </div>
                  </div>

                  {/* Quick Incentive Switcher for unstarted lots */}
                  {lot.status === "LIVE" && !hasBids && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                      <span className="text-[11px] text-zinc-400">
                        Seller incentive tier (editable until 1st bid):
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            ["classic", "Classic 0%"],
                            ["boost", "Boost 5%"],
                            ["supercharge", "Supercharge 15%"],
                          ] as const
                        ).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => handleIncentiveQuickSet(lot.id, mode)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                              lot.incentiveMode === mode
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                                : "border-white/[0.08] bg-[#0A0A0B] text-zinc-400 hover:text-white"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT 5 COLS: Paid Orders & Fulfillment + OBS Broadcast Source */}
        <div className="space-y-4 lg:col-span-5">
          {/* Paid Orders & Fulfillment Queue */}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                <Package size={16} weight="bold" className="text-emerald-400" />
                Paid Orders &amp; Fulfillment ({settledLots.length})
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {showMetrics.settlementAttempts === 0
                  ? "No settlements yet"
                  : `${showMetrics.unpaidWinningBids} unpaid (${showMetrics.settlementRatePct ?? 0}% settled)`}
              </span>
            </div>

            {settledLots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/[0.08] py-6 text-center text-xs text-zinc-500">
                Settled auctions appear here immediately with winner shipping details and one-time pickup verification.
              </div>
            ) : (
              <div className="space-y-3">
                {settledLots.map((lot) => {
                  const pass = lot.claimPass;
                  const f = lot.fulfillment;
                  if (!pass || !f) return null;
                  return (
                    <div
                      key={lot.id}
                      className="rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">
                            {lot.title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">
                            Winner:{" "}
                            <span className="font-medium text-white">{pass.winnerLabel}</span>{" "}
                            · Net{" "}
                            <span className="font-mono text-emerald-400">
                              ${pass.sellerNetProceedsDisplay} {network.udtSymbol}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-300">
                          {f.status.replace(/_/g, " ")}
                        </span>
                      </div>

                      {f.recipientName && (
                        <div className="rounded-md border border-white/[0.06] bg-[#121215] px-2.5 py-2 text-[11px] text-zinc-300">
                          <div className="font-semibold text-white">
                            {f.recipientName} ({f.deliveryMethod})
                          </div>
                          <div className="mt-0.5 text-zinc-400">{f.contactOrAddress}</div>
                        </div>
                      )}

                      {f.status !== "COMPLETED" && (
                        <div className="space-y-2 pt-1">
                          {f.type === "physical" && (
                            <div className="flex gap-1.5">
                              <input
                                value={shippingNotes[lot.id] ?? ""}
                                onChange={(e) =>
                                  setShippingNotes((prev) => ({
                                    ...prev,
                                    [lot.id]: e.target.value,
                                  }))
                                }
                                placeholder="Tracking # or pickup desk note..."
                                className="flex-1 rounded-lg border border-white/[0.1] bg-[#121215] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleDispatch(lot.id)}
                                className="btn-press inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#0A0A0B]"
                              >
                                <Truck size={13} weight="bold" />
                                Mark Sent
                              </button>
                            </div>
                          )}

                          <div className="flex gap-1.5">
                            <input
                              value={redeemInputs[lot.id] ?? ""}
                              onChange={(e) =>
                                setRedeemInputs((prev) => ({
                                  ...prev,
                                  [lot.id]: e.target.value,
                                }))
                              }
                              placeholder={`Verify pickup code (e.g. ${f.redemptionCode})`}
                              className="flex-1 rounded-lg border border-white/[0.1] bg-[#121215] px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => handleRedeem(lot.id)}
                              className="btn-press shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300"
                            >
                              Verify QR
                            </button>
                          </div>
                        </div>
                      )}

                      {f.status === "COMPLETED" && (
                        <div className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                          <CheckCircle size={13} weight="fill" />
                          Fulfilled &amp; confirmed
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* OBS / TikTok LIVE Studio Broadcast Overlay Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <MonitorPlay size={16} weight="bold" className="text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                OBS / TikTok LIVE Studio Overlay
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              Drop this URL into OBS Browser Source while streaming on IG Live, TikTok, YouTube, or Discord — syncs live across every lot in your show.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyObs}
                className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-xs font-medium text-white hover:border-emerald-500/40"
              >
                {copiedObs ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                {copiedObs ? "Copied OBS URL" : "Copy OBS URL"}
              </button>
              <button
                type="button"
                onClick={onLaunchOverlay}
                className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
              >
                <ArrowSquareOut size={14} weight="bold" />
                Open Clean Overlay
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
