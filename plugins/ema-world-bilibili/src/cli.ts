import path from "node:path";
import type { BilibiliBrowseFeedResult } from "./login.js";
import type { EmaChannelItem } from "@prism-shadow/ema-world/channel.js";
import type { BilibiliAuthMediaController } from "./world-auth-media.js";

/** CLI handler loaded on demand by `ema bilibili`. */
export async function runBilibiliCli(sub?: string, rest: string[] = []): Promise<void> {
  if (sub === "login") {
    let qrPath = path.resolve(process.cwd(), ".bilibili-login-qrcode.png");
    let cookiePath = path.resolve(process.cwd(), "bilibili-cookies.json");
    let storageStatePath = path.resolve(process.cwd(), "bilibili-storage-state.json");
    let profileDir = path.resolve(process.cwd(), ".bilibili-profile");
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--qr-path") qrPath = path.resolve(rest[++i]);
      else if (rest[i] === "--cookie-path") cookiePath = path.resolve(rest[++i]);
      else if (rest[i] === "--state-path") storageStatePath = path.resolve(rest[++i]);
      else if (rest[i] === "--profile") profileDir = path.resolve(rest[++i]);
    }
    const { BilibiliLoginManager } = await import("./login.js");
    const mgr = new BilibiliLoginManager({
      outputQrPath: qrPath,
      cookieSavePath: cookiePath,
      storageStatePath,
      userDataDir: profileDir,
    });
    const result = await mgr.login();
    if (result.success) {
      console.log(`\nLogin successful! Welcome, ${result.uname} (UID: ${result.uid})`);
      console.log(`Session saved to: ${storageStatePath}`);
      console.log(`Cookies saved to: ${cookiePath}`);
    } else {
      console.error(`\nLogin failed: ${result.message}`);
      process.exitCode = 1;
    }
    return;
  }

  if (sub === "post-dynamic" || sub === "publish-dynamic") {
    let text = rest[0] && !rest[0].startsWith("-") ? rest[0] : undefined;
    let storageStatePath = "bilibili-storage-state.json";
    let profileDir = ".bilibili-profile";
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--text") text = rest[++i];
      else if (rest[i] === "--state-path") storageStatePath = rest[++i];
      else if (rest[i] === "--profile") profileDir = rest[++i];
    }
    if (!text) {
      console.error(
        "Error: Missing text for dynamic post. Example: ema bilibili post-dynamic 'Hello from Ema'",
      );
      process.exitCode = 1;
      return;
    }
    console.log("Publishing Bilibili dynamic via browser automation...");
    const { publishBilibiliDynamic } = await import("./login.js");
    const res = await publishBilibiliDynamic(text, {
      userDataDir: profileDir,
      storageStatePath,
    });
    if (res.success) {
      console.log("\nDynamic published successfully!");
      if (res.dynamicId) console.log(`Dynamic ID:  ${res.dynamicId}`);
      if (res.url) console.log(`Dynamic URL: ${res.url}`);
    } else {
      console.error(`\nFailed to publish dynamic: ${res.message}`);
      process.exitCode = 1;
    }
    return;
  }

  console.error(
    "Usage: ema bilibili <login|post-dynamic> [--qr-path ...] [--cookie-path ...] [--state-path ...] [--profile ...]",
  );
  process.exitCode = 1;
}

export default function command(args: string[]): Promise<void> {
  return runBilibiliCli(args[1], args.slice(2));
}

export function formatWorldItem(item: Record<string, unknown>) {
  const bvid = (item?.metadata as EmaChannelItem["metadata"])?.bvid;
  return bvid ? { bvid } : undefined;
}

export function formatWorldResult(targetPath: string, r: Record<string, unknown>): unknown {
  if (
    /\/world\/bilibili\/actions\/browse(?:\?|$)/i.test(targetPath) &&
    r.result &&
    typeof r.result === "object"
  ) {
    const br = r.result as BilibiliBrowseFeedResult;
    return {
      success: Boolean(r.success),
      authenticated: Boolean(br.authenticated),
      source: br.source,
      ...(br.keyword ? { keyword: br.keyword } : {}),
      items: Array.isArray(br.items)
        ? br.items.map(it => ({
            bvid: it.bvid,
            title: it.title,
            author: it.author,
            ...(it.stats ? { stats: it.stats } : {}),
          }))
        : [],
    };
  }
  if (
    /\/world\/bilibili\/actions\/(?:inspect|watch|listen)(?:\?|$)/i.test(targetPath) &&
    r.result &&
    typeof r.result === "object"
  ) {
    const sr = r.result as Partial<Awaited<ReturnType<BilibiliAuthMediaController["watchVideoFrames"]>>>;
    const meta = sr.metadata && typeof sr.metadata === "object" ? sr.metadata : null;
    return {
      success: Boolean(r.success),
      action: r.action,
      modality: sr.modality,
      bvid: sr.bvid,
      ...(sr.cached ? { cached: true } : {}),
      ...(sr.model ? { model: sr.model } : {}),
      ...(sr.audioSeconds ? { audioSeconds: sr.audioSeconds } : {}),
      ...(sr.frameCount ? { frameCount: sr.frameCount } : {}),
      ...(typeof sr.costUsd === "number" ? { costUsd: sr.costUsd } : {}),
      ...(meta
        ? {
            title: meta.title,
            author: meta.author,
            durationSec: meta.durationSec,
            ...(meta.desc ? { desc: String(meta.desc).slice(0, 200) } : {}),
            ...(meta.coverUrl ? { coverUrl: meta.coverUrl } : {}),
            ...(Array.isArray(meta.tags) && meta.tags.length > 0
              ? { tags: meta.tags.slice(0, 6) }
              : {}),
            ...(Array.isArray(meta.topComments) && meta.topComments.length > 0
              ? { topComments: meta.topComments.slice(0, 4) }
              : {}),
          }
        : {}),
      ...(sr.observation ? { observation: sr.observation } : {}),
      ...(sr.honestyHint ? { honestyHint: sr.honestyHint } : {}),
      ...(sr.approvalRequestId ? { approvalRequestId: sr.approvalRequestId } : {}),
      ...(sr.budgetDecision ? { budgetReason: sr.budgetDecision.reason } : {}),
    };
  }
  return r;
}
