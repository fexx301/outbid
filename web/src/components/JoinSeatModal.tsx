import { useState } from "react";
import { UserCircle, Users, X } from "@phosphor-icons/react";
import {
  joinRoom,
  switchRoomSeat,
  type AppSnapshot,
  type BidderRole,
  type JoinedSession,
  type RoomSnapshot,
} from "../api";

interface JoinSeatModalProps {
  room: RoomSnapshot;
  session: JoinedSession | null;
  onJoined: (session: JoinedSession, snapshot: AppSnapshot) => void;
  onClose: () => void;
}

const QUICK_NAMES = ["Ada", "Tobi", "Femi", "Maya", "Kofi", "Sora"];

export function JoinSeatModal({
  room,
  session,
  onJoined,
  onClose,
}: JoinSeatModalProps) {
  const [nickname, setNickname] = useState(session?.nickname ?? "");
  const [preferredSeat, setPreferredSeat] = useState<BidderRole | "spectator" | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cleanName = nickname.trim() || QUICK_NAMES[Math.floor(Math.random() * QUICK_NAMES.length)];
      if (session && preferredSeat !== "auto" && preferredSeat !== session.seat) {
        const res = await switchRoomSeat({
          sessionId: session.sessionId,
          seat: preferredSeat,
          allowTakeover: false,
        });
        if (cleanName !== res.session.nickname) {
          const renamed = await joinRoom({
            sessionId: res.session.sessionId,
            nickname: cleanName,
          });
          onJoined(renamed.session, renamed.snapshot);
        } else {
          onJoined(res.session, res.snapshot);
        }
      } else {
        const res = await joinRoom({
          sessionId: session?.sessionId,
          nickname: cleanName,
          preferredSeat: preferredSeat === "auto" ? undefined : preferredSeat,
        });
        onJoined(res.session, res.snapshot);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Join live auction room"
    >
      <div className="w-full max-w-md rounded-xl border border-emerald-500/35 bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              <UserCircle size={14} weight="bold" />
              {room.title}
            </div>
            <h3 className="mt-1 text-lg font-semibold text-white">
              {session ? "Update Name or Seat" : "Pick Your Display Name"}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Claims an open Pudge Testnet Fiber wallet seat ($25.00 live channel) so you can bid against others in real time.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2 text-zinc-400 hover:text-white"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="space-y-2">
            <label htmlFor="join-nickname" className="text-xs font-medium text-zinc-300">
              Display name
            </label>
            <input
              id="join-nickname"
              autoFocus
              maxLength={24}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="e.g. Ada, Tobi, Femi..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#0A0A0B] px-3 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NAMES.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setNickname(name)}
                  className="rounded-md border border-white/[0.08] bg-[#0A0A0B] px-2.5 py-1 text-xs text-zinc-300 hover:border-emerald-500/40 hover:text-white"
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
                <Users size={13} weight="bold" className="text-emerald-400" />
                Select Testnet Seat
              </span>
              <span className="font-mono text-[10px]">Each seat = real fnn node</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPreferredSeat("auto")}
                className={`rounded-lg border px-3 py-2 text-left text-xs ${
                  preferredSeat === "auto"
                    ? "border-emerald-500 bg-emerald-500/12 text-white"
                    : "border-white/[0.08] bg-[#0A0A0B] text-zinc-400"
                }`}
              >
                <div className="font-semibold">Auto-assign open seat</div>
                <div className="text-[10px] text-zinc-400">Fastest join</div>
              </button>

              {room.seats.map((s, i) => {
                const isMine = session?.seat === s.role;
                const takenByOther = s.occupied && !isMine;
                return (
                  <button
                    key={s.role}
                    type="button"
                    disabled={takenByOther}
                    onClick={() => setPreferredSeat(s.role)}
                    className={`rounded-lg border px-3 py-2 text-left text-xs disabled:opacity-45 ${
                      preferredSeat === s.role
                        ? "border-emerald-500 bg-emerald-500/12 text-white"
                        : "border-white/[0.08] bg-[#0A0A0B] text-zinc-300"
                    }`}
                  >
                    <div className="font-semibold">Seat {i + 1}</div>
                    <div className="truncate text-[10px] text-zinc-400">
                      {isMine ? "Your current seat" : takenByOther ? `Held by ${s.nickname}` : "Open · $25 ready"}
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setPreferredSeat("spectator")}
                className={`rounded-lg border px-3 py-2 text-left text-xs ${
                  preferredSeat === "spectator"
                    ? "border-emerald-500 bg-emerald-500/12 text-white"
                    : "border-white/[0.08] bg-[#0A0A0B] text-zinc-400"
                }`}
              >
                <div className="font-semibold">Watch as Spectator</div>
                <div className="text-[10px] text-zinc-400">React &amp; follow live</div>
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/35 bg-red-950/35 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-press w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-[#0A0A0B] hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? "Joining..." : session ? "Save Seat & Name" : "Enter Live Drop"}
          </button>
        </form>
      </div>
    </div>
  );
}
