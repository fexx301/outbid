import { useState } from "react";
import {
  ArrowCounterClockwise,
  Check,
  Copy,
  Gavel,
  Info,
  Lightning,
  QrCode,
  Robot,
} from "@phosphor-icons/react";
import {
  createExternalInvoice,
  placeBid,
  resetLot,
  strikeHammerNow,
  triggerRivalNow,
  type AppSnapshot,
  type AuctionLot,
  type BidderRole,
  type JoinedSession,
} from "../api";
import { ChannelHUD } from "./ChannelHUD";
import { AdversarialLab } from "./AdversarialLab";

interface FiberInspectorViewProps {
  snapshot: AppSnapshot;
  lot: AuctionLot;
  onSnapshot: (snap: AppSnapshot) => void;
  onSelectLot: (lotId: string) => void;
  /** The server ties an External QR bid to this browser's session, creating one if needed. */
  onSession: (session: JoinedSession) => void;
}

export function FiberInspectorView({
  snapshot,
  lot,
  onSnapshot,
  onSelectLot,
  onSession,
}: FiberInspectorViewProps) {
  const { network, channels, rpcLogs, lastRefusals, lots } = snapshot;
  const [selectedRole, setSelectedRole] = useState<BidderRole>("bidder_a");
  const [busy, setBusy] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Concurrent External QR form
  const [extLabel, setExtLabel] = useState("External Fiber Wallet");
  const [extRebateTarget, setExtRebateTarget] = useState("");
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  const bidderChannels = channels.filter((c) => c.role !== "seller");
  const activeRoleExists = bidderChannels.some((c) => c.role === selectedRole);
  const effectiveRole: BidderRole = activeRoleExists ? selectedRole : "bidder_a";

  const handleGuidedProof = async () => {
    setBusy("guided");
    setError(null);
    setStatusNote(null);
    try {
      const startUsd = Number(lot.nextMinBidDisplay);
      const stepUsd = Number(lot.minIncrementDisplay);
      const r1 = await placeBid({
        lotId: lot.id,
        bidderRole: "bidder_a",
        bidderLabel: "Judge Seat 1",
        amountUsd: startUsd,
      });
      onSnapshot(r1.snapshot);
      const r2 = await placeBid({
        lotId: lot.id,
        bidderRole: "bidder_b",
        bidderLabel: "Judge Seat 2",
        amountUsd: Number((startUsd + stepUsd).toFixed(2)),
      });
      onSnapshot(r2.snapshot);
      const released = r2.snapshot.lots
        .find((l) => l.id === lot.id)
        ?.bids.find((b) => b.id === r1.bid.id);
      setStatusNote(
        `Live Fiber proof complete: Seat 1 locked $${startUsd.toFixed(2)} in ${r1.bid.lockLatencyMs}ms → Seat 2 locked $${(startUsd + stepUsd).toFixed(2)} in ${r2.bid.lockLatencyMs}ms → Seat 1 unlocked via cancel_invoice in ${released?.cancelLatencyMs ?? "—"}ms.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDirectBid = async () => {
    setBusy("bid");
    setError(null);
    try {
      const res = await placeBid({
        lotId: lot.id,
        bidderRole: effectiveRole,
        amountUsd: Number(lot.nextMinBidDisplay),
      });
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleMintExternalQr = async () => {
    setBusy("ext");
    setError(null);
    try {
      const res = await createExternalInvoice({
        lotId: lot.id,
        amountUsd: Number(lot.nextMinBidDisplay),
        bidderLabel: extLabel,
        rebateTarget: extRebateTarget.trim() || undefined,
      });
      onSession(res.session);
      setStatusNote(
        `Minted concurrent Hold Invoice QR for ${extLabel} ($${lot.nextMinBidDisplay}) without replacing other open QRs.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyInvoice = async (paymentHash: string, inv: string) => {
    await navigator.clipboard.writeText(inv);
    setCopiedHash(paymentHash);
    setTimeout(() => setCopiedHash(null), 1500);
  };

  return (
    <div className="space-y-8">
      {/* Honest Architecture & Testnet Asset Disclosure */}
      <section className="rounded-xl border border-emerald-500/30 bg-[#101513] p-5">
        <div className="flex items-start gap-3">
          <Info size={20} weight="bold" className="mt-0.5 shrink-0 text-emerald-400" />
          <div className="space-y-2 text-xs leading-relaxed text-zinc-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-white">
                Technical Disclosure &amp; Bounded Guarantees (Live on CKB {network.network})
              </div>
              <a
                href="/api/evidence/export?download=1"
                className="btn-press rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                Download Reproducible Show Evidence (.json)
              </a>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <div>
                <span className="font-semibold text-emerald-300">Channel asset:</span>{" "}
                {network.assetDisclosure}
              </div>
              <div>
                <span className="font-semibold text-emerald-300">Wallet model:</span>{" "}
                {network.bidderSeatsCount} managed Pudge Testnet{" "}
                <code className="font-mono">fnn {network.fnnVersion}</code> bidder seats
                for instant multi-phone testing + concurrent self-custodial External Fiber QR.
              </div>
              <div>
                <span className="font-semibold text-emerald-300">Rebate timing &amp; prior art:</span>{" "}
                Outbid rebates accrue when outbid and settle over Fiber at hammer strike
                (inspired by GBM Bid-to-Earn, adapted for fast reusable off-chain Fiber HTLCs).
              </div>
              <div>
                <span className="font-semibold text-emerald-300">Scope of guarantees &amp; seller key:</span>{" "}
                100% funded bids eliminate unpaid winning bids; observed testnet unlocks are ~70ms
                (network-dependent); adversarial suite runs 3 live Fiber RPC probes + 1 local guard;
                receipts are signed by <code className="font-mono text-zinc-200">{network.sellerKeyFingerprint}</code>.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Guided Judge Playground + Concurrent External Fiber Wallet QR */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-5 space-y-4 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">
                Guided Judge Playground
              </h2>
              <p className="text-xs text-zinc-400">
                Drive any of the {network.bidderSeatsCount} real{" "}
                <code className="font-mono text-zinc-300">fnn</code> nodes directly on lot{" "}
                <code className="font-mono text-emerald-400">{lot.id}</code>.
              </p>
            </div>
            <select
              aria-label="Select lot to inspect"
              value={lot.id}
              onChange={(e) => onSelectLot(e.target.value)}
              className="rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            >
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title} ({l.status})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {bidderChannels.map((ch) => (
              <button
                key={ch.role}
                type="button"
                onClick={() => setSelectedRole(ch.role as BidderRole)}
                className={`btn-press rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  effectiveRole === ch.role
                    ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                    : "border-white/[0.08] bg-[#0A0A0B] text-zinc-400 hover:text-white"
                }`}
              >
                {ch.label} · ${ch.spendableDisplay}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              disabled={busy !== null || lot.status !== "LIVE"}
              onClick={handleGuidedProof}
              className="btn-press col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2.5 text-xs font-bold text-[#0A0A0B] hover:bg-emerald-400 disabled:opacity-45"
            >
              <Lightning size={14} weight="bold" />
              {busy === "guided" ? "Running live HTLCs..." : "Run 2s Outbid Proof (A → B)"}
            </button>
            <button
              type="button"
              disabled={busy !== null || lot.status !== "LIVE"}
              onClick={handleDirectBid}
              className="btn-press inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2.5 text-xs font-medium text-white hover:border-emerald-500/40 disabled:opacity-45"
            >
              <Gavel size={13} weight="bold" className="text-emerald-400" />
              Bid ${lot.nextMinBidDisplay}
            </button>
            <button
              type="button"
              disabled={busy !== null || lot.status !== "LIVE"}
              onClick={async () => {
                setBusy("rival");
                try {
                  const res = await triggerRivalNow(lot.id);
                  onSnapshot(res.snapshot);
                } finally {
                  setBusy(null);
                }
              }}
              className="btn-press inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2.5 text-xs font-medium text-white hover:border-emerald-500/40 disabled:opacity-45"
            >
              <Robot size={13} weight="bold" />
              Counter-Bid
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              disabled={busy !== null || lot.status !== "LIVE" || !lot.currentLeaderBidId}
              onClick={async () => {
                setBusy("settle");
                try {
                  const res = await strikeHammerNow(lot.id);
                  onSnapshot(res.snapshot);
                } finally {
                  setBusy(null);
                }
              }}
              className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 disabled:opacity-45"
            >
              <Gavel size={13} weight="bold" />
              Strike Hammer (settle_invoice)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("reset");
                try {
                  const res = await resetLot(lot.id, true);
                  onSnapshot(res.snapshot);
                } finally {
                  setBusy(null);
                }
              }}
              className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-3 py-1.5 text-xs text-zinc-300 hover:text-white disabled:opacity-45"
            >
              <ArrowCounterClockwise size={13} weight="bold" />
              Reset Lot &amp; Rebalance All Seats
            </button>
          </div>

          {statusNote && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-3 py-2 text-xs text-emerald-300">
              {statusNote}
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-red-500/35 bg-red-950/35 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Concurrent External Fiber Wallet QR */}
        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-5 space-y-3.5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="inline-flex items-center gap-1.5 text-base font-semibold text-white">
                <QrCode size={16} weight="bold" className="text-emerald-400" />
                Concurrent External Fiber Wallet QR
              </h2>
              <p className="text-xs text-zinc-400">
                Multiple external wallets can mint &amp; pay live Hold Invoices simultaneously (up to 8 concurrent open QRs per lot).
              </p>
            </div>
            <span className="font-mono text-[11px] text-emerald-400">
              {lot.externalPendingBids.length} active
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              value={extLabel}
              onChange={(e) => setExtLabel(e.target.value)}
              placeholder="External bidder label"
              className="rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
            <input
              value={extRebateTarget}
              onChange={(e) => setExtRebateTarget(e.target.value)}
              placeholder="Optional keysend pubkey (02/03...) or fibt..."
              className="rounded-lg border border-white/[0.1] bg-[#0A0A0B] px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={busy !== null || lot.status !== "LIVE"}
            onClick={handleMintExternalQr}
            className="btn-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-45"
          >
            <QrCode size={14} weight="bold" />
            {busy === "ext"
              ? "Minting Hold Invoice..."
              : `Mint Concurrent Hold Invoice ($${lot.nextMinBidDisplay} ${network.udtSymbol})`}
          </button>

          {lot.externalPendingBids.length > 0 && (
            <div className="max-h-48 space-y-2 overflow-y-auto pt-1">
              {lot.externalPendingBids.map((pb) => (
                <div
                  key={pb.paymentHash}
                  className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2.5"
                >
                  <img
                    src={pb.qrDataUrl}
                    alt={`Hold Invoice QR for ${pb.bidderLabel}`}
                    className="h-14 w-14 shrink-0 rounded"
                  />
                  <div className="min-w-0 flex-1 font-mono text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-sans text-xs font-semibold text-white">
                        {pb.bidderLabel} · ${pb.amountDisplay}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyInvoice(pb.paymentHash, pb.invoiceAddress)}
                        className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                      >
                        {copiedHash === pb.paymentHash ? <Check size={12} /> : <Copy size={12} />}
                        {copiedHash === pb.paymentHash ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className="mt-0.5 truncate text-zinc-400">
                      {pb.invoiceAddress}
                    </div>
                    {pb.rebateTargetKind && (
                      <div className="mt-0.5 text-[10px] text-emerald-400">
                        Rebate armed via {pb.rebateTargetKind}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 4-Node Live Fiber Channel HUD */}
      <ChannelHUD channels={channels} network={network} />

      {/* 3 Live RPC Refusals + 1 Local Guard + Raw JSON-RPC Stream */}
      <AdversarialLab
        rpcLogs={rpcLogs}
        lastRefusals={lastRefusals}
        onSnapshot={onSnapshot}
      />
    </div>
  );
}
