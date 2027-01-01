import { hash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readRegularFileBounded } from "@prism-shadow/ema-cognition/safe-file-read.js";
import { parseSensesConfig } from "@prism-shadow/ema-cognition/senses/config.js";
import {
  EmaSenseRegistry, MiniMaxTtsSynthesizer, createSttTranscriber,
} from "@prism-shadow/ema-cognition/senses/index.js";
import { loadEmaGlobalConfigFromText } from "./project.js";

export type SenseRuntime = ReturnType<typeof createSenseRuntime>;

/** Each process owns its voice adapters. A request sees one config snapshot;
 * a removed or unreadable config must never keep the previous credentials. */
export function createSenseRuntime(configPath: string, getMiniMaxApiKey?: () => string | undefined) {
  const registry = new EmaSenseRegistry();
  let revision: string | undefined;

  function revoke(state: "disabled" | "invalid") {
    revision = undefined;
    registry.setSnapshot({tts: null, stt: null, ttsState: state, sttState: state, configInvalid: state === "invalid"});
    return undefined;
  }

  function current() {
    let bytes: Buffer;
    try {
      bytes = readRegularFileBounded(realpathSync(configPath), 256 * 1024, "senses config");
    } catch (error) {
      return revoke((error as NodeJS.ErrnoException).code === "ENOENT" ? "disabled" : "invalid");
    }

    const digest = hash("sha256", bytes);
    if (revision === digest) return registry;
    try {
      const { senses } = loadEmaGlobalConfigFromText(bytes.toString("utf8"), configPath);
      const tts = senses?.tts ? new MiniMaxTtsSynthesizer({ config: senses.tts }) : null;
      const stt = senses?.stt ? createSttTranscriber(senses.stt) : null;
      registry.setSnapshot({
        tts, ttsState: tts?.isConfigured ? "ready" : "disabled",
        stt, sttState: stt?.isConfigured ? "ready" : "disabled",
      });
      // Only the provider knows how to read its own key format and size.
      // File-backed credentials can change without touching config.toml.
      revision = senses?.tts?.apiKeyFile || senses?.stt?.apiKeyFile ? undefined : digest;
      return registry;
    } catch {
      return revoke("invalid");
    }
  }

  return {
    status() {
      current();
      return registry.getPublicStatus();
    },
    refreshSensesFromConfig() {
      const snapshot = current();
      if (!snapshot) return null;
      const project = snapshot.getTts();
      if (project) return project;
      // Only Studio gets the server fallback. Read it on demand, outside the project cache.
      const key = getMiniMaxApiKey?.();
      const config = key && parseSensesConfig({ tts: { api_key: key } }, configPath)?.tts;
      return config ? new MiniMaxTtsSynthesizer({ config }) : null;
    },
    getSttTranscriber: () => current()?.getStt() ?? null,
  };
}
