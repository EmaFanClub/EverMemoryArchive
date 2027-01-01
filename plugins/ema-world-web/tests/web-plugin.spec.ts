import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import plugin, {
  EmaWorldWebPlugin,
  createWorld,
  PACKAGE_NAME,
  WebWorld,
  WORLD_ID,
} from "../src/index.js";

describe("@penguinharness/ema-world-web", () => {
  it("exports plugin metadata and constructs a WebWorld via UseEmaPlugin.worlds binding", () => {
    expect(PACKAGE_NAME).toBe("@penguinharness/ema-world-web");
    expect(WORLD_ID).toBe("web");
    expect(plugin.modules).toContain(EmaWorldWebPlugin);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-web-test-"));
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: tmpDir });
      const dbPath = path.join(tmpDir, "web-world.sqlite");
      const store = SqliteWorldStore.open(path.join(tmpDir, "store.sqlite"), WORLD_ID);
      try {
        const instance = new EmaWorldWebPlugin();
        const values = { initialSessions: ["atelier"] };
        Object.assign(instance, {
          pluginConfig: {
            get(group: string) {
              expect(group).toBe("ema-world-web");
              return { ...values, unrelated: "not a World option" };
            },
          },
        });
        const source = instance.world();
        expect(source.moduleUrl).toMatch(/^file:/);
        expect(source.options).toEqual(values);
        const world = createWorld({ config: cfg, options: source.options, store, dbPath });
        expect(world).toBeInstanceOf(WebWorld);
        expect((world as WebWorld).listParts().map(part => part.id)).toEqual(["web:session:atelier"]);
        world.dispose?.();
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
