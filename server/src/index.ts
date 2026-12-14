import cors from "cors";
import express, { type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FiberCluster, loadFiberRuntimeConfig } from "./fiber/channels.js";
import { AuctionEngine, AuctionRefusalError } from "./engine/auctionEngine.js";
import { resolveStateFilePath } from "./engine/persistence.js";
import { RivalAutoBidder } from "./engine/rivalBot.js";
import { sha256Hex } from "./fiber/client.js";
import type { AppSnapshot, BidderRole, PaymentRail, RefusalCode } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Works from both server/src/index.ts (tsx) and dist/server/index.js (compiled)
const ROOT_DIR = fs.existsSync(path.resolve(__dirname, "../../package.json"))
  ? path.resolve(__dirname, "../..")
  : path.resolve(__dirname, "../../..");

const PORT = Number(process.env.PORT ?? "3000");

async function buildSnapshot(
  cluster: FiberCluster,
  engine: AuctionEngine
): Promise<AppSnapshot> {
  const channels = await cluster.getChannelSnapshots();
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
      fundingTxHash: cluster.config.fundingTxHash,
      ckbExplorerBase: cluster.config.ckbExplorerBase,
    },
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
  engine.startClock();

  const rivalBot = new RivalAutoBidder(engine, cluster);
  const detachRival = rivalBot.attach();

  const app = express();
  app.use(cors());
  app.use(express.json());

  // SSE clients for instant sub-100ms live drop broadcasts
  const sseClients = new Set<Response>();
  let broadcastTimer: NodeJS.Timeout | null = null;

  const scheduleBroadcast = () => {
    if (broadcastTimer || sseClients.size === 0) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      void (async () => {
        try {
          const snap = await buildSnapshot(cluster, engine);
          const payload = `event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`;
          for (const res of sseClients) {
            res.write(payload);
          }
        } catch (err) {
          console.error("SSE broadcast error:", err);
        }
      })();
    }, 35);
  };

  engine.onChange(() => scheduleBroadcast());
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
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/state", async (_req, res) => {
    try {
      res.json(await buildSnapshot(cluster, engine));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/stream", async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    sseClients.add(res);

    try {
      const snap = await buildSnapshot(cluster, engine);
      res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
    } catch (err) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: String(err) })}\n\n`);
    }

    const heartbeat = setInterval(() => {
      res.write(`: ping\n\n`);
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.post("/api/lots", (req, res) => {
    try {
      const {
        title,
        subtitle,
        category,
        sellerHandle,
        sellerLocation,
        startPriceUsd,
        minIncrementUsd,
        rebateBps,
        durationSecs,
        popcornWindowSecs,
        imageUrl,
      } = req.body ?? {};
      if (!title || !startPriceUsd || !minIncrementUsd) {
        res.status(400).json({ error: "title, startPriceUsd, and minIncrementUsd are required" });
        return;
      }
      const lot = engine.createLot({
        title: String(title).slice(0, 80),
        subtitle: String(subtitle ?? "Live Fiber Hold-Invoice flash lot").slice(0, 140),
        category: String(category ?? "Live Drop").slice(0, 40),
        sellerHandle: String(sellerHandle ?? "@seller.fiber").slice(0, 40),
        sellerLocation: String(sellerLocation ?? "Global").slice(0, 40),
        conditionBadge: "Verified Live",
        startPriceUsd: Number(startPriceUsd),
        minIncrementUsd: Number(minIncrementUsd),
        rebateBps: Number(rebateBps ?? 1500),
        durationSecs: Number(durationSecs ?? 35),
        popcornWindowSecs: Number(popcornWindowSecs ?? 10),
        imageUrl: typeof imageUrl === "string" ? imageUrl : undefined,
      });
      res.status(201).json({ lot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/bid", async (req, res) => {
    try {
      const { bidderRole, amountUsd, rail, bidderLabel } = req.body ?? {};
      if (bidderRole !== "bidder_a" && bidderRole !== "bidder_b") {
        res.status(400).json({ error: "bidderRole must be bidder_a or bidder_b" });
        return;
      }
      const result = await engine.placeManagedBid({
        lotId: req.params.lotId,
        bidderRole: bidderRole as BidderRole,
        amountUsd: Number(amountUsd),
        rail: (rail as PaymentRail) ?? "FIBER_RUSD",
        bidderLabel: typeof bidderLabel === "string" ? bidderLabel : undefined,
      });
      res.json({
        ok: true,
        bid: result.bid,
        outbidRebate: result.outbidRebate ?? null,
        popcornExtended: result.popcornExtended,
        snapshot: await buildSnapshot(cluster, engine),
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

  app.post("/api/lots/:lotId/external-invoice", async (req, res) => {
    try {
      const { amountUsd, bidderLabel, rebateTarget } = req.body ?? {};
      const lot = await engine.createExternalHoldBid({
        lotId: req.params.lotId,
        amountUsd: Number(amountUsd),
        bidderLabel: typeof bidderLabel === "string" ? bidderLabel : undefined,
        rebateTarget: typeof rebateTarget === "string" ? rebateTarget : undefined,
      });
      res.json({ ok: true, externalPendingBid: lot.externalPendingBid });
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
      res.json({ ok: true, triggered, snapshot: await buildSnapshot(cluster, engine) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/settle", async (req, res) => {
    try {
      const lot = await engine.settleLot(req.params.lotId);
      res.json({ ok: true, lot, snapshot: await buildSnapshot(cluster, engine) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/lots/:lotId/reset", async (req, res) => {
    try {
      const lot = await engine.resetLot(req.params.lotId, Boolean(req.body?.rebalance));
      res.json({ ok: true, lot, snapshot: await buildSnapshot(cluster, engine) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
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
      res.json({ ok: true, result, snapshot: await buildSnapshot(cluster, engine) });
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

  // Serve built React SPA when present (for production / hosted demo)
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
    shutdown: () => {
      detachRival();
      rivalBot.dispose();
      engine.stopClock();
      for (const r of sseClients) r.end();
      sseClients.clear();
    },
  };
}

// Run HTTP server when invoked directly
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  createOutbidApp()
    .then(({ app, cluster, shutdown }) => {
      const HOST = process.env.HOST ?? "0.0.0.0";
      const server = app.listen(PORT, HOST, () => {
        console.log(
          `Outbid server live on http://${HOST}:${PORT} (Fiber ${cluster.fnnVersion} ${cluster.config.network} · ${cluster.config.udtSymbol})`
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
