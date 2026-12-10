/**
 * @prism-shadow/EverMemoryArchive - Shared World Hub HTTP Client Helper for CLI Commands
 */

import type { DiscoveredWorldHub } from "../world-server.js";

export interface WorldHubFetchOptions {
  readonly panicTag?: string;
  readonly timeoutMs?: number;
  readonly parseTextOnNonJson?: boolean;
}

/**
 * Enforces the `/world/` path boundary on the resolved Hub URL, attaches Bearer
 * auth if present, prevents auth-redirect leakage, and returns parsed JSON (or text).
 */
export async function requestWorldHubEndpoint(
  conn: Pick<DiscoveredWorldHub, "url" | "token" | "mode">,
  routePath: string,
  init: RequestInit = {},
  options: WorldHubFetchOptions = {},
): Promise<any> {
  const panicTag = options.panicTag ?? "EMA World";
  const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const base = new URL(`${conn.url}/`);
  const target = new URL(normalizedPath.replace(/^\/+/, ""), base);
  const expectedWorldPrefix = `${base.pathname}world`;
  if (
    target.origin !== base.origin ||
    (target.pathname !== expectedWorldPrefix &&
      !target.pathname.startsWith(`${expectedWorldPrefix}/`))
  ) {
    throw new Error(
      `[${panicTag} Route Panic] Refusing route outside /world/ boundary: ${routePath}`,
    );
  }
  const headers = new Headers(init.headers);
  if (conn.token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${conn.token}`);
  }
  let res: Response;
  try {
    res = await fetch(target.toString(), {
      ...init,
      headers,
      redirect: conn.token ? "error" : init.redirect,
      ...(options.timeoutMs !== undefined
        ? { signal: AbortSignal.timeout(options.timeoutMs) }
        : {}),
    });
  } catch (err: any) {
    throw new Error(
      `[${panicTag} Panic] Failed to connect to Shared World Hub (${conn.mode}) at ${conn.url}: ${err?.message || err}. Start PenguinHarness with @penguinharness/use-ema or run 'ema world serve'.`,
    );
  }
  if (res.status === 404) {
    const text = await res.text().catch(() => "");
    throw new Error(`Route not found: ${normalizedPath}${text ? ` (${text})` : ""}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Route error (${res.status}): ${text || normalizedPath}`);
  }
  if (options.parseTextOnNonJson) {
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      return await res.json();
    }
    return await res.text();
  }
  return await res.json();
}
