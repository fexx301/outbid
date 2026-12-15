import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchState,
  heartbeatRoom,
  joinRoom,
  SELLER_KEY_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  withViewerQuery,
  type AppSnapshot,
  type AuctionLot,
  type JoinedSession,
} from "./api";
import { Header, type AppView } from "./components/Header";
import { LiveRoomView } from "./components/LiveRoomView";
import { SellerStudioView } from "./components/SellerStudioView";
import { FiberInspectorView } from "./components/FiberInspectorView";
import { ClaimPassModal } from "./components/ClaimPassModal";
import { CreateLotModal } from "./components/CreateLotModal";
import { ShareRoomModal } from "./components/ShareRoomModal";
import { JoinSeatModal } from "./components/JoinSeatModal";
import { AutopilotModal } from "./components/AutopilotModal";
import { OutbidLogo } from "./components/OutbidLogo";

// A seller opens Seller Studio once with ?key=…; keep it on this device and take it out of the address bar.
(() => {
  const url = new URL(window.location.href);
  const key = url.searchParams.get("key");
  if (!key) return;
  try {
    localStorage.setItem(SELLER_KEY_STORAGE_KEY, key);
  } catch {
    // ignore storage errors
  }
  url.searchParams.delete("key");
  window.history.replaceState({}, "", url.toString());
})();

function loadStoredSession(): JoinedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JoinedSession;
    if (parsed && typeof parsed.sessionId === "string" && typeof parsed.nickname === "string") {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveStoredSession(sess: JoinedSession | null): void {
  try {
    if (!sess) localStorage.removeItem(SESSION_STORAGE_KEY);
    else localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sess));
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const [view, setView] = useState<AppView>(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "seller" || v === "inspector" || v === "overlay") return v;
    if (v === "lab") return "inspector";
    return "room";
  });

  const [selectedLotId, setSelectedLotId] = useState<string>(() => {
    const q = new URLSearchParams(window.location.search).get("lot");
    return q || "";
  });
  const lastRoomActiveLotRef = useRef<string>("");

  const [session, setSession] = useState<JoinedSession | null>(() => loadStoredSession());
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAutopilotModal, setShowAutopilotModal] = useState(false);

  const handleViewChange = (next: AppView) => {
    setView(next);
    const url = new URL(window.location.href);
    if (next === "room") {
      url.searchParams.delete("view");
    } else {
      url.searchParams.set("view", next);
    }
    window.history.replaceState({}, "", url.toString());
  };

  const applySnapshot = (next: AppSnapshot) => {
    setClockOffsetMs(next.serverTimeMs - Date.now());
    setSnapshot(next);

    // Follow multi-lot show auto-advance cleanly in Live Drop & OBS Overlay views
    const roomActive = next.room.activeLotId;
    if (roomActive && roomActive !== lastRoomActiveLotRef.current) {
      const prevActive = lastRoomActiveLotRef.current;
      lastRoomActiveLotRef.current = roomActive;
      setSelectedLotId((curr) => (!curr || curr === prevActive ? roomActive : curr));
    }

    // Keep local session seat synchronized with server room truth
    setSession((curr) => {
      if (!curr) return null;
      const matchingSeat = next.room.seats.find((s) => s.sessionId === curr.sessionId);
      if (matchingSeat && curr.seat !== matchingSeat.role) {
        const updated: JoinedSession = {
          ...curr,
          seat: matchingSeat.role,
          nickname: matchingSeat.nickname,
        };
        saveStoredSession(updated);
        return updated;
      }
      return curr;
    });
  };

  // Re-register stored session with server on page load/refresh
  useEffect(() => {
    const stored = loadStoredSession();
    if (!stored) return;
    void joinRoom({
      sessionId: stored.sessionId,
      nickname: stored.nickname,
      preferredSeat: stored.seat,
    })
      .then((res) => {
        setSession(res.session);
        saveStoredSession(res.session);
        applySnapshot(res.snapshot);
      })
      .catch(() => {
        // If preferred seat was taken while away, rejoin auto-assigned
        void joinRoom({ sessionId: stored.sessionId, nickname: stored.nickname })
          .then((res) => {
            setSession(res.session);
            saveStoredSession(res.session);
            applySnapshot(res.snapshot);
          })
          .catch(() => {});
      });
  }, []);

  // Keep session heartbeat alive every 20s
  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => {
      void heartbeatRoom(session.sessionId).catch(() => {});
    }, 20_000);
    return () => clearInterval(id);
  }, [session?.sessionId]);

  useEffect(() => {
    let active = true;
    fetchState()
      .then((snap) => {
        if (!active) return;
        applySnapshot(snap);
        setConnected(true);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      });

    // Snapshots are redacted per viewer, so reconnect as whoever is now joined.
    const es = new EventSource(withViewerQuery("/api/stream"));
    es.addEventListener("snapshot", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as AppSnapshot;
        applySnapshot(parsed);
        setConnected(true);
        setLoadError(null);
      } catch {
        // ignore malformed chunk
      }
    });
    es.onerror = () => setConnected(false);

    return () => {
      active = false;
      es.close();
    };
  }, [session?.sessionId]);

  const currentLot: AuctionLot | undefined = useMemo(() => {
    if (!snapshot) return undefined;
    return (
      snapshot.lots.find((l) => l.id === selectedLotId) ??
      snapshot.lots.find((l) => l.id === snapshot.room.activeLotId) ??
      snapshot.lots[0]
    );
  }, [snapshot, selectedLotId]);

  if (loadError && !snapshot) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#0A0A0B] p-6">
        <div className="max-w-md rounded-xl border border-red-500/30 bg-[#121215] p-6 text-center">
          <h1 className="text-lg font-semibold text-white">Fiber Cluster Offline</h1>
          <p className="mt-2 text-sm text-zinc-400">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!snapshot || !currentLot) {
    return (
      <div className="min-h-[100dvh] bg-[#0A0A0B] p-6">
        <div className="mx-auto max-w-[1360px] animate-pulse space-y-6">
          <div className="h-14 rounded-xl bg-[#121215]" />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="h-[460px] rounded-xl bg-[#121215] lg:col-span-7" />
            <div className="h-[460px] rounded-xl bg-[#121215] lg:col-span-5" />
          </div>
        </div>
      </div>
    );
  }

  // Standalone Clean OBS / TikTok LIVE Broadcast Browser Source (?view=overlay)
  if (view === "overlay") {
    const activeOverlayLot =
      snapshot.lots.find((l) => l.id === snapshot.room.activeLotId) ?? currentLot;
    const leader = activeOverlayLot.bids.find(
      (b) => b.id === activeOverlayLot.currentLeaderBidId
    );
    const remainingSecs =
      activeOverlayLot.status === "SETTLED"
        ? 0
        : activeOverlayLot.endsAt !== null
          ? Math.max(0, Math.ceil((activeOverlayLot.endsAt - (Date.now() + clockOffsetMs)) / 1000))
          : activeOverlayLot.durationSecs;
    const m = String(Math.floor(remainingSecs / 60)).padStart(2, "0");
    const s = String(remainingSecs % 60).padStart(2, "0");

    return (
      <div className="flex min-h-[100dvh] items-end justify-start bg-transparent p-8">
        <div className="flex w-full max-w-xl items-center gap-4 rounded-2xl border border-emerald-500/50 bg-[#0A0A0B]/92 p-4 shadow-2xl backdrop-blur-md">
          <img
            src={activeOverlayLot.imageUrl}
            alt={activeOverlayLot.title}
            className="h-20 w-20 shrink-0 rounded-xl border border-white/10 object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px]">
              <OutbidLogo size={18} />
              <span className="font-mono font-semibold text-emerald-400">
                OUTBID LIVE · {snapshot.room.onlineCount} HERE
              </span>
              <span className="text-zinc-500">·</span>
              <span className="font-mono text-zinc-300">
                {activeOverlayLot.sellerHandle}
              </span>
            </div>
            <div className="mt-1 truncate text-lg font-bold text-white">
              {activeOverlayLot.title}
            </div>
            <div className="mt-0.5 font-mono text-xs text-zinc-300">
              {leader
                ? `Leading: ${leader.bidderLabel} (${leader.lockLatencyMs}ms funded)`
                : snapshot.showMetrics.settlementAttempts > 0
                  ? `Funded Fiber Hold-Invoice Auction · ${snapshot.showMetrics.settlementRatePct}% settled`
                  : "Funded Fiber Hold-Invoice Auction · Every bid backed"}
            </div>
          </div>
          <div className="shrink-0 text-right font-mono">
            <div className="rounded-md border border-white/10 bg-[#121215] px-2 py-0.5 text-xs text-white">
              {m}:{s}
            </div>
            <div className="tabular mt-1.5 text-2xl font-extrabold text-emerald-400">
              ${leader ? activeOverlayLot.currentPriceDisplay : activeOverlayLot.startPriceDisplay}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#0A0A0B] text-[#FAFAFA]">
      <Header
        view={view}
        onViewChange={handleViewChange}
        room={snapshot.room}
        session={session}
        connected={connected}
        onOpenProfile={() => setShowJoinModal(true)}
        onOpenShare={() => setShowShareModal(true)}
      />

      <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6">
        {view === "room" && (
          <LiveRoomView
            snapshot={snapshot}
            lot={currentLot}
            session={session}
            clockOffsetMs={clockOffsetMs}
            onSnapshot={applySnapshot}
            onSelectLot={(id) => {
              setSelectedLotId(id);
              const url = new URL(window.location.href);
              url.searchParams.set("lot", id);
              window.history.replaceState({}, "", url.toString());
            }}
            onOpenJoin={() => setShowJoinModal(true)}
            onOpenShare={() => setShowShareModal(true)}
            onOpenClaimPass={() => setShowClaimModal(true)}
            onOpenInspector={() => handleViewChange("inspector")}
            onOpenAutopilot={() => setShowAutopilotModal(true)}
          />
        )}

        {view === "seller" && (
          <SellerStudioView
            snapshot={snapshot}
            onSnapshot={applySnapshot}
            onOpenCreate={() => setShowCreateModal(true)}
            onOpenShare={() => setShowShareModal(true)}
            onLaunchOverlay={() => handleViewChange("overlay")}
            onInspectLot={(lotId) => {
              setSelectedLotId(lotId);
              handleViewChange("room");
            }}
          />
        )}

        {view === "inspector" && (
          <FiberInspectorView
            snapshot={snapshot}
            lot={currentLot}
            onSnapshot={applySnapshot}
            onSelectLot={(id) => setSelectedLotId(id)}
            onSession={(sess) => {
              setSession(sess);
              saveStoredSession(sess);
            }}
          />
        )}

        <footer className="mt-10 flex flex-col gap-2 border-t border-white/[0.08] py-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
          <div>
            Outbid · Built on Nervos CKB &amp; Fiber Network ({snapshot.network.fnnVersion}).{" "}
            {snapshot.network.assetDisclosure}.
          </div>
          <div className="font-mono text-[11px] text-zinc-600">
            UDT {snapshot.network.udtCodeHash.slice(0, 14)}... · Room {snapshot.room.code}
          </div>
        </footer>
      </main>

      {showJoinModal && (
        <JoinSeatModal
          room={snapshot.room}
          session={session}
          onJoined={(sess, snap) => {
            setSession(sess);
            saveStoredSession(sess);
            applySnapshot(snap);
          }}
          onClose={() => setShowJoinModal(false)}
        />
      )}

      {showShareModal && (
        <ShareRoomModal
          room={snapshot.room}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {showClaimModal && currentLot.claimPass && (
        <ClaimPassModal
          lot={currentLot}
          udtSymbol={snapshot.network.udtSymbol}
          onClose={() => setShowClaimModal(false)}
        />
      )}

      {showCreateModal && (
        <CreateLotModal
          defaultHostHandle={snapshot.room.hostHandle}
          onCreated={(lot, snap) => {
            setSelectedLotId(lot.id);
            applySnapshot(snap);
          }}
          onClose={() => setShowCreateModal(false)}
        />
      )}

      {showAutopilotModal && session && session.seat !== "spectator" && (
        <AutopilotModal
          lots={snapshot.lots}
          session={session}
          role={session.seat}
          availableBalanceDisplay={
            snapshot.channels.find((c) => c.role === session.seat)?.spendableDisplay ?? "25.00"
          }
          udtSymbol={snapshot.network.udtSymbol}
          existingPlan={
            snapshot.autopilotPlans.find((p) => p.role === session.seat) ?? null
          }
          onSnapshot={applySnapshot}
          onClose={() => setShowAutopilotModal(false)}
        />
      )}
    </div>
  );
}
