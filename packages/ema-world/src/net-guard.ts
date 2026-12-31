/**
 * @prism-shadow/ema - Public HTTPS SSRF Guard & Pinned Socket Fetcher
 *
 * Leaf module (zero imports from config/persona-mutator) to avoid circular imports.
 * Enforces:
 * - Clean HTTPS on standard port 443 only (no credentials, no non-443 ports).
 * - Full IPv4 & IPv6 public-routable check (including IPv4-mapped IPv6 in both dotted and hex form,
 *   full fe80::/10 link-local, fc00::/7 ULA, CGNAT, documentation, and multicast ranges).
 * - Actual connection-time DNS pinning via `node:https` custom `lookup` (eliminates DNS rebinding
 *   TOCTOU while preserving TLS SNI & certificate verification for the original hostname).
 * - Fail-closed on redirects (any 3xx) and response byte overflow (strict `MAX_FEED_RESPONSE_BYTES`).
 */

import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import { isPublicIpAddress, validatePublicHttpsFeedUrl } from "./public-url.js";

export { isPublicIpAddress, isForbiddenFeedHostname, validatePublicHttpsFeedUrl } from "./public-url.js";

export const MAX_FEED_RESPONSE_BYTES = 512 * 1024;
export const FEED_TIMEOUT_MS = 10_000;

export type PublicDnsLookupFn = (
  hostname: string,
) => Promise<ReadonlyArray<{ address: string; family: number }>>;

const defaultDnsLookupAll: PublicDnsLookupFn = (hostname) =>
  new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return reject(err);
      resolve(addresses || []);
    });
  });

/**
 * Fetches an HTTPS URL using connection-time DNS resolution pinned to a verified public IP,
 * preserving the original hostname for TLS SNI and certificate verification.
 * Rejects redirects (3xx), non-public IPs, timeouts, and responses exceeding `maxBytes`.
 */
export interface PinnedHttpsBinaryResponse {
  readonly buffer: Buffer;
  readonly contentType?: string;
}

/**
 * Fetches or POSTs an HTTPS URL using connection-time DNS resolution pinned to a verified public IP,
 * with a single end-to-end deadline started BEFORE DNS lookup, a dedicated non-pooled connection
 * (`agent: false` so sockets are never reused across lookups), immediate `res.destroy()` on errors,
 * and strict rejection of redirects (3xx), non-public IPs, timeouts, and responses exceeding `maxBytes`.
 */
export async function fetchHttpsPublicPinnedBytes(
  rawUrl: string,
  options?: {
    signal?: AbortSignal;
    method?: "GET" | "POST";
    body?: Buffer;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    lookupImpl?: PublicDnsLookupFn;
  },
): Promise<PinnedHttpsBinaryResponse> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const safeUrl = validatePublicHttpsFeedUrl(rawUrl);
  const parsed = new URL(safeUrl);
  const method = options?.method ?? "GET";
  const body = options?.body;
  const maxBytes = options?.maxBytes ?? MAX_FEED_RESPONSE_BYTES;
  const timeoutMs = Math.max(500, options?.timeoutMs ?? FEED_TIMEOUT_MS);
  const deadlineMs = Date.now() + timeoutMs;
  const lookupImpl = options?.lookupImpl ?? defaultDnsLookupAll;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

  // Resolve and verify ALL returned addresses under the single end-to-end deadline BEFORE opening any socket.
  let chosen: { address: string; family: number };
  if (net.isIP(hostname) !== 0) {
    if (!isPublicIpAddress(hostname)) {
      throw new Error("SSRF_NON_PUBLIC_IP");
    }
    chosen = { address: hostname, family: net.isIP(hostname) };
  } else {
    const dnsRemaining = Math.max(1, deadlineMs - Date.now());
    let timer: ReturnType<typeof setTimeout>;
    let abort: () => void;
    const resolved = await new Promise<ReadonlyArray<{ address: string; family: number }>>(
      (resolve, reject) => {
        abort = () => reject(signal?.reason);
        timer = setTimeout(() => reject(new Error("FEED_TIMEOUT")), dnsRemaining);
        signal?.addEventListener("abort", abort, { once: true });
        lookupImpl(hostname).then(resolve, reject);
      },
    ).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    });
    if (!resolved || resolved.length === 0) {
      throw new Error("DNS_RESOLUTION_EMPTY");
    }
    for (const entry of resolved) {
      if (!isPublicIpAddress(entry.address)) {
        throw new Error(`SSRF_NON_PUBLIC_DNS_TARGET:${entry.address}`);
      }
    }
    chosen = { address: resolved[0].address, family: resolved[0].family };
  }

  signal?.throwIfAborted();
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    throw new Error("FEED_TIMEOUT");
  }

  return new Promise<PinnedHttpsBinaryResponse>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };
    const finishOk = (res: PinnedHttpsBinaryResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const req = https.request(
      {
        protocol: "https:",
        hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        signal,
        method,
        agent: false, // Dedicated connection: never reuse pooled sockets across DNS checks
        servername: net.isIP(hostname) === 0 ? hostname : undefined,
        rejectUnauthorized: true,
        lookup: (_host, _opts, cb) => {
          // Pin the socket directly to the pre-verified public IP (zero DNS re-resolution window).
          const optsObj = typeof _opts === "object" && _opts !== null ? _opts : {};
          if ((optsObj as { all?: boolean }).all) {
            cb(null, [{ address: chosen.address, family: chosen.family }] as any);
          } else {
            cb(null, chosen.address, chosen.family);
          }
        },
        headers: {
          "User-Agent":
            "EverMemoryArchive/1.0 (NetworkGuard; +https://github.com/EmaFanClub/EverMemoryArchive)",
          Host: parsed.host,
          Connection: "close",
          ...(body ? { "Content-Length": String(body.byteLength) } : {}),
          ...(options?.headers ?? {}),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          req.destroy();
          return finishErr(new Error(`REDIRECT_DISALLOWED_${status}`));
        }
        if (status < 200 || status >= 300) {
          res.destroy();
          req.destroy();
          return finishErr(new Error(`HTTP_${status}`));
        }
        const cl = res.headers["content-length"];
        if (cl && Number(cl) > maxBytes) {
          res.destroy();
          req.destroy();
          return finishErr(new Error("FEED_TOO_LARGE"));
        }
        const rawContentType = res.headers["content-type"];
        const contentType =
          typeof rawContentType === "string"
            ? rawContentType.split(";")[0].trim().toLowerCase()
            : undefined;
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (buf.byteLength > maxBytes - total) {
            res.destroy();
            req.destroy();
            finishErr(new Error("FEED_TOO_LARGE"));
            return;
          }
          total += buf.byteLength;
          chunks.push(buf);
        });
        res.on("end", () => {
          if (!settled) {
            finishOk({ buffer: Buffer.concat(chunks, total), contentType });
          }
        });
        res.on("error", (err) => finishErr(err));
      },
    );

    const timer = setTimeout(() => {
      req.destroy(new Error("FEED_TIMEOUT"));
      finishErr(new Error("FEED_TIMEOUT"));
    }, remainingMs);

    req.on("error", (err) => finishErr(err));
    if (body) {
      req.end(body);
    } else {
      req.end();
    }
  });
}

export async function fetchHttpsPublicPinned(
  rawUrl: string,
  options?: {
    signal?: AbortSignal;
    method?: "GET" | "POST";
    body?: Buffer;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    lookupImpl?: PublicDnsLookupFn;
  },
): Promise<string> {
  const { buffer } = await fetchHttpsPublicPinnedBytes(rawUrl, options);
  return buffer.toString("utf8");
}

export async function postHttpsPublicPinned(
  rawUrl: string,
  options: {
    body: Buffer;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    lookupImpl?: PublicDnsLookupFn;
  },
): Promise<string> {
  return fetchHttpsPublicPinned(rawUrl, {
    ...options,
    method: "POST",
  });
}
