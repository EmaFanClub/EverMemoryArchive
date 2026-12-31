import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SqliteWorldStore } from "@prism-shadow/ema-world";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import plugin, {
  BilibiliWorld,
  EmaWorldBilibiliPlugin,
  createWorld,
  PACKAGE_NAME,
  WORLD_ID,
} from "../src/index.js";

describe("@penguinharness/ema-world-bilibili", () => {
  it("exports plugin metadata and constructs a BilibiliWorld via UseEmaPlugin.worlds binding", () => {
    expect(PACKAGE_NAME).toBe("@penguinharness/ema-world-bilibili");
    expect(WORLD_ID).toBe("bilibili");
    expect(plugin.modules).toContain(EmaWorldBilibiliPlugin);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-bilibili-test-"));
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: tmpDir });
      const dbPath = path.join(tmpDir, "bilibili-world.sqlite");
      const store = SqliteWorldStore.open(path.join(tmpDir, "store.sqlite"), WORLD_ID);
      try {
        const instance = new EmaWorldBilibiliPlugin();
        expect(instance.world().moduleUrl).toMatch(/^file:/);
        const world = createWorld({ config: cfg, store, dbPath });
        expect(world).toBeInstanceOf(BilibiliWorld);
        world.dispose?.();
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
