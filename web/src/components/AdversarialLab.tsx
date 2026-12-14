import { useState } from "react";
import {
  CheckCircle,
  Lightning,
  ShieldWarning,
  TerminalWindow,
  WarningOctagon,
} from "@phosphor-icons/react";
import {
  runRefusalTest,
  type AppSnapshot,
  type RefusalCode,
  type RefusalResult,
  type RpcLogEntry,
} from "../api";

interface AdversarialLabProps {
  rpcLogs: RpcLogEntry[];
  lastRefusals: RefusalResult[];
  onSnapshot: (snap: AppSnapshot) => void;
}

const REFUSAL_SCENARIOS: Array<{
  code: RefusalCode;
  kind: "live_fiber_rpc" | "local_arithmetic_guard";
  label: string;
  desc: string;
}> = [
  {
    code: "UNFUNDED_HTLC_TIMEOUT",
    kind: "live_fiber_rpc",
    label: "Unfunded Bid Blocked",
    desc: "Attempts settle_invoice on an unpaid Hold Invoice directly on fnn. Proves fnn rejects (-32000 Invoice is still open) and Lock-Before-Cancel holds.",
  },
  {
    code: "WRONG_PREIMAGE_SETTLE",
    kind: "live_fiber_rpc",
    label: "Forged Preimage",
    desc: "Locks real $1.00 from Seat 2 on fnn, attempts settle_invoice with wrong 32-byte secret, proves Hash mismatch + clean cancel_invoice refund.",
  },
  {
    code: "CONCURRENT_BID_SUPERSEDED",
    kind: "live_fiber_rpc",
    label: "Simultaneous Bid Race",
    desc: "Fires parallel $1.50 Hold Invoices from Seat 1 & Seat 2 via Promise.all. Proves CAS cancels loser (InvoiceCancelled) with zero stuck TLCs.",
  },
  {
    code: "INCREMENT_BELOW_REBATE_FLOOR",
    kind: "local_arithmetic_guard",
    label: "Increment & Self-Outbid Floor",
    desc: "Local pre-invoice arithmetic guard: rejects sub-minimum bids and verifies solo self-outbidding incurs a net loss (does not claim to eliminate multi-party collusion).",
  },
];

export function AdversarialLab({
  rpcLogs,
  lastRefusals,
  onSnapshot,
}: AdversarialLabProps) {
  const [runningCode, setRunningCode] = useState<RefusalCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async (code: RefusalCode) => {
    setRunningCode(code);
    setError(null);
    try {
      const res = await runRefusalTest(code);
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningCode(null);
    }
  };

  return (
    <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-6">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">
            Adversarial Refusal Suite
          </h2>
          <p className="text-sm text-zinc-400">
            3 live on-wire{" "}
            <code className="font-mono text-xs text-zinc-300">fnn v0.10.1</code>{" "}
            RPC refusal probes + 1 local pre-invoice arithmetic guard.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {REFUSAL_SCENARIOS.map((sc) => {
            const latest = lastRefusals.find((r) => r.code === sc.code);
            const busy = runningCode === sc.code;
            const isLiveRpc = sc.kind === "live_fiber_rpc";
            return (
              <div
                key={sc.code}
                className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#121215] p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide ${
                        isLiveRpc
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {isLiveRpc ? "Live Fiber RPC" : "Local Guard"}
                    </span>
                    {latest && (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          latest.passed
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-red-500/15 text-red-400"
                        }`}
                      >
                        {latest.passed ? (
                          <CheckCircle size={11} weight="bold" />
                        ) : (
                          <WarningOctagon size={11} weight="bold" />
                        )}
                        {latest.passed ? `PASS ${latest.latencyMs}ms` : "FAIL"}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                    <ShieldWarning size={15} weight="bold" className="text-emerald-400" />
                    {sc.label}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {sc.desc}
                  </p>
                </div>

                <div className="mt-3 space-y-2">
                  {latest && (
                    <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-2.5 font-mono text-[11px] text-zinc-300">
                      <div className="text-emerald-400">{latest.code}</div>
                      <div className="mt-1 text-zinc-400">{latest.summary}</div>
                      {latest.rawFiberError && (
                        <div className="mt-1 truncate text-zinc-500">
                          fnn: {latest.rawFiberError}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={runningCode !== null}
                    onClick={() => handleRun(sc.code)}
                    className="btn-press inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#17171B] px-3 py-2 text-xs font-medium text-white hover:border-emerald-500/50 hover:bg-[#1C1C22] disabled:opacity-50"
                  >
                    <Lightning size={13} weight="bold" className="text-emerald-400" />
                    {busy
                      ? "Running..."
                      : isLiveRpc
                        ? "Run Live RPC Refusal"
                        : "Run Local Guard Check"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </div>

      <div className="flex flex-col rounded-xl border border-white/[0.08] bg-[#121215] lg:col-span-6">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2">
            <TerminalWindow size={16} weight="bold" className="text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">
              Live Fiber JSON-RPC Stream
            </h3>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            {rpcLogs.length} calls captured
          </span>
        </div>

        <div className="max-h-[440px] flex-1 divide-y divide-white/[0.05] overflow-y-auto font-mono text-[11px]">
          {rpcLogs.length === 0 ? (
            <div className="p-6 text-center text-zinc-500">
              Place a bid or run an RPC probe to inspect live `new_invoice`,
              `send_payment`, `cancel_invoice`, and `settle_invoice` calls.
            </div>
          ) : (
            rpcLogs.map((log) => (
              <div key={log.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        log.ok
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-red-500/15 text-red-400"
                      }`}
                    >
                      {log.role}
                    </span>
                    <span className="font-semibold text-white">{log.method}</span>
                    <span className="truncate text-zinc-400">{log.summary}</span>
                  </div>
                  <span className="tabular shrink-0 text-zinc-500">
                    {log.durationMs}ms
                  </span>
                </div>
                {log.error && (
                  <div className="mt-1 text-red-400">error: {log.error}</div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
