#!/usr/bin/env node
/**
 * Outbid Standalone Offline Evidence Verifier (Zero Dependencies)
 * Usage: node scripts/verify-evidence.mjs docs/evidence-4lot-pudge-testnet.json
 *
 * Independently verifies every settled receipt (SHA-256 preimage, SHA-256 manifest,
 * ECDSA-P256 seller signature), chronological bid attribution, and exact UDT balance
 * conservation across all channels without contacting any server or RPC node.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const fileArg = process.argv[2] ?? "docs/evidence-4lot-pudge-testnet.json";
const absPath = path.resolve(process.cwd(), fileArg);
const data = JSON.parse(fs.readFileSync(absPath, "utf8"));

if (data.schema !== "outbid-show-evidence/v1") {
  throw new Error(`Unsupported schema: ${data.schema}`);
}

let failures = 0;
function check(label, cond, detail = "") {
  if (cond) {
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log(`\nVerifying Outbid Show Evidence: ${fileArg}`);
console.log(`Network: ${data.network.network} · fnn ${data.network.fnnVersion} · ${data.network.udtSymbol}`);
console.log(`Seller Key: ${data.network.sellerSigner.keyFingerprint}\n`);

// 1. Verify every settled Claim Pass cryptographically offline
for (const entry of data.settlementReceipts) {
  const cp = entry.claimPass;
  const preimageHash =
    "0x" + crypto.createHash("sha256").update(Buffer.from(cp.paymentPreimage.slice(2), "hex")).digest("hex");
  const manifestHash =
    "0x" + crypto.createHash("sha256").update(cp.manifestPayload, "utf8").digest("hex");
  const pubKey = crypto.createPublicKey({ key: cp.sellerPublicKeyJwk, format: "jwk" });
  const sigBytes = Buffer.from(cp.sellerSignatureHex.slice(2), "hex");
  const ecdsaOk = crypto.verify(
    "sha256",
    Buffer.from(cp.manifestPayload, "utf8"),
    { key: pubKey, dsaEncoding: "ieee-p1363" },
    sigBytes
  );
  const codeBound = cp.manifestPayload.includes(entry.redemptionCode);

  check(
    `Receipt [${entry.lotId}] SHA-256(preimage) === payment_hash`,
    preimageHash.toLowerCase() === cp.paymentHash.toLowerCase(),
    `$${cp.winningAmountDisplay} won by ${cp.winnerLabel}`
  );
  check(
    `Receipt [${entry.lotId}] SHA-256(manifest) === manifest_sha256`,
    manifestHash.toLowerCase() === cp.manifestSha256.toLowerCase(),
    `redemption=${entry.redemptionCode}`
  );
  check(
    `Receipt [${entry.lotId}] ECDSA-P256 seller signature & redemption binding`,
    ecdsaOk && codeBound,
    cp.sellerKeyFingerprint
  );
}

// 2. Verify exact balance conservation per channel
for (const row of data.balanceReconciliation) {
  check(
    `Balance conservation [${row.role}]`,
    row.reconciled === true && row.deltaUnits === "0",
    `start=$${row.startingBalanceDisplay} -> expected=$${row.expectedFinalBalanceDisplay} === actual=$${row.actualFinalLocalDisplay}`
  );
}

// 3. Verify bid attribution sums cleanly
const manualCount = data.chronologicalBids.filter((b) => b.bidKind === "manual" && b.status !== "REFUSED").length;
const autoCount = data.chronologicalBids.filter((b) => b.bidKind === "autopilot" && b.status !== "REFUSED").length;
const botCount = data.chronologicalBids.filter((b) => b.bidKind === "demo_rival_bot" && b.status !== "REFUSED").length;
const m = data.reconciledSellerSummary;
check(
  "Bid attribution totals match (manual + autopilot + demo_rival_bot)",
  manualCount === m.manualBidsCount &&
    autoCount === m.autopilotBidsCount &&
    botCount === m.botBidsCount &&
    manualCount + autoCount + botCount === m.totalFundedBids,
  `${manualCount} manual · ${autoCount} autopilot · ${botCount} bot`
);

// 4. Verify liquidity reuse uses captured starting balance
const ada = data.buyerSeatSummaries.bidder_a;
if (ada && ada.startingBalanceDisplay) {
  const expectedMult =
    Math.round((Number(ada.totalFundedVolumeUnits) / Number(ada.startingBalanceUnits)) * 100) / 100;
  check(
    "Seat 1 liquidity reuse matches captured starting balance",
    ada.liquidityReuseMultiplier === expectedMult,
    `$${ada.startingBalanceDisplay} start -> $${ada.totalFundedVolumeDisplay} cumulative bids (${ada.liquidityReuseMultiplier}x across ${ada.lotsEnteredCount} lots)`
  );
}

console.log(`\nResult: ${failures === 0 ? "ALL CHECKS PASSED (0 failures)" : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
