import {
  Broadcast,
  DeviceMobile,
  Flask,
  Gavel,
  Plus,
  QrCode,
  User,
  Users,
} from "@phosphor-icons/react";
import type { AppSnapshot, BidderRole } from "../api";
import type { ViewMode } from "./ConsumerOverlayView";

export type ActivePersona = BidderRole | "external";

interface HeaderProps {
  network: AppSnapshot["network"];
  persona: ActivePersona;
  onPersonaChange: (p: ActivePersona) => void;
  viewMode: ViewMode;
  onViewModeChange: (v: ViewMode) => void;
  onOpenCreate: () => void;
  connected: boolean;
}

export function Header({
  network,
  persona,
  onPersonaChange,
  viewMode,
  onViewModeChange,
  onOpenCreate,
  connected,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-16 border-b border-white/[0.08] bg-[#0A0A0B]/95 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
            <Gavel size={19} weight="bold" />
          </div>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[17px] font-semibold tracking-tight text-white">
              Outbid
            </span>
            <span className="hidden items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#121215] px-2.5 py-1 font-mono text-[11px] text-zinc-300 sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connected ? "bg-emerald-400" : "bg-red-400"
                }`}
              />
              <span>
                Fiber {network.fnnVersion} · {network.network} · {network.udtSymbol}
              </span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Display mode"
            className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#121215] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "lab"}
              onClick={() => onViewModeChange("lab")}
              className={`btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium ${
                viewMode === "lab"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Flask size={14} weight="bold" />
              Proof Lab
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode !== "lab"}
              onClick={() => onViewModeChange("mobile")}
              className={`btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium ${
                viewMode !== "lab"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <DeviceMobile size={14} weight="bold" />
              Mobile / OBS
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Active bidder wallet"
            className="hidden items-center rounded-lg border border-white/[0.08] bg-[#121215] p-0.5 lg:flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={persona === "bidder_a"}
              onClick={() => onPersonaChange("bidder_a")}
              className={`btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                persona === "bidder_a"
                  ? "bg-white text-[#0A0A0B]"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <User size={14} weight="bold" />
              Judge (Node A)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={persona === "bidder_b"}
              onClick={() => onPersonaChange("bidder_b")}
              className={`btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                persona === "bidder_b"
                  ? "bg-white text-[#0A0A0B]"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Users size={14} weight="bold" />
              Rival (Node B)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={persona === "external"}
              onClick={() => onPersonaChange("external")}
              className={`btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                persona === "external"
                  ? "bg-white text-[#0A0A0B]"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <QrCode size={14} weight="bold" />
              External QR
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenCreate}
            className="btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.12] bg-[#16161A] px-3.5 py-2 text-xs font-medium text-white hover:border-white/25 hover:bg-[#1D1D22]"
          >
            <Plus size={14} weight="bold" />
            New Drop
          </button>

          <span
            title={connected ? "Live SSE connected" : "Reconnecting"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#121215] text-emerald-400 md:hidden"
          >
            <Broadcast size={16} weight="bold" />
          </span>
        </div>
      </div>
    </header>
  );
}
