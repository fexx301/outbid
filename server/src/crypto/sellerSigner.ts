import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

interface PersistedSigningKey {
  version: 1;
  algorithm: "ECDSA-P256-SHA256";
  createdAt: string;
  privateKeyJwk: crypto.JsonWebKey;
  publicKeyJwk: crypto.JsonWebKey;
}

function canonicalPublicJwk(jwk: crypto.JsonWebKey): Record<string, string> {
  return {
    crv: String(jwk.crv ?? "P-256"),
    kty: String(jwk.kty ?? "EC"),
    x: String(jwk.x ?? ""),
    y: String(jwk.y ?? ""),
  };
}

export function computePublicKeyFingerprint(jwk: crypto.JsonWebKey): string {
  const canonical = JSON.stringify(canonicalPublicJwk(jwk));
  const digest = crypto.createHash("sha256").update(canonical).digest("hex");
  return `ecdsa-p256:${digest.slice(0, 16)}`;
}

/**
 * Seller ECDSA P-256 receipt signer.
 * Signs canonical receipt manifests in IEEE P1363 (raw 64-byte r||s) format so
 * browser WebCrypto (`crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" })`)
 * can verify seller authenticity 100% offline without extra dependencies.
 */
export class SellerReceiptSigner {
  private readonly privateKey: crypto.KeyObject;
  private readonly publicKey: crypto.KeyObject;
  readonly publicKeyJwk: Record<string, unknown>;
  readonly keyFingerprint: string;

  constructor(keyFilePath: string | null = null) {
    const loaded = keyFilePath ? this.tryLoad(keyFilePath) : null;
    if (loaded) {
      this.privateKey = loaded.privateKey;
      this.publicKey = loaded.publicKey;
      this.publicKeyJwk = loaded.publicKeyJwk;
      this.keyFingerprint = computePublicKeyFingerprint(loaded.publicKeyJwk);
      return;
    }

    const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    const privateKeyJwk = privateKey.export({ format: "jwk" });
    const publicKeyJwk = canonicalPublicJwk(publicKey.export({ format: "jwk" }));

    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.publicKeyJwk = publicKeyJwk;
    this.keyFingerprint = computePublicKeyFingerprint(publicKeyJwk);

    if (keyFilePath) {
      this.persistAtomic(keyFilePath, {
        version: 1,
        algorithm: "ECDSA-P256-SHA256",
        createdAt: new Date().toISOString(),
        privateKeyJwk,
        publicKeyJwk,
      });
    }
  }

  private tryLoad(keyFilePath: string): {
    privateKey: crypto.KeyObject;
    publicKey: crypto.KeyObject;
    publicKeyJwk: Record<string, string>;
  } | null {
    if (!fs.existsSync(keyFilePath)) return null;
    try {
      const raw = fs.readFileSync(keyFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedSigningKey>;
      if (parsed.version !== 1 || !parsed.privateKeyJwk || !parsed.publicKeyJwk) {
        return null;
      }
      const privateKey = crypto.createPrivateKey({
        key: parsed.privateKeyJwk,
        format: "jwk",
      });
      const publicKey = crypto.createPublicKey({
        key: parsed.publicKeyJwk,
        format: "jwk",
      });
      return {
        privateKey,
        publicKey,
        publicKeyJwk: canonicalPublicJwk(parsed.publicKeyJwk),
      };
    } catch (err) {
      console.warn(
        `SellerReceiptSigner ignored unreadable key file ${keyFilePath}:`,
        err instanceof Error ? err.message : err
      );
      return null;
    }
  }

  private persistAtomic(filePath: string, payload: PersistedSigningKey): void {
    try {
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch (err) {
      console.warn(
        `SellerReceiptSigner failed persisting ${filePath}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  signManifest(manifestPayload: string): string {
    const sig = crypto.sign("sha256", Buffer.from(manifestPayload, "utf8"), {
      key: this.privateKey,
      dsaEncoding: "ieee-p1363",
    });
    return "0x" + sig.toString("hex");
  }

  verifyManifest(manifestPayload: string, signatureHex: string): boolean {
    return SellerReceiptSigner.verifyWithJwk(
      manifestPayload,
      signatureHex,
      this.publicKeyJwk as crypto.JsonWebKey
    );
  }

  static verifyWithJwk(
    manifestPayload: string,
    signatureHex: string,
    publicKeyJwk: crypto.JsonWebKey
  ): boolean {
    try {
      const cleanHex = signatureHex.startsWith("0x")
        ? signatureHex.slice(2)
        : signatureHex;
      if (!/^[0-9a-fA-F]{128}$/.test(cleanHex)) return false;
      const sigBuf = Buffer.from(cleanHex, "hex");
      const pubKey = crypto.createPublicKey({
        key: publicKeyJwk,
        format: "jwk",
      });
      return crypto.verify(
        "sha256",
        Buffer.from(manifestPayload, "utf8"),
        { key: pubKey, dsaEncoding: "ieee-p1363" },
        sigBuf
      );
    } catch {
      return false;
    }
  }
}
