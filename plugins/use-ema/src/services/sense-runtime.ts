import crypto from "node:crypto";
import fs from "node:fs";
import {
  EmaSenseRegistry, MiniMaxTtsSynthesizer, createSttTranscriber, type EmaSttTranscriber,
  type EmaTtsSynthesizer,
} from "@prism-shadow/ema-cognition/senses/index.js";
import { loadEmaGlobalConfigFromText } from "@prism-shadow/ema-penguin/project.js";

const MAX_SENSE_CONFIG_BYTES = 256 * 1024;

function hashOptionalKeyFile(filePath?: string): string {
  if (!filePath || !filePath.trim()) return "none";
  let fd: number | null = null;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    fd = fs.openSync(filePath.trim(), flags);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 4096) return "invalid";
    const buf = Buffer.alloc(st.size);
    const n = fs.readSync(fd, buf, 0, st.size, 0);
    return crypto.createHash("sha256").update(buf.subarray(0, n)).digest("hex");
  } catch (err: any) {
    return err?.code === "ENOENT" ? "missing" : "error";
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }
}

export interface SenseRuntime {
  readonly senseRegistry: EmaSenseRegistry;
  refreshSensesFromConfig: () => EmaTtsSynthesizer | null;
  getSttTranscriber: () => EmaSttTranscriber | null;
}

/**
 * Single-snapshot content-hash hot-reload of `[senses.tts]` & `[senses.stt]`
 * (including any referenced `api_key_file` contents), publishing an atomic snapshot
 * so one disabled sense never overwrites a healthy sense, and failing closed immediately
 * on deleted, unreadable, or malformed configs/key files.
 */
export function createSenseRuntime(configPath: string): SenseRuntime {
  const senseRegistry = new EmaSenseRegistry();
  let cachedSenseConfigHash = "";
  let cachedTtsKeyFilePath: string | undefined;
  let cachedSttKeyFilePath: string | undefined;

  const refreshSensesFromConfig = (): EmaTtsSynthesizer | null => {
    let rawBytes: Buffer;
    let fd: number | null = null;
    try {
      fd = fs.openSync(configPath, fs.constants.O_RDONLY);
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > MAX_SENSE_CONFIG_BYTES) {
        cachedSenseConfigHash = "";
        senseRegistry.setSnapshot({
          tts: null,
          ttsState: "invalid",
          stt: null,
          sttState: "invalid",
          configInvalid: true,
        });
        return null;
      }
      rawBytes = Buffer.alloc(st.size);
      const n = fs.readSync(fd, rawBytes, 0, st.size, 0);
      rawBytes = rawBytes.subarray(0, n);
    } catch (err: any) {
      cachedSenseConfigHash = "";
      const stMode = err?.code === "ENOENT" ? "disabled" : "invalid";
      senseRegistry.setSnapshot({
        tts: null,
        ttsState: stMode,
        stt: null,
        sttState: stMode,
        configInvalid: stMode === "invalid",
      });
      return null;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close error
        }
      }
    }

    const fileHash = crypto.createHash("sha256").update(rawBytes).digest("hex");
    const compositeCheckHash = `${fileHash}|${hashOptionalKeyFile(cachedTtsKeyFilePath)}|${hashOptionalKeyFile(cachedSttKeyFilePath)}`;
    if (compositeCheckHash === cachedSenseConfigHash) {
      return senseRegistry.getTts();
    }

    try {
      // Parse the EXACT same byte snapshot we just hashed (zero TOCTOU between hash and parse).
      const latest = loadEmaGlobalConfigFromText(rawBytes.toString("utf8"), configPath);
      const nextTtsKeyFile = latest.senses?.tts?.apiKeyFile;
      const nextSttKeyFile = latest.senses?.stt?.apiKeyFile;
      const nextTts = latest.senses?.tts
        ? new MiniMaxTtsSynthesizer({ config: latest.senses.tts })
        : null;
      const nextStt = latest.senses?.stt ? createSttTranscriber(latest.senses.stt) : null;
      senseRegistry.setSnapshot({
        tts: nextTts,
        ttsState: nextTts ? (nextTts.isConfigured ? "ready" : "disabled") : "disabled",
        stt: nextStt,
        sttState: nextStt ? (nextStt.isConfigured ? "ready" : "disabled") : "disabled",
        configInvalid: false,
      });
      cachedTtsKeyFilePath = nextTtsKeyFile;
      cachedSttKeyFilePath = nextSttKeyFile;
      cachedSenseConfigHash = `${fileHash}|${hashOptionalKeyFile(nextTtsKeyFile)}|${hashOptionalKeyFile(nextSttKeyFile)}`;
    } catch {
      // Fail closed: immediately revoke stale senses on invalid config so removed/corrupt
      // credentials cannot persist indefinitely.
      cachedSenseConfigHash = "";
      cachedTtsKeyFilePath = undefined;
      cachedSttKeyFilePath = undefined;
      senseRegistry.setSnapshot({
        tts: null,
        ttsState: "invalid",
        stt: null,
        sttState: "invalid",
        configInvalid: true,
      });
    }
    return senseRegistry.getTts();
  };

  const getSttTranscriber = (): EmaSttTranscriber | null => {
    refreshSensesFromConfig();
    return senseRegistry.getStt();
  };

  refreshSensesFromConfig();

  return {
    senseRegistry,
    refreshSensesFromConfig,
    getSttTranscriber,
  };
}
