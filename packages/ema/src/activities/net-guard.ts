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

export const MAX_FEED_RESPONSE_BYTES = 512 * 1024;
export const FEED_TIMEOUT_MS = 10_000;

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function isPublicIpv4Uint32(v: number): boolean {
  const a = (v >>> 24) & 0xff;
  const b = (v >>> 16) & 0xff;
  const c = (v >>> 8) & 0xff;
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT
  if (a === 127) return false; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return false; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return false; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return true;
}

function parseIpv6ToHextets(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0].toLowerCase();
  if (!withoutZone) return null;

  // Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4ToUint32(normalized.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2) return null;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(":") : [];
  const right =
    doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(":") : [];

  const totalExplicit = left.length + right.length;
  if (doubleColonParts.length === 1 && totalExplicit !== 8) return null;
  if (doubleColonParts.length === 2 && totalExplicit >= 8) return null;

  const missing = doubleColonParts.length === 2 ? 8 - totalExplicit : 0;
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;

  const hextets: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    hextets.push(parseInt(part, 16));
  }
  return hextets;
}

/**
 * Returns true ONLY if `ip` is a globally routable public IPv4 or IPv6 address.
 */
export function isPublicIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = net.isIP(cleaned);
  if (version === 4) {
    const v4 = parseIpv4ToUint32(cleaned);
    return v4 !== null && isPublicIpv4Uint32(v4);
  }
  if (version === 6) {
    const h = parseIpv6ToHextets(cleaned);
    if (!h) return false;
    // Unspecified :: and loopback ::1
    const firstSevenZero = h.slice(0, 7).every((x) => x === 0);
    if (firstSevenZero && (h[7] === 0 || h[7] === 1)) return false;
    // IPv4-mapped ::ffff:0:0/96 (both dotted and WHATWG hex forms like ::ffff:7f00:1)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      const mappedV4 = (((h[6] << 16) | h[7]) >>> 0);
      return isPublicIpv4Uint32(mappedV4);
    }
    // IPv4-compatible / NAT64 well-known prefix 64:ff9b::/96
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      const mappedV4 = (((h[6] << 16) | h[7]) >>> 0);
      return isPublicIpv4Uint32(mappedV4);
    }
    // Unique Local Address fc00::/7
    if ((h[0] & 0xfe00) === 0xfc00) return false;
    // Link-local fe80::/10 (fe80..febf)
    if ((h[0] & 0xffc0) === 0xfe80) return false;
    // Site-local deprecated fec0::/10
    if ((h[0] & 0xffc0) === 0xfec0) return false;
    // Multicast ff00::/8
    if ((h[0] & 0xff00) === 0xff00) return false;
    // Documentation 2001:db8::/32
    if (h[0] === 0x2001 && h[1] === 0x0db8) return false;
    // Discard-only 100::/64
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return false;
    // Require Global Unicast 2000::/3 to fail closed on reserved ranges
    return (h[0] & 0xe000) === 0x2000;
  }
  return false;
}

export function isForbiddenFeedHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!h) return true;
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".home.arpa")
  ) {
    return true;
  }
  if (net.isIP(h) !== 0) {
    return !isPublicIpAddress(h);
  }
  return false;
}

export function validatePublicHttpsFeedUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("[EMA SocialBrowse] Invalid feed URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("[EMA SocialBrowse] Feed URL must use clean https:// without embedded credentials.");
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    throw new Error("[EMA SocialBrowse] Feed URL must use standard HTTPS port 443.");
  }
  if (isForbiddenFeedHostname(parsed.hostname)) {
    throw new Error("[EMA SocialBrowse] Refusing private or local feed host.");
  }
  return parsed.toString();
}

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
    method?: "GET" | "POST";
    body?: Buffer;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    lookupImpl?: PublicDnsLookupFn;
  },
): Promise<PinnedHttpsBinaryResponse> {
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
    const resolved = await new Promise<ReadonlyArray<{ address: string; family: number }>>(
      (resolve, reject) => {
        let done = false;
        const t = setTimeout(() => {
          if (done) return;
          done = true;
          reject(new Error("FEED_TIMEOUT"));
        }, dnsRemaining);
        lookupImpl(hostname)
          .then((res) => {
            if (done) return;
            done = true;
            clearTimeout(t);
            resolve(res);
          })
          .catch((err) => {
            if (done) return;
            done = true;
            clearTimeout(t);
            reject(err);
          });
      },
    );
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

/**
 * Shared hard programmatic outbound style validator for proactive messages.
 * Rejects ellipsis, multi-line / multi-sentence walls of text, stage brackets,
 * XML tag leaks, and excessive visible character counts before any outbound send.
 */
export interface ProactiveStyleGuardResult {
  ok: boolean;
  reason?: string;
  visibleChars: number;
}

export function validateProactiveOutboundMessage(
  rawMessage: string,
  options?: {
    minVisibleChars?: number;
    maxVisibleChars?: number;
    forbidEllipsis?: boolean;
  },
): ProactiveStyleGuardResult {
  const minChars = options?.minVisibleChars ?? 2;
  const maxChars = options?.maxVisibleChars ?? 45;
  const forbidEllipsis = options?.forbidEllipsis ?? true;
  const text = typeof rawMessage === "string" ? rawMessage.trim() : "";
  const visibleChars = Array.from(text).length;

  if (visibleChars < minChars) {
    return { ok: false, reason: "message_too_short", visibleChars };
  }
  if (visibleChars > maxChars) {
    return { ok: false, reason: `message_exceeds_max_chars(${visibleChars}>${maxChars})`, visibleChars };
  }
  if (/[\r\n]/.test(text)) {
    return { ok: false, reason: "multiline_proactive_message_forbidden", visibleChars };
  }
  if (/<\/?(?:OS|Thought|Action|Input|ExternalFeedItem)\b/i.test(text)) {
    return { ok: false, reason: "internal_protocol_tag_leak", visibleChars };
  }
  if (forbidEllipsis && /(?:……|…|\.{3,}|。{2,}|\.｡oO)/i.test(text)) {
    return { ok: false, reason: "ellipsis_or_dot_run_forbidden", visibleChars };
  }
  // Reject narrative third-person stage action brackets like （微微抬头...）
  if (/（[^）]{4,}）|\([^)]{6,}\)/.test(text) && !/[´•ωᴗ｡ﾉつ♡]/.test(text.match(/[（(][^）)]+[）)]/)?.[0] || "")) {
    return { ok: false, reason: "stage_action_brackets_forbidden", visibleChars };
  }
  // Reject multi-sentence walls (more than 2 sentence terminators)
  const sentenceBreaks = (text.match(/[。！？!?]/g) || []).length;
  if (sentenceBreaks > 2) {
    return { ok: false, reason: "too_many_sentences_in_proactive_message", visibleChars };
  }
  return { ok: true, visibleChars };
}
