import { useState } from "react";
import {
  CheckCircle,
  Copy,
  Check,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import {
  verifyPreimageInBrowser,
  type AuctionLot,
} from "../api";

interface ClaimPassModalProps {
  lot: AuctionLot;
  udtSymbol: string;
  onClose: () => void;
}

export function ClaimPassModal({ lot, udtSymbol, onClose }: ClaimPassModalProps) {
  const [verifyState, setVerifyState] = useState<{
    checked: boolean;
    valid: boolean;
    computedHex: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!lot.claimPass) return null;
  const pass = lot.claimPass;

  const handleCopy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleOfflineVerify = async () => {
    const res = await verifyPreimageInBrowser(
      pass.paymentPreimage,
      pass.paymentHash
    );
    setVerifyState({ checked: true, ...res });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Winner Claim Pass"
    >
      <div className="w-full max-w-xl rounded-xl border border-emerald-500/35 bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-400">
              <ShieldCheck size={14} weight="bold" />
              HAMMER SETTLED IN {pass.settleLatencyMs}ms
            </div>
            <h3 className="mt-2.5 text-xl font-semibold tracking-tight text-white">
              Cryptographic Claim Pass
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              {pass.lotTitle} · Won by{" "}
              <span className="font-medium text-white">{pass.winnerLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close claim pass"
            className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2 text-zinc-400 hover:text-white"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-3">
            <div className="text-[11px] text-zinc-400">Winning Hammer</div>
            <div className="tabular mt-1 font-mono text-lg font-semibold text-white">
              ${pass.winningAmountDisplay}
            </div>
            <div className="font-mono text-[10px] text-zinc-500">{udtSymbol}</div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-3">
            <div className="text-[11px] text-zinc-400">Rebates Paid</div>
            <div className="tabular mt-1 font-mono text-lg font-semibold text-emerald-400">
              ${pass.totalRebatesDistributedDisplay}
            </div>
            <div className="font-mono text-[10px] text-zinc-500">0x0 Fiber fee</div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-3">
            <div className="text-[11px] text-zinc-400">Seller Net</div>
            <div className="tabular mt-1 font-mono text-lg font-semibold text-white">
              ${pass.sellerNetProceedsDisplay}
            </div>
            <div className="font-mono text-[10px] text-zinc-500">Instant, final</div>
          </div>
        </div>

        <div className="mt-4 space-y-2.5 rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-3.5 font-mono text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-500">payment_hash</span>
            <button
              type="button"
              onClick={() => handleCopy("hash", pass.paymentHash)}
              className="inline-flex items-center gap-1.5 text-zinc-200 hover:text-emerald-400"
            >
              <span>
                {pass.paymentHash.slice(0, 18)}...{pass.paymentHash.slice(-10)}
              </span>
              {copiedKey === "hash" ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-500">payment_preimage</span>
            <button
              type="button"
              onClick={() => handleCopy("preimage", pass.paymentPreimage)}
              className="inline-flex items-center gap-1.5 text-emerald-300 hover:text-emerald-200"
            >
              <span>
                {pass.paymentPreimage.slice(0, 18)}...{pass.paymentPreimage.slice(-10)}
              </span>
              {copiedKey === "preimage" ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-500">manifest_sha256</span>
            <span className="text-zinc-300">
              {pass.manifestSha256.slice(0, 18)}...{pass.manifestSha256.slice(-10)}
            </span>
          </div>
        </div>

        {lot.rebates.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-medium text-zinc-300">
              Outbid Rebate Payouts Streamed Over Fiber
            </div>
            <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
              {lot.rebates.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0A0A0B] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white">{r.bidderLabel}</span>
                    <span className="ml-2 font-mono text-[11px] text-zinc-500">
                      {r.fromBidJumpDisplay}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-emerald-400">+${r.amountDisplay}</span>
                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                      {r.status === "PAID"
                        ? `${r.payoutMode === "keysend" ? "KEYSEND " : ""}PAID ${r.paidLatencyMs ?? ""}ms`
                        : r.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={handleOfflineVerify}
            className="btn-press inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-[#0A0A0B] hover:bg-emerald-400"
          >
            <CheckCircle size={16} weight="bold" />
            Verify SHA-256 Preimage Locally
          </button>

          {verifyState?.checked && (
            <div
              className={`font-mono text-xs ${
                verifyState.valid ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {verifyState.valid
                ? "VERIFIED: WebCrypto SHA-256(preimage) === payment_hash"
                : "MISMATCH"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
