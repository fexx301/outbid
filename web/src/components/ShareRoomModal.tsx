import { useEffect, useState } from "react";
import { Check, Copy, QrCode, Users, X } from "@phosphor-icons/react";
import QRCode from "qrcode";
import type { RoomSnapshot } from "../api";

interface ShareRoomModalProps {
  room: RoomSnapshot;
  onClose: () => void;
}

export function ShareRoomModal({ room, onClose }: ShareRoomModalProps) {
  const [qrUrl, setQrUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const shareLink = `${window.location.origin}/drop/${room.code}`;

  useEffect(() => {
    void QRCode.toDataURL(shareLink, {
      margin: 2,
      width: 240,
      color: { dark: "#0A0A0B", light: "#FAFAFA" },
    }).then(setQrUrl);
  }, [shareLink]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(shareLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Invite participants to drop room"
    >
      <div className="w-full max-w-md rounded-xl border border-emerald-500/35 bg-[#121215] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              <QrCode size={14} weight="bold" />
              Room {room.code}
            </div>
            <h3 className="mt-1 text-lg font-semibold text-white">
              Invite People to Compete Live
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Scan on up to 3 phones to join independent Fiber testnet seats, or watch &amp; bid via External QR.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite modal"
            className="btn-press rounded-lg border border-white/[0.08] bg-[#0A0A0B] p-2 text-zinc-400 hover:text-white"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center rounded-xl border border-white/[0.08] bg-[#0A0A0B] p-5">
          {qrUrl ? (
            <img
              src={qrUrl}
              alt={`QR code for ${shareLink}`}
              className="h-48 w-48 rounded-lg"
            />
          ) : (
            <div className="h-48 w-48 animate-pulse rounded-lg bg-zinc-900" />
          )}

          <div className="mt-4 flex w-full items-center gap-2">
            <div className="flex-1 truncate rounded-lg border border-white/[0.08] bg-[#121215] px-3 py-2 font-mono text-xs text-emerald-300">
              {shareLink}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#0A0A0B] hover:bg-emerald-400"
            >
              {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="bold" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
              <Users size={13} weight="bold" className="text-emerald-400" />
              Live Testnet Seats ({room.seats.filter((s) => s.occupied).length}/{room.seats.length} claimed)
            </span>
            <span className="font-mono text-[11px]">{room.onlineCount} online</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {room.seats.map((s, idx) => (
              <div
                key={s.role}
                className={`rounded-lg border px-2.5 py-2 text-center ${
                  s.occupied
                    ? "border-emerald-500/35 bg-emerald-500/10"
                    : "border-white/[0.08] bg-[#0A0A0B]"
                }`}
              >
                <div className="font-mono text-[10px] text-zinc-500">Seat {idx + 1}</div>
                <div className="mt-0.5 truncate text-xs font-medium text-white">
                  {s.occupied ? s.nickname : "Open"}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
