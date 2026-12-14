import {
  Flask,
  QrCode,
  Radio,
  Storefront,
  UserCircle,
} from "@phosphor-icons/react";
import type { JoinedSession, RoomSnapshot } from "../api";
import { OutbidLogo } from "./OutbidLogo";

export type AppView = "room" | "seller" | "inspector" | "overlay";

interface HeaderProps {
  view: AppView;
  onViewChange: (v: AppView) => void;
  room: RoomSnapshot;
  session: JoinedSession | null;
  connected: boolean;
  onOpenProfile: () => void;
  onOpenShare: () => void;
}

export function Header({
  view,
  onViewChange,
  room,
  session,
  connected,
  onOpenProfile,
  onOpenShare,
}: HeaderProps) {
  const seatBadge =
    session && session.seat !== "spectator"
      ? `Seat ${session.seat === "bidder_a" ? "1" : session.seat === "bidder_b" ? "2" : "3"}`
      : session
        ? "Spectator"
        : null;

  const renderTabs = (mobile: boolean) => (
    <div
      role="tablist"
      aria-label="Outbid views"
      className={
        mobile
          ? "grid w-full grid-cols-3 rounded-lg border border-white/[0.08] bg-[#121215] p-0.5"
          : "hidden items-center rounded-lg border border-white/[0.08] bg-[#121215] p-0.5 md:inline-flex"
      }
    >
      <button
        type="button"
        role="tab"
        aria-selected={view === "room"}
        onClick={() => onViewChange("room")}
        className={`btn-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium sm:px-3 ${
          view === "room"
            ? "bg-white text-[#0A0A0B]"
            : "text-zinc-400 hover:text-white"
        }`}
      >
        <Radio size={14} weight="bold" />
        Live Drop
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === "seller"}
        onClick={() => onViewChange("seller")}
        className={`btn-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium sm:px-3 ${
          view === "seller"
            ? "bg-white text-[#0A0A0B]"
            : "text-zinc-400 hover:text-white"
        }`}
      >
        <Storefront size={14} weight="bold" />
        {mobile ? "Studio" : "Seller Studio"}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === "inspector"}
        onClick={() => onViewChange("inspector")}
        className={`btn-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium sm:px-3 ${
          view === "inspector"
            ? "bg-emerald-500/20 text-emerald-300"
            : "text-zinc-400 hover:text-white"
        }`}
      >
        <Flask size={14} weight="bold" />
        {mobile ? "Fiber" : "Fiber Inspector"}
      </button>
    </div>
  );

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0A0A0B]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-3 px-4 sm:px-6 md:h-16">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onViewChange("room")}
            className="flex items-center gap-2 text-left shrink-0"
          >
            <OutbidLogo size={34} className="shrink-0" />
            <span className="text-[17px] font-semibold tracking-tight text-white">
              Outbid
            </span>
          </button>

          <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#121215] px-2.5 py-1 text-[11px] font-medium text-zinc-300 lg:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connected ? "bg-emerald-400 animate-pulse" : "bg-red-400"
              }`}
            />
            <span className="truncate max-w-[180px]">{room.title}</span>
            <span className="text-zinc-500">·</span>
            <span className="font-mono text-emerald-400">{room.onlineCount} here</span>
          </span>
        </div>

        {renderTabs(false)}

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenProfile}
            className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121215] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-emerald-500/40 hover:text-white"
          >
            <UserCircle size={15} weight="bold" className="text-emerald-400" />
            <span className="max-w-[84px] truncate">
              {session ? session.nickname : "Join Drop"}
            </span>
            {seatBadge && (
              <span className="hidden rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 sm:inline">
                {seatBadge}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenShare}
            className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400 sm:px-3"
          >
            <QrCode size={14} weight="bold" />
            <span className="hidden sm:inline">Invite QR</span>
          </button>
        </div>
      </div>

      {/* Dedicated clean 3-tab switcher row on narrow phone viewports */}
      <div className="px-4 pb-2.5 md:hidden">{renderTabs(true)}</div>
    </header>
  );
}
