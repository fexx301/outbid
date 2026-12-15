#!/usr/bin/env node
/**
 * Outbid Standalone Offline Evidence Verifier (Zero Dependencies)
 * Usage: node scripts/verify-evidence.mjs docs/evidence-4lot-pudge-testnet.json
 *
 * Independently recalculates every financial total, bid attribution count,
 * repeat-bidder count, liquidity-reuse ratio, average unlock latency, and exact
 * UDT balance conservation directly from the underlying event records
 * (startingBalances, chronologicalBids, settlementReceipts, rebatePayments,
 * finalBalances) — without trusting precomputed summary fields — and verifies
 * every settled receipt's SHA-256 preimage, SHA-256 manifest, and ECDSA-P256
 * seller signature locally.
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

const decimals = Number(data.network?.udtDecimals ?? 8);
const unitScale = 10n ** BigInt(decimals);

function formatUnits(raw) {
  const v = BigInt(raw);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / unitScale;
  const frac = ((abs % unitScale) * 100n) / unitScale;
  return `${neg ? "-" : ""}${whole}.${frac.toString().padStart(2, "0")}`;
}

let passed = 0;
let failures = 0;
function check(label, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log(`\nVerifying Outbid Show Evidence (Independent Event Recalculation): ${fileArg}`);
console.log(`Network: ${data.network.network} · fnn ${data.network.fnnVersion} · ${data.network.udtSymbol}`);
console.log(`Seller Key: ${data.network.sellerSigner.keyFingerprint}\n`);

// ---------------------------------------------------------------------------
// 1. Cryptographic receipt verification (SHA-256 preimage, manifest, ECDSA-P256)
// ---------------------------------------------------------------------------
const purchasesByRole = new Map();
let recalculatedGrossUnits = 0n;

for (const entry of data.settlementReceipts) {
  const cp = entry.claimPass;
  const preimageHash =
    "0x" +
    crypto
      .createHash("sha256")
      .update(Buffer.from(cp.paymentPreimage.slice(2), "hex"))
      .digest("hex");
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

  const parsedManifest = JSON.parse(cp.manifestPayload);
  const fieldsMatch =
    parsedManifest.lotId === entry.lotId &&
    parsedManifest.paymentHash === cp.paymentHash &&
    parsedManifest.winningAmountUnits === cp.winningAmountUnits &&
    // New receipts sign sha256(code) and the export hides the code from non-sellers; older ones signed the code itself.
    (parsedManifest.redemptionCodeSha256
      ? entry.redemptionCode == null ||
        "0x" + crypto.createHash("sha256").update(entry.redemptionCode).digest("hex") ===
          parsedManifest.redemptionCodeSha256
      : parsedManifest.redemptionCode === entry.redemptionCode) &&
    parsedManifest.winnerRole === cp.winnerRole;

  check(
    `Receipt [${entry.lotId}] SHA-256(preimage) === payment_hash`,
    preimageHash.toLowerCase() === cp.paymentHash.toLowerCase(),
    `$${cp.winningAmountDisplay} won by ${cp.winnerLabel}`
  );
  check(
    `Receipt [${entry.lotId}] SHA-256(manifest) === manifest_sha256 & payload fields`,
    manifestHash.toLowerCase() === cp.manifestSha256.toLowerCase() && fieldsMatch,
    `redemption=${entry.redemptionCode ?? "(hidden)"}`
  );
  check(
    `Receipt [${entry.lotId}] ECDSA-P256 seller signature verified locally`,
    ecdsaOk && cp.sellerKeyFingerprint === data.network.sellerSigner.keyFingerprint,
    cp.sellerKeyFingerprint
  );

  const winUnits = BigInt(cp.winningAmountUnits);
  recalculatedGrossUnits += winUnits;
  purchasesByRole.set(
    cp.winnerRole,
    (purchasesByRole.get(cp.winnerRole) ?? 0n) + winUnits
  );
}

// ---------------------------------------------------------------------------
// 2. Recalculate bid volume, attribution, releases, unlocks & repeat bidders
//    purely from chronologicalBids
// ---------------------------------------------------------------------------
const fundedBids = data.chronologicalBids.filter((b) => b.status !== "REFUSED");
let recalculatedTotalVolume = 0n;
let recalculatedManual = 0;
let recalculatedAutopilot = 0;
let recalculatedBot = 0;
const volumeByRole = new Map();
const releasesByRole = new Map();
const lotsByHumanRole = new Map();
const unlockLatencies = [];

for (const b of fundedBids) {
  const units = BigInt(b.amountUnits);
  recalculatedTotalVolume += units;

  if (b.bidKind === "demo_rival_bot") {
    recalculatedBot++;
  } else {
    if (b.bidKind === "autopilot") recalculatedAutopilot++;
    else recalculatedManual++;

    volumeByRole.set(b.bidderRole, (volumeByRole.get(b.bidderRole) ?? 0n) + units);
    if (!lotsByHumanRole.has(b.bidderRole)) lotsByHumanRole.set(b.bidderRole, new Set());
    lotsByHumanRole.get(b.bidderRole).add(b.lotId);
  }

  if (b.status === "OUTBID_RELEASED") {
    releasesByRole.set(b.bidderRole, (releasesByRole.get(b.bidderRole) ?? 0) + 1);
  }
  if (typeof b.cancelLatencyMs === "number" && b.cancelLatencyMs > 0) {
    unlockLatencies.push(b.cancelLatencyMs);
  }
}

let recalculatedRepeatBidders = 0;
for (const lotSet of lotsByHumanRole.values()) {
  if (lotSet.size >= 2) recalculatedRepeatBidders++;
}
const recalculatedAvgUnlock =
  unlockLatencies.length > 0
    ? Math.round((unlockLatencies.reduce((a, b) => a + b, 0) / unlockLatencies.length) * 10) / 10
    : null;

const summary = data.reconciledSellerSummary;
check(
  "Recalculated total funded bid volume from raw chronologicalBids",
  formatUnits(recalculatedTotalVolume) === summary.totalFundedVolumeDisplay,
  `$${formatUnits(recalculatedTotalVolume)} across ${fundedBids.length} funded bids`
);
check(
  "Recalculated bid attribution (manual / autopilot / demo_rival_bot)",
  recalculatedManual === summary.manualBidsCount &&
    recalculatedAutopilot === summary.autopilotBidsCount &&
    recalculatedBot === summary.botBidsCount &&
    fundedBids.length === summary.totalFundedBids,
  `${recalculatedManual} manual · ${recalculatedAutopilot} autopilot · ${recalculatedBot} bot`
);
check(
  "Recalculated unique & cross-lot repeat human accounts",
  lotsByHumanRole.size === summary.uniqueBidders &&
    recalculatedRepeatBidders === summary.repeatBidders,
  `${lotsByHumanRole.size} unique · ${recalculatedRepeatBidders} across >= 2 distinct lots`
);
check(
  "Recalculated average outbid unlock latency from raw releases",
  recalculatedAvgUnlock === summary.averageUnlockMs,
  `${recalculatedAvgUnlock}ms across ${unlockLatencies.length} releases`
);

// ---------------------------------------------------------------------------
// 3. Recalculate rebate payouts & seller net proceeds from raw rebatePayments
// ---------------------------------------------------------------------------
const paidRebatesByRole = new Map();
let recalculatedPaidRebatesUnits = 0n;
let recalculatedPaidCount = 0;

for (const r of data.rebatePayments) {
  if (r.status === "PAID") {
    const u = BigInt(r.amountUnits);
    recalculatedPaidRebatesUnits += u;
    recalculatedPaidCount++;
    paidRebatesByRole.set(
      r.bidderRole,
      (paidRebatesByRole.get(r.bidderRole) ?? 0n) + u
    );
  }
}
const recalculatedSellerNetUnits = recalculatedGrossUnits - recalculatedPaidRebatesUnits;

check(
  "Recalculated gross sales, paid rebates & seller net proceeds from raw receipts/payouts",
  formatUnits(recalculatedGrossUnits) === summary.grossSalesDisplay &&
    formatUnits(recalculatedPaidRebatesUnits) === summary.rebatesDistributedDisplay &&
    recalculatedPaidCount === summary.rebatesPaidCount &&
    formatUnits(recalculatedSellerNetUnits) === summary.sellerNetProceedsDisplay,
  `gross=$${formatUnits(recalculatedGrossUnits)} - rebates=$${formatUnits(recalculatedPaidRebatesUnits)} (${recalculatedPaidCount} paid) = net=$${formatUnits(recalculatedSellerNetUnits)}`
);

// ---------------------------------------------------------------------------
// 4. Independently verify exact UDT balance conservation per channel & system-wide
//    (computed directly from startingBalances + receipts + rebates vs finalBalances)
// ---------------------------------------------------------------------------
let totalStartingSystemUnits = 0n;
let totalFinalSystemUnits = 0n;

for (const ch of data.finalBalances) {
  const startRaw = data.startingBalances?.[ch.role]?.units;
  if (!startRaw) {
    check(`Independent balance conservation [${ch.role}]`, false, "missing starting balance");
    continue;
  }
  const startUnits = BigInt(startRaw);
  const actualFinalUnits = BigInt(ch.localUnits);
  totalStartingSystemUnits += startUnits;
  totalFinalSystemUnits += actualFinalUnits;

  let expectedFinalUnits;
  if (ch.role === "seller") {
    expectedFinalUnits = startUnits + recalculatedGrossUnits - recalculatedPaidRebatesUnits;
  } else {
    const spent = purchasesByRole.get(ch.role) ?? 0n;
    const earned = paidRebatesByRole.get(ch.role) ?? 0n;
    expectedFinalUnits = startUnits + earned - spent;
  }

  check(
    `Independent balance conservation [${ch.role}]`,
    actualFinalUnits === expectedFinalUnits && BigInt(ch.offeredTlcUnits) === 0n,
    `start=$${formatUnits(startUnits)} -> computed=$${formatUnits(expectedFinalUnits)} === final=$${formatUnits(actualFinalUnits)} (0 locked TLC)`
  );
}

check(
  "System-wide 4-node UDT supply conservation (sum(start) === sum(final))",
  totalStartingSystemUnits === totalFinalSystemUnits && totalStartingSystemUnits > 0n,
  `$${formatUnits(totalStartingSystemUnits)} === $${formatUnits(totalFinalSystemUnits)}`
);

// ---------------------------------------------------------------------------
// 5. Independently verify per-seat cumulative liquidity reuse from raw bids & captured start
// ---------------------------------------------------------------------------
for (const role of ["bidder_a", "bidder_b", "bidder_c"]) {
  const seatStartRaw = data.startingBalances?.[role]?.units;
  const seatVol = volumeByRole.get(role) ?? 0n;
  const reported = data.buyerSeatSummaries?.[role];
  if (!seatStartRaw || !reported) continue;
  const startUnits = BigInt(seatStartRaw);
  const computedMult =
    seatVol > 0n
      ? Math.round((Number(seatVol) / Number(startUnits)) * 100) / 100
      : null;
  const computedReleases = releasesByRole.get(role) ?? 0;

  check(
    `Independent liquidity reuse [${role}]`,
    formatUnits(seatVol) === reported.totalFundedVolumeDisplay &&
      computedMult === reported.liquidityReuseMultiplier &&
      computedReleases === reported.successfulReleasesCount,
    `$${formatUnits(startUnits)} captured start -> $${formatUnits(seatVol)} cumulative bids (${computedMult}x, ${computedReleases} releases)`
  );
}

console.log(
  `\nResult: ${passed}/${passed + failures} INDEPENDENT CHECKS PASSED (${failures} failures)`
);
process.exit(failures === 0 ? 0 : 1);
