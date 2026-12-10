import path from "node:path";
import { BilibiliLoginManager, publishBilibiliDynamic } from "./login.js";

/**
 * CLI handler for `ema bilibili <login|post-dynamic|publish-dynamic> ...`,
 * dynamically invoked by `packages/ema/src/cli.ts` without core->plugin coupling.
 */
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
