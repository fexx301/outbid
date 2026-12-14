import fs from "node:fs";
import path from "node:path";
import type {
  BidderRole,
  ChannelSnapshot,
  FiberNodeRole,
  FiberRuntimeConfig,
  RpcLogEntry,
} from "../types.js";
import { FiberRpcClient, formatUnits, type RawChannel } from "./client.js";

export function loadFiberRuntimeConfig(rootDir: string): FiberRuntimeConfig {
  if (process.env.FIBER_SELLER_RPC && process.env.FIBER_UDT_CODE_HASH) {
    const network = (process.env.FIBER_NETWORK ?? "testnet") as FiberRuntimeConfig["network"];
    const currency = (process.env.FIBER_CURRENCY ??
      (network === "testnet" ? "Fibt" : "Fibd")) as FiberRuntimeConfig["currency"];
    const nodes: FiberRuntimeConfig["nodes"] = {
      seller: {
        name: "seller",
        label: "Drop Host (Seller)",
        rpcUrl: process.env.FIBER_SELLER_RPC,
      },
      bidder_a: {
        name: "bidder_a",
        label: "Seat 1 (Node A)",
        rpcUrl: process.env.FIBER_BIDDER_A_RPC ?? process.env.FIBER_SELLER_RPC,
      },
      bidder_b: {
        name: "bidder_b",
        label: "Seat 2 (Node B)",
        rpcUrl: process.env.FIBER_BIDDER_B_RPC ?? process.env.FIBER_SELLER_RPC,
      },
    };
    if (process.env.FIBER_BIDDER_C_RPC) {
      nodes.bidder_c = {
        name: "bidder_c",
        label: "Seat 3 (Node C)",
        rpcUrl: process.env.FIBER_BIDDER_C_RPC,
      };
    }
    return {
      network,
      currency,
      ckbRpcUrl: process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/",
      ckbExplorerBase: process.env.CKB_EXPLORER_BASE ?? "https://pudge.explorer.nervos.org",
      udtSymbol: process.env.FIBER_UDT_SYMBOL ?? "RUSD",
      udtDecimals: Number(process.env.FIBER_UDT_DECIMALS ?? "8"),
      isOfficialRusd: process.env.FIBER_IS_OFFICIAL_RUSD === "true",
      udtTypeScript: {
        code_hash: process.env.FIBER_UDT_CODE_HASH,
        hash_type: (process.env.FIBER_UDT_HASH_TYPE ??
          "type") as FiberRuntimeConfig["udtTypeScript"]["hash_type"],
        args: process.env.FIBER_UDT_ARGS ?? "0x",
      },
      nodes,
    };
  }

  const runtimePath = path.resolve(
    rootDir,
    process.env.FIBER_RUNTIME_PATH ?? ".fiber-runtime/runtime.json"
  );
  if (!fs.existsSync(runtimePath)) {
    throw new Error(
      `Fiber runtime config not found at ${runtimePath}. Run 'npm run fiber:up' first or set FIBER_SELLER_RPC env vars.`
    );
  }
  return JSON.parse(fs.readFileSync(runtimePath, "utf8")) as FiberRuntimeConfig;
}

export class FiberCluster {
  readonly config: FiberRuntimeConfig;
  readonly bidderRoles: BidderRole[];
  readonly clients: Record<FiberNodeRole, FiberRpcClient>;
  readonly pubkeys: Record<FiberNodeRole, string> = {
    seller: "",
    bidder_a: "",
    bidder_b: "",
    bidder_c: "",
  };
  fnnVersion = "unknown";
  private readonly rpcLogBuffer: RpcLogEntry[] = [];
  private readonly listeners = new Set<(entry: RpcLogEntry) => void>();

  constructor(config: FiberRuntimeConfig) {
    this.config = config;
    this.bidderRoles = config.nodes.bidder_c
      ? ["bidder_a", "bidder_b", "bidder_c"]
      : ["bidder_a", "bidder_b"];

    const onAudit = (entry: RpcLogEntry) => {
      this.rpcLogBuffer.unshift(entry);
      if (this.rpcLogBuffer.length > 100) this.rpcLogBuffer.pop();
      for (const l of this.listeners) l(entry);
    };

    const makeClient = (role: FiberNodeRole, rpcUrl: string) =>
      new FiberRpcClient({
        role,
        rpcUrl,
        currency: config.currency,
        onAudit,
      });

    this.clients = {
      seller: makeClient("seller", config.nodes.seller.rpcUrl),
      bidder_a: makeClient("bidder_a", config.nodes.bidder_a.rpcUrl),
      bidder_b: makeClient("bidder_b", config.nodes.bidder_b.rpcUrl),
      // Fallback placeholder if running in legacy 2-bidder mode; never called unless in bidderRoles
      bidder_c: makeClient(
        "bidder_c",
        config.nodes.bidder_c?.rpcUrl ?? config.nodes.bidder_b.rpcUrl
      ),
    };
  }

  hasBidder(role: BidderRole): boolean {
    return this.bidderRoles.includes(role);
  }

  getNodeLabel(role: FiberNodeRole): string {
    if (role === "bidder_c") {
      return this.config.nodes.bidder_c?.label ?? "Seat 3 (Node C)";
    }
    return this.config.nodes[role].label;
  }

  onRpcEvent(listener: (entry: RpcLogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRpcLogs(): RpcLogEntry[] {
    return this.rpcLogBuffer.slice(0, 60);
  }

  async connect(): Promise<void> {
    const rolesToConnect: FiberNodeRole[] = ["seller", ...this.bidderRoles];
    const infos = await Promise.all(
      rolesToConnect.map(async (role) => ({
        role,
        info: await this.clients[role].nodeInfo(),
      }))
    );
    for (const { role, info } of infos) {
      this.pubkeys[role] = info.pubkey;
      if (role === "seller") {
        this.fnnVersion = info.version;
      }
    }
  }

  private pickUdtChannel(channels: RawChannel[]): RawChannel | undefined {
    const targetCode = this.config.udtTypeScript.code_hash.toLowerCase();
    return (
      channels.find(
        (c) =>
          c.funding_udt_type_script?.code_hash?.toLowerCase() === targetCode &&
          /channel_?ready/i.test(c.state?.state_name ?? "")
      ) ??
      channels.find(
        (c) => c.funding_udt_type_script?.code_hash?.toLowerCase() === targetCode
      )
    );
  }

  private toSnapshot(role: FiberNodeRole, ch: RawChannel): ChannelSnapshot {
    const local = BigInt(ch.local_balance);
    const remote = BigInt(ch.remote_balance);
    const offered = BigInt(ch.offered_tlc_balance);
    const received = BigInt(ch.received_tlc_balance);
    const spendable = local > offered ? local - offered : 0n;
    const dec = this.config.udtDecimals;

    return {
      role,
      label: this.getNodeLabel(role),
      pubkey: this.pubkeys[role],
      peerPubkey: ch.pubkey,
      channelId: ch.channel_id,
      outpoint: ch.channel_outpoint,
      stateName: ch.state?.state_name ?? "Unknown",
      udtSymbol: this.config.udtSymbol,
      localUnits: local.toString(),
      remoteUnits: remote.toString(),
      offeredTlcUnits: offered.toString(),
      receivedTlcUnits: received.toString(),
      spendableUnits: spendable.toString(),
      localDisplay: formatUnits(local, dec),
      remoteDisplay: formatUnits(remote, dec),
      offeredTlcDisplay: formatUnits(offered, dec),
      receivedTlcDisplay: formatUnits(received, dec),
      spendableDisplay: formatUnits(spendable, dec),
    };
  }

  async getChannelSnapshots(): Promise<ChannelSnapshot[]> {
    const bidderChannelResults = await Promise.all(
      this.bidderRoles.map(async (role) => {
        const [bChs, sChs] = await Promise.all([
          this.clients[role].listChannels(this.pubkeys.seller),
          this.clients.seller.listChannels(this.pubkeys[role]),
        ]);
        return {
          role,
          bidderCh: this.pickUdtChannel(bChs),
          sellerCh: this.pickUdtChannel(sChs),
        };
      })
    );

    const snapshots: ChannelSnapshot[] = [];
    const sellerChannels: RawChannel[] = [];

    for (const item of bidderChannelResults) {
      if (item.bidderCh) {
        snapshots.push(this.toSnapshot(item.role, item.bidderCh));
      }
      if (item.sellerCh) {
        sellerChannels.push(item.sellerCh);
      }
    }

    if (sellerChannels.length > 0) {
      let local = 0n;
      let remote = 0n;
      let offered = 0n;
      let received = 0n;
      for (const sc of sellerChannels) {
        local += BigInt(sc.local_balance);
        remote += BigInt(sc.remote_balance);
        offered += BigInt(sc.offered_tlc_balance);
        received += BigInt(sc.received_tlc_balance);
      }
      const spendable = local > offered ? local - offered : 0n;
      const dec = this.config.udtDecimals;
      const primary = sellerChannels[0];
      snapshots.unshift({
        role: "seller",
        label: this.getNodeLabel("seller"),
        pubkey: this.pubkeys.seller,
        peerPubkey: primary.pubkey,
        channelId: primary.channel_id,
        outpoint: primary.channel_outpoint,
        stateName: primary.state?.state_name ?? "Unknown",
        udtSymbol: this.config.udtSymbol,
        localUnits: local.toString(),
        remoteUnits: remote.toString(),
        offeredTlcUnits: offered.toString(),
        receivedTlcUnits: received.toString(),
        spendableUnits: spendable.toString(),
        localDisplay: formatUnits(local, dec),
        remoteDisplay: formatUnits(remote, dec),
        offeredTlcDisplay: formatUnits(offered, dec),
        receivedTlcDisplay: formatUnits(received, dec),
        spendableDisplay: formatUnits(spendable, dec),
      });
    }

    return snapshots;
  }

  async waitForChannelTlcFlush(
    role: BidderRole,
    timeoutMs = 1800,
    pollMs = 25
  ): Promise<void> {
    if (!this.hasBidder(role)) return;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const chList = await this.clients[role].listChannels(this.pubkeys.seller);
      const ch = this.pickUdtChannel(chList);
      if (
        ch &&
        BigInt(ch.received_tlc_balance) === 0n &&
        BigInt(ch.offered_tlc_balance) === 0n
      ) {
        return;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  async rebalanceBidderTo(
    role: BidderRole,
    targetUnits: bigint
  ): Promise<{ movedUnits: bigint; direction: "seller_to_bidder" | "bidder_to_seller" | "none" }> {
    if (!this.hasBidder(role)) {
      return { movedUnits: 0n, direction: "none" };
    }
    const chList = await this.clients[role].listChannels(this.pubkeys.seller);
    const ch = this.pickUdtChannel(chList);
    if (!ch) throw new Error(`No ready UDT channel for ${role}`);

    const current = BigInt(ch.local_balance);
    const offered = BigInt(ch.offered_tlc_balance);
    const received = BigInt(ch.received_tlc_balance);
    if (offered > 0n || received > 0n) {
      throw new Error(`Cannot rebalance ${role} while TLCs are in flight`);
    }

    const diff = targetUnits - current;
    if (diff === 0n) return { movedUnits: 0n, direction: "none" };

    if (diff > 0n) {
      const { result: inv } = await this.clients[role].newStandardInvoice({
        amountUnits: diff,
        description: `Outbid demo channel top-up (${role})`,
        udtTypeScript: this.config.udtTypeScript,
      });
      await this.clients.seller.sendPayment({
        invoice: inv.invoice_address,
        summary: `Rebalance +${formatUnits(diff)} RUSD -> ${role}`,
      });
      await this.clients.seller.waitPaymentTerminal(inv.invoice.data.payment_hash);
      await this.waitForChannelTlcFlush(role);
      return { movedUnits: diff, direction: "seller_to_bidder" };
    } else {
      const excess = -diff;
      const { result: inv } = await this.clients.seller.newStandardInvoice({
        amountUnits: excess,
        description: `Outbid demo channel reset (${role})`,
        udtTypeScript: this.config.udtTypeScript,
      });
      await this.clients[role].sendPayment({
        invoice: inv.invoice_address,
        summary: `Rebalance -${formatUnits(excess)} RUSD ${role} -> seller`,
      });
      await this.clients[role].waitPaymentTerminal(inv.invoice.data.payment_hash);
      await this.waitForChannelTlcFlush(role);
      return { movedUnits: excess, direction: "bidder_to_seller" };
    }
  }
}
