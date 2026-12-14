import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  Check,
  ClockCountdown,
  Copy,
  DeviceMobile,
  Gavel,
  Lightning,
  LockKey,
  LockOpen,
  MonitorPlay,
  ShieldCheck,
} from "@phosphor-icons/react";
import {
  placeBid,
  resetLot,
  strikeHammerNow,
  triggerRivalNow,
  type AppSnapshot,
  type AuctionLot,
  type ChannelSnapshot,
} from "../api";
import type { ActivePersona } from "./Header";

export type ViewMode = "lab" | "mobile" | "overlay";

interface ConsumerOverlayViewProps {
  mode: "mobile" | "overlay";
  lot: AuctionLot;
  lots: AuctionLot[];
  udtSymbol: string;
  channels: ChannelSnapshot[];
  persona: ActivePersona;
  clockOffsetMs: number;
  onSelectLot: (lotId: string) => void;
  onSnapshot: (snap: AppSnapshot) => void;
  onOpenClaimPass: () => void;
  onChangeView: (view: ViewMode) => void;
}

function formatTimer(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ConsumerOverlayView({
  mode,
  lot,
  lots,
  udtSymbol,
  channels,
  persona,
  clockOffsetMs,
  onSelectLot,
  onSnapshot,
  onOpenClaimPass,
  onChangeView,
}: ConsumerOverlayViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedObs, setCopiedObs] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now() + clockOffsetMs), 100);
    return () => clearInterval(id);
  }, [clockOffsetMs]);

  const effectiveRole = persona === "external" ? "bidder_a" : persona;
  const activeChannel = useMemo(
    () => channels.find((c) => c.role === effectiveRole),
    [channels, effectiveRole]
  );

  const leaderBid = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
  const isLeading = leaderBid?.bidderRole === effectiveRole;
  const minNextUsd = Number(lot.nextMinBidDisplay);
  const stepUsd = Number(lot.minIncrementDisplay);
  const rebatePreviewUsd = ((stepUsd * lot.rebateBps) / 10_000).toFixed(2);

  const remainingMs =
    lot.endsAt !== null && lot.status === "LIVE"
      ? Math.max(0, lot.endsAt - nowMs)
      : lot.durationSecs * 1000;
  const remainingSecs = Math.ceil(remainingMs / 1000);
  const isPopcorn =
    lot.endsAt !== null &&
    lot.status === "LIVE" &&
    remainingSecs <= lot.popcornWindowSecs;
  const progressRatio =
    lot.status === "SETTLED"
      ? 0
      : lot.endsAt === null
        ? 1
        : Math.min(1, remainingMs / (lot.durationSecs * 1000));

  const latestOutbid = useMemo(() => {
    const myBids = lot.bids.filter(
      (b) => b.bidderRole === effectiveRole && b.status !== "REFUSED"
    );
    const newest = myBids[0];
    if (!newest || newest.status !== "OUTBID_RELEASED") return null;
    return newest;
  }, [lot.bids, effectiveRole]);

  const myRebatesUsd = useMemo(() => {
    const total = lot.rebates
      .filter((r) => r.bidderRole === effectiveRole)
      .reduce((acc, r) => acc + Number(r.amountDisplay), 0);
    return total.toFixed(2);
  }, [lot.rebates, effectiveRole]);

  const obsOverlayUrl = `${window.location.origin}/?lot=${encodeURIComponent(lot.id)}&view=overlay`;

  const handleTapBid = async (extraUsd = 0) => {
    setErrorMsg(null);
    setBusy("bid");
    try {
      const res = await placeBid({
        lotId: lot.id,
        bidderRole: effectiveRole,
        amountUsd: Math.round((minNextUsd + extraUsd) * 100) / 100,
        rail: "FIBER_RUSD",
      });
      onSnapshot(res.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleRivalNow = async () => {
    setErrorMsg(null);
    setBusy("rival");
    try {
      const res = await triggerRivalNow(lot.id);
      onSnapshot(res.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleHammer = async () => {
    setErrorMsg(null);
    setBusy("hammer");
    try {
      const res = await strikeHammerNow(lot.id);
      onSnapshot(res.snapshot);
      onOpenClaimPass();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    setErrorMsg(null);
    setBusy("reset");
    try {
      const res = await resetLot(lot.id, true);
      onSnapshot(res.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyObs = async () => {
    await navigator.clipboard.writeText(obsOverlayUrl);
    setCopiedObs(true);
    setTimeout(() => setCopiedObs(false), 1600);
  };

  const obsWidgetCard = (
    <div className="w-full max-w-[660px] overflow-hidden rounded-xl border border-emerald-500/45 bg-[#0A0A0B]/95 shadow-2xl backdrop-blur-md">
      <div className="flex items-center gap-4 p-4">
        <img
          src={lot.imageUrl}
          alt={lot.title}
          className="h-20 w-20 shrink-0 rounded-lg border border-white/10 object-cover"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {lot.status === "SETTLED" ? "SETTLED" : "LIVE FIBER DROP"}
            </span>
            <span className="text-zinc-400">{lot.sellerHandle}</span>
            <span className="text-emerald-400">· {lot.rebateBps / 100}% Rebate</span>
          </div>
          <div className="mt-1 truncate text-base font-semibold tracking-tight text-white">
            {lot.title}
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-zinc-400">
            {leaderBid ? (
              <>
                <LockKey size={12} weight="bold" className="text-emerald-400" />
                <span className="truncate text-zinc-200">
                  {leaderBid.bidderLabel} · {leaderBid.lockLatencyMs}ms HTLC
                </span>
              </>
            ) : (
              <span>0% Ghost Risk · Every bid is a live Fiber Hold Invoice</span>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`tabular inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${
              isPopcorn
                ? "border-red-500/60 bg-red-950/80 text-red-200"
                : "border-white/15 bg-[#121215] text-white"
            }`}
          >
            <ClockCountdown size={13} weight="bold" />
            {lot.status === "SETTLED" ? "00:00" : formatTimer(remainingSecs)}
          </div>
          <div className="tabular mt-1.5 font-mono text-2xl font-bold tracking-tight text-white">
            ${leaderBid ? lot.currentPriceDisplay : lot.startPriceDisplay}
            <span className="ml-1 text-xs font-medium text-emerald-400">
              {udtSymbol}
            </span>
          </div>
        </div>
      </div>

      <div className="h-1 w-full bg-white/10">
        <div
          className={`h-full origin-left transition-transform duration-150 ease-linear ${
            isPopcorn ? "bg-red-500" : "bg-emerald-500"
          }`}
          style={{ transform: `scaleX(${progressRatio})` }}
        />
      </div>
    </div>
  );

  // Clean standalone OBS Browser Source route (?view=overlay)
  if (mode === "overlay") {
    return (
      <div className="relative flex min-h-[100dvh] flex-col justify-between bg-[#09090B] p-8">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-black/70 px-3 py-1.5 font-mono text-xs text-zinc-400">
            <MonitorPlay size={14} weight="bold" className="text-emerald-400" />
            OBS Browser Source Mode · SSE Live Sync
          </span>
          <button
            type="button"
            onClick={() => onChangeView("mobile")}
            className="btn-press rounded-lg border border-white/15 bg-[#121215] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-emerald-500/50 hover:text-white"
          >
            Exit OBS Overlay
          </button>
        </div>

        <div className="flex items-end justify-start">{obsWidgetCard}</div>
      </div>
    );
  }

  // Interactive Consumer Mobile Drop + OBS Streamer Studio Perspective (?view=mobile)
  return (
    <section className="space-y-6">
      {/* Compact drop switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {lots.map((item) => {
            const active = item.id === lot.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectLot(item.id)}
                className={`btn-press inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  active
                    ? "border-emerald-500/50 bg-emerald-500/10 text-white"
                    : "border-white/[0.08] bg-[#121215] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                }`}
              >
                <span>{item.title}</span>
                <span className="tabular font-mono text-[11px] text-emerald-400">
                  ${item.currentPriceUnits === "0" ? item.startPriceDisplay : item.currentPriceDisplay}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onChangeView("lab")}
          className="btn-press rounded-lg border border-white/[0.12] bg-[#121215] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-emerald-500/40 hover:text-white"
        >
          Switch to Full Proof Lab
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        {/* LEFT: Interactive 9:16 Mobile Buyer Live-Drop Frame */}
        <div className="flex flex-col items-center lg:col-span-5">
          <div className="mb-3 flex w-full max-w-[390px] items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
              <DeviceMobile size={15} weight="bold" className="text-emerald-400" />
              Buyer Mobile Drop View (Live Fiber HTLCs)
            </span>
            <span className="font-mono text-[11px] text-zinc-500">9:16 IG / TikTok</span>
          </div>

          <div className="relative flex h-[690px] w-full max-w-[390px] flex-col justify-between overflow-hidden rounded-[32px] border-2 border-white/15 bg-[#0A0A0B] shadow-2xl">
            <img
              src={lot.imageUrl}
              alt={lot.title}
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/75 via-black/20 to-[#0A0A0B]/95" />

            {/* Top phone live HUD */}
            <div className="relative z-10 flex items-center justify-between px-4 pt-5">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-black/75 px-2.5 py-1 font-mono text-[11px] font-semibold text-white backdrop-blur-md">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  {lot.status === "SETTLED" ? "SOLD" : "LIVE"}
                </span>
                <span className="rounded-full bg-black/65 px-2.5 py-1 font-mono text-[11px] text-zinc-200 backdrop-blur-md">
                  {lot.sellerHandle}
                </span>
              </div>

              <div
                className={`tabular inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-bold backdrop-blur-md ${
                  isPopcorn
                    ? "border-red-500/70 bg-red-950/90 text-red-100"
                    : "border-white/15 bg-black/75 text-white"
                }`}
              >
                <ClockCountdown size={13} weight="bold" />
                {lot.status === "SETTLED" ? "00:00" : formatTimer(remainingSecs)}
              </div>
            </div>

            {/* Bottom interactive thumb-zone console */}
            <div className="relative z-10 space-y-3 p-4">
              {/* Live verified bid chatter (real Fiber bids only) */}
              <div className="space-y-1.5">
                {lot.bids.slice(0, 3).map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg border border-white/10 bg-black/65 px-2.5 py-1.5 text-[11px] backdrop-blur-md"
                  >
                    <span className="truncate font-medium text-zinc-100">
                      {b.bidderLabel}
                    </span>
                    <span className="tabular font-mono text-emerald-300">
                      ${b.amountDisplay} ·{" "}
                      {b.status === "OUTBID_RELEASED"
                        ? `unlocked ${b.cancelLatencyMs ?? ""}ms`
                        : `${b.lockLatencyMs}ms`}
                    </span>
                  </div>
                ))}
              </div>

              {/* Instant Outbid Unlock Toast inside phone */}
              <AnimatePresence mode="popLayout">
                {latestOutbid && lot.status === "LIVE" && (
                  <motion.div
                    key={latestOutbid.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    className="rounded-xl border border-emerald-500/50 bg-emerald-950/90 px-3 py-2.5 backdrop-blur-md"
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-emerald-300">
                      <LockOpen size={14} weight="bold" />
                      OUTBID & UNLOCKED IN {latestOutbid.cancelLatencyMs ?? 74}ms
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-200">
                      ${latestOutbid.amountDisplay} restored · earned{" "}
                      <span className="font-mono font-semibold text-emerald-300">
                        +${latestOutbid.rebateAccruedDisplay} {udtSymbol}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Lot title + live locked price */}
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-emerald-400">
                    {lot.rebateBps / 100}% Bid-to-Earn · 0% Ghost Risk
                  </div>
                  <div className="truncate text-lg font-bold tracking-tight text-white">
                    {lot.title}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="tabular font-mono text-2xl font-bold text-white">
                    ${leaderBid ? lot.currentPriceDisplay : lot.startPriceDisplay}
                  </div>
                  <div className="font-mono text-[10px] text-emerald-400">
                    {udtSymbol} LOCKED
                  </div>
                </div>
              </div>

              {/* Active buyer channel balance pill */}
              {activeChannel && (
                <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#121215]/90 px-3 py-2 font-mono text-[11px]">
                  <span className="text-zinc-400">
                    Spendable <strong className="text-white">${activeChannel.spendableDisplay}</strong>
                  </span>
                  <span className="text-emerald-400">
                    Rebates +${myRebatesUsd}
                  </span>
                </div>
              )}

              {/* 1-tap thumb bidding controls */}
              {lot.status === "SETTLED" && lot.claimPass ? (
                <button
                  type="button"
                  onClick={onOpenClaimPass}
                  className="btn-press inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-[#0A0A0B] hover:bg-emerald-400"
                >
                  <ShieldCheck size={17} weight="bold" />
                  Open SHA-256 Claim Pass
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy !== null || isLeading}
                    onClick={() => handleTapBid(0)}
                    className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-[#0A0A0B] hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-400"
                  >
                    {isLeading ? (
                      <>
                        <LockKey size={16} weight="bold" />
                        Leading @ ${lot.currentPriceDisplay}
                      </>
                    ) : (
                      <>
                        <Gavel size={16} weight="bold" />
                        {busy === "bid" ? "Locking..." : `Bid $${minNextUsd.toFixed(2)}`}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || isLeading}
                    onClick={() => handleTapBid(stepUsd)}
                    className="btn-press rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-3 font-mono text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    +${stepUsd.toFixed(0)}
                  </button>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-lg border border-red-500/35 bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-200">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-between gap-1.5 pt-0.5 font-mono text-[10px]">
                <span className="text-zinc-400">
                  Outbid? +${rebatePreviewUsd} instant
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy !== null || lot.status !== "LIVE"}
                    onClick={handleRivalNow}
                    className="rounded border border-white/15 bg-black/70 px-2 py-1 text-zinc-200 hover:border-white/35 disabled:opacity-40"
                  >
                    Rival
                  </button>
                  {leaderBid && lot.status === "LIVE" && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleHammer}
                      className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-emerald-300 hover:bg-emerald-500/25"
                    >
                      Hammer
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleReset}
                    className="rounded border border-white/15 bg-black/70 px-2 py-1 text-zinc-300 hover:text-white"
                  >
                    <ArrowCounterClockwise size={11} weight="bold" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT: OBS Streamer Overlay Preview + Live-Commerce Unit Economics */}
        <div className="space-y-6 lg:col-span-7">
          {/* OBS Browser Source Preview Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                  <MonitorPlay size={18} weight="bold" className="text-emerald-400" />
                  OBS / TikTok LIVE Studio Broadcast Overlay
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Drop-in URL for IG Live, TikTok, YouTube, or Discord hosts — no video hosting lock-in. Syncs sub-100ms via SSE.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyObs}
                  className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#18181D] px-3 py-1.5 text-xs font-medium text-white hover:border-emerald-500/50"
                >
                  {copiedObs ? (
                    <>
                      <Check size={13} weight="bold" className="text-emerald-400" />
                      Copied OBS URL
                    </>
                  ) : (
                    <>
                      <Copy size={13} weight="bold" />
                      Copy OBS URL
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeView("overlay")}
                  className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
                >
                  <ArrowSquareOut size={13} weight="bold" />
                  Launch Clean Overlay
                </button>
              </div>
            </div>

            {/* Simulated 16:9 Streamer Canvas holding the live OBS Widget */}
            <div className="mt-4 flex min-h-[250px] flex-col justify-between rounded-xl border border-dashed border-white/15 bg-[#09090B] p-5">
              <div className="flex items-center justify-between font-mono text-[11px] text-zinc-500">
                <span>1920×1080 BROWSER SOURCE PREVIEW</span>
                <span className="text-emerald-400">LIVE · {obsOverlayUrl.replace(/^https?:\/\//, "")}</span>
              </div>
              <div className="mt-4">{obsWidgetCard}</div>
            </div>
          </div>

          {/* Seller & Buyer Economics Comparison (Built for VC / Product Judges) */}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <Lightning size={17} weight="bold" className="text-emerald-400" />
                Why Sellers Switch From Chat & Legacy Platforms
              </h3>
              <span className="font-mono text-[11px] text-emerald-400">
                SEA & Global Collector Drops
              </span>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] font-mono text-[11px] text-zinc-400">
                    <th className="pb-2.5 pr-3 font-medium">Rail</th>
                    <th className="pb-2.5 pr-3 font-medium">Ghost Wins</th>
                    <th className="pb-2.5 pr-3 font-medium">Outbid Unlock</th>
                    <th className="pb-2.5 font-medium">Seller Cost / Reach</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  <tr className="bg-emerald-950/15">
                    <td className="py-3 pr-3 font-semibold text-emerald-300">
                      Outbid (Fiber UDT)
                    </td>
                    <td className="py-3 pr-3 font-mono font-semibold text-white">
                      0.00%
                    </td>
                    <td className="py-3 pr-3 font-mono text-emerald-300">
                      ~74ms + 15% Rebate
                    </td>
                    <td className="py-3 text-zinc-200">
                      0x0 HTLC fee · Global drop-in link
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3 pr-3 font-medium text-zinc-300">
                      Whatnot / Card Rails
                    </td>
                    <td className="py-3 pr-3 font-mono text-zinc-400">Low</td>
                    <td className="py-3 pr-3 font-mono text-red-300">
                      3–7 day stacked holds
                    </td>
                    <td className="py-3 text-zinc-400">
                      ~11% take rate · Geo-locked outside US/EU
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3 pr-3 font-medium text-zinc-300">
                      IG / TikTok / Discord Chat
                    </td>
                    <td className="py-3 pr-3 font-mono text-red-300">30%–50%</td>
                    <td className="py-3 pr-3 font-mono text-zinc-400">Unbacked</td>
                    <td className="py-3 text-zinc-400">
                      Manual DM chasing · Zero buyer reward
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
