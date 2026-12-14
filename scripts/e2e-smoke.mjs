import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const PORT = 3456;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForHealth(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for Outbid production server");
}

async function post(urlPath, body = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function main() {
  const proc = spawn("node", ["dist/server/index.js"], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => process.stdout.write(`[server] ${d}`));
  proc.stderr.on("data", (d) => process.stderr.write(`[server-err] ${d}`));

  try {
    const health = await waitForHealth();
    assert.equal(health.ok, true);
    assert.equal(health.fnnVersion, "0.10.1");
    assert.equal(health.channelCount, 3);

    // Verify SPA HTML and studio lot photo static serving
    const htmlRes = await fetch(`${BASE}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("Outbid"), "SPA title present");

    const imgRes = await fetch(`${BASE}/lots/lot-holo-card.jpg`);
    assert.equal(imgRes.status, 200);
    assert.ok(Number(imgRes.headers.get("content-length")) > 10_000);

    // Disable rival auto-bot for deterministic HTTP sequence check
    await post("/api/lots/holo-dragon-96/rival-bot", { enabled: false });

    // Bid 1: Node A locks $12.00
    const b1 = await post("/api/lots/holo-dragon-96/bid", {
      bidderRole: "bidder_a",
      amountUsd: 12,
      rail: "FIBER_RUSD",
    });
    assert.equal(b1.status, 200);
    assert.equal(b1.data.bid.status, "LOCKED");

    // Bid 2: Node B outbids at $14.00 via simulated BTC-LN CCH quote tab -> unlocks A + $0.30 rebate
    const b2 = await post("/api/lots/holo-dragon-96/bid", {
      bidderRole: "bidder_b",
      amountUsd: 14,
      rail: "BTC_LN_CCH_SIM",
    });
    assert.equal(b2.status, 200);
    assert.equal(b2.data.outbidRebate.amountDisplay, "0.30");
    assert.match(b2.data.bid.cchQuoteNote, /SIMULATED BTC-LN CCH QUOTE/);

    // Bid 3: Node A immediately counter-bids $16.00 (12+16=28 > 25 channel balance!)
    const b3 = await post("/api/lots/holo-dragon-96/bid", {
      bidderRole: "bidder_a",
      amountUsd: 16,
      rail: "FIBER_RUSD",
    });
    assert.equal(b3.status, 200);
    assert.equal(b3.data.bid.status, "LOCKED");

    // Strike Hammer & verify Claim Pass SHA-256 preimage via API
    const settled = await post("/api/lots/holo-dragon-96/settle");
    assert.equal(settled.status, 200);
    const pass = settled.data.lot.claimPass;
    assert.equal(pass.winningAmountDisplay, "16.00");
    assert.equal(pass.totalRebatesDistributedDisplay, "0.60");
    assert.equal(pass.sellerNetProceedsDisplay, "15.40");

    const ver = await post("/api/verify-preimage", {
      paymentPreimage: pass.paymentPreimage,
      paymentHash: pass.paymentHash,
    });
    assert.equal(ver.status, 200);
    assert.equal(ver.data.valid, true);

    // Live refusal via HTTP API
    const ref = await post("/api/refusals/WRONG_PREIMAGE_SETTLE");
    assert.equal(ref.status, 200);
    assert.equal(ref.data.result.passed, true);

    console.log("E2E PRODUCTION SMOKE PASSED:", {
      fnnVersion: health.fnnVersion,
      bid1LockMs: b1.data.bid.lockLatencyMs,
      bid2LockMs: b2.data.bid.lockLatencyMs,
      bid3LockMs: b3.data.bid.lockLatencyMs,
      settleMs: pass.settleLatencyMs,
      rebatesDistributed: pass.totalRebatesDistributedDisplay,
      refusalLatencyMs: ref.data.result.latencyMs,
    });
  } finally {
    proc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("E2E SMOKE FAILED:", err);
  process.exit(1);
});
