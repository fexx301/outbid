import crypto from "node:crypto";
import type {
  FiberNodeRole,
  RpcLogEntry,
  UdtTypeScript,
} from "../types.js";

// Verified live against fnn Fiber v0.10.1 (d9b6bbd):
// release binary enforces MIN_TLC_EXPIRY_DELTA >= 9_600_000 ms (0x927c00).
export const FNN_MIN_FINAL_EXPIRY_DELTA_HEX = "0x927c00";

export interface RawNodeInfo {
  version: string;
  commit_hash?: string;
  pubkey: string;
  node_name?: string | null;
  addresses: string[];
  chain_hash: string;
  channel_count: string | number;
  pending_channel_count: string | number;
  peers_count: string | number;
}

export interface RawChannel {
  channel_id: string;
  is_public: boolean;
  is_acceptor: boolean;
  channel_outpoint: string | null;
  pubkey: string;
  funding_udt_type_script?: UdtTypeScript | null;
  state: { state_name: string; state_flags?: string };
  local_balance: string;
  remote_balance: string;
  offered_tlc_balance: string;
  received_tlc_balance: string;
  enabled: boolean;
}

export interface RawInvoiceResult {
  invoice_address: string;
  invoice: {
    currency: string;
    amount: string;
    data: {
      timestamp: string;
      payment_hash: string;
      attrs: unknown[];
    };
  };
}

export interface RawGetInvoiceResult extends RawInvoiceResult {
  status: "Open" | "Received" | "Paid" | "Cancelled" | "Expired";
}

export interface RawPaymentResult {
  payment_hash: string;
  payment_preimage?: string | null;
  status: "Created" | "Inflight" | "Success" | "Failed";
  created_at: string;
  last_updated_at: string;
  failed_error?: string | null;
  fee: string;
  custom_records?: Record<string, string> | null;
}

export class FiberRpcError extends Error {
  readonly code: number;
  readonly rpcData?: unknown;

  constructor(method: string, code: number, message: string, rpcData?: unknown) {
    super(`${method} failed: ${message} (${code})`);
    this.name = "FiberRpcError";
    this.code = code;
    this.rpcData = rpcData;
  }
}

export function unitsToHex(units: bigint | string | number): string {
  return "0x" + BigInt(units).toString(16);
}

export function formatUnits(units: bigint | string, decimals = 8): string {
  const val = BigInt(units);
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = ((abs % scale) * 100n) / scale;
  return `${neg ? "-" : ""}${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

export function parseUsdToUnits(usd: number | string, decimals = 8): bigint {
  const num = typeof usd === "number" ? usd : Number(usd);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid USD amount: ${usd}`);
  }
  const cents = BigInt(Math.round(num * 100));
  return cents * 10n ** BigInt(decimals - 2);
}

export function generateHoldSecret(): {
  paymentPreimage: string;
  paymentHash: string;
} {
  const preimageBuf = crypto.randomBytes(32);
  const hashBuf = crypto.createHash("sha256").update(preimageBuf).digest();
  return {
    paymentPreimage: "0x" + preimageBuf.toString("hex"),
    paymentHash: "0x" + hashBuf.toString("hex"),
  };
}

export function sha256Hex(hexWith0x: string): string {
  const clean = hexWith0x.startsWith("0x") ? hexWith0x.slice(2) : hexWith0x;
  const digest = crypto
    .createHash("sha256")
    .update(Buffer.from(clean, "hex"))
    .digest("hex");
  return "0x" + digest;
}

export function encodeCustomRecords(
  payload: Record<string, unknown>
): Record<string, string> {
  // Verified live on fnn v0.10.1: custom_records takes flat hex-prefixed u32 keys.
  const hexVal = "0x" + Buffer.from(JSON.stringify(payload), "utf8").toString("hex");
  return { "0x1": hexVal };
}

export function isValidFiberPubkey(val: string): boolean {
  // fnn v0.10.1 node_info returns bare 66-hex compressed secp256k1 pubkeys (02.../03...),
  // and send_payment accepts both bare and 0x-prefixed forms (verified live on Pudge Testnet).
  return /^(0x)?0[23][0-9a-fA-F]{64}$/.test(val.trim());
}

export function classifyRebateTarget(
  raw?: string
): { target: string; kind: "keysend" | "invoice" } | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  if (isValidFiberPubkey(trimmed)) {
    return { target: trimmed, kind: "keysend" };
  }
  if (/^fib[tdb][0-9a-zA-Z]{20,}$/.test(trimmed)) {
    return { target: trimmed, kind: "invoice" };
  }
  throw new Error(
    "Invalid rebate target: provide a 33-byte Fiber node pubkey (0x02.../0x03...) for keysend or a fibt.../fibd.../fibb... invoice"
  );
}

export type RpcAuditListener = (entry: RpcLogEntry) => void;

export class FiberRpcClient {
  readonly role: FiberNodeRole;
  readonly rpcUrl: string;
  readonly currency: "Fibd" | "Fibt" | "Fibb";
  private reqId = 1;
  private readonly onAudit?: RpcAuditListener;

  constructor(opts: {
    role: FiberNodeRole;
    rpcUrl: string;
    currency: "Fibd" | "Fibt" | "Fibb";
    onAudit?: RpcAuditListener;
  }) {
    this.role = opts.role;
    this.rpcUrl = opts.rpcUrl;
    this.currency = opts.currency;
    this.onAudit = opts.onAudit;
  }

  async call<T>(
    method: string,
    params: unknown[] = [],
    options: { silent?: boolean; summary?: string } = {}
  ): Promise<{ result: T; durationMs: number }> {
    const start = performance.now();
    const res = await fetch(this.rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: this.reqId++,
        jsonrpc: "2.0",
        method,
        params,
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} calling ${method} on ${this.role}`);
    }

    const json = (await res.json()) as {
      result?: T;
      error?: { code: number; message: string; data?: unknown };
    };
    const durationMs = Math.round((performance.now() - start) * 100) / 100;

    if (json.error) {
      if (!options.silent && this.onAudit) {
        this.onAudit({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          role: this.role,
          method,
          durationMs,
          ok: false,
          summary: options.summary ?? `${method} error`,
          paramsPreview: sanitizePreview(params[0]),
          error: `${json.error.message} (${json.error.code})`,
        });
      }
      throw new FiberRpcError(
        method,
        json.error.code,
        json.error.message,
        json.error.data
      );
    }

    const result = json.result as T;
    if (!options.silent && this.onAudit) {
      this.onAudit({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        role: this.role,
        method,
        durationMs,
        ok: true,
        summary: options.summary ?? `${method} ok`,
        paramsPreview: sanitizePreview(params[0]),
        resultPreview: sanitizePreview(result),
      });
    }

    return { result, durationMs };
  }

  async nodeInfo(): Promise<RawNodeInfo> {
    const { result } = await this.call<RawNodeInfo>("node_info", [], {
      silent: true,
    });
    return result;
  }

  async listChannels(
    pubkey?: string,
    onlyPending = false
  ): Promise<RawChannel[]> {
    const params: Record<string, unknown> = {};
    if (pubkey) params.pubkey = pubkey;
    if (onlyPending) params.only_pending = true;
    const { result } = await this.call<{ channels: RawChannel[] }>(
      "list_channels",
      [params],
      { silent: true }
    );
    return result.channels;
  }

  async newHoldInvoice(opts: {
    amountUnits: bigint;
    description: string;
    paymentHash: string;
    udtTypeScript?: UdtTypeScript;
    expirySecs?: number;
  }): Promise<{ result: RawInvoiceResult; durationMs: number }> {
    const payload: Record<string, unknown> = {
      amount: unitsToHex(opts.amountUnits),
      currency: this.currency,
      description: opts.description,
      expiry: unitsToHex(opts.expirySecs ?? 3600),
      final_expiry_delta: FNN_MIN_FINAL_EXPIRY_DELTA_HEX,
      payment_hash: opts.paymentHash,
      hash_algorithm: "sha256",
    };
    if (opts.udtTypeScript) {
      payload.udt_type_script = opts.udtTypeScript;
    }
    return this.call<RawInvoiceResult>("new_invoice", [payload], {
      summary: `Mint Hold Invoice (${formatUnits(opts.amountUnits)} RUSD)`,
    });
  }

  async newStandardInvoice(opts: {
    amountUnits: bigint;
    description: string;
    udtTypeScript?: UdtTypeScript;
    expirySecs?: number;
  }): Promise<{ result: RawInvoiceResult; durationMs: number }> {
    const payload: Record<string, unknown> = {
      amount: unitsToHex(opts.amountUnits),
      currency: this.currency,
      description: opts.description,
      expiry: unitsToHex(opts.expirySecs ?? 3600),
      hash_algorithm: "sha256",
    };
    if (opts.udtTypeScript) {
      payload.udt_type_script = opts.udtTypeScript;
    }
    return this.call<RawInvoiceResult>("new_invoice", [payload], {
      summary: `Mint Rebate Invoice (${formatUnits(opts.amountUnits)} RUSD)`,
    });
  }

  async parseInvoice(invoice: string): Promise<{ amount?: string }> {
    const { result } = await this.call<{ invoice: { amount?: string | null } }>(
      "parse_invoice",
      [{ invoice }],
      { silent: true, summary: "Parse return invoice" }
    );
    return { amount: result.invoice.amount ?? undefined };
  }

  async getInvoice(
    paymentHash: string,
    silent = true
  ): Promise<RawGetInvoiceResult> {
    const { result } = await this.call<RawGetInvoiceResult>(
      "get_invoice",
      [{ payment_hash: paymentHash }],
      { silent, summary: `Check invoice ${paymentHash.slice(0, 12)}...` }
    );
    return result;
  }

  async cancelInvoice(
    paymentHash: string,
    reason?: string
  ): Promise<{ result: RawGetInvoiceResult; durationMs: number }> {
    return this.call<RawGetInvoiceResult>(
      "cancel_invoice",
      [{ payment_hash: paymentHash }],
      {
        summary: reason
          ? `cancel_invoice (${reason})`
          : `cancel_invoice ${paymentHash.slice(0, 12)}...`,
      }
    );
  }

  async settleInvoice(
    paymentHash: string,
    paymentPreimage: string,
    summary?: string
  ): Promise<{ result: Record<string, unknown>; durationMs: number }> {
    return this.call<Record<string, unknown>>(
      "settle_invoice",
      [{ payment_hash: paymentHash, payment_preimage: paymentPreimage }],
      {
        summary: summary ?? `settle_invoice ${paymentHash.slice(0, 12)}...`,
      }
    );
  }

  async sendPayment(opts: {
    invoice: string;
    customRecords?: Record<string, string>;
    summary?: string;
  }): Promise<{ result: RawPaymentResult; durationMs: number }> {
    const payload: Record<string, unknown> = { invoice: opts.invoice };
    if (opts.customRecords) {
      payload.custom_records = opts.customRecords;
    }
    return this.call<RawPaymentResult>("send_payment", [payload], {
      summary: opts.summary ?? "send_payment (off-chain UDT HTLC)",
    });
  }

  /**
   * Spontaneous keysend UDT transfer (verified in fnn v0.10.1 SendPaymentData):
   * pays an external bidder's compressed Fiber node pubkey directly without requiring a separate invoice round-trip.
   */
  async sendKeysendPayment(opts: {
    targetPubkey: string;
    amountUnits: bigint;
    udtTypeScript?: UdtTypeScript;
    customRecords?: Record<string, string>;
    summary?: string;
  }): Promise<{ result: RawPaymentResult; durationMs: number }> {
    const payload: Record<string, unknown> = {
      target_pubkey: opts.targetPubkey,
      amount: unitsToHex(opts.amountUnits),
      keysend: true,
    };
    if (opts.udtTypeScript) {
      payload.udt_type_script = opts.udtTypeScript;
    }
    if (opts.customRecords) {
      payload.custom_records = opts.customRecords;
    }
    return this.call<RawPaymentResult>("send_payment", [payload], {
      summary:
        opts.summary ??
        `Keysend Rebate $${formatUnits(opts.amountUnits)} RUSD -> ${opts.targetPubkey.slice(0, 12)}...`,
    });
  }

  async getPayment(
    paymentHash: string,
    silent = true
  ): Promise<RawPaymentResult> {
    const { result } = await this.call<RawPaymentResult>(
      "get_payment",
      [{ payment_hash: paymentHash }],
      { silent }
    );
    return result;
  }

  async waitInvoiceStatus(
    paymentHash: string,
    targetStatus: RawGetInvoiceResult["status"],
    timeoutMs = 8000,
    pollMs = 12
  ): Promise<{ invoice: RawGetInvoiceResult; elapsedMs: number }> {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const inv = await this.getInvoice(paymentHash, true);
      if (inv.status === targetStatus) {
        return {
          invoice: inv,
          elapsedMs: Math.round((performance.now() - start) * 100) / 100,
        };
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    const last = await this.getInvoice(paymentHash, true);
    throw new Error(
      `Invoice ${paymentHash.slice(0, 12)} timed out waiting for ${targetStatus} (last=${last.status})`
    );
  }

  async waitPaymentTerminal(
    paymentHash: string,
    timeoutMs = 8000,
    pollMs = 12
  ): Promise<{ payment: RawPaymentResult; elapsedMs: number }> {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const p = await this.getPayment(paymentHash, true);
      if (p.status === "Success" || p.status === "Failed") {
        return {
          payment: p,
          elapsedMs: Math.round((performance.now() - start) * 100) / 100,
        };
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    const last = await this.getPayment(paymentHash, true);
    throw new Error(
      `Payment ${paymentHash.slice(0, 12)} timed out waiting for terminal status (last=${last.status})`
    );
  }
}

function sanitizePreview(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};
  const obj = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && v.length > 48) {
      out[k] = `${v.slice(0, 22)}...${v.slice(-10)}`;
    } else if (k === "udt_type_script" && v && typeof v === "object") {
      const s = v as Record<string, string>;
      out[k] = `${s.code_hash?.slice(0, 12)}... (${s.hash_type})`;
    } else if (k === "invoice" && v && typeof v === "object") {
      const inv = v as { amount?: string; currency?: string };
      out[k] = { amount: inv.amount, currency: inv.currency };
    } else {
      out[k] = v;
    }
  }
  return out;
}
