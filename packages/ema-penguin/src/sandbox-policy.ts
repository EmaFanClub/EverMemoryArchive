import { requireNonEmptyString, requireStringArray } from "@prism-shadow/ema-core/config.js";

export interface EmaGlobalSandboxConfig {
  owner: string;
  allowedBins: string[];
  roPaths?: string[];
  emaAgents?: string[];
}

export function parseSandboxConfig(raw: unknown, sourcePath: string): EmaGlobalSandboxConfig | undefined {
  if (!raw || typeof raw !== "object") return;
  const { owner, allowed_bins, ro_paths, ema_agents } = raw as Record<string, unknown>;
  return {
    owner: requireNonEmptyString(owner, "sandbox.owner", sourcePath),
    allowedBins: requireStringArray(allowed_bins, "sandbox.allowed_bins", sourcePath),
    ...(Array.isArray(ro_paths) ? { roPaths: requireStringArray(ro_paths, "sandbox.ro_paths", sourcePath) } : {}),
    ...(Array.isArray(ema_agents) ? { emaAgents: requireStringArray(ema_agents, "sandbox.ema_agents", sourcePath) } : {}),
  };
}
