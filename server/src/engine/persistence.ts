import fs from "node:fs";
import path from "node:path";
import type { AuctionLot, RefusalResult } from "../types.js";
import { resolveIncentiveMode } from "../lots/catalog.js";

export interface SettlementStats {
  attempted: number;
  succeeded: number;
  failed: number;
}

export interface PersistedEngineState {
  version: 1;
  savedAt: string;
  lots: AuctionLot[];
  /** Server-only hold-invoice preimages for still-LOCKED bids (never serialized to client APIs). */
  preimages: Record<string, string>;
  lastRefusals: RefusalResult[];
  settlementStats?: SettlementStats;
  /** Captured actual channel local_balance (in UDT units) per node at show start. */
  startingBalances?: Record<string, string>;
}

export function resolveStateFilePath(rootDir: string): string | null {
  const envPath = process.env.OUTBID_STATE_PATH?.trim();
  if (envPath === "off" || envPath === "memory" || envPath === "none") {
    return null;
  }
  if (envPath) {
    return path.resolve(envPath);
  }
  const dataDir = process.env.OUTBID_DATA_DIR?.trim();
  if (dataDir) {
    return path.resolve(dataDir, "state.json");
  }
  return path.join(rootDir, ".fiber-runtime", "state.json");
}

export function loadPersistedState(
  filePath: string
): PersistedEngineState | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedEngineState>;
    if (parsed.version !== 1 || !Array.isArray(parsed.lots)) {
      return null;
    }
    const sanitizedLots: AuctionLot[] = parsed.lots.map((lot) => {
      const inc = resolveIncentiveMode(lot.incentiveMode, lot.rebateBps);
      return {
        ...lot,
        fulfillmentType: lot.fulfillmentType ?? "physical",
        incentiveMode: inc.mode,
        rebateBps: inc.bps,
        maxRebateBudgetUnits: lot.maxRebateBudgetUnits ?? null,
        maxRebateBudgetDisplay: lot.maxRebateBudgetDisplay ?? null,
        fulfillment: lot.fulfillment ?? null,
        // Kept so the engine can resume watching (or cancel) these Hold Invoices after a restart.
        externalPendingBids: Array.isArray(lot.externalPendingBids) ? lot.externalPendingBids : [],
        externalPendingBid: Array.isArray(lot.externalPendingBids) ? lot.externalPendingBids[0] ?? null : null,
        // Recover cleanly if the container terminated mid-settle before Claim Pass was persisted.
        status: lot.status === "SETTLING" ? "LIVE" : lot.status,
      };
    });
    const preimages: Record<string, string> =
      parsed.preimages && typeof parsed.preimages === "object"
        ? { ...parsed.preimages }
        : {};
    const lastRefusals: RefusalResult[] = Array.isArray(parsed.lastRefusals)
      ? parsed.lastRefusals.map((r) => ({
          ...r,
          kind:
            r.kind ??
            (r.code === "INCREMENT_BELOW_REBATE_FLOOR"
              ? "local_arithmetic_guard"
              : "live_fiber_rpc"),
        }))
      : [];

    const settledCount = sanitizedLots.filter((l) => l.status === "SETTLED").length;
    const rawStats = parsed.settlementStats;
    const settlementStats: SettlementStats =
      rawStats &&
      typeof rawStats.attempted === "number" &&
      typeof rawStats.succeeded === "number" &&
      typeof rawStats.failed === "number"
        ? {
            attempted: Math.max(0, Math.floor(rawStats.attempted)),
            succeeded: Math.max(0, Math.floor(rawStats.succeeded)),
            failed: Math.max(0, Math.floor(rawStats.failed)),
          }
        : {
            attempted: settledCount,
            succeeded: settledCount,
            failed: 0,
          };

    const startingBalances: Record<string, string> =
      parsed.startingBalances && typeof parsed.startingBalances === "object"
        ? Object.fromEntries(
            Object.entries(parsed.startingBalances).filter(
              ([, v]) => typeof v === "string" && /^\d+$/.test(v)
            )
          )
        : {};

    return {
      version: 1,
      savedAt:
        typeof parsed.savedAt === "string"
          ? parsed.savedAt
          : new Date().toISOString(),
      lots: sanitizedLots,
      preimages,
      lastRefusals,
      settlementStats,
      startingBalances,
    };
  } catch (err) {
    console.warn(
      `Outbid persistence ignored corrupt state file ${filePath}:`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

export function savePersistedStateAtomic(
  filePath: string,
  state: PersistedEngineState
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}
