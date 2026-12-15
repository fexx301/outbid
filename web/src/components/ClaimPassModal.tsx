import { useState } from "react";
import {
  CheckCircle,
  Copy,
  Check,
  DownloadSimple,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import {
  verifyClaimPassInBrowser,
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
    preimageValid: boolean;
    manifestValid: boolean;
    hasSellerSignature: boolean;
    sellerSignatureValid: boolean;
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
    const res = await verifyClaimPassInBrowser(pass);
    setVerifyState({
      checked: true,
      preimageValid: res.preimageValid,
      manifestValid: res.manifestValid,
      hasSellerSignature: res.hasSellerSignature,
      sellerSignatureValid: res.sellerSignatureValid,
    });
  };

  const handleDownloadJson = () => {
    const portable = {
      schema: "outbid-signed-receipt/v1",
      lotId: pass.lotId,
      lotTitle: pass.lotTitle,
      sellerHandle: pass.sellerHandle ?? lot.sellerHandle,
      winnerLabel: pass.winnerLabel,
      winnerRole: pass.winnerRole,
      winningAmountDisplay: pass.winningAmountDisplay,
      udtSymbol,
      redemptionCode: pass.redemptionCode ?? lot.fulfillment?.redemptionCode,
      settledAt: pass.settledAt,
      fiberProof: {
        paymentHash: pass.paymentHash,
        paymentPreimage: pass.paymentPreimage,
      },
      signedManifest: {
        algorithm: pass.signatureAlgorithm ?? "ECDSA-P256-SHA256",
        sellerKeyFingerprint: pass.sellerKeyFingerprint,
        sellerPublicKeyJwk: pass.sellerPublicKeyJwk,
        manifestPayload: pass.manifestPayload,
        manifestSha256: pass.manifestSha256,
        sellerSignatureHex: pass.sellerSignatureHex,
      },
    };
    const blob = new Blob([JSON.stringify(portable, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `outbid-receipt-${pass.lotId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Seller-Signed Settlement Receipt"
    >
      <div className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-xl border border-emerald-500/35 bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-400">
              <ShieldCheck size={14} weight="bold" />
              HAMMER SETTLED IN {pass.settleLatencyMs}ms · ECDSA-P256 SIGNED
            </div>
            <h3 className="mt-2.5 text-xl font-semibold tracking-tight text-white">
              Seller-Signed Settlement Receipt
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              {pass.lotTitle} · Won by{" "}
              <span className="font-medium text-white">{pass.winnerLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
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
            <div className="font-mono text-[10px] text-zinc-500">Confirmed on Fiber</div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-3">
            <div className="text-[11px] text-zinc-400">Seller Net</div>
            <div className="tabular mt-1 font-mono text-lg font-semibold text-white">
              ${pass.sellerNetProceedsDisplay}
            </div>
            <div className="font-mono text-[10px] text-zinc-500">Settled on Fiber</div>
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
            <button
              type="button"
              onClick={() => handleCopy("manifest", pass.manifestSha256)}
              className="inline-flex items-center gap-1.5 text-zinc-300 hover:text-emerald-400"
            >
              <span>
                {pass.manifestSha256.slice(0, 18)}...{pass.manifestSha256.slice(-10)}
              </span>
              {copiedKey === "manifest" ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          {pass.sellerKeyFingerprint && (
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
              <span className="text-zinc-500">seller_key_id</span>
              <span className="text-zinc-200">{pass.sellerKeyFingerprint}</span>
            </div>
          )}
          {pass.sellerSignatureHex && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">ecdsa_p256_sig</span>
              <button
                type="button"
                onClick={() => handleCopy("sig", pass.sellerSignatureHex!)}
                className="inline-flex items-center gap-1.5 text-emerald-300 hover:text-emerald-200"
              >
                <span>
                  {pass.sellerSignatureHex.slice(0, 18)}...{pass.sellerSignatureHex.slice(-10)}
                </span>
                {copiedKey === "sig" ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          )}
        </div>

        <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
          What this portable receipt cryptographically binds: the seller's ECDSA P-256 key signs
          the canonical JSON manifest (<code className="font-mono text-zinc-400">lotId</code>,{" "}
          <code className="font-mono text-zinc-400">winner</code>,{" "}
          <code className="font-mono text-zinc-400">amount</code>,{" "}
          <code className="font-mono text-zinc-400">paymentHash</code>,{" "}
          <code className="font-mono text-zinc-400">sha256(redemptionCode)</code>), while{" "}
          <code className="font-mono text-zinc-400">payment_preimage</code> proves Fiber settlement.
        </p>

        {lot.rebates.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-medium text-zinc-300">
              Outbid Rebate Payouts Settled Over Fiber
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

        <div className="mt-5 flex flex-col gap-2.5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={handleOfflineVerify}
              className="btn-press inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-[#0A0A0B] hover:bg-emerald-400"
            >
              <CheckCircle size={16} weight="bold" />
              Verify Preimage, Manifest &amp; Seller Signature
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="btn-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#0A0A0B] px-3.5 py-2.5 text-xs font-medium text-white hover:border-emerald-500/40"
            >
              <DownloadSimple size={15} weight="bold" />
              Receipt .json
            </button>
          </div>

          {verifyState?.checked && (
            <div className="space-y-1 rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-3 font-mono text-[11px]">
              <div className={verifyState.preimageValid ? "text-emerald-400" : "text-red-400"}>
                {verifyState.preimageValid ? "✓" : "✗"} WebCrypto SHA-256(payment_preimage) === payment_hash
              </div>
              <div className={verifyState.manifestValid ? "text-emerald-400" : "text-red-400"}>
                {verifyState.manifestValid ? "✓" : "✗"} WebCrypto SHA-256(manifestPayload) === manifest_sha256
              </div>
              <div
                className={
                  !verifyState.hasSellerSignature
                    ? "text-amber-300"
                    : verifyState.sellerSignatureValid
                      ? "text-emerald-400"
                      : "text-red-400"
                }
              >
                {!verifyState.hasSellerSignature
                  ? "⚠ Legacy receipt settled before ECDSA-P256 seller signing"
                  : verifyState.sellerSignatureValid
                    ? `✓ WebCrypto ECDSA-P256 Seller Signature verified (${pass.sellerKeyFingerprint})`
                    : "✗ WebCrypto ECDSA-P256 Seller Signature invalid"}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
