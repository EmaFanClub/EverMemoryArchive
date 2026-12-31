/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot OAuth2 Token & Ed25519 Webhook Crypto
 *
 * Uses strictly Node 24 native `fetch` and `node:crypto` (zero hand-rolled crypto,
 * zero external dependencies).
 */

import crypto from "node:crypto";

export const QQBOT_TOKEN_ENDPOINT = "https://bots.qq.com/app/getAppAccessToken";
export const QQBOT_PROD_API_BASE = "https://api.sgroup.qq.com";
export const QQBOT_SANDBOX_API_BASE = "https://sandbox.api.sgroup.qq.com";

// RFC 8410 Ed25519 PKCS#8 private key DER prefix for a 32-byte raw seed.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export interface QQBotAccessToken {
  accessToken: string;
  expiresAt: number;
}

export interface QQBotTokenManagerOptions {
  appId: string;
  appSecret: string;
  tokenEndpoint?: string;
  refreshSkewSec?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class QQBotTokenManager {
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly tokenEndpoint: string;
  private readonly refreshSkewMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private cached: QQBotAccessToken | null = null;
  private inflight: Promise<QQBotAccessToken> | null = null;

  constructor(options: QQBotTokenManagerOptions) {
    this.appId = options.appId.trim();
    this.appSecret = options.appSecret.trim();
    this.tokenEndpoint = options.tokenEndpoint || QQBOT_TOKEN_ENDPOINT;
    this.refreshSkewMs = (options.refreshSkewSec ?? 60) * 1000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }

  async getAccessToken(): Promise<QQBotAccessToken> {
    if (!this.appId || !this.appSecret) {
      throw new Error("[EMA QQBot Auth] Missing appId or appSecret.");
    }
    const currentNow = this.now();
    if (this.cached && this.cached.expiresAt - this.refreshSkewMs > currentNow) {
      return this.cached;
    }
    if (this.inflight) {
      return await this.inflight;
    }

    const promise = this.fetchToken();
    this.inflight = promise;
    try {
      const token = await promise;
      this.cached = token;
      return token;
    } finally {
      if (this.inflight === promise) {
        this.inflight = null;
      }
    }
  }

  invalidate(expectedToken?: string): void {
    if (!expectedToken || this.cached?.accessToken === expectedToken) {
      this.cached = null;
    }
  }

  private async fetchToken(): Promise<QQBotAccessToken> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: this.appId,
          clientSecret: this.appSecret,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        res.body?.cancel().catch(() => {});
        throw new Error(`[EMA QQBot Auth] Failed to fetch access_token (HTTP ${res.status}).`);
      }

      const data = (await res.json()) as {
        access_token?: string;
        expires_in?: number | string;
        message?: string;
      };

      const accessToken = typeof data.access_token === "string" ? data.access_token.trim() : "";
      const expiresInSec = Number(data.expires_in);
      if (!accessToken || !Number.isFinite(expiresInSec) || expiresInSec <= 0) {
        throw new Error(
          `[EMA QQBot Auth] Invalid token payload from QQ Open Platform: ${data.message || "missing access_token"}`,
        );
      }

      return {
        accessToken,
        expiresAt: this.now() + expiresInSec * 1000,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createQQBotTokenManager(options: QQBotTokenManagerOptions): QQBotTokenManager {
  return new QQBotTokenManager(options);
}

/**
 * Derives an Ed25519 key pair from the QQ Bot `appSecret` following Tencent's
 * official webhook spec (repeat `appSecret` bytes until >= 32 bytes, slice first 32 bytes as seed).
 */
export function deriveQQBotEd25519KeyPair(appSecret: string): {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
} {
  const trimmed = appSecret.trim();
  if (!trimmed) {
    throw new Error("[EMA QQBot Webhook] Missing appSecret for Ed25519 key derivation.");
  }
  const secretBytes = Buffer.from(trimmed, "utf8");
  const seed = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) {
    seed[i] = secretBytes[i % secretBytes.length];
  }
  const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
  const privateKey = crypto.createPrivateKey({
    key: pkcs8Der,
    format: "der",
    type: "pkcs8",
  });
  const publicKey = crypto.createPublicKey(privateKey);
  return { privateKey, publicKey };
}

/**
 * Signs an official QQ Bot Webhook `op: 13` callback URL validation challenge.
 * Enforces strict format validation on `event_ts` (digits) and `plain_token`
 * (`[A-Za-z0-9._-]`) so the signed domain is mathematically disjoint from `op: 0`
 * JSON object payloads (`{...}`).
 */
export function signQQBotWebhookChallenge(
  appSecret: string,
  eventTs: string,
  plainToken: string,
): { plain_token: string; signature: string } {
  if (!/^\d{1,20}$/.test(eventTs) || !/^[A-Za-z0-9._-]{1,256}$/.test(plainToken)) {
    throw new Error("[EMA QQBot Webhook] Invalid event_ts or plain_token format.");
  }
  const { privateKey } = deriveQQBotEd25519KeyPair(appSecret);
  const msg = Buffer.from(`${eventTs}${plainToken}`, "utf8");
  const signature = crypto.sign(null, msg, privateKey).toString("hex");
  return { plain_token: plainToken, signature };
}

/**
 * Verifies an inbound QQ Bot Webhook request signature (`X-Signature-Ed25519` + `X-Signature-Timestamp`).
 * Accepts raw wire `Uint8Array` / `Buffer` bytes so UTF-8 decoding can never alter the signed payload.
 * Fail-closed: returns `false` on missing, malformed, or mismatched signatures.
 */
export function verifyQQBotWebhookSignature(
  appSecret: string,
  timestamp: string | undefined | null,
  rawBody: string | Uint8Array,
  signatureHex: string | undefined | null,
  options?: { nowMs?: number; maxSkewSec?: number },
): boolean {
  if (!appSecret.trim() || !timestamp || !signatureHex) {
    return false;
  }
  const trimmedTs = timestamp.trim();
  if (!/^\d{1,20}$/.test(trimmedTs)) {
    return false;
  }
  const tsSec = Number(trimmedTs);
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const maxSkewSec = options?.maxSkewSec ?? 300;
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > maxSkewSec) {
    return false;
  }
  const trimmedSig = signatureHex.trim();
  if (trimmedSig.length !== 128 || !/^[0-9a-fA-F]{128}$/.test(trimmedSig)) {
    return false;
  }
  try {
    const { publicKey } = deriveQQBotEd25519KeyPair(appSecret);
    const bodyBuf =
      typeof rawBody === "string"
        ? Buffer.from(rawBody, "utf8")
        : Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    const msg = Buffer.concat([Buffer.from(trimmedTs, "utf8"), bodyBuf]);
    const sigBuf = Buffer.from(trimmedSig, "hex");
    return crypto.verify(null, msg, publicKey, sigBuf);
  } catch {
    return false;
  }
}
