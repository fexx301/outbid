import { ccc } from "@ckb-ccc/core";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const RUNTIME_DIR = path.join(ROOT_DIR, ".fiber-runtime");
const CKB_RPC = process.env.CKB_RPC_URL ?? "http://127.0.0.1:8114";

// Genesis pre-funded account #1 in scripts/dev.toml (20B CKB)
const GENESIS_PRIVKEY =
  "0xd00c06bfd800d27397002dca6fb0993d5ba6399b4238b2f29ee9deb97593d2bc";

const NODES = [
  {
    name: "seller",
    label: "Drop Host (Seller)",
    privkey: "0x1111111111111111111111111111111111111111111111111111111111111111",
    fiberPort: 28341,
    rpcPort: 28227,
  },
  {
    name: "bidder_a",
    label: "Seat 1 (Node A)",
    privkey: "0x2222222222222222222222222222222222222222222222222222222222222222",
    fiberPort: 28342,
    rpcPort: 28228,
  },
  {
    name: "bidder_b",
    label: "Seat 2 (Node B)",
    privkey: "0x3333333333333333333333333333333333333333333333333333333333333333",
    fiberPort: 28343,
    rpcPort: 28229,
  },
  {
    name: "bidder_c",
    label: "Seat 3 (Node C)",
    privkey: "0x4444444444444444444444444444444444444444444444444444444444444444",
    fiberPort: 28344,
    rpcPort: 28230,
  },
];

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} error: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

async function mineBlocks(count = 6) {
  for (let i = 0; i < count; i++) {
    await rpc(CKB_RPC, "generate_block", []);
  }
  const tip = BigInt(await rpc(CKB_RPC, "get_tip_block_number"));
  for (let i = 0; i < 40; i++) {
    const idx = await rpc(CKB_RPC, "get_indexer_tip");
    if (idx && BigInt(idx.block_number) >= tip) return;
    await new Promise((r) => setTimeout(r, 100));
  }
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

async function prepareAccountsAndConfigs() {
  const genesis = await rpc(CKB_RPC, "get_block_by_number", ["0x0"]);
  const genesisTx0 = genesis.transactions[0];
  const genesisTx1 = genesis.transactions[1];

  const secpTypeScript = genesisTx0.outputs[1].type;
  const secpTypeHash = ccc.Script.from({
    codeHash: secpTypeScript.code_hash,
    hashType: secpTypeScript.hash_type,
    args: secpTypeScript.args,
  }).hash();

  // Output #8 in dev.toml genesis tx #0 is simple_udt
  const sudtDataHash = ccc.hashCkb(genesisTx0.outputs_data[8]);

  const baseScripts = new ccc.ClientPublicTestnet({ url: CKB_RPC }).scripts;
  const client = new ccc.ClientPublicTestnet({
    url: CKB_RPC,
    scripts: {
      ...baseScripts,
      [ccc.KnownScript.Secp256k1Blake160]: {
        codeHash: secpTypeHash,
        hashType: "type",
        cellDeps: [
          {
            cellDep: {
              outPoint: { txHash: genesisTx1.hash, index: 0 },
              depType: "depGroup",
            },
          },
        ],
      },
    },
  });

  await mineBlocks(6);

  const issuer = new ccc.SignerCkbPrivateKey(client, GENESIS_PRIVKEY);
  const issuerLock = (await issuer.getRecommendedAddressObj()).script;
  const issuerLockHash = issuerLock.hash();

  const udtTypeScript = ccc.Script.from({
    codeHash: sudtDataHash,
    hashType: "data2",
    args: issuerLockHash,
  });

  const nodeMeta = [];
  for (const n of NODES) {
    const signer = new ccc.SignerCkbPrivateKey(client, n.privkey);
    const addrObj = await signer.getRecommendedAddressObj();
    nodeMeta.push({ ...n, lock: addrObj.script, address: addrObj.toString() });
  }

  const outputs = [];
  const outputsData = [];
  for (const nm of nodeMeta) {
    for (let c = 0; c < 3; c++) {
      outputs.push({ capacity: ccc.fixedPointFrom(25000), lock: nm.lock });
      outputsData.push("0x");
    }
    for (let c = 0; c < 3; c++) {
      outputs.push({ capacity: ccc.fixedPointFrom(200), lock: nm.lock, type: udtTypeScript });
      outputsData.push(u128ToLeHex(5000_00000000n));
    }
  }

  const found = await rpc(CKB_RPC, "get_cells", [
    {
      script: {
        code_hash: issuerLock.codeHash,
        hash_type: issuerLock.hashType,
        args: issuerLock.args,
      },
      script_type: "lock",
    },
    "asc",
    "0x10",
  ]);
  const issuerCell = found.objects.find((o) => BigInt(o.output.capacity) > 1000000_00000000n);
  if (!issuerCell) throw new Error("Funded genesis cell not found");

  const inputCap = BigInt(issuerCell.output.capacity);
  const outputsCap = outputs.reduce((acc, o) => acc + BigInt(o.capacity), 0n);
  outputs.push({ capacity: inputCap - outputsCap - 100_000n, lock: issuerLock });
  outputsData.push("0x");

  const tx = ccc.Transaction.from({
    inputs: [
      {
        previousOutput: {
          txHash: issuerCell.out_point.tx_hash,
          index: Number(issuerCell.out_point.index),
        },
      },
    ],
    outputs,
    outputsData,
    cellDeps: [
      { outPoint: { txHash: genesisTx1.hash, index: 0 }, depType: "depGroup" },
      { outPoint: { txHash: genesisTx0.hash, index: 8 }, depType: "code" },
    ],
    witnesses: [ccc.WitnessArgs.from({ lock: "0x" + "00".repeat(65) })],
  });

  const signedTx = await issuer.signTransaction(tx);
  const fundingTxHash = await client.sendTransactionNoCache(signedTx);
  await mineBlocks(6);

  const devTomlSrc = fs.readFileSync(path.join(ROOT_DIR, "scripts", "dev.toml"), "utf8");
  const contractsAbs = path.join(ROOT_DIR, "scripts", "contracts");
  const devTomlFixed = devTomlSrc.replaceAll("../../deploy/contracts", contractsAbs);

  for (const nm of nodeMeta) {
    const dir = path.join(RUNTIME_DIR, "nodes", nm.name);
    fs.mkdirSync(path.join(dir, "ckb"), { recursive: true });
    fs.mkdirSync(path.join(dir, "fiber"), { recursive: true });
    fs.writeFileSync(path.join(dir, "ckb", "key"), nm.privkey.slice(2) + "\n");
    fs.writeFileSync(path.join(dir, "dev.toml"), devTomlFixed);

    const configYml = `fiber:
  chain: dev.toml
  listening_addr: "/ip4/127.0.0.1/tcp/${nm.fiberPort}"
  announced_addrs:
    - "/ip4/127.0.0.1/tcp/${nm.fiberPort}"
  announced_node_name: "outbid-${nm.name}"
  auto_announce_node: true
  announce_private_addr: true
  watchtower_check_interval_seconds: 1
  gossip_store_maintenance_interval_ms: 500
  gossip_network_maintenance_interval_ms: 500

rpc:
  listening_addr: "127.0.0.1:${nm.rpcPort}"
  enabled_modules:
    - channel
    - payment
    - graph
    - info
    - invoice
    - peer
    - dev

ckb:
  rpc_url: "${CKB_RPC}"
  tx_tracing_polling_interval_ms: 200
  udt_whitelist:
    - name: RUSD
      script:
        code_hash: ${sudtDataHash}
        hash_type: Data2
        args: "0x.*"
      cell_deps:
        - cell_dep:
            out_point:
              tx_hash: ${genesisTx0.hash}
              index: 0x8
            dep_type: code

services:
  - fiber
  - rpc
  - ckb
`;
    fs.writeFileSync(path.join(dir, "config.yml"), configYml);
  }

  const runtime = {
    network: "devnet",
    currency: "Fibd",
    ckbRpcUrl: CKB_RPC,
    udtSymbol: "RUSD",
    udtDecimals: 8,
    udtTypeScript: {
      code_hash: sudtDataHash,
      hash_type: "data2",
      args: issuerLockHash,
    },
    fundingTxHash,
    nodes: Object.fromEntries(
      nodeMeta.map((m) => [
        m.name,
        {
          name: m.name,
          label: m.label,
          rpcUrl: `http://127.0.0.1:${m.rpcPort}`,
          fiberPort: m.fiberPort,
          address: m.address,
        },
      ])
    ),
  };

  fs.writeFileSync(path.join(RUNTIME_DIR, "runtime.json"), JSON.stringify(runtime, null, 2));
  console.log(`Funded 3 devnet Fiber nodes (tx: ${fundingTxHash}) and wrote runtime.json`);
}

async function openDualFundedChannels() {
  const runtimePath = path.join(RUNTIME_DIR, "runtime.json");
  const runtime = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
  const sellerRpc = runtime.nodes.seller.rpcUrl;
  const sellerInfo = await rpc(sellerRpc, "node_info");
  const sellerPub = sellerInfo.pubkey;
  const sellerAddr = sellerInfo.addresses[0];

  runtime.nodes.seller.pubkey = sellerPub;
  runtime.channels = {};

  const ONE = 100_000_000n;
  const hex = (n) => "0x" + BigInt(n).toString(16);

  for (const name of ["bidder_a", "bidder_b", "bidder_c"]) {
    const bRpc = runtime.nodes[name].rpcUrl;
    const bInfo = await rpc(bRpc, "node_info");
    const bPub = bInfo.pubkey;
    runtime.nodes[name].pubkey = bPub;

    await rpc(bRpc, "connect_peer", [{ address: sellerAddr }]);
    await new Promise((r) => setTimeout(r, 250));

    // Dual-funded UDT channel: Bidder 25.00 RUSD / Seller 15.00 RUSD
    // Notice 25.00 RUSD proves zero stacked holds when bidding $12 -> outbid -> $16 ($28 > $25)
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
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!accepted) throw new Error(`Seller never saw pending channel from ${name}`);

    let readyCh = null;
    for (let round = 0; round < 15; round++) {
      await mineBlocks(6);
      await new Promise((r) => setTimeout(r, 350));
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
    if (!readyCh) throw new Error(`Channel for ${name} failed to reach ChannelReady`);
    runtime.channels[name] = {
      channelId: readyCh.channel_id,
      outpoint: readyCh.channel_outpoint,
      bidderFundingRusd: 25,
      sellerFundingRusd: 15,
    };
    console.log(
      `Dual-funded UDT channel ready: ${name} (25.00 RUSD) <-> seller (15.00 RUSD) [${readyCh.channel_id.slice(0, 14)}...]`
    );
  }

  fs.writeFileSync(runtimePath, JSON.stringify(runtime, null, 2));
}

const cmd = process.argv[2] ?? "prepare";
if (cmd === "prepare") {
  prepareAccountsAndConfigs().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (cmd === "channels") {
  openDualFundedChannels().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  console.error("Usage: node scripts/fund-devnet.mjs [prepare|channels]");
  process.exit(1);
}
