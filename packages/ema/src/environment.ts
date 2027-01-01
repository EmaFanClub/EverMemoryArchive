import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  ensureEmaGlobalConfig, loadEmaGlobalConfig, type EmaGlobalConfig, type EnsureEmaGlobalConfigOptions,
} from "@prism-shadow/ema-penguin/project.js";

export type EmaPaths = Pick<EnsureEmaGlobalConfigOptions, "dataRoot" | "configPath" | "personasDir" | "appDataDir">;

// Background services can keep using their own startup settings during a config rewrite.
export function configReader(initial: EmaGlobalConfig) {
  return () => {
    try { return loadEmaGlobalConfig(initial.configPath); }
    catch { return initial; }
  };
}

function ensurePersonasDir(dir: string): string {
  const absolute = resolve(dir);
  mkdirSync(absolute, { recursive: true });
  return absolute;
}

export function resolveEmaConfig({ dataRoot, configPath, appDataDir, personasDir }: EmaPaths = {}): EmaGlobalConfig {
  const cfg = ensureEmaGlobalConfig({ dataRoot, configPath, appDataDir, personasDir });
  return personasDir && personasDir !== cfg.personasDir ? { ...cfg, personasDir: ensurePersonasDir(personasDir) } : cfg;
}

export function getPersonasDir(paths: EmaPaths = {}): string {
  return paths.personasDir ? ensurePersonasDir(paths.personasDir) : resolveEmaConfig(paths).personasDir;
}
