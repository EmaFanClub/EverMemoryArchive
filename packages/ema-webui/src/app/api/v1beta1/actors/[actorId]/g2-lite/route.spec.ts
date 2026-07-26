import { readFileSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

import { POST } from "./route";

const webRoot = fileURLToPath(new URL("../../../../../../", import.meta.url));

function executableFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return executableFiles(path);
    return [".ts", ".tsx"].includes(extname(entry.name)) &&
      !entry.name.includes(".spec.")
      ? [path]
      : [];
  });
}

describe("RB2 G2 Safety/Lite route tombstone", () => {
  test("fails closed without exposing provider or authority behavior", async () => {
    const response = await POST();

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "RB2_G2_LITE_DISABLED" },
    });
  });

  test("enumerates Web/API entries without production G2, authority, consent-write, or migration wiring", () => {
    const entryFiles = [
      ...executableFiles(join(webRoot, "app", "api")),
      ...executableFiles(join(webRoot, "server")),
    ];
    const entries = entryFiles
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");

    expect(entryFiles.length).toBeGreaterThan(0);
    expect(entries).not.toMatch(
      /G2Production|g2Production|g2-production|MongoLifeActivityFactAuthority|activity-fact-authority/,
    );
    expect(entries).not.toMatch(/\.setConsent\s*\(|\.migrate\s*\(/);
  });
});
