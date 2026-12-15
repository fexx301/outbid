import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight,
  Check,
  CheckCircle,
  ClockCountdown,
  Copy,
  DownloadSimple,
  Gavel,
  Gift,
  Lightning,
  LockOpen,
  Package,
  Pause,
  QrCode,
  Robot,
  ShareNetwork,
  ShieldCheck,
  Sparkle,
  Users,
} from "@phosphor-icons/react";
import {
  confirmFulfillment,
  placeBid,
  sendRoomReaction,
  setActiveRoomLot,
  withViewerQuery,
  setAutoAdvance,
  stopAutopilot,
  strikeHammerNow,
  submitFulfillment,
  toggleRivalBot,
  type AppSnapshot,
  type AuctionLot,
  type JoinedSession,
} from "../api";
import { BuyerSpendingSummary } from "./BuyerSpendingSummary";

interface LiveRoomViewProps {
  snapshot: AppSnapshot;
  lot: AuctionLot;
  session: JoinedSession | null;
  clockOffsetMs: number;
  onSnapshot: (snap: AppSnapshot) => void;
  onSelectLot: (lotId: string) => void;
  onOpenJoin: () => void;
  onOpenShare: () => void;
  onOpenClaimPass: () => void;
  onOpenInspector: () => void;
  onOpenAutopilot: () => void;
}

const REACTIONS = ["🔥", "⚡", "👀", "🎉", "💎"];

function formatClock(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function downloadShareResultPng(opts: {
  headline: string;
  lotTitle: string;
  metricLabel: string;
  metricValue: string;
  subline: string;
  roomUrl: string;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 600;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#0A0A0B";
  ctx.fillRect(0, 0, 1080, 600);

  ctx.fillStyle = "#101513";
  ctx.strokeStyle = "#10B981";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(36, 36, 1008, 528, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#34D399";
  ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(opts.headline, 80, 114);

  ctx.fillStyle = "#FAFAFA";
  ctx.font = "800 46px system-ui, -apple-system, sans-serif";
  ctx.fillText(opts.lotTitle.slice(0, 34), 80, 184);

  ctx.fillStyle = "#A1A1AA";
  ctx.font = "500 24px system-ui, -apple-system, sans-serif";
  ctx.fillText(opts.subline, 80, 230);

  ctx.fillStyle = "#0A0A0B";
  ctx.strokeStyle = "#27272A";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(80, 274, 920, 148, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#A1A1AA";
  ctx.font = "600 20px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(opts.metricLabel, 116, 326);

  ctx.fillStyle = "#34D399";
  ctx.font = "800 56px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(opts.metricValue, 116, 392);

  ctx.fillStyle = "#FAFAFA";
  ctx.font = "700 26px system-ui, -apple-system, sans-serif";
  ctx.fillText("Outbid Live", 80, 504);

  ctx.fillStyle = "#34D399";
  ctx.font = "600 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(`Join next drop → ${opts.roomUrl}`, 260, 504);

  const link = document.createElement("a");
  link.download = `outbid-result-${Date.now()}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

export function LiveRoomView({
  snapshot,
  lot,
  session,
  clockOffsetMs,
  onSnapshot,
  onSelectLot,
  onOpenJoin,
  onOpenShare,
  onOpenClaimPass,
  onOpenInspector,
  onOpenAutopilot,
}: LiveRoomViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);
  const [jumpExtra, setJumpExtra] = useState(0);
  const [bidding, setBidding] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Fulfillment form state for physical winners
  const [deliveryMethod, setDeliveryMethod] = useState<"shipping" | "pickup">("shipping");
  const [recipientName, setRecipientName] = useState(session?.nickname ?? "");
  const [contactOrAddress, setContactOrAddress] = useState("");
  const [fulfillBusy, setFulfillBusy] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now() + clockOffsetMs), 100);
    return () => clearInterval(id);
  }, [clockOffsetMs]);

  useEffect(() => {
    setJumpExtra(0);
    setErrorMsg(null);
  }, [lot.id, lot.currentPriceUnits]);

  useEffect(() => {
    if (session?.nickname && !recipientName) {
      setRecipientName(session.nickname);
    }
  }, [session?.nickname, recipientName]);

  const { room, showMetrics, channels, network, lots } = snapshot;
  const lotIndex = lots.findIndex((l) => l.id === lot.id);
  const nextLiveLot = useMemo(() => {
    for (let i = lotIndex + 1; i < lots.length; i++) {
      if (lots[i].status === "LIVE") return lots[i];
    }
    return lots.find((l) => l.status === "LIVE" && l.id !== lot.id) ?? null;
  }, [lots, lotIndex, lot.id]);

  const seatedRole = session && session.seat !== "spectator" ? session.seat : null;
  const myChannel = seatedRole
    ? channels.find((c) => c.role === seatedRole) ?? null
    : null;
  const myAutopilotPlan = seatedRole
    ? snapshot.autopilotPlans.find((p) => p.role === seatedRole) ?? null
    : null;
  const myCumulativeRebates = seatedRole
    ? showMetrics.earnedRebatesByRole[seatedRole] ?? "0.00"
    : "0.00";

  const remainingSecs =
    lot.status === "SETTLED"
      ? 0
      : lot.endsAt !== null
        ? Math.max(0, Math.ceil((lot.endsAt - nowMs) / 1000))
        : lot.durationSecs;

  const advanceSecs =
    room.nextAdvanceAt !== null && lot.id === room.activeLotId
      ? Math.max(0, Math.ceil((room.nextAdvanceAt - nowMs) / 1000))
      : null;

  const progressPct = Math.min(
    100,
    Math.max(0, (remainingSecs / Math.max(1, lot.durationSecs)) * 100)
  );
  const isPopcorn =
    lot.status === "LIVE" && lot.endsAt !== null && remainingSecs <= lot.popcornWindowSecs;

  const leaderBid = lot.bids.find((b) => b.id === lot.currentLeaderBidId);
  const isLeading = Boolean(seatedRole && leaderBid?.bidderRole === seatedRole);
  const validBids = useMemo(
    () => lot.bids.filter((b) => b.status !== "REFUSED"),
    [lot.bids]
  );

  // Deduplicated competitor leaderboard (highest bid per bidder)
  const leaderboard = useMemo(() => {
    const seen = new Set<string>();
    const rows: typeof validBids = [];
    for (const b of validBids) {
      const k = `${b.bidderRole}:${b.bidderLabel}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rows.push(b);
      if (rows.length >= 4) break;
    }
    return rows;
  }, [validBids]);

  const myRecentOutbid = useMemo(() => {
    if (!seatedRole) return null;
    const latestMine = validBids.find((b) => b.bidderRole === seatedRole);
    if (!latestMine || latestMine.status !== "OUTBID_RELEASED") return null;
    return latestMine;
  }, [validBids, seatedRole]);

  const myLotRebateTotal = useMemo(() => {
    if (!seatedRole) return 0;
    return lot.rebates
      .filter((r) => r.bidderRole === seatedRole)
      .reduce((acc, r) => acc + Number(r.amountDisplay), 0);
  }, [lot.rebates, seatedRole]);

  // The server sends winnerSessionId only to the winning session, so this also covers External QR winners.
  const isWinner = Boolean(
    lot.status === "SETTLED" &&
      session &&
      lot.claimPass?.winnerSessionId === session.sessionId
  );
  // Pickup code and delivery details reach only the winner and the seller.
  const ownsOrder = Boolean(lot.fulfillment?.redemptionCode);

  const minNextUsd = Number(lot.nextMinBidDisplay);
  const targetBidUsd = Number((minNextUsd + jumpExtra).toFixed(2));
  const stepUsd = Number(lot.minIncrementDisplay);
  const spendableNum = myChannel ? Number(myChannel.spendableDisplay) : 0;
  const activeHumans = room.seats.filter((s) => s.occupied).length;
  const incentivePct = (lot.rebateBps / 100).toFixed(0);
  const incentiveSummary =
    lot.rebateBps === 0
      ? "Classic · 0% rebate"
      : `${incentivePct}% Outbid Rebate${lot.maxRebateBudgetDisplay ? ` ($${lot.maxRebateBudgetDisplay} cap)` : ""}`;

  const handleBid = async () => {
    if (!session) {
      onOpenJoin();
      return;
    }
    if (!seatedRole) {
      setErrorMsg("All 3 testnet demo seats are active. Switch to Fiber Inspector to bid via External Fiber QR.");
      return;
    }
    setBidding(true);
    setErrorMsg(null);
    try {
      const res = await placeBid({
        lotId: lot.id,
        bidderRole: seatedRole,
        sessionId: session.sessionId,
        bidderLabel: session.nickname,
        amountUsd: targetBidUsd,
      });
      onSnapshot(res.snapshot);
      setJumpExtra(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBidding(false);
    }
  };

  const handleToggleSoloRival = async () => {
    setActionBusy("rival");
    try {
      await toggleRivalBot(lot.id, !lot.rivalBotEnabled);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickSettle = async () => {
    setActionBusy("settle");
    setErrorMsg(null);
    try {
      const res = await strikeHammerNow(lot.id);
      onSnapshot(res.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(null);
    }
  };

  const handleAdvanceNow = async (nextId: string) => {
    setActionBusy("advance");
    try {
      const res = await setActiveRoomLot(nextId);
      onSnapshot(res.snapshot);
      onSelectLot(nextId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(null);
    }
  };

  const handleSubmitFulfillment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFulfillBusy(true);
    setErrorMsg(null);
    try {
      const res = await submitFulfillment(lot.id, {
        deliveryMethod,
        recipientName,
        contactOrAddress,
      });
      onSnapshot(res.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFulfillBusy(false);
    }
  };

  const handleConfirmReceipt = async () => {
    setFulfillBusy(true);
    try {
      const res = await confirmFulfillment(lot.id);
      onSnapshot(res.snapshot);
    } finally {
      setFulfillBusy(false);
    }
  };

  const roomShareUrl = `${window.location.origin}/drop/${room.code}`;

  const handleCopyShareCard = async () => {
    const text = isWinner && lot.claimPass
      ? `I won "${lot.title}" on Outbid Live for $${lot.claimPass.winningAmountDisplay} (${validBids.length} funded bids). Join the next drop: ${roomShareUrl}`
      : `I competed in "${lot.title}" on Outbid Live${myLotRebateTotal > 0 ? ` and earned +$${myLotRebateTotal.toFixed(2)} in outbid rebates` : ""}. Join the next drop: ${roomShareUrl}`;
    await navigator.clipboard.writeText(text);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 1800);
  };

  const handleDownloadSharePng = () => {
    if (!lot.claimPass) return;
    downloadShareResultPng(
      isWinner
        ? {
            headline: "I WON ON OUTBID LIVE",
            lotTitle: lot.title,
            metricLabel: "SETTLED WINNING BID",
            metricValue: `$${lot.claimPass.winningAmountDisplay} ${network.udtSymbol}`,
            subline: `${validBids.length} funded bids · ${lot.sellerHandle} · ${showMetrics.settlementSucceeded}/${showMetrics.settlementAttempts} settled`,
            roomUrl: roomShareUrl.replace(/^https?:\/\//, ""),
          }
        : {
            headline: "OUTBID LIVE · PAID TO COMPETE",
            lotTitle: lot.title,
            metricLabel: myLotRebateTotal > 0 ? "OUTBID REBATE PAID" : "WINNING HAMMER",
            metricValue:
              myLotRebateTotal > 0
                ? `+$${myLotRebateTotal.toFixed(2)} ${network.udtSymbol}`
                : `$${lot.claimPass.winningAmountDisplay} ${network.udtSymbol}`,
            subline: `Balance unlocked & ready for the next lot · ${lot.sellerHandle}`,
            roomUrl: roomShareUrl.replace(/^https?:\/\//, ""),
          }
    );
  };

  return (
    <div className="space-y-6">
      {/* Compact Onboarding Strip when visitor hasn't claimed a nickname yet */}
      {!session && (
        <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/20 px-4 py-3.5 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-semibold text-white">
              Join {room.title} to bid live against other people in this room
            </div>
            <p className="mt-0.5 text-xs text-zinc-300">
              Pick a display name to claim an open Pudge Testnet demo seat ($25.00 live Fiber channel) in one tap.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenJoin}
            className="btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
          >
            Join Drop (Free Testnet Seat)
            <ArrowRight size={14} weight="bold" />
          </button>
        </div>
      )}

      {/* Main Split Stage */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT 7 COLS: Product, Countdown, Reactions */}
        <div className="space-y-4 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121215]">
            <div className="relative aspect-[4/4] w-full overflow-hidden bg-[#0E0E11] sm:aspect-[16/10]">
              <img
                src={lot.imageUrl}
                alt={lot.title}
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0A0B] via-[#0A0A0B]/20 to-transparent" />

              {/* Top Overlay Row */}
              <div className="absolute left-4 right-4 top-4 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0A0A0B]/85 px-3 py-1 font-mono text-[11px] font-semibold text-white backdrop-blur-md">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        lot.status === "SETTLED"
                          ? "bg-zinc-400"
                          : lot.endsAt
                            ? "bg-emerald-400 animate-pulse"
                            : "bg-emerald-400"
                      }`}
                    />
                    {lot.status === "SETTLED"
                      ? "SOLD"
                      : lot.endsAt
                        ? "LIVE NOW"
                        : "OPEN FOR BIDS"}
                    <span className="text-zinc-500">·</span>
                    <span>
                      Lot {lotIndex + 1}/{lots.length}
                    </span>
                  </span>
                  <span className="hidden rounded-full border border-white/10 bg-[#0A0A0B]/85 px-2.5 py-1 text-[11px] text-zinc-200 backdrop-blur-md sm:inline-flex">
                    {lot.sellerHandle}
                  </span>
                </div>

                <div
                  className={`tabular inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-sm font-bold backdrop-blur-md ${
                    isPopcorn
                      ? "border-amber-400/70 bg-amber-950/85 text-amber-300"
                      : "border-white/15 bg-[#0A0A0B]/85 text-white"
                  }`}
                >
                  <ClockCountdown size={15} weight="bold" />
                  <span>{formatClock(remainingSecs)}</span>
                  {isPopcorn && (
                    <span className="ml-0.5 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px]">
                      +10s
                    </span>
                  )}
                </div>
              </div>

              {/* Live Floating Reactions */}
              <div className="pointer-events-none absolute bottom-20 right-4 flex flex-col items-end gap-1">
                <AnimatePresence>
                  {room.recentReactions.slice(0, 4).map((rx) => (
                    <motion.div
                      key={rx.id}
                      initial={{ opacity: 0, y: 12, scale: 0.85 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -14 }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0A0A0B]/80 px-2.5 py-1 text-xs backdrop-blur-md"
                    >
                      <span>{rx.emoji}</span>
                      <span className="text-[10px] text-zinc-300">{rx.sender}</span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {/* Bottom Product Info */}
              <div className="absolute bottom-4 left-4 right-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded bg-white/10 px-2 py-0.5 font-medium text-zinc-200 backdrop-blur-sm">
                      {lot.fulfillmentType === "digital" ? "Instant Digital Pass" : lot.conditionBadge}
                    </span>
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-medium text-emerald-300 backdrop-blur-sm">
                      {incentiveSummary}
                    </span>
                  </div>
                  <h1 className="mt-1.5 truncate text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    {lot.title}
                  </h1>
                  <p className="mt-0.5 line-clamp-1 text-xs text-zinc-300 sm:text-sm">
                    {lot.subtitle}
                  </p>
                </div>

                <div className="shrink-0 rounded-xl border border-white/15 bg-[#0A0A0B]/90 px-4 py-2.5 backdrop-blur-md">
                  <div className="text-[11px] text-zinc-400">
                    {lot.status === "SETTLED"
                      ? "Sold Price"
                      : validBids.length > 0
                        ? "Current Bid"
                        : "Starting Price"}
                  </div>
                  <div className="tabular font-mono text-2xl font-bold tracking-tight text-white">
                    ${validBids.length > 0 ? lot.currentPriceDisplay : lot.startPriceDisplay}
                    <span className="ml-1.5 text-xs font-normal text-emerald-400">
                      {network.udtSymbol}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Countdown Progress Bar */}
            <div className="h-1 w-full bg-white/[0.06]">
              <div
                className={`h-full transition-all duration-150 ${
                  isPopcorn ? "bg-amber-400" : "bg-emerald-500"
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Crowd Reaction + Guarantee Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-1.5">
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void sendRoomReaction({ sessionId: session?.sessionId, emoji })}
                    className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] px-2.5 py-1 text-sm hover:border-emerald-500/40"
                    title="Send live reaction"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="text-xs text-zinc-400">
                Every accepted bid is funded upfront ·{" "}
                <button
                  type="button"
                  onClick={onOpenInspector}
                  className="text-emerald-400 hover:underline"
                >
                  Inspect Fiber proof →
                </button>
              </div>
            </div>
          </div>

          {/* Desktop Show Queue stays beneath Hero on wide screens; hidden on mobile so Bid CTA stays above the fold */}
          <div className="hidden rounded-xl border border-white/[0.08] bg-[#121215] p-4 lg:block">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Show Lineup · Your balance carries forward across all lots
              </div>
              <span className="font-mono text-[11px] text-zinc-500">
                {lots.filter((l) => l.status === "SETTLED").length}/{lots.length} sold
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {lots.map((item, idx) => {
                const isSelected = item.id === lot.id;
                const isOnStage = item.id === room.activeLotId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectLot(item.id)}
                    className={`btn-press flex flex-col overflow-hidden rounded-lg border text-left transition ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-500/10"
                        : "border-white/[0.08] bg-[#0A0A0B] hover:border-white/20"
                    }`}
                  >
                    <div className="relative h-16 w-full bg-zinc-900">
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        className="h-full w-full object-cover opacity-85"
                      />
                      <span
                        className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                          item.status === "SETTLED"
                            ? "bg-zinc-900/90 text-zinc-300"
                            : isOnStage
                              ? "bg-emerald-500 text-[#0A0A0B]"
                              : "bg-black/75 text-zinc-200"
                        }`}
                      >
                        {item.status === "SETTLED"
                          ? "SOLD"
                          : isOnStage
                            ? "ON STAGE"
                            : `LOT ${idx + 1}`}
                      </span>
                    </div>
                    <div className="p-2">
                      <div className="truncate text-xs font-medium text-white">
                        {item.title}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-[11px]">
                        <span className="text-emerald-400">
                          $
                          {item.bids.some((b) => b.status !== "REFUSED")
                            ? item.currentPriceDisplay
                            : item.startPriceDisplay}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          {item.rebateBps > 0 ? `${item.rebateBps / 100}%` : "Classic"}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT 5 COLS: Live Multiplayer Bidding, Competitors & Post-Hammer Fulfillment */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          {/* Active Participants / Seats Bar */}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <Users size={14} weight="bold" className="text-emerald-400" />
                Live Room ({room.onlineCount} here)
              </span>
              <button
                type="button"
                onClick={onOpenShare}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400 hover:underline"
              >
                <QrCode size={12} weight="bold" />
                Room {room.code} · Invite
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              {room.seats.map((s, idx) => {
                const isMe = session?.seat === s.role;
                const ch = channels.find((c) => c.role === s.role);
                return (
                  <div
                    key={s.role}
                    className={`rounded-lg border px-2.5 py-2 ${
                      isMe
                        ? "border-emerald-500/60 bg-emerald-500/12"
                        : s.occupied
                          ? "border-white/[0.12] bg-[#0A0A0B]"
                          : "border-dashed border-white/[0.08] bg-[#0A0A0B]/60"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-zinc-500">
                      <span>Seat {idx + 1}</span>
                      {isMe && <span className="font-semibold text-emerald-400">YOU</span>}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-white">
                      {s.occupied ? s.nickname : "Open Seat"}
                    </div>
                    <div className="tabular mt-0.5 font-mono text-[11px] text-emerald-400">
                      ${ch?.spendableDisplay ?? "25.00"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Wallet / Balance Strip (Consumer-friendly wording) */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#121215] p-5 space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.06] bg-[#0A0A0B] p-3">
              <div>
                <div className="text-[11px] text-zinc-400">Available</div>
                <div className="tabular mt-0.5 font-mono text-lg font-bold text-white">
                  ${myChannel?.spendableDisplay ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">In Active Bid</div>
                <div className="tabular mt-0.5 font-mono text-lg font-bold text-emerald-400">
                  ${myChannel?.offeredTlcDisplay ?? "0.00"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Show Rebates</div>
                <div className="tabular mt-0.5 font-mono text-lg font-bold text-emerald-300">
                  +${myCumulativeRebates}
                </div>
              </div>
            </div>

            {/* Outbid Unlock Banner (honest phrasing: unlocked now, rebate settles at hammer) */}
            <AnimatePresence>
              {myRecentOutbid && lot.status === "LIVE" && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                    <LockOpen size={15} weight="bold" />
                    Your ${myRecentOutbid.amountDisplay} is available again
                    {myRecentOutbid.cancelLatencyMs
                      ? ` (${myRecentOutbid.cancelLatencyMs}ms)`
                      : ""}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    No stacked card hold — bid again right away
                    {Number(myRecentOutbid.rebateAccruedDisplay) > 0
                      ? `, and +$${myRecentOutbid.rebateAccruedDisplay} rebate is accrued for settlement.`
                      : "."}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>

            {/* LIVE BIDDING CONTROLS */}
            {lot.status === "LIVE" ? (
              <div className="space-y-3">
                {isLeading ? (
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3.5 text-center">
                    <div className="text-sm font-semibold text-emerald-300">
                      You're leading at ${lot.currentPriceDisplay}
                    </div>
                    <div className="mt-1 text-xs text-zinc-300">
                      Wait for another bidder or let the countdown finish to win.
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-zinc-400">Your bid</span>
                      <div className="flex items-center gap-1.5">
                        {[0, stepUsd, stepUsd * 2].map((extra) => (
                          <button
                            key={extra}
                            type="button"
                            onClick={() => setJumpExtra(extra)}
                            className={`btn-press rounded-md border px-2.5 py-1 font-mono text-xs ${
                              jumpExtra === extra
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                                : "border-white/[0.08] bg-[#0A0A0B] text-zinc-400 hover:text-white"
                            }`}
                          >
                            {extra === 0 ? `Min $${minNextUsd.toFixed(0)}` : `+$${extra}`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={
                        bidding ||
                        (Boolean(seatedRole) && spendableNum < targetBidUsd)
                      }
                      onClick={handleBid}
                      className="btn-press flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-4 text-base font-bold text-[#0A0A0B] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Gavel size={20} weight="bold" />
                      {bidding
                        ? "Confirming funded bid..."
                        : !session
                          ? `Join & Bid $${targetBidUsd.toFixed(2)}`
                          : !seatedRole
                            ? "All 3 Testnet Seats Active (Bid via External QR)"
                            : `Bid $${targetBidUsd.toFixed(2)} ${network.udtSymbol}`}
                    </button>
                  </>
                )}

                {lot.rebateBps > 0 && (
                  <p className="text-center text-[11px] text-zinc-400">
                    If someone outbids you, your funds unlock automatically and you earn{" "}
                    <span className="text-emerald-400">
                      {incentivePct}% of their jump
                    </span>{" "}
                    at settlement.
                  </p>
                )}

                {/* Cross-Lot Outbid Autopilot Strip */}
                {seatedRole && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 ${
                      myAutopilotPlan?.enabled
                        ? "border-emerald-500/45 bg-emerald-950/20"
                        : "border-white/[0.08] bg-[#0A0A0B]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <Lightning
                            size={13}
                            weight="fill"
                            className={
                              myAutopilotPlan?.enabled ? "text-emerald-400" : "text-zinc-400"
                            }
                          />
                          <span>
                            {myAutopilotPlan?.enabled
                              ? `Autopilot ON · $${myAutopilotPlan.spentDisplay}/$${myAutopilotPlan.hardSpendCapDisplay} spent`
                              : "Outbid Autopilot (Cross-Lot Budget)"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                          {myAutopilotPlan?.enabled
                            ? myAutopilotPlan.lastActionNote
                            : "Set max bids across all 4 lots under one hard cap — auto-reuses unlocked funds."}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {myAutopilotPlan?.enabled && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await stopAutopilot({
                                sessionId: session?.sessionId,
                                bidderRole: seatedRole,
                              });
                              onSnapshot(res.snapshot);
                            }}
                            className="btn-press inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#121215] px-2 py-1 text-[11px] font-medium text-zinc-300 hover:text-white"
                          >
                            <Pause size={11} weight="bold" />
                            Pause
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onOpenAutopilot}
                          className="btn-press rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          {myAutopilotPlan?.enabled ? "Edit Plan" : "Configure"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Solo Reviewer Helper (discreet — only shown when < 2 human seats are active) */}
                {activeHumans < 2 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                    <button
                      type="button"
                      disabled={actionBusy !== null}
                      onClick={handleToggleSoloRival}
                      className={`btn-press inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                        lot.rivalBotEnabled
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : "border-white/[0.1] bg-[#0A0A0B] text-zinc-400 hover:text-white"
                      }`}
                    >
                      <Robot size={13} weight="bold" />
                      Testing solo? Auto-Rival: {lot.rivalBotEnabled ? "ON" : "OFF"}
                    </button>

                    {validBids.length > 0 && (
                      <button
                        type="button"
                        disabled={actionBusy !== null}
                        onClick={handleQuickSettle}
                        className="btn-press inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-emerald-500/40 hover:text-white"
                      >
                        <Gavel size={12} weight="bold" className="text-emerald-400" />
                        {actionBusy === "settle" ? "Settling..." : "End Lot Now"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* SETTLED: Auto-advance + Fulfillment + Shareable Result Card */
              <div className="space-y-3.5">
                {nextLiveLot && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/20 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] font-semibold uppercase text-emerald-400">
                        {advanceSecs !== null
                          ? `Up next in ${advanceSecs}s`
                          : "Next in show queue"}
                      </div>
                      <div className="truncate text-xs font-semibold text-white">
                        {nextLiveLot.title} (${nextLiveLot.startPriceDisplay})
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {advanceSecs !== null && (
                        <button
                          type="button"
                          onClick={() => void setAutoAdvance(false)}
                          className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:text-white"
                        >
                          Pause
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAdvanceNow(nextLiveLot.id)}
                        className="btn-press inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-[#0A0A0B]"
                      >
                        Next <ArrowRight size={12} weight="bold" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Winner / Participant Outcome Card */}
                {lot.claimPass && (
                  <div className="rounded-xl border border-emerald-500/40 bg-[#0D1411] p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase text-emerald-400">
                          <Sparkle size={13} weight="fill" />
                          {isWinner ? "You Won This Drop" : `Won by ${lot.claimPass.winnerLabel}`}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-white">
                          Settled at ${lot.claimPass.winningAmountDisplay} {network.udtSymbol}
                          {Number(lot.claimPass.totalRebatesDistributedDisplay) > 0 && (
                            <span className="ml-1.5 text-xs font-normal text-emerald-300">
                              (+$
                              {lot.claimPass.totalRebatesDistributedDisplay} rebates paid)
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenClaimPass}
                        className="btn-press inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0A0A0B] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-emerald-500/40 hover:text-white"
                      >
                        <ShieldCheck size={13} weight="bold" className="text-emerald-400" />
                        Verify Receipt
                      </button>
                    </div>

                    {/* Completed Commerce: Digital Download OR Physical Fulfillment + Redemption QR */}
                    {lot.fulfillment && (
                      <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                            {lot.fulfillment.type === "digital" ? (
                              <Gift size={14} weight="bold" className="text-emerald-400" />
                            ) : (
                              <Package size={14} weight="bold" className="text-emerald-400" />
                            )}
                            {lot.fulfillment.type === "digital"
                              ? "Instant Digital Delivery"
                              : "Order Fulfillment & Redemption"}
                          </span>
                          <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-300">
                            {lot.fulfillment.status.replace(/_/g, " ")}
                          </span>
                        </div>

                        {!ownsOrder ? (
                          <p className="text-xs text-zinc-400">
                            The pickup code and delivery details are private to the winner and the seller.
                          </p>
                        ) : lot.fulfillment.type === "digital" ? (
                          <div className="space-y-2.5">
                            <div className="rounded-lg border border-white/[0.06] bg-[#121215] px-3 py-2 font-mono text-xs">
                              <div className="text-[10px] text-zinc-500">UNLOCK CODE</div>
                              <div className="mt-0.5 text-emerald-300 font-bold">
                                {lot.fulfillment.digitalUnlockCode}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <a
                                href={withViewerQuery(`/api/lots/${encodeURIComponent(lot.id)}/digital-pass`)}
                                className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
                              >
                                <DownloadSimple size={14} weight="bold" />
                                Download Collector Pass (.svg)
                              </a>
                              {lot.fulfillment.status !== "COMPLETED" && (
                                <button
                                  type="button"
                                  disabled={fulfillBusy}
                                  onClick={handleConfirmReceipt}
                                  className="btn-press rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-white hover:border-emerald-500/50"
                                >
                                  Confirm Receipt
                                </button>
                              )}
                            </div>
                          </div>
                        ) : lot.fulfillment.status === "AWAITING_DETAILS" ? (
                          <form onSubmit={handleSubmitFulfillment} className="space-y-2.5">
                            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/[0.08] bg-[#121215] p-1">
                              <button
                                type="button"
                                onClick={() => setDeliveryMethod("shipping")}
                                className={`rounded-md py-1.5 text-[11px] font-medium ${
                                  deliveryMethod === "shipping"
                                    ? "bg-white text-[#0A0A0B]"
                                    : "text-zinc-400"
                                }`}
                              >
                                Ship to Address
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeliveryMethod("pickup")}
                                className={`rounded-md py-1.5 text-[11px] font-medium ${
                                  deliveryMethod === "pickup"
                                    ? "bg-white text-[#0A0A0B]"
                                    : "text-zinc-400"
                                }`}
                              >
                                In-Person Pickup QR
                              </button>
                            </div>
                            <input
                              required
                              value={recipientName}
                              onChange={(e) => setRecipientName(e.target.value)}
                              placeholder="Your full name or handle"
                              className="w-full rounded-lg border border-white/[0.1] bg-[#121215] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                            <input
                              required
                              value={contactOrAddress}
                              onChange={(e) => setContactOrAddress(e.target.value)}
                              placeholder={
                                deliveryMethod === "pickup"
                                  ? "Phone or Telegram handle for pickup coordination"
                                  : "Shipping address & postal code (sent privately to seller)"
                              }
                              className="w-full rounded-lg border border-white/[0.1] bg-[#121215] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={fulfillBusy}
                              className="btn-press w-full rounded-lg bg-emerald-500 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400 disabled:opacity-50"
                            >
                              {fulfillBusy ? "Saving..." : "Submit Delivery Details to Seller"}
                            </button>
                          </form>
                        ) : (
                          <div className="space-y-2.5">
                            <div className="flex items-center gap-3">
                              <img
                                src={lot.fulfillment.redemptionQrDataUrl}
                                alt="One-time redemption QR"
                                className="h-16 w-16 rounded-lg border border-white/10"
                              />
                              <div className="min-w-0 flex-1 text-xs">
                                <div className="font-mono text-[10px] text-zinc-500">
                                  ONE-TIME REDEMPTION CODE
                                </div>
                                <div className="font-mono text-sm font-bold text-emerald-300">
                                  {lot.fulfillment.redemptionCode}
                                </div>
                                <div className="mt-0.5 truncate text-zinc-400">
                                  {lot.fulfillment.recipientName} · {lot.fulfillment.deliveryMethod}
                                </div>
                                {lot.fulfillment.trackingOrPickupNote && (
                                  <div className="mt-1 text-[11px] text-white">
                                    Seller update: {lot.fulfillment.trackingOrPickupNote}
                                  </div>
                                )}
                              </div>
                            </div>
                            {lot.fulfillment.status !== "COMPLETED" ? (
                              <button
                                type="button"
                                disabled={fulfillBusy}
                                onClick={handleConfirmReceipt}
                                className="btn-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
                              >
                                <CheckCircle size={14} weight="bold" />
                                Confirm Item Received
                              </button>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                                <CheckCircle size={14} weight="fill" />
                                Order completed &amp; verified
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Shareable Win / Participation Card Actions */}
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={handleCopyShareCard}
                        className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#0A0A0B] px-3 py-2 text-xs font-medium text-white hover:border-emerald-500/40"
                      >
                        {copiedShare ? (
                          <Check size={14} weight="bold" className="text-emerald-400" />
                        ) : (
                          <Copy size={14} weight="bold" />
                        )}
                        {copiedShare ? "Copied Result" : "Copy Share Link"}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadSharePng}
                        className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <ShareNetwork size={14} weight="bold" />
                        Save Result Card
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-red-500/35 bg-red-950/35 px-3 py-2 text-xs text-red-300">
                {errorMsg}
              </div>
            )}

            {/* Competitor Leaderboard */}
            <div className="border-t border-white/[0.06] pt-3.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200">Live Leaderboard</span>
                <span className="font-mono text-[11px] text-zinc-500">
                  {validBids.length} funded {validBids.length === 1 ? "bid" : "bids"}
                </span>
              </div>

              {leaderboard.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/[0.08] py-5 text-center text-xs text-zinc-500">
                  Place the opening ${lot.startPriceDisplay} bid to start the live countdown.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {leaderboard.map((b, i) => {
                    const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : "•";
                    const isTop = b.id === lot.currentLeaderBidId;
                    return (
                      <div
                        key={b.id}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                          isTop
                            ? "border-emerald-500/35 bg-emerald-500/[0.08]"
                            : "border-white/[0.05] bg-[#0A0A0B]"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span>{medal}</span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 truncate font-semibold text-white">
                              <span className="truncate">{b.bidderLabel}</span>
                              {b.isAutopilot && (
                                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-emerald-300">
                                  Auto
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-zinc-400">
                              {b.status === "LOCKED"
                                ? "Leading · Funds held"
                                : b.status === "WON_SETTLED"
                                  ? "Winner · Paid"
                                  : `Unlocked in ${b.cancelLatencyMs ?? 0}ms`}
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="tabular font-semibold text-white">
                            ${b.amountDisplay}
                          </div>
                          {Number(b.rebateAccruedDisplay) > 0 && (
                            <div className="text-[10px] text-emerald-400">
                              +${b.rebateAccruedDisplay} rebate
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Buyer Personal Spending Summary & Trustworthy Autopilot Controls */}
          {seatedRole && snapshot.buyerSummaries?.[seatedRole] && (
            <BuyerSpendingSummary
              summary={snapshot.buyerSummaries[seatedRole]}
              channel={myChannel}
              plan={myAutopilotPlan}
              lots={lots}
              udtSymbol={network.udtSymbol}
              onConfigureAutopilot={onOpenAutopilot}
              onPauseAutopilot={async () => {
                const res = await stopAutopilot({
                  sessionId: session?.sessionId,
                  bidderRole: seatedRole,
                });
                onSnapshot(res.snapshot);
              }}
              onOpenClaimPass={(wonLotId) => {
                onSelectLot(wonLotId);
                onOpenClaimPass();
              }}
            />
          )}
        </div>
      </div>

      {/* Mobile Show Queue sits cleanly below Bid controls so phone buyers see Bid button immediately */}
      <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-4 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Up Next in Show ({lots.filter((l) => l.status === "SETTLED").length}/{lots.length} sold)
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {lots.map((item, idx) => {
            const isSelected = item.id === lot.id;
            const isOnStage = item.id === room.activeLotId;
            return (
              <button
                key={`mob-${item.id}`}
                type="button"
                onClick={() => onSelectLot(item.id)}
                className={`btn-press flex flex-col overflow-hidden rounded-lg border text-left transition ${
                  isSelected
                    ? "border-emerald-500 bg-emerald-500/10"
                    : "border-white/[0.08] bg-[#0A0A0B]"
                }`}
              >
                <div className="relative h-14 w-full bg-zinc-900">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    className="h-full w-full object-cover opacity-85"
                  />
                  <span
                    className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                      item.status === "SETTLED"
                        ? "bg-zinc-900/90 text-zinc-300"
                        : isOnStage
                          ? "bg-emerald-500 text-[#0A0A0B]"
                          : "bg-black/75 text-zinc-200"
                    }`}
                  >
                    {item.status === "SETTLED" ? "SOLD" : isOnStage ? "ON STAGE" : `LOT ${idx + 1}`}
                  </span>
                </div>
                <div className="p-2">
                  <div className="truncate text-xs font-medium text-white">{item.title}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-emerald-400">
                    ${item.bids.some((b) => b.status !== "REFUSED") ? item.currentPriceDisplay : item.startPriceDisplay}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
