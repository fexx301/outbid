import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const RUNTIME_DIR = path.join(ROOT_DIR, ".fiber-runtime");
const KEYS_PATH = path.join(RUNTIME_DIR, "testnet-keys.json");

// Generates (or reuses) 3 CKB Pudge Testnet (ckt1...) keys saved locally in .fiber-runtime/testnet-keys.json (gitignored)
async function main() {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  const client = new ccc.ClientPublicTestnet();

  if (fs.existsSync(KEYS_PATH) && !process.argv.includes("--force")) {
    const existing = JSON.parse(fs.readFileSync(KEYS_PATH, "utf8"));
    console.log("Loaded existing Pudge Testnet addresses from .fiber-runtime/testnet-keys.json:\n");
    for (const [role, info] of Object.entries(existing.nodes)) {
      console.log(`  ${role.padEnd(10)} ${info.address}`);
    }
    return;
  }

  const roles = ["seller", "bidder_a", "bidder_b", "bidder_c"];
  const nodes = {};

  for (const role of roles) {
    const priv = "0x" + crypto.randomBytes(32).toString("hex");
    const signer = new ccc.SignerCkbPrivateKey(client, priv);
    const addrObj = await signer.getRecommendedAddressObj();
    nodes[role] = {
      address: addrObj.toString(),
      lockArgs: addrObj.script.args,
      lockHash: addrObj.script.hash(),
      privkeyHexNo0x: priv.slice(2),
    };
  }

  fs.writeFileSync(
    KEYS_PATH,
    JSON.stringify({ network: "testnet", createdAt: new Date().toISOString(), nodes }, null, 2),
    { mode: 0o600 }
  );

  console.log("Saved 3 fresh Pudge Testnet keys (chmod 600, gitignored) to .fiber-runtime/testnet-keys.json.\n");
  console.log("Public CKB Pudge Testnet addresses (fund SELLER at https://faucet.nervos.org):\n");
  for (const [role, info] of Object.entries(nodes)) {
    console.log(`  ${role.padEnd(10)} ${info.address}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
