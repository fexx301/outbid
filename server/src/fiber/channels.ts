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
  // Explicit env vars override runtime.json (used on CKB Pudge Testnet / hosted VPS)
  if (process.env.FIBER_SELLER_RPC && process.env.FIBER_UDT_CODE_HASH) {
    const network = (process.env.FIBER_NETWORK ?? "testnet") as FiberRuntimeConfig["network"];
    const currency = (process.env.FIBER_CURRENCY ?? (network === "testnet" ? "Fibt" : "Fibd")) as FiberRuntimeConfig["currency"];
    return {
      network,
      currency,
      ckbRpcUrl: process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/",
      ckbExplorerBase: process.env.CKB_EXPLORER_BASE ?? "https://pudge.explorer.nervos.org",
      udtSymbol: process.env.FIBER_UDT_SYMBOL ?? "RUSD",
      udtDecimals: Number(process.env.FIBER_UDT_DECIMALS ?? "8"),
      udtTypeScript: {
        code_hash: process.env.FIBER_UDT_CODE_HASH,
        hash_type: (process.env.FIBER_UDT_HASH_TYPE ?? "type") as FiberRuntimeConfig["udtTypeScript"]["hash_type"],
        args: process.env.FIBER_UDT_ARGS ?? "0x",
      },
      nodes: {
        seller: {
          name: "seller",
          label: "Drop Host (Seller)",
          rpcUrl: process.env.FIBER_SELLER_RPC,
        },
        bidder_a: {
          name: "bidder_a",
          label: "Judge Wallet (Node A)",
          rpcUrl: process.env.FIBER_BIDDER_A_RPC ?? process.env.FIBER_SELLER_RPC,
        },
        bidder_b: {
          name: "bidder_b",
          label: "Rival Bidder (Node B)",
          rpcUrl: process.env.FIBER_BIDDER_B_RPC ?? process.env.FIBER_SELLER_RPC,
        },
      },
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
  readonly clients: Record<FiberNodeRole, FiberRpcClient>;
  readonly pubkeys: Record<FiberNodeRole, string> = {
    seller: "",
    bidder_a: "",
    bidder_b: "",
  };
  fnnVersion = "unknown";
  private readonly rpcLogBuffer: RpcLogEntry[] = [];
  private readonly listeners = new Set<(entry: RpcLogEntry) => void>();

  constructor(config: FiberRuntimeConfig) {
    this.config = config;
    const onAudit = (entry: RpcLogEntry) => {
      this.rpcLogBuffer.unshift(entry);
      if (this.rpcLogBuffer.length > 100) this.rpcLogBuffer.pop();
      for (const l of this.listeners) l(entry);
    };

    this.clients = {
      seller: new FiberRpcClient({
        role: "seller",
        rpcUrl: config.nodes.seller.rpcUrl,
        currency: config.currency,
        onAudit,
      }),
      bidder_a: new FiberRpcClient({
        role: "bidder_a",
        rpcUrl: config.nodes.bidder_a.rpcUrl,
        currency: config.currency,
        onAudit,
      }),
      bidder_b: new FiberRpcClient({
        role: "bidder_b",
        rpcUrl: config.nodes.bidder_b.rpcUrl,
        currency: config.currency,
        onAudit,
      }),
    };
  }

  onRpcEvent(listener: (entry: RpcLogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRpcLogs(): RpcLogEntry[] {
    return this.rpcLogBuffer.slice(0, 60);
  }

  async connect(): Promise<void> {
    const [sellerInfo, bidderAInfo, bidderBInfo] = await Promise.all([
      this.clients.seller.nodeInfo(),
      this.clients.bidder_a.nodeInfo(),
      this.clients.bidder_b.nodeInfo(),
    ]);
    this.pubkeys.seller = sellerInfo.pubkey;
    this.pubkeys.bidder_a = bidderAInfo.pubkey;
    this.pubkeys.bidder_b = bidderBInfo.pubkey;
    this.fnnVersion = sellerInfo.version;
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

  private toSnapshot(
    role: FiberNodeRole,
    ch: RawChannel
  ): ChannelSnapshot {
    const local = BigInt(ch.local_balance);
    const remote = BigInt(ch.remote_balance);
    const offered = BigInt(ch.offered_tlc_balance);
    const received = BigInt(ch.received_tlc_balance);
    // Verified live in fnn v0.10.1: local_balance does NOT subtract outgoing pending HTLCs;
    // real immediately spendable capacity is local_balance - offered_tlc_balance.
    const spendable = local > offered ? local - offered : 0n;
    const dec = this.config.udtDecimals;

    return {
      role,
      label: this.config.nodes[role].label,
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
    const [chA, chB, chSellerA, chSellerB] = await Promise.all([
      this.clients.bidder_a.listChannels(this.pubkeys.seller),
      this.clients.bidder_b.listChannels(this.pubkeys.seller),
      this.clients.seller.listChannels(this.pubkeys.bidder_a),
      this.clients.seller.listChannels(this.pubkeys.bidder_b),
    ]);

    const snapshots: ChannelSnapshot[] = [];
    const udtA = this.pickUdtChannel(chA);
    const udtB = this.pickUdtChannel(chB);
    const udtSA = this.pickUdtChannel(chSellerA);
    const udtSB = this.pickUdtChannel(chSellerB);

    if (udtA) snapshots.push(this.toSnapshot("bidder_a", udtA));
    if (udtB) snapshots.push(this.toSnapshot("bidder_b", udtB));

    // Aggregate seller balance across both bidder channels into one clear Seller snapshot
    if (udtSA || udtSB) {
      const local =
        (udtSA ? BigInt(udtSA.local_balance) : 0n) +
        (udtSB ? BigInt(udtSB.local_balance) : 0n);
      const remote =
        (udtSA ? BigInt(udtSA.remote_balance) : 0n) +
        (udtSB ? BigInt(udtSB.remote_balance) : 0n);
      const offered =
        (udtSA ? BigInt(udtSA.offered_tlc_balance) : 0n) +
        (udtSB ? BigInt(udtSB.offered_tlc_balance) : 0n);
      const received =
        (udtSA ? BigInt(udtSA.received_tlc_balance) : 0n) +
        (udtSB ? BigInt(udtSB.received_tlc_balance) : 0n);
      const spendable = local > offered ? local - offered : 0n;
      const dec = this.config.udtDecimals;
      const primary = udtSA ?? udtSB!;
      snapshots.unshift({
        role: "seller",
        label: this.config.nodes.seller.label,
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

  /**
   * Rebalances a bidder's channel back toward targetUnits (e.g. 25.00 RUSD) via real off-chain
   * Fiber UDT payments so judges can reset & replay fresh drops without restarting CKB.
   */
  async rebalanceBidderTo(
    role: BidderRole,
    targetUnits: bigint
  ): Promise<{ movedUnits: bigint; direction: "seller_to_bidder" | "bidder_to_seller" | "none" }> {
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
      // Seller tops bidder back up to target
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
      return { movedUnits: diff, direction: "seller_to_bidder" };
    } else {
      // Bidder returns excess back to seller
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
      return { movedUnits: excess, direction: "bidder_to_seller" };
    }
  }
}
