import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DATA_DIR = path.resolve(
  process.env.OUTBID_TESTNET_DIR ?? path.join(ROOT_DIR, ".fiber-runtime", "testnet")
);
const CKB_RPC = process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/";
const EXPLORER_BASE = process.env.CKB_EXPLORER_BASE ?? "https://pudge.explorer.nervos.org";

// Official Nervos Pudge Testnet xUDT deployment (verified from @ckb-ccc/core ClientPublicTestnet)
const PUDGE_XUDT_CODE_HASH =
  "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb";
const PUDGE_XUDT_DEP_TX =
  "0xbf6fb538763efec2a70a6a3dcb7242787087e1030c4e7d86585bc63a9d337f5f";
const PUDGE_XUDT_TYPE_ID_ARGS =
  "0x44ec8b96663e06cc94c8c468a4d46d7d9af69eaf418f6390c9f11bb763dda0ae";

// Official Stable++ Pudge Testnet RUSD script (from nervosnetwork/fiber v0.10.1 config/testnet/config.yml)
const OFFICIAL_RUSD_CODE_HASH =
  "0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a";
const OFFICIAL_RUSD_ARGS =
  "0x878fcc6f1f08d48e87bb1c3b3d5083f23f8a39c5d5c764f253b55b998526439b";
const OFFICIAL_RUSD_TYPE_ID_ARGS =
  "0x97d30b723c0b2c66e9cb8d4d0df4ab5d7222cbb00d4a9a2055ce2e5d7f0d8b0f";

const PORTS = {
  seller: { fiber: 28341, rpc: 28227, label: "Drop Host (Seller)" },
  bidder_a: { fiber: 28342, rpc: 28228, label: "Seat 1 (Node A)" },
  bidder_b: { fiber: 28343, rpc: 28229, label: "Seat 2 (Node B)" },
  bidder_c: { fiber: 28344, rpc: 28230, label: "Seat 3 (Node C)" },
};

const ALL_ROLES = ["seller", "bidder_a", "bidder_b", "bidder_c"];
const BIDDER_ROLES = ["bidder_a", "bidder_b", "bidder_c"];

function loadOrCreateBidderCKey() {
  if (process.env.FIBER_BIDDER_C_KEY?.trim()) {
    return process.env.FIBER_BIDDER_C_KEY.replace(/^0x/i, "").trim();
  }
  const persistedKeyPath = path.join(DATA_DIR, "bidder_c.key");
  if (fs.existsSync(persistedKeyPath)) {
    return fs.readFileSync(persistedKeyPath, "utf8").replace(/^0x/i, "").trim();
  }
  const legacyKeyPath = path.join(DATA_DIR, "nodes", "bidder_c", "ckb", "key");
  if (fs.existsSync(legacyKeyPath)) {
    const k = fs.readFileSync(legacyKeyPath, "utf8").replace(/^0x/i, "").trim();
    if (/^[0-9a-fA-F]{64}$/.test(k)) return k;
  }
  const fresh = crypto.randomBytes(32).toString("hex");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(persistedKeyPath, fresh + "\n", { mode: 0o600 });
  return fresh;
}

function loadKeys() {
  if (
    process.env.FIBER_SELLER_KEY &&
    process.env.FIBER_BIDDER_A_KEY &&
    process.env.FIBER_BIDDER_B_KEY
  ) {
    return {
      seller: process.env.FIBER_SELLER_KEY.replace(/^0x/i, "").trim(),
      bidder_a: process.env.FIBER_BIDDER_A_KEY.replace(/^0x/i, "").trim(),
      bidder_b: process.env.FIBER_BIDDER_B_KEY.replace(/^0x/i, "").trim(),
      bidder_c: loadOrCreateBidderCKey(),
    };
  }
  const localPath = path.join(ROOT_DIR, ".fiber-runtime", "testnet-keys.json");
  if (!fs.existsSync(localPath)) {
    throw new Error(
      `Missing testnet keys. Set FIBER_SELLER_KEY/FIBER_BIDDER_A_KEY/FIBER_BIDDER_B_KEY or run 'npm run testnet:keys'.`
    );
  }
  const parsed = JSON.parse(fs.readFileSync(localPath, "utf8"));
  return {
    seller: parsed.nodes.seller.privkeyHexNo0x,
    bidder_a: parsed.nodes.bidder_a.privkeyHexNo0x,
    bidder_b: parsed.nodes.bidder_b.privkeyHexNo0x,
    bidder_c: parsed.nodes.bidder_c?.privkeyHexNo0x ?? loadOrCreateBidderCKey(),
  };
}

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} failed: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

function u128ToLeHex(val) {
  const buf = Buffer.alloc(16);
  let v = BigInt(val);
  for (let i = 0; i < 16; i++) {
    buf[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return "0x" + buf.toString("hex");
}

function leHexToU128(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length < 32) return 0n;
  const buf = Buffer.from(clean.slice(0, 32), "hex");
  let v = 0n;
  for (let i = 15; i >= 0; i--) {
    v = (v << 8n) | BigInt(buf[i]);
  }
  return v;
}

async function getPlainCkbCapacity(lockScript) {
  const res = await rpc(CKB_RPC, "get_cells", [
    {
      script: {
        code_hash: lockScript.codeHash,
        hash_type: lockScript.hashType,
        args: lockScript.args,
      },
      script_type: "lock",
      filter: { script_len_range: ["0x0", "0x1"] },
    },
    "asc",
    "0x64",
  ]);
  return res.objects.reduce((acc, o) => acc + BigInt(o.output.capacity), 0n);
}

async function getUdtBalance(lockScript, udtScript) {
  const res = await rpc(CKB_RPC, "get_cells", [
    {
      script: {
        code_hash: lockScript.codeHash,
        hash_type: lockScript.hashType,
        args: lockScript.args,
      },
      script_type: "lock",
      filter: {
        script: {
          code_hash: udtScript.code_hash,
          hash_type: udtScript.hash_type,
          args: udtScript.args,
        },
      },
    },
    "asc",
    "0x64",
  ]);
  return res.objects.reduce((acc, o) => acc + leHexToU128(o.output_data), 0n);
}

async function waitTxCommitted(txHash, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await rpc(CKB_RPC, "get_transaction", [txHash]);
    const status = res?.tx_status?.status;
    if (status === "committed") return;
    if (status === "rejected") throw new Error(`Tx ${txHash} rejected on Pudge Testnet`);
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error(`Timed out waiting for Pudge tx ${txHash} to commit`);
}

function buildTestnetConfigYml(role, udtEntry) {
  const p = PORTS[role];
  const udtBlock = udtEntry.isOfficialRusd
    ? `    - name: RUSD
      script:
        code_hash: ${OFFICIAL_RUSD_CODE_HASH}
        hash_type: type
        args: ${OFFICIAL_RUSD_ARGS}
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: ${OFFICIAL_RUSD_TYPE_ID_ARGS}`
    : `    - name: RUSD
      script:
        code_hash: ${PUDGE_XUDT_CODE_HASH}
        hash_type: type
        args: ${udtEntry.args}
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: ${PUDGE_XUDT_TYPE_ID_ARGS}`;

  return `fiber:
  listening_addr: "/ip4/127.0.0.1/tcp/${p.fiber}"
  announced_addrs:
    - "/ip4/127.0.0.1/tcp/${p.fiber}"
  announced_node_name: "outbid-${role}"
  auto_announce_node: true
  announce_private_addr: true
  bootnode_addrs:
    - "/ip4/54.179.226.154/tcp/8228/p2p/Qmes1EBD4yNo9Ywkfe6eRw9tG1nVNGLDmMud1xJMsoYFKy"
    - "/ip4/16.163.7.105/tcp/8228/p2p/QmdyQWjPtbK4NWWsvy8s69NGJaQULwgeQDT5ZpNDrTNaeV"
  chain: testnet
  scripts:
    - name: FundingLock
      script:
        code_hash: 0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c
        hash_type: type
        args: 0x
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0x3cb7c0304fe53f75bb5727e2484d0beae4bd99d979813c6fc97c3cca569f10f6
        - cell_dep:
            out_point:
              tx_hash: 0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7
              index: 0x0
            dep_type: code
    - name: CommitmentLock
      script:
        code_hash: 0x740dee83f87c6f309824d8fd3fbdd3c8380ee6fc9acc90b1a748438afcdf81d8
        hash_type: type
        args: 0x
      cell_deps:
        - type_id:
            code_hash: 0x00000000000000000000000000000000000000000000000000545950455f4944
            hash_type: type
            args: 0xf7e458887495cf70dd30d1543cad47dc1dfe9d874177bf19291e4db478d5751b
        - cell_dep:
            out_point:
              tx_hash: 0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7
              index: 0x0
            dep_type: code

rpc:
  listening_addr: "127.0.0.1:${p.rpc}"
  enabled_modules:
    - channel
    - payment
    - graph
    - info
    - invoice
    - peer

ckb:
  rpc_url: "${CKB_RPC}"
  tx_tracing_polling_interval_ms: 1500
  udt_whitelist:
${udtBlock}

services:
  - fiber
  - rpc
  - ckb
`;
}

async function cmdFund() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keys = loadKeys();
  const client = new ccc.ClientPublicTestnet({ url: CKB_RPC });

  const signers = {};
  const meta = {};
  for (const role of ALL_ROLES) {
    const signer = new ccc.SignerCkbPrivateKey(client, "0x" + keys[role]);
    const addrObj = await signer.getRecommendedAddressObj();
    signers[role] = signer;
    meta[role] = {
      role,
      address: addrObj.toString(),
      lock: addrObj.script,
      lockHash: addrObj.script.hash(),
    };
  }

  // Self-issued Pudge Testnet xUDT owned by seller lock hash (zero external RUSD faucet dependency)
  const xudtScript = {
    code_hash: PUDGE_XUDT_CODE_HASH,
    hash_type: "type",
    args: meta.seller.lockHash,
  };
  const officialRusdScript = {
    code_hash: OFFICIAL_RUSD_CODE_HASH,
    hash_type: "type",
    args: OFFICIAL_RUSD_ARGS,
  };

  const ckbBalances = {};
  const xudtBalances = {};
  const officialBalances = {};
  await Promise.all(
    ALL_ROLES.map(async (role) => {
      const [ckb, xudt, official] = await Promise.all([
        getPlainCkbCapacity(meta[role].lock),
        getUdtBalance(meta[role].lock, xudtScript),
        getUdtBalance(meta[role].lock, officialRusdScript),
      ]);
      ckbBalances[role] = ckb;
      xudtBalances[role] = xudt;
      officialBalances[role] = official;
    })
  );

  console.log("Pudge Testnet balances:");
  for (const role of ALL_ROLES) {
    console.log(
      `  ${role.padEnd(9)} CKB: ${(Number(ckbBalances[role]) / 1e8).toFixed(1)} | Outbid xUDT: ${(Number(xudtBalances[role]) / 1e8).toFixed(2)} | official RUSD: ${(Number(officialBalances[role]) / 1e8).toFixed(2)}`
    );
  }

  const existingRuntimePath = path.join(DATA_DIR, "runtime.json");
  const existingRuntime = fs.existsSync(existingRuntimePath)
    ? JSON.parse(fs.readFileSync(existingRuntimePath, "utf8"))
    : null;
  let fundingTxHash = existingRuntime?.fundingTxHash ?? process.env.OUTBID_FUNDING_TX_HASH;
  const fundingTxHashes = Array.isArray(existingRuntime?.fundingTxHashes)
    ? [...existingRuntime.fundingTxHashes]
    : fundingTxHash
      ? [fundingTxHash]
      : [];

  // Use official RUSD if all 4 accounts hold enough; otherwise mint/use real Pudge xUDT ("RUSD" test asset)
  const useOfficialRusd =
    officialBalances.seller >= 50_00000000n &&
    BIDDER_ROLES.every((r) => officialBalances[r] >= 25_00000000n);

  if (!useOfficialRusd) {
    const biddersNeedingCkb = BIDDER_ROLES.filter((r) => ckbBalances[r] < 500_00000000n);
    const biddersNeedingUdt = BIDDER_ROLES.filter((r) => xudtBalances[r] < 50_00000000n);
    const sellerNeedsUdt = xudtBalances.seller < 50_00000000n;

    if (biddersNeedingCkb.length > 0 || biddersNeedingUdt.length > 0 || sellerNeedsUdt) {
      const requiredCkb =
        BigInt(biddersNeedingCkb.length) * 1200_00000000n +
        BigInt(biddersNeedingUdt.length) * 400_00000000n +
        (sellerNeedsUdt ? 400_00000000n : 0n) +
        200_00000000n;
      if (ckbBalances.seller < requiredCkb) {
        throw new Error(
          `Seller address ${meta.seller.address} has only ${(Number(ckbBalances.seller) / 1e8).toFixed(1)} CKB on Pudge Testnet (needs >= ${(Number(requiredCkb) / 1e8).toFixed(0)} CKB). Claim CKB at https://faucet.nervos.org first!`
        );
      }

      console.log(
        `Funding Pudge Testnet CKB (${biddersNeedingCkb.join(", ") || "none"}) + minting Outbid xUDT (${[...biddersNeedingUdt, ...(sellerNeedsUdt ? ["seller"] : [])].join(", ") || "none"})...`
      );
      const udtTypeObj = ccc.Script.from({
        codeHash: PUDGE_XUDT_CODE_HASH,
        hashType: "type",
        args: meta.seller.lockHash,
      });

      const outputs = [];
      const outputsData = [];
      for (const r of biddersNeedingCkb) {
        for (let i = 0; i < 2; i++) {
          outputs.push({ capacity: ccc.fixedPointFrom(600), lock: meta[r].lock });
          outputsData.push("0x");
        }
      }
      const udtRecipients = sellerNeedsUdt
        ? ["seller", ...biddersNeedingUdt]
        : biddersNeedingUdt;
      for (const r of udtRecipients) {
        for (let i = 0; i < 2; i++) {
          outputs.push({ capacity: ccc.fixedPointFrom(200), lock: meta[r].lock, type: udtTypeObj });
          outputsData.push(u128ToLeHex(1000_00000000n));
        }
      }

      const tx = ccc.Transaction.from({
        outputs,
        outputsData,
        cellDeps: [
          { outPoint: { txHash: PUDGE_XUDT_DEP_TX, index: 0 }, depType: "code" },
        ],
      });
      await tx.completeInputsByCapacity(signers.seller);
      await tx.completeFeeBy(signers.seller, 2000);
      const newTxHash = await signers.seller.sendTransaction(tx);
      if (!fundingTxHash) fundingTxHash = newTxHash;
      if (!fundingTxHashes.includes(newTxHash)) fundingTxHashes.push(newTxHash);
      console.log(`Broadcast Pudge Testnet funding & xUDT mint tx: ${EXPLORER_BASE}/transaction/${newTxHash}`);
      console.log("Waiting for Pudge Testnet commitment...");
      await waitTxCommitted(newTxHash);
      console.log("Committed on CKB Pudge Testnet!");
    }
  }

  const activeUdt = useOfficialRusd
    ? { isOfficialRusd: true, ...officialRusdScript }
    : { isOfficialRusd: false, ...xudtScript };

  for (const role of ALL_ROLES) {
    const dir = path.join(DATA_DIR, "nodes", role);
    fs.mkdirSync(path.join(dir, "ckb"), { recursive: true });
    fs.mkdirSync(path.join(dir, "fiber"), { recursive: true });
    const keyPath = path.join(dir, "ckb", "key");
    if (!fs.existsSync(keyPath)) {
      fs.writeFileSync(keyPath, keys[role] + "\n", { mode: 0o600 });
    }
    fs.writeFileSync(path.join(dir, "config.yml"), buildTestnetConfigYml(role, activeUdt));
  }

  const runtime = {
    network: "testnet",
    currency: "Fibt",
    ckbRpcUrl: CKB_RPC,
    ckbExplorerBase: EXPLORER_BASE,
    udtSymbol: "RUSD",
    udtDecimals: 8,
    isOfficialRusd: useOfficialRusd,
    udtTypeScript: {
      code_hash: activeUdt.code_hash,
      hash_type: activeUdt.hash_type,
      args: activeUdt.args,
    },
    fundingTxHash,
    fundingTxHashes,
    nodes: Object.fromEntries(
      ALL_ROLES.map((role) => [
        role,
        {
          name: role,
          label: PORTS[role].label,
          rpcUrl: `http://127.0.0.1:${PORTS[role].rpc}`,
          fiberPort: PORTS[role].fiber,
          address: meta[role].address,
        },
      ])
    ),
  };

  fs.writeFileSync(existingRuntimePath, JSON.stringify(runtime, null, 2));
  console.log(`Prepared Pudge Testnet runtime at ${existingRuntimePath}`);
}

async function cmdChannels() {
  const runtimePath = path.join(DATA_DIR, "runtime.json");
  const runtime = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
  const sellerRpc = runtime.nodes.seller.rpcUrl;
  const sellerInfo = await rpc(sellerRpc, "node_info");
  const sellerPub = sellerInfo.pubkey;
  const sellerAddr = sellerInfo.addresses[0];
  runtime.nodes.seller.pubkey = sellerPub;
  runtime.channels = runtime.channels ?? {};

  const ONE = 100_000_000n;
  const hex = (n) => "0x" + BigInt(n).toString(16);

  for (const role of BIDDER_ROLES) {
    const bRpc = runtime.nodes[role].rpcUrl;
    const bInfo = await rpc(bRpc, "node_info");
    const bPub = bInfo.pubkey;
    runtime.nodes[role].pubkey = bPub;

    // Always ensure peer connection is active
    await rpc(bRpc, "connect_peer", [{ address: sellerAddr }]).catch(() => {});
    await new Promise((r) => setTimeout(r, 300));

    // Check if an existing ready UDT channel is already persisted on the volume
    const existing = (await rpc(bRpc, "list_channels", [{ pubkey: sellerPub }])).channels.find(
      (c) =>
        c.funding_udt_type_script?.code_hash?.toLowerCase() ===
          runtime.udtTypeScript.code_hash.toLowerCase() &&
        /channel_?ready/i.test(JSON.stringify(c.state))
    );
    if (existing) {
      console.log(`Reusing persisted Pudge Testnet channel for ${role}: ${existing.channel_id}`);
      runtime.channels[role] = {
        channelId: existing.channel_id,
        outpoint: existing.channel_outpoint,
        bidderFundingRusd: 25,
        sellerFundingRusd: 15,
      };
      continue;
    }

    console.log(`Opening dual-funded Pudge Testnet UDT channel: ${role} (25.00 RUSD) <-> seller (15.00 RUSD)...`);
    const openRes = await rpc(bRpc, "open_channel", [
      {
        pubkey: sellerPub,
        funding_amount: hex(25n * ONE),
        funding_udt_type_script: runtime.udtTypeScript,
        public: true,
      },
    ]);
    const tempId = openRes.temporary_channel_id;

    let accepted = false;
    for (let i = 0; i < 60; i++) {
      const pending = await rpc(sellerRpc, "list_channels", [{ pubkey: bPub, only_pending: true }]);
      if (pending.channels.some((c) => c.channel_id === tempId)) {
        await rpc(sellerRpc, "accept_channel", [
          { temporary_channel_id: tempId, funding_amount: hex(15n * ONE) },
        ]);
        accepted = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!accepted) throw new Error(`Seller did not observe pending channel from ${role}`);

    console.log(`Waiting for Pudge Testnet blocks to confirm ${role} channel (typically 20-60s)...`);
    let readyCh = null;
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const chB = (await rpc(bRpc, "list_channels", [{ pubkey: sellerPub }])).channels.find(
        (c) =>
          c.funding_udt_type_script?.code_hash?.toLowerCase() ===
          runtime.udtTypeScript.code_hash.toLowerCase()
      );
      const chS = (await rpc(sellerRpc, "list_channels", [{ pubkey: bPub }])).channels.find(
        (c) =>
          c.funding_udt_type_script?.code_hash?.toLowerCase() ===
          runtime.udtTypeScript.code_hash.toLowerCase()
      );
      if (
        chB &&
        chS &&
        /channel_?ready/i.test(JSON.stringify(chB.state)) &&
        /channel_?ready/i.test(JSON.stringify(chS.state))
      ) {
        readyCh = chB;
        break;
      }
    }
    if (!readyCh) throw new Error(`Pudge Testnet channel for ${role} timed out waiting for ChannelReady`);

    runtime.channels[role] = {
      channelId: readyCh.channel_id,
      outpoint: readyCh.channel_outpoint,
      bidderFundingRusd: 25,
      sellerFundingRusd: 15,
    };
    const txHash = readyCh.channel_outpoint?.slice(0, 66);
    console.log(
      `Pudge Testnet channel READY for ${role}: ${EXPLORER_BASE}/transaction/${txHash}`
    );
  }

  fs.writeFileSync(runtimePath, JSON.stringify(runtime, null, 2));
}

const cmd = process.argv[2] ?? "fund";
if (cmd === "fund") {
  cmdFund().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (cmd === "channels") {
  cmdChannels().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  console.error("Usage: node scripts/setup-testnet.mjs [fund|channels]");
  process.exit(1);
}
