import {
  CheckCircle,
  DownloadSimple,
  Lightning,
  Pause,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import type {
  AuctionLot,
  AutopilotPlan,
  BuyerSeatSummary,
  ChannelSnapshot,
} from "../api";

interface BuyerSpendingSummaryProps {
  summary: BuyerSeatSummary;
  channel: ChannelSnapshot | null;
  plan: AutopilotPlan | null;
  lots: AuctionLot[];
  udtSymbol: string;
  onConfigureAutopilot: () => void;
  onPauseAutopilot: () => void;
  onOpenClaimPass?: (lotId: string) => void;
}

export function BuyerSpendingSummary({
  summary,
  channel,
  plan,
  lots,
  udtSymbol,
  onConfigureAutopilot,
  onPauseAutopilot,
  onOpenClaimPass,
}: BuyerSpendingSummaryProps) {
  const allLotsSettled = lots.length > 0 && lots.every((l) => l.status === "SETTLED");
  const totalBidsBySeat = summary.manualBidsCount + summary.autopilotBidsCount;
  const startingDisplay =
    summary.startingBalanceDisplay ?? channel?.localDisplay ?? "25.00";
  const availableDisplay = channel?.spendableDisplay ?? "0.00";
  const lockedDisplay = channel?.offeredTlcDisplay ?? "0.00";

  // Find next live target lot authorized in Autopilot plan
  const nextTargetLot = plan
    ? lots.find(
        (l) => l.status === "LIVE" && (plan.lotMaxBidsUsd[l.id] ?? 0) > 0
      ) ?? null
    : null;
  const nextTargetMaxUsd =
    nextTargetLot && plan ? plan.lotMaxBidsUsd[nextTargetLot.id] : null;

  const myWonLots = lots.filter(
    (l) => l.status === "SETTLED" && l.claimPass?.winnerRole === summary.role
  );

  const handleDownloadMyReceipts = () => {
    const receipts = myWonLots
      .filter((l) => l.claimPass)
      .map((l) => ({
        lotId: l.id,
        lotTitle: l.title,
        redemptionCode: l.fulfillment?.redemptionCode ?? l.claimPass?.redemptionCode,
        claimPass: l.claimPass,
      }));
    const blob = new Blob(
      [
        JSON.stringify(
          {
            schema: "outbid-buyer-receipts/v1",
            exportedAt: new Date().toISOString(),
            seatRole: summary.role,
            summary,
            receipts,
          },
          null,
          2
        ),
      ],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `outbid-my-receipts-${summary.role}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#121215] p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
            {allLotsSettled && totalBidsBySeat > 0
              ? "Your Show Results"
              : "Your Auction Plan"}
          </span>
          {plan?.enabled ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              AUTOPILOT ACTIVE
            </span>
          ) : plan ? (
            <span className="rounded-full border border-white/10 bg-[#0A0A0B] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              AUTOPILOT PAUSED
            </span>
          ) : (
            <span className="rounded-full border border-white/10 bg-[#0A0A0B] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              MANUAL
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onConfigureAutopilot}
          className="btn-press inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-emerald-500/40 hover:text-white"
        >
          <SlidersHorizontal size={12} weight="bold" className="text-emerald-400" />
          {plan ? "Edit Plan" : "Set Autopilot"}
        </button>
      </div>

      {/* Show Results Recap Banner once lots settle or user has multi-lot activity */}
      {allLotsSettled && totalBidsBySeat > 0 && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <CheckCircle size={15} weight="fill" />
            Show Complete · Reconciled From Recorded Events
          </div>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-zinc-200">
            <div>{summary.lotsEnteredCount} auctions entered</div>
            <div>
              {totalBidsBySeat} funded bids ({summary.manualBidsCount} manual · {summary.autopilotBidsCount} auto)
            </div>
            <div>{summary.successfulReleasesCount} successful releases</div>
            <div>{summary.itemsWonCount} item(s) won</div>
          </div>
        </div>
      )}

      {/* Personal Spending Ledger */}
      <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-[#0A0A0B] p-3.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">Starting balance</span>
          <span className="tabular font-mono text-zinc-200">
            ${startingDisplay} {udtSymbol}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">
            Total funded bids{" "}
            <span className="text-[10px] text-zinc-500">(cumulative testnet)</span>
          </span>
          <span className="tabular font-mono font-semibold text-white">
            ${summary.totalFundedVolumeDisplay}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">Currently locked</span>
          <span className="tabular font-mono text-zinc-300">${lockedDisplay}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">
            Purchases ({summary.itemsWonCount} won)
          </span>
          <span className="tabular font-mono text-zinc-200">
            ${summary.purchasesSpentDisplay}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">Rebates received</span>
          <span className="tabular font-mono text-emerald-400">
            +${summary.rebatesReceivedDisplay}
            {Number(summary.rebatesPendingDisplay) > 0 && (
              <span className="ml-1 text-[10px] text-zinc-500">
                (+${summary.rebatesPendingDisplay} pending)
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-white/[0.08] pt-2">
          <span className="font-semibold text-white">Available now</span>
          <span className="tabular font-mono text-sm font-bold text-emerald-400">
            ${availableDisplay} {udtSymbol}
          </span>
        </div>
      </div>

      {/* Capital Reuse Highlight */}
      {summary.liquidityReuseMultiplier !== null &&
        summary.liquidityReuseMultiplier > 1 && (
          <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
            <span className="font-medium text-emerald-200">
              Your funds have been reused{" "}
              <span className="font-mono font-bold text-emerald-300">
                {summary.liquidityReuseMultiplier}×
              </span>
            </span>
            <span className="font-mono text-[10px] text-emerald-300/80">
              {summary.successfulReleasesCount} instant release
              {summary.successfulReleasesCount === 1 ? "" : "s"}
            </span>
          </div>
        )}

      {/* Trustworthy Autopilot Status & Immediate Pause */}
      {plan && (
        <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0A0A0B] p-3 text-xs">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">Authorized hard spend cap</span>
            <span className="tabular font-mono font-semibold text-white">
              ${plan.spentDisplay} / ${plan.hardSpendCapDisplay} · {plan.winsCount}/
              {plan.maxWins} win{plan.maxWins > 1 ? "s" : ""}
            </span>
          </div>

          {nextTargetLot && nextTargetMaxUsd && plan.enabled && (
            <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px]">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Next target
                </div>
                <div className="truncate font-medium text-white">
                  {nextTargetLot.title}
                </div>
              </div>
              <div className="shrink-0 text-right font-mono">
                <div className="text-[10px] text-zinc-500">Max authorized</div>
                <div className="font-semibold text-emerald-400">
                  ${nextTargetMaxUsd.toFixed(2)}
                </div>
              </div>
            </div>
          )}

          <div className="rounded-md bg-[#121215] px-2.5 py-1.5 text-[11px] leading-snug text-zinc-300">
            <span className="font-mono text-[10px] uppercase text-zinc-500">
              Status:{" "}
            </span>
            {plan.lastActionNote}
          </div>

          {plan.enabled && (
            <button
              type="button"
              onClick={onPauseAutopilot}
              className="btn-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#121215] py-2 text-xs font-semibold text-white hover:border-red-400/50"
            >
              <Pause size={13} weight="bold" />
              Pause Autopilot Immediately
            </button>
          )}
        </div>
      )}

      {/* Action Footer: Receipts & Reproducible Evidence Export */}
      <div className="flex flex-wrap items-center gap-2">
        {myWonLots.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              if (myWonLots.length === 1 && onOpenClaimPass) {
                onOpenClaimPass(myWonLots[0].id);
              } else {
                handleDownloadMyReceipts();
              }
            }}
            className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
          >
            <DownloadSimple size={14} weight="bold" />
            {myWonLots.length === 1 ? "Open Signed Receipt" : `Download Receipts (${myWonLots.length})`}
          </button>
        ) : !plan ? (
          <button
            type="button"
            onClick={onConfigureAutopilot}
            className="btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
          >
            <Lightning size={13} weight="fill" />
            Automate Across All {lots.length} Lots
          </button>
        ) : null}

        {totalBidsBySeat > 0 && (
          <a
            href="/api/evidence/export?download=1"
            className="btn-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2 text-xs font-medium text-zinc-300 hover:border-emerald-500/40 hover:text-white"
          >
            <DownloadSimple size={13} weight="bold" />
            Show Evidence (.json)
          </a>
        )}
      </div>
    </div>
  );
}
