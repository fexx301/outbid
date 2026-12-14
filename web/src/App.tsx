import { useEffect, useMemo, useRef, useState } from "react";
import { fetchState, type AppSnapshot, type AuctionLot } from "./api";
import { Header, type ActivePersona } from "./components/Header";
import { LotStage } from "./components/LotStage";
import { ChannelHUD } from "./components/ChannelHUD";
import { AdversarialLab } from "./components/AdversarialLab";
import { ClaimPassModal } from "./components/ClaimPassModal";
import { CreateLotModal } from "./components/CreateLotModal";
import {
  ConsumerOverlayView,
  type ViewMode,
} from "./components/ConsumerOverlayView";

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedLotId, setSelectedLotId] = useState<string>(() => {
    const q = new URLSearchParams(window.location.search).get("lot");
    return q || "holo-dragon-96";
  });
  const [persona, setPersona] = useState<ActivePersona>("bidder_a");
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "mobile" || v === "overlay") return v;
    return "lab";
  });
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const handleViewModeChange = (next: ViewMode) => {
    setViewMode(next);
    const url = new URL(window.location.href);
    if (next === "lab") {
      url.searchParams.delete("view");
    } else {
      url.searchParams.set("view", next);
    }
    window.history.replaceState({}, "", url.toString());
  };
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const autoOpenedLots = useRef(new Set<string>());

  const applySnapshot = (next: AppSnapshot) => {
    setClockOffsetMs(next.serverTimeMs - Date.now());
    setSnapshot(next);
  };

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

    const es = new EventSource("/api/stream");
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
  }, []);

  const currentLot: AuctionLot | undefined = useMemo(() => {
    if (!snapshot) return undefined;
    return (
      snapshot.lots.find((l) => l.id === selectedLotId) ?? snapshot.lots[0]
    );
  }, [snapshot, selectedLotId]);

  // Auto-open Claim Pass modal the first time the selected lot transitions to SETTLED
  useEffect(() => {
    if (
      currentLot?.status === "SETTLED" &&
      currentLot.claimPass &&
      !autoOpenedLots.current.has(currentLot.id)
    ) {
      autoOpenedLots.current.add(currentLot.id);
      setShowClaimModal(true);
    }
    if (currentLot?.status === "LIVE") {
      autoOpenedLots.current.delete(currentLot.id);
    }
  }, [currentLot?.id, currentLot?.status, currentLot?.claimPass]);

  if (loadError && !snapshot) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#0A0A0B] p-6">
        <div className="max-w-md rounded-xl border border-red-500/30 bg-[#121215] p-6 text-center">
          <h1 className="text-lg font-semibold text-white">
            Fiber Cluster Offline
          </h1>
          <p className="mt-2 text-sm text-zinc-400">{loadError}</p>
          <p className="mt-3 font-mono text-xs text-zinc-500">
            Start the 3-node Fiber devnet (`npm run fiber:up`) and API server (`npm run dev:server`).
          </p>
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

  if (viewMode === "overlay") {
    return (
      <ConsumerOverlayView
        mode="overlay"
        lot={currentLot}
        lots={snapshot.lots}
        udtSymbol={snapshot.network.udtSymbol}
        channels={snapshot.channels}
        persona={persona}
        clockOffsetMs={clockOffsetMs}
        onSelectLot={(id) => {
          setSelectedLotId(id);
          const url = new URL(window.location.href);
          url.searchParams.set("lot", id);
          window.history.replaceState({}, "", url.toString());
        }}
        onSnapshot={applySnapshot}
        onOpenClaimPass={() => setShowClaimModal(true)}
        onChangeView={handleViewModeChange}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#0A0A0B] text-[#FAFAFA]">
      <Header
        network={snapshot.network}
        persona={persona}
        onPersonaChange={setPersona}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        onOpenCreate={() => setShowCreateModal(true)}
        connected={connected}
      />

      <main className="mx-auto max-w-[1360px] space-y-12 px-4 py-6 sm:px-6">
        {viewMode === "mobile" ? (
          <ConsumerOverlayView
            mode="mobile"
            lot={currentLot}
            lots={snapshot.lots}
            udtSymbol={snapshot.network.udtSymbol}
            channels={snapshot.channels}
            persona={persona}
            clockOffsetMs={clockOffsetMs}
            onSelectLot={(id) => {
              setSelectedLotId(id);
              const url = new URL(window.location.href);
              url.searchParams.set("lot", id);
              window.history.replaceState({}, "", url.toString());
            }}
            onSnapshot={applySnapshot}
            onOpenClaimPass={() => setShowClaimModal(true)}
            onChangeView={handleViewModeChange}
          />
        ) : (
          <>
            <LotStage
              lot={currentLot}
              lots={snapshot.lots}
              udtSymbol={snapshot.network.udtSymbol}
              channels={snapshot.channels}
              persona={persona}
              clockOffsetMs={clockOffsetMs}
              onSelectLot={(id) => {
                setSelectedLotId(id);
                const url = new URL(window.location.href);
                url.searchParams.set("lot", id);
                window.history.replaceState({}, "", url.toString());
              }}
              onSnapshot={applySnapshot}
              onOpenClaimPass={() => setShowClaimModal(true)}
            />

            <ChannelHUD channels={snapshot.channels} network={snapshot.network} />

            <AdversarialLab
              rpcLogs={snapshot.rpcLogs}
              lastRefusals={snapshot.lastRefusals}
              onSnapshot={applySnapshot}
            />
          </>
        )}

        <footer className="flex flex-col gap-2 border-t border-white/[0.08] py-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
          <div>
            Outbid · Built on Nervos CKB & Fiber Network ({snapshot.network.fnnVersion}). Every bid is a live UDT Hold Invoice; BTC Lightning CCH quote is labeled simulated.
          </div>
          <div className="font-mono text-[11px] text-zinc-600">
            UDT {snapshot.network.udtCodeHash.slice(0, 14)}...
          </div>
        </footer>
      </main>

      {showClaimModal && currentLot.claimPass && (
        <ClaimPassModal
          lot={currentLot}
          udtSymbol={snapshot.network.udtSymbol}
          onClose={() => setShowClaimModal(false)}
        />
      )}

      {showCreateModal && (
        <CreateLotModal
          onCreated={(lot) => setSelectedLotId(lot.id)}
          onClose={() => setShowCreateModal(false)}
        />
      )}
    </div>
  );
}
