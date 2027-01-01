/** Client only. CLI commands target the running Penguin plugin, or an explicit URL. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EMA_APP_ID, PENGUIN_SYSTEM_AGENT_ID, resolveEmaPluginDataDir } from "./paths.js";

export const USE_EMA_WORLD_ROUTE_PREFIX = "/api/plugins/@penguinharness/use-ema";

export interface DiscoveredWorldHub {
  url: string;
  token?: string;
  mode: "plugin-host" | "explicit";
  /** Effective `config.toml` path aligned with the chosen Penguin project. */
  configPath?: string;
}

export interface DiscoverHostedWorldHubOptions {
  configPath?: string;
  dataRoot?: string;
  penguinApiUrl?: string;
  penguinApiToken?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ResolveWorldHubConnectionOptions extends DiscoverHostedWorldHubOptions {
  explicitUrl?: string;
}

export function resolveEffectiveWorldConfigPath(
  options: {
    configPath?: string;
    dataRoot?: string;
    projectId?: string;
  } = {},
): string | undefined {
  if (options.configPath) {
    return path.resolve(options.configPath);
  }
  const explicitRoot = options.dataRoot || process.env.PENGUIN_HOME;
  if (explicitRoot) {
    return path.join(resolveEmaPluginDataDir(explicitRoot, options.projectId), "config.toml");
  }
  return undefined;
}

function normalizeLoopbackHost(rawHost: string | undefined): string {
  const host = (rawHost || "").trim().toLowerCase();
  // Penguin Server binds its API on `localhost` and rejects `127.0.0.1` as the preview host (HTTP 401).
  // When server.lock omits `host`, default to `localhost`.
  if (!host) return "localhost";
  if (host === "localhost" || host === "127.0.0.1") return host;
  if (host === "::1" || host === "[::1]") return "[::1]";
  return "127.0.0.1";
}

function inferPenguinDataRootFromConfigPath(configPath: string): string | null {
  const resolved = path.resolve(configPath);
  if (path.basename(resolved) !== "config.toml") {
    return null;
  }
  // Canonical Penguin PRFC-0032/0034/0036 system-app path:
  // <dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema/config.toml
  const emaDir = path.dirname(resolved);
  const dataDir = path.dirname(emaDir);
  const appDir = path.dirname(dataDir);
  const agentDir = path.dirname(appDir);
  const agentsDir = path.dirname(agentDir);
  const projectDir = path.dirname(agentsDir);
  const projectsDir = path.dirname(projectDir);
  const rootDir = path.dirname(projectsDir);
  if (
    path.basename(emaDir) === EMA_APP_ID &&
    path.basename(dataDir) === "data" &&
    path.basename(appDir) === "app" &&
    path.basename(agentDir) === PENGUIN_SYSTEM_AGENT_ID &&
    path.basename(agentsDir) === "agents" &&
    path.basename(projectDir).length > 0 &&
    path.basename(projectsDir) === "projects" &&
    rootDir !== projectsDir
  ) {
    return rootDir;
  }
  return null;
}

function inferPenguinDataRoot(options: DiscoverHostedWorldHubOptions): string | null {
  if (options.dataRoot) {
    return path.resolve(options.dataRoot);
  }
  if (options.configPath) {
    // Only associate an explicit --config with a Penguin dataRoot when it matches
    // the canonical PRFC-0032/0034/0036 system-app path under <dataRoot>.
    return inferPenguinDataRootFromConfigPath(options.configPath);
  }
  if (process.env.PENGUIN_HOME) {
    return path.resolve(process.env.PENGUIN_HOME);
  }
  return path.join(os.homedir(), ".penguin", "data");
}

/** Disk credentials belong only to the loopback endpoint selected by this same lock. */
export function localPenguinServer(dataRoot: string, token?: string) {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(dataRoot, "server.lock"), "utf8")) as {
      port: number; host?: string;
    };
    if (!Number.isInteger(lock.port) || lock.port < 1 || lock.port > 65535) return;
    const host = normalizeLoopbackHost(lock.host);
    if (token === undefined) {
      try { token = fs.readFileSync(path.join(dataRoot, "api-token"), "utf8"); }
      catch { /* a local server might not require authentication */ }
    }
    return { host, port: lock.port, token: token?.trim() ?? "" };
  } catch { return; } // server not running or invalid lock
}

/** Probe only the chosen endpoint. A rejected credential must not trigger rediscovery. */
export async function discoverHostedWorldHub(
  options: DiscoverHostedWorldHubOptions = {},
): Promise<DiscoveredWorldHub | null> {
  const explicitTarget = options.configPath || options.dataRoot || options.penguinApiUrl;
  let baseUrl = (options.penguinApiUrl || (explicitTarget ? "" : process.env.PENGUIN_API_URL) || "").trim();
  let token = options.penguinApiToken?.trim() ?? (explicitTarget ? undefined : process.env.PENGUIN_API_TOKEN?.trim() || undefined);
  if (!baseUrl) {
    const root = inferPenguinDataRoot(options);
    const server = root && localPenguinServer(root, token);
    if (!server) return null;
    baseUrl = `http://${server.host}:${server.port}`;
    token = server.token;
  }
  const normalizedOrigin = baseUrl.replace(/\/+$/, "");
  const pluginBaseUrl = `${normalizedOrigin}${USE_EMA_WORLD_ROUTE_PREFIX}`;
  const probeUrl = `${pluginBaseUrl}/world/routes`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 1500;
  const effectiveConfigPath = resolveEffectiveWorldConfigPath(options);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    res = await fetchImpl(probeUrl, {
      method: "GET",
      headers,
      redirect: "error",
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      res.body?.cancel().catch(() => {});
      throw new Error(
        `[EMA World Auth Panic] Penguin host at ${normalizedOrigin} rejected credentials (HTTP ${res.status}). Check api-token or PENGUIN_API_TOKEN.`,
      );
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return null;
    }
    const data = (await res.json()) as { routes?: unknown };
    if (!data || !Array.isArray(data.routes)) {
      return null;
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("[EMA World Auth Panic]")) {
      throw err;
    }
    return null;
  } finally {
    clearTimeout(timer);
  }

  return {
    url: pluginBaseUrl,
    token: token || undefined,
    mode: "plugin-host",
    configPath: effectiveConfigPath,
  };
}

export async function resolveWorldHubConnection(
  options: ResolveWorldHubConnectionOptions = {},
): Promise<DiscoveredWorldHub> {
  const effectiveConfigPath = resolveEffectiveWorldConfigPath(options);

  if (options.explicitUrl && options.explicitUrl.trim()) {
    return {
      url: options.explicitUrl.trim().replace(/\/+$/, ""),
      mode: "explicit",
      configPath: effectiveConfigPath,
    };
  }

  const hosted = await discoverHostedWorldHub(options);
  if (hosted) {
    return hosted;
  }

  throw Error("World offline. Start Penguin with UseEma or specify --url.");
}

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
      `[${panicTag} Panic] Failed to connect to Shared World Hub (${conn.mode}) at ${conn.url}: ${err?.message || err}. Check the endpoint or start PenguinHarness with @penguinharness/use-ema.`,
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
