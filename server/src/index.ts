import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FiberCluster, loadFiberRuntimeConfig } from "./fiber/channels.js";
import { AuctionEngine, AuctionRefusalError } from "./engine/auctionEngine.js";
import { AutopilotManager } from "./engine/autopilot.js";
import { resolveStateFilePath } from "./engine/persistence.js";
import { RivalAutoBidder } from "./engine/rivalBot.js";
import { RoomManager } from "./engine/roomSessions.js";
import { createRateLimiter } from "./rateLimit.js";
import {
  canSeeWinnerPrivate,
  redactClaimPass,
  redactLot,
  redactSnapshot,
  type Viewer,
} from "./engine/redact.js";
import { sha256Hex } from "./fiber/client.js";
import type {
  AppSnapshot,
  BidderRole,
  FulfillmentType,
  IncentiveMode,
  PaymentRail,
  RefusalCode,
} from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = fs.existsSync(path.resolve(__dirname, "../../package.json"))
  ? path.resolve(__dirname, "../..")
  : path.resolve(__dirname, "../../..");

const PORT = Number(process.env.PORT ?? "3000");

function buildDigitalCertificateSvg(opts: {
  title: string;
  sellerHandle: string;
  winnerLabel: string;
  amountDisplay: string;
  udtSymbol: string;
  paymentHash: string;
  paymentPreimage: string;
  redemptionCode: string;
  unlockCode: string;
  settledAt: string;
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1080" height="640" viewBox="0 0 1080 640" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="1080" height="640" rx="28" fill="#0A0A0B"/>
  <rect x="24" y="24" width="1032" height="592" rx="22" fill="#101513" stroke="#10B981" stroke-width="2.5"/>
  <rect x="64" y="64" width="56" height="56" rx="14" fill="#112820" stroke="#34D399" stroke-width="2"/>
  <line x1="79" y1="102" x2="92" y2="89" stroke="#34D399" stroke-width="4.5" stroke-linecap="round"/>
  <g transform="translate(96 84) rotate(45)">
    <rect x="-7.5" y="-4.8" width="15" height="9.6" rx="2" fill="#10B981"/>
    <rect x="-11" y="-6.5" width="4.4" height="13" rx="2.2" fill="#A7F3D0"/>
    <rect x="6.6" y="-6.5" width="4.4" height="13" rx="2.2" fill="#34D399"/>
  </g>
  <rect x="90" y="104" width="18" height="4.4" rx="2.2" fill="#10B981"/>
  <text x="140" y="102" fill="#FAFAFA" font-family="system-ui, -apple-system, sans-serif" font-size="30" font-weight="800">Outbid</text>
  <text x="1016" y="98" text-anchor="end" fill="#34D399" font-family="ui-monospace, monospace" font-size="18" font-weight="700">VERIFIED DIGITAL COLLECTIBLE PASS</text>
  <text x="64" y="198" fill="#FAFAFA" font-family="system-ui, -apple-system, sans-serif" font-size="40" font-weight="800">${esc(opts.title)}</text>
  <text x="64" y="240" fill="#A1A1AA" font-family="system-ui, -apple-system, sans-serif" font-size="22">Issued by ${esc(opts.sellerHandle)} · Won by ${esc(opts.winnerLabel)} for $${esc(opts.amountDisplay)} ${esc(opts.udtSymbol)}</text>
  <rect x="64" y="286" width="952" height="196" rx="16" fill="#0A0A0B" stroke="#27272A" stroke-width="1.5"/>
  <text x="92" y="330" fill="#71717A" font-family="ui-monospace, monospace" font-size="16">UNLOCK CODE</text>
  <text x="92" y="362" fill="#34D399" font-family="ui-monospace, monospace" font-size="28" font-weight="700">${esc(opts.unlockCode)}</text>
  <text x="540" y="330" fill="#71717A" font-family="ui-monospace, monospace" font-size="16">ONE-TIME REDEMPTION CODE</text>
  <text x="540" y="362" fill="#FAFAFA" font-family="ui-monospace, monospace" font-size="28" font-weight="700">${esc(opts.redemptionCode)}</text>
  <text x="92" y="418" fill="#71717A" font-family="ui-monospace, monospace" font-size="15">PAYMENT HASH: ${esc(opts.paymentHash)}</text>
  <text x="92" y="450" fill="#34D399" font-family="ui-monospace, monospace" font-size="15">PREIMAGE:     ${esc(opts.paymentPreimage)}</text>
  <text x="64" y="544" fill="#A1A1AA" font-family="ui-monospace, monospace" font-size="16">Settled via Nervos Fiber Network Hold Invoice · ${esc(opts.settledAt)}</text>
  <text x="64" y="576" fill="#71717A" font-family="ui-monospace, monospace" font-size="14">Verify offline: SHA-256(payment_preimage) === payment_hash</text>
</svg>`;
}

async function buildSnapshot(
  cluster: FiberCluster,
  engine: AuctionEngine,
  room: RoomManager,
  autopilot: AutopilotManager
): Promise<AppSnapshot> {
  const channels = await cluster.getChannelSnapshots();
  const isOfficial = Boolean(cluster.config.isOfficialRusd);
  const assetKind = isOfficial ? "official_rusd" : "testnet_xudt";
  const assetDisclosure = isOfficial
    ? `Official ${cluster.config.network} ${cluster.config.udtSymbol} channel asset`
    : `Seller-minted CKB ${cluster.config.network} xUDT test asset (${cluster.config.udtSymbol} label) — identical xUDT Fiber script path for mainnet USDI/RUSD`;
  const signerInfo = engine.getSellerSignerInfo();

  return {
    network: {
      mode: "live_fiber",
      network: cluster.config.network,
      currency: cluster.config.currency,
      udtSymbol: cluster.config.udtSymbol,
      udtDecimals: cluster.config.udtDecimals,
      udtCodeHash: cluster.config.udtTypeScript.code_hash,
      udtArgs: cluster.config.udtTypeScript.args,
      fnnVersion: cluster.fnnVersion,
      assetKind,
      assetDisclosure,
      fundingTxHash: cluster.config.fundingTxHash,
      fundingTxHashes: cluster.config.fundingTxHashes,
      ckbExplorerBase: cluster.config.ckbExplorerBase,
      bidderSeatsCount: cluster.bidderRoles.length,
      sellerKeyFingerprint: signerInfo.keyFingerprint,
      sellerPublicKeyJwk: signerInfo.publicKeyJwk,
    },
    room: room.getSnapshot(Date.now(), engine.getProtectedLeadingRoles()),
    showMetrics: engine.getShowMetrics(),
    buyerSummaries: engine.getBuyerSeatSummaries(),
    autopilotPlans: autopilot.getPlans(),
    lots: engine.getLots(),
    channels,
    rpcLogs: cluster.getRpcLogs(),
    lastRefusals: engine.getRefusals(),
    serverTimeMs: Date.now(),
  };
}

export async function createOutbidApp(rootDir = ROOT_DIR) {
  const runtimeCfg = loadFiberRuntimeConfig(rootDir);
  const cluster = new FiberCluster(runtimeCfg);
  await cluster.connect();

  const stateFilePath = resolveStateFilePath(rootDir);
  const engine = new AuctionEngine(cluster, { stateFilePath });
  await engine.captureStartingBalances();
  const initialLots = engine.getLots();
  const initialActive =
    initialLots.find((l) => l.status === "LIVE")?.id ?? initialLots[0]?.id ?? "holo-dragon-96";

  const room = new RoomManager({
    bidderRoles: cluster.bidderRoles,
    initialLotId: initialActive,
  });

  const rivalBot = new RivalAutoBidder(engine, cluster, room);
  const detachRival = rivalBot.attach();

  const app = express();
  app.use(cors());
  app.use(express.json());

  // Open for local dev; a Fly deploy without OUTBID_SELLER_KEY keeps seller routes locked rather than public.
  const sellerKey = process.env.OUTBID_SELLER_KEY?.trim() || null;
  const sellerRoutesOpen = !sellerKey && !process.env.FLY_APP_NAME;
  const digest = (v: string) => crypto.createHash("sha256").update(v).digest();
  const sellerKeyDigest = sellerKey ? digest(sellerKey) : null;
  const isSeller = (req: Request): boolean => {
    if (sellerRoutesOpen) return true;
    if (!sellerKeyDigest) return false;
    const given = req.get("x-outbid-seller-key") ?? (typeof req.query.key === "string" ? req.query.key : "");
    return crypto.timingSafeEqual(digest(given), sellerKeyDigest);
  };
  const viewerSessionId = (req: Request): string | undefined => {
    const v = req.get("x-outbid-session") ?? req.body?.sessionId ?? req.query.sessionId;
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  /** Seller-only, unless `buyerMay` says this request cannot disturb anyone else's auction. */
  const sellerOnly =
    (buyerMay?: (req: Request) => boolean) => (req: Request, res: Response, next: NextFunction) => {
      if (isSeller(req) || buyerMay?.(req)) return next();
      res.status(401).json({ ok: false, error: "Seller key required for this action" });
    };
  const lotInProgress = (lotId: string) => {
    const lot = engine.getLot(lotId);
    return lot.status === "SETTLING" || (lot.status === "LIVE" && Boolean(lot.currentLeaderBidId));
  };
  // A buyer may replay the show only when no auction is mid-flight and no buyer's delivery details are still needed.
  const showIdle = () =>
    engine
      .getLots()
      .every(
        (l) =>
          !lotInProgress(l.id) &&
          (!l.fulfillment?.submittedAt || l.fulfillment.status === "COMPLETED")
      );
  const viewerOf = (req: Request): Viewer => ({
    sessionId: viewerSessionId(req),
    isSeller: isSeller(req),
  });
  const snapshotFor = async (req: Request) =>
    redactSnapshot(await buildSnapshot(cluster, engine, room, autopilot), viewerOf(req));
  /** Buyer-side fulfillment belongs to the winner's session (or the seller). */
  const requireWinner = (req: Request, res: Response, next: NextFunction) => {
    if (canSeeWinnerPrivate(engine.getLot(String(req.params.lotId)), viewerOf(req))) return next();
    res.status(403).json({ ok: false, error: "Only the winning bidder's session can do this" });
  };
  const soloSeatedCaller = (req: Request) => {
    const sid = viewerSessionId(req);
    const sess = sid ? room.getSession(sid) : undefined;
    return Boolean(sess && sess.seat !== "spectator") && room.getActiveHumanSeatCount() < 2;
  };

  const sseClients = new Map<Response, Viewer>();
  let broadcastTimer: NodeJS.Timeout | null = null;
  let autopilot!: AutopilotManager;

  const scheduleBroadcast = () => {
    if (broadcastTimer || sseClients.size === 0) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      void (async () => {
        try {
          const snap = await buildSnapshot(cluster, engine, room, autopilot);
          for (const [res, viewer] of sseClients) {
            res.write(`event: snapshot\ndata: ${JSON.stringify(redactSnapshot(snap, viewer))}\n\n`);
          }
        } catch (err) {
          console.error("SSE broadcast error:", err);
        }
      })();
    }, 35);
  };

  autopilot = new AutopilotManager(engine, cluster, room, {
    onUpdate: () => scheduleBroadcast(),
  });
  const detachAutopilot = autopilot.attach();

  // Multi-lot auto-advance: when active lot settles, countdown 12s then switch everyone to next LIVE lot!
  engine.onChange((eventType, payload) => {
    if (eventType === "lot_settled") {
      const settledId = (payload as { lotId?: string })?.lotId;
      if (settledId && settledId === room.activeLotId && room.autoAdvanceEnabled) {
        const nextId = engine.getNextLiveLotId(settledId);
        room.nextAdvanceAt = nextId ? Date.now() + 12_000 : null;
      }
    } else if (eventType === "lot_reset") {
      const data = payload as { lotId?: string; showReset?: boolean } | undefined;
      if (data?.showReset) {
        const firstLive = engine.getLots().find((l) => l.status === "LIVE");
        if (firstLive) room.activeLotId = firstLive.id;
        room.nextAdvanceAt = null;
      } else if (data?.lotId && data.lotId === room.activeLotId) {
        room.nextAdvanceAt = null;
      }
    }
    scheduleBroadcast();
  });

  engine.startClock((nowMs) => {
    if (room.autoAdvanceEnabled && room.nextAdvanceAt !== null && nowMs >= room.nextAdvanceAt) {
      const nextId = engine.getNextLiveLotId(room.activeLotId);
      room.nextAdvanceAt = null;
      if (nextId) {
        room.activeLotId = nextId;
        autopilot.onActiveLotChanged(nextId);
        scheduleBroadcast();
      }
    }
  });

  cluster.onRpcEvent(() => scheduleBroadcast());

  app.get("/api/health", async (_req, res) => {
    try {
      const channels = await cluster.getChannelSnapshots();
      res.json({
        ok: true,
        fnnVersion: cluster.fnnVersion,
        network: cluster.config.network,
        udtSymbol: cluster.config.udtSymbol,
        channelCount: channels.length,
        bidderSeatsCount: cluster.bidderRoles.length,
        sellerKeyFingerprint: engine.getSellerSignerInfo().keyFingerprint,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/state", async (req, res) => {
    try {
      res.json(await snapshotFor(req));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/evidence/export", async (req, res) => {
    try {
      const channels = await cluster.getChannelSnapshots();
      const pkg = engine.buildShowEvidencePackage({
        channels,
        roomCode: room.code,
        roomTitle: room.title,
        hostHandle: room.hostHandle,
      });
      if (req.query.download === "1") {
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="outbid-evidence-${room.code.toLowerCase()}.json"`
        );
      }
      const viewer = viewerOf(req);
      res.json({
        ...pkg,
        settlementReceipts: pkg.settlementReceipts.map((r) => ({
          ...r,
          claimPass: r.claimPass && redactClaimPass(r.claimPass, viewer.isSeller, viewer),
          redemptionCode: viewer.isSeller ? r.redemptionCode : null,
        })),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/stream", async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    sseClients.set(res, viewerOf(req));
    room.setSseConnectionCount(sseClients.size);

    try {
      res.write(`event: snapshot\ndata: ${JSON.stringify(await snapshotFor(req))}\n\n`);
    } catch (err) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: String(err) })}\n\n`);
    }
    scheduleBroadcast();

    const heartbeat = setInterval(() => {
      res.write(`: ping\n\n`);
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
      room.setSseConnectionCount(sseClients.size);
      scheduleBroadcast();
    });
  });

  // --- Multiplayer Room & Presence Endpoints ---

  // Joining creates a session; minting an External QR also opens a Hold Invoice and can evict the oldest unpaid QR.
  const joinLimit = createRateLimiter({ limit: 20, windowMs: 60_000 });
  const externalQrLimit = createRateLimiter({ limit: 6, windowMs: 60_000 });

  app.post("/api/room/join", joinLimit.middleware, async (req, res) => {
    try {
      const { sessionId, nickname, preferredSeat } = req.body ?? {};
      const session = room.join({
        sessionId: typeof sessionId === "string" ? sessionId : undefined,
        nickname: typeof nickname === "string" ? nickname : undefined,
        preferredSeat:
          preferredSeat === "spectator" ||
          preferredSeat === "bidder_a" ||
          preferredSeat === "bidder_b" ||
          preferredSeat === "bidder_c"
            ? preferredSeat
            : undefined,
        protectedRoles: engine.getProtectedLeadingRoles(),
      });
      scheduleBroadcast();
      res.json({
        ok: true,
        session,
        snapshot: await snapshotFor(req),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/room/seat", async (req, res) => {
    try {
      const { sessionId, seat } = req.body ?? {};
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        res.status(400).json({ ok: false, error: "sessionId is required" });
        return;
      }
      if (
        seat !== "spectator" &&
        seat !== "bidder_a" &&
        seat !== "bidder_b" &&
        seat !== "bidder_c"
      ) {
        res.status(400).json({ ok: false, error: "Invalid seat" });
        return;
      }
      const session = room.switchSeat({
        sessionId,
        seat,
      });
      scheduleBroadcast();
      res.json({
        ok: true,
        session,
        snapshot: await snapshotFor(req),
      });
    } catch (err) {
      res.status(409).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/room/heartbeat", (req, res) => {
    const sessionId = req.body?.sessionId;
    if (typeof sessionId !== "string") {
      res.status(400).json({ ok: false });
      return;
    }
    const session = room.heartbeat(sessionId);
    res.json({ ok: true, active: Boolean(session), session });
  });

  app.post("/api/room/leave", (req, res) => {
    const sessionId = req.body?.sessionId;
    if (typeof sessionId === "string") {
      room.leave(sessionId);
      scheduleBroadcast();
    }
    res.json({ ok: true });
  });

  app.post("/api/room/react", (req, res) => {
    const { sessionId, emoji } = req.body ?? {};
    const reaction = room.addReaction({
      sessionId: typeof sessionId === "string" ? sessionId : undefined,
      emoji: typeof emoji === "string" ? emoji : "🔥",
    });
    scheduleBroadcast();
    res.json({ ok: true, reaction });
  });

  app.post("/api/room/active-lot", sellerOnly(() => !lotInProgress(room.activeLotId)), async (req, res) => {
    try {
      const lotId = req.body?.lotId;
      if (typeof lotId !== "string") {
        res.status(400).json({ ok: false, error: "lotId is required" });
        return;
      }
      engine.getLot(lotId);
      room.activeLotId = lotId;
      room.nextAdvanceAt = null;
      autopilot.onActiveLotChanged(lotId);
      scheduleBroadcast();
      res.json({ ok: true, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/room/auto-advance", sellerOnly(), async (req, res) => {
    room.autoAdvanceEnabled = Boolean(req.body?.enabled);
    if (!room.autoAdvanceEnabled) {
      room.nextAdvanceAt = null;
    }
    scheduleBroadcast();
    res.json({ ok: true, autoAdvanceEnabled: room.autoAdvanceEnabled });
  });

  // --- Deterministic Cross-Lot Outbid Autopilot Endpoints ---

  app.post("/api/autopilot/plan", async (req, res) => {
    try {
      const { sessionId, enabled, hardSpendCapUsd, maxWins, lotMaxBidsUsd } = req.body ?? {};
      let resolvedRole: BidderRole | undefined;
      let resolvedNick: string | undefined;
      let ownerSessionId: string | undefined;

      if (typeof sessionId === "string" && sessionId.trim()) {
        const sess = room.heartbeat(sessionId);
        if (sess && sess.seat !== "spectator") {
          resolvedRole = sess.seat;
          resolvedNick = sess.nickname;
          ownerSessionId = sess.sessionId;
        }
      }
      if (!resolvedRole || !cluster.hasBidder(resolvedRole)) {
        res.status(400).json({
          ok: false,
          error: "Join an open bidder seat (Seat 1–3) before arming Outbid Autopilot",
        });
        return;
      }

      const plan = autopilot.savePlan({
        role: resolvedRole,
        ownerSessionId,
        nickname: resolvedNick,
        enabled: Boolean(enabled),
        hardSpendCapUsd: Number(hardSpendCapUsd),
        maxWins: Number(maxWins),
        lotMaxBidsUsd:
          lotMaxBidsUsd && typeof lotMaxBidsUsd === "object" ? lotMaxBidsUsd : {},
      });
      res.json({
        ok: true,
        plan,
        snapshot: await snapshotFor(req),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/autopilot/stop", async (req, res) => {
    try {
      const { sessionId } = req.body ?? {};
      let resolvedRole: BidderRole | undefined;
      if (typeof sessionId === "string" && sessionId.trim()) {
        const sess = room.heartbeat(sessionId);
        if (sess && sess.seat !== "spectator") resolvedRole = sess.seat;
      }
      if (!resolvedRole) {
        res.status(400).json({ ok: false, error: "Join a bidder seat to pause its Autopilot" });
        return;
      }
      const plan = autopilot.stopPlan(resolvedRole);
      res.json({
        ok: true,
        plan,
        snapshot: await snapshotFor(req),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Lots, Seller Incentives & Multi-Lot Show Endpoints ---

  app.post("/api/lots", sellerOnly(), async (req, res) => {
    try {
      const {
        title,
        subtitle,
        category,
        sellerHandle,
        sellerLocation,
        fulfillmentType,
        digitalAssetTitle,
        startPriceUsd,
        minIncrementUsd,
        incentiveMode,
        rebateBps,
        maxRebateBudgetUsd,
        durationSecs,
        popcornWindowSecs,
        imageUrl,
        activateNow,
      } = req.body ?? {};
      if (!title || !startPriceUsd || !minIncrementUsd) {
        res.status(400).json({ error: "title, startPriceUsd, and minIncrementUsd are required" });
        return;
      }
      const lot = engine.createLot({
        title: String(title).slice(0, 80),
        subtitle: String(subtitle ?? "Live Fiber Hold-Invoice flash lot").slice(0, 140),
        category: String(category ?? "Live Drop").slice(0, 40),
        sellerHandle: String(sellerHandle ?? room.hostHandle).slice(0, 40),
        sellerLocation: String(sellerLocation ?? "Global").slice(0, 40),
        conditionBadge: fulfillmentType === "digital" ? "Instant Digital" : "Verified Live",
        fulfillmentType: (fulfillmentType === "digital" ? "digital" : "physical") as FulfillmentType,
        digitalAssetTitle:
          typeof digitalAssetTitle === "string" ? digitalAssetTitle.slice(0, 100) : undefined,
        startPriceUsd: Number(startPriceUsd),
        minIncrementUsd: Number(minIncrementUsd),
        incentiveMode: incentiveMode as IncentiveMode | undefined,
        rebateBps: rebateBps !== undefined ? Number(rebateBps) : undefined,
        maxRebateBudgetUsd:
          maxRebateBudgetUsd !== undefined && maxRebateBudgetUsd !== null && maxRebateBudgetUsd !== ""
            ? Number(maxRebateBudgetUsd)
            : null,
        durationSecs: Number(durationSecs ?? 35),
        popcornWindowSecs: Number(popcornWindowSecs ?? 10),
        imageUrl: typeof imageUrl === "string" ? imageUrl : undefined,
      });
      if (activateNow !== false) {
        room.activeLotId = lot.id;
        room.nextAdvanceAt = null;
        autopilot.onActiveLotChanged(lot.id);
        scheduleBroadcast();
      }
      res.status(201).json({ lot, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/incentives", sellerOnly(), async (req, res) => {
    try {
      const { incentiveMode, rebateBps, maxRebateBudgetUsd } = req.body ?? {};
      const lot = engine.updateLotIncentives(req.params.lotId, {
        incentiveMode,
        rebateBps: rebateBps !== undefined ? Number(rebateBps) : undefined,
        maxRebateBudgetUsd:
          maxRebateBudgetUsd === null || maxRebateBudgetUsd === ""
            ? null
            : maxRebateBudgetUsd !== undefined
              ? Number(maxRebateBudgetUsd)
              : undefined,
      });
      res.json({ ok: true, lot, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/bid", async (req, res) => {
    try {
      const { bidderRole, amountUsd, rail, bidderLabel, sessionId } = req.body ?? {};
      let resolvedRole: BidderRole | undefined;
      let ownerSessionId: string | undefined;
      let resolvedLabel: string | undefined =
        typeof bidderLabel === "string" ? bidderLabel : undefined;

      if (typeof sessionId === "string" && sessionId.trim()) {
        const sess = room.heartbeat(sessionId);
        if (sess && sess.seat !== "spectator") {
          resolvedRole = sess.seat;
          ownerSessionId = sess.sessionId;
          if (!resolvedLabel) resolvedLabel = sess.nickname;
        }
      }
      if (
        !resolvedRole &&
        (bidderRole === "bidder_a" || bidderRole === "bidder_b" || bidderRole === "bidder_c")
      ) {
        // Without the seat's session, only an empty seat may be driven (Fiber Inspector solo proof).
        if (room.getSessionIdForRole(bidderRole)) {
          res.status(403).json({
            ok: false,
            error: `${room.getNicknameForRole(bidderRole, bidderRole)} holds this seat; join an open seat to bid`,
          });
          return;
        }
        resolvedRole = bidderRole;
        resolvedLabel = cluster.getNodeLabel(bidderRole);
      }
      if (!resolvedRole || !cluster.hasBidder(resolvedRole)) {
        res.status(400).json({
          ok: false,
          error: "Join an open bidder seat (Seat 1-3) or bid via External Fiber Wallet QR",
        });
        return;
      }

      const result = await engine.placeManagedBid({
        lotId: req.params.lotId,
        bidderRole: resolvedRole,
        amountUsd: Number(amountUsd),
        rail: (rail as PaymentRail) ?? "FIBER_RUSD",
        bidderLabel: resolvedLabel,
        sessionId: ownerSessionId,
      });
      res.json({
        ok: true,
        bid: result.bid,
        outbidRebate: result.outbidRebate ?? null,
        popcornExtended: result.popcornExtended,
        snapshot: await snapshotFor(req),
      });
    } catch (err) {
      if (err instanceof AuctionRefusalError) {
        res.status(409).json({
          ok: false,
          code: err.code,
          error: err.message,
          details: err.details,
        });
        return;
      }
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/external-invoice", externalQrLimit.middleware, async (req, res) => {
    try {
      const { amountUsd, bidderLabel, rebateTarget } = req.body ?? {};
      const label = typeof bidderLabel === "string" ? bidderLabel : undefined;
      // The minting browser owns this bid; one that has not joined gets a spectator session to claim a win with.
      const sid = viewerSessionId(req);
      const session =
        (sid ? room.getSession(sid) : undefined) ??
        room.join({ sessionId: sid, nickname: label, preferredSeat: "spectator" });
      const { lot, pendingBid } = await engine.createExternalHoldBid({
        lotId: req.params.lotId,
        amountUsd: Number(amountUsd),
        bidderLabel: label,
        rebateTarget: typeof rebateTarget === "string" ? rebateTarget : undefined,
        ownerSessionId: session.sessionId,
      });
      res.json({
        ok: true,
        session,
        pendingBid,
        externalPendingBid: pendingBid,
        externalPendingBids: redactLot(lot, viewerOf(req)).externalPendingBids,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/rival-bot", (req, res) => {
    try {
      const lot = engine.toggleRivalBot(req.params.lotId, Boolean(req.body?.enabled));
      res.json({ ok: true, rivalBotEnabled: lot.rivalBotEnabled });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/trigger-rival", async (req, res) => {
    try {
      const triggered = await rivalBot.tryCounterBid(req.params.lotId, { force: true });
      res.json({ ok: true, triggered, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/settle", sellerOnly(soloSeatedCaller), async (req, res) => {
    try {
      const lot = await engine.settleLot(req.params.lotId);
      res.json({ ok: true, lot, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/reset", sellerOnly(), async (req, res) => {
    try {
      const lot = await engine.resetLot(req.params.lotId, Boolean(req.body?.rebalance));
      res.json({ ok: true, lot, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/show/reset", sellerOnly(showIdle), async (req, res) => {
    try {
      await engine.resetShow(req.body?.rebalance !== false);
      res.json({ ok: true, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Post-Auction Fulfillment & Digital Collectible Delivery ---

  app.post("/api/lots/:lotId/fulfillment/submit", requireWinner, async (req, res) => {
    try {
      const { deliveryMethod, recipientName, contactOrAddress } = req.body ?? {};
      const lot = engine.submitFulfillmentDetails(req.params.lotId, {
        deliveryMethod: deliveryMethod === "pickup" ? "pickup" : "shipping",
        recipientName: String(recipientName ?? ""),
        contactOrAddress: String(contactOrAddress ?? ""),
      });
      res.json({ ok: true, fulfillment: lot.fulfillment, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/fulfillment/dispatch", sellerOnly(), async (req, res) => {
    try {
      const lot = engine.dispatchFulfillment(
        req.params.lotId,
        typeof req.body?.trackingOrPickupNote === "string" ? req.body.trackingOrPickupNote : undefined
      );
      res.json({ ok: true, fulfillment: lot.fulfillment, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/fulfillment/redeem", sellerOnly(), async (req, res) => {
    try {
      const lot = engine.redeemFulfillmentCode(req.params.lotId, String(req.body?.code ?? ""));
      res.json({ ok: true, fulfillment: lot.fulfillment, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/fulfillment/confirm", requireWinner, async (req, res) => {
    try {
      const lot = engine.confirmFulfillmentReceipt(req.params.lotId);
      res.json({ ok: true, fulfillment: lot.fulfillment, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/lots/:lotId/digital-pass", requireWinner, (req, res) => {
    try {
      const lot = engine.getLot(req.params.lotId);
      if (lot.status !== "SETTLED" || !lot.claimPass || !lot.fulfillment) {
        res.status(404).json({ error: "Digital pass unlocks only after hammer settlement" });
        return;
      }
      const svg = buildDigitalCertificateSvg({
        title: lot.fulfillment.digitalAssetTitle ?? lot.title,
        sellerHandle: lot.sellerHandle,
        winnerLabel: lot.claimPass.winnerLabel,
        amountDisplay: lot.claimPass.winningAmountDisplay,
        udtSymbol: cluster.config.udtSymbol,
        paymentHash: lot.claimPass.paymentHash,
        paymentPreimage: lot.claimPass.paymentPreimage,
        redemptionCode: lot.fulfillment.redemptionCode,
        unlockCode: lot.fulfillment.digitalUnlockCode ?? lot.fulfillment.redemptionCode,
        settledAt: lot.claimPass.settledAt,
      });
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="outbid-pass-${lot.id}.svg"`
      );
      res.send(svg);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/refusals/:code", async (req, res) => {
    try {
      const allowed: RefusalCode[] = [
        "UNFUNDED_HTLC_TIMEOUT",
        "WRONG_PREIMAGE_SETTLE",
        "CONCURRENT_BID_SUPERSEDED",
        "INCREMENT_BELOW_REBATE_FLOOR",
      ];
      const code = req.params.code as RefusalCode;
      if (!allowed.includes(code)) {
        res.status(400).json({ error: `Unsupported refusal test: ${code}` });
        return;
      }
      const result = await engine.runAdversarialRefusal(code);
      res.json({ ok: true, result, snapshot: await snapshotFor(req) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/verify-preimage", (req, res) => {
    const { paymentPreimage, paymentHash } = req.body ?? {};
    if (typeof paymentPreimage !== "string" || typeof paymentHash !== "string") {
      res.status(400).json({ error: "paymentPreimage and paymentHash are required" });
      return;
    }
    const computed = sha256Hex(paymentPreimage);
    res.json({
      valid: computed.toLowerCase() === paymentHash.toLowerCase(),
      computedHash: computed,
      expectedHash: paymentHash,
    });
  });

  const webDistDir = path.join(rootDir, "web", "dist");
  if (fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(webDistDir, "index.html"));
    });
  }

  return {
    app,
    cluster,
    engine,
    room,
    autopilot,
    shutdown: () => {
      detachAutopilot();
      autopilot.dispose();
      detachRival();
      rivalBot.dispose();
      engine.stopClock();
      for (const r of sseClients.keys()) r.end();
      sseClients.clear();
    },
  };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  createOutbidApp()
    .then(({ app, cluster, shutdown }) => {
      const HOST = process.env.HOST ?? "0.0.0.0";
      const server = app.listen(PORT, HOST, () => {
        console.log(
          `Outbid server live on http://${HOST}:${PORT} (Fiber ${cluster.fnnVersion} ${cluster.config.network} · ${cluster.config.udtSymbol} · ${cluster.bidderRoles.length} bidder seats)`
        );
      });
      const onExit = () => {
        shutdown();
        server.close(() => process.exit(0));
      };
      process.on("SIGINT", onExit);
      process.on("SIGTERM", onExit);
    })
    .catch((err) => {
      console.error("Failed to start Outbid server:", err);
      process.exit(1);
    });
}
