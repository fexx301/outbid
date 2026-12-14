import { ArrowSquareOut, LockKey, LockOpen, Swap } from "@phosphor-icons/react";
import type { AppSnapshot, ChannelSnapshot } from "../api";

interface ChannelHUDProps {
  channels: ChannelSnapshot[];
  network: AppSnapshot["network"];
}

function outpointTxHash(outpoint: string | null): string | null {
  if (!outpoint || !outpoint.startsWith("0x") || outpoint.length < 66) return null;
  return outpoint.slice(0, 66);
}

export function ChannelHUD({ channels, network }: ChannelHUDProps) {
  const explorerBase = network.ckbExplorerBase?.replace(/\/$/, "");
  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">
            Live Dual-Funded Fiber UDT Channels ({channels.length} Active Nodes)
          </h2>
          <p className="text-sm text-zinc-400">
            Real-time balances read directly from{" "}
            <code className="font-mono text-xs text-zinc-300">
              fnn {network.fnnVersion}
            </code>{" "}
            via <code className="font-mono text-xs text-zinc-300">list_channels</code>. Spendable ={" "}
            <code className="font-mono text-xs text-emerald-400">
              local_balance - offered_tlc_balance
            </code>
            .
          </p>
        </div>
        {network.fundingTxHash && (
          <div className="font-mono text-[11px] text-zinc-500">
            Mint / Funding TX:{" "}
            {explorerBase ? (
              <a
                href={`${explorerBase}/transaction/${network.fundingTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
              >
                <span>
                  {network.fundingTxHash.slice(0, 14)}...{network.fundingTxHash.slice(-8)}
                </span>
                <ArrowSquareOut size={12} weight="bold" />
              </a>
            ) : (
              <span className="text-zinc-300">
                {network.fundingTxHash.slice(0, 14)}...{network.fundingTxHash.slice(-8)}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {channels.map((ch) => {
          const hasLock = BigInt(ch.offeredTlcUnits) > 0n;
          const hasIncoming = BigInt(ch.receivedTlcUnits) > 0n;
          const chTxHash = outpointTxHash(ch.outpoint);
          return (
            <div
              key={`${ch.role}-${ch.channelId}`}
              className={`rounded-xl border p-4 transition-colors duration-200 ${
                hasLock
                  ? "border-emerald-500/40 bg-emerald-950/15"
                  : "border-white/[0.08] bg-[#121215]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-white">
                  {ch.label}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.08] bg-[#0A0A0B] px-2 py-0.5 font-mono text-[10px] text-emerald-400">
                  {ch.stateName}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-2.5">
                  <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                    <LockOpen size={12} weight="bold" className="text-emerald-400" />
                    Spendable
                  </div>
                  <div className="tabular mt-1 font-mono text-lg font-semibold text-white">
                    ${ch.spendableDisplay}
                  </div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {ch.udtSymbol} ready
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0B] p-2.5">
                  <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                    <LockKey
                      size={12}
                      weight="bold"
                      className={hasLock || hasIncoming ? "text-emerald-400" : "text-zinc-500"}
                    />
                    {ch.role === "seller" ? "Incoming" : "Locked"}
                  </div>
                  <div
                    className={`tabular mt-1 font-mono text-lg font-semibold ${
                      hasLock || hasIncoming ? "text-emerald-400" : "text-zinc-400"
                    }`}
                  >
                    ${ch.role === "seller" ? ch.receivedTlcDisplay : ch.offeredTlcDisplay}
                  </div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    Local ${ch.localDisplay}
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5 font-mono text-[11px] text-zinc-500">
                <span className="inline-flex items-center gap-1">
                  <Swap size={12} />
                  {ch.channelId.slice(0, 10)}...
                </span>
                {explorerBase && chTxHash ? (
                  <a
                    href={`${explorerBase}/transaction/${chTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                  >
                    <span>CKB Explorer</span>
                    <ArrowSquareOut size={12} weight="bold" />
                  </a>
                ) : (
                  <span>pubkey {ch.pubkey.slice(0, 10)}...</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
