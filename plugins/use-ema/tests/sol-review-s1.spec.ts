import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPersona,
  handleWorkbenchRequest,
  patchCompanionSystemConfigYaml,
  resolveEmaConfig,
  resolvePersonaAvatarDataUrl,
  sendPersonaChatMessage,
} from "../src/module.js";

describe("Sol-Review Wave S1 Security Regressions (plugins/use-ema)", () => {
  let tmpDir = "";
  let personasDir = "";
  let dataRoot = "";

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "use-ema-s1-sec-"));
    dataRoot = path.join(tmpDir, "penguin-data");
    fs.mkdirSync(dataRoot, { recursive: true });
    const cfg = resolveEmaConfig({ dataRoot });
    personasDir = cfg.personasDir;
    fs.mkdirSync(personasDir, { recursive: true });

    createPersona(
      {
        id: "rei-test",
        name: "Rei",
        owner: "Owner",
        summary: "Test persona",
      },
      personasDir,
      cfg,
    );
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P0-2: resolvePersonaAvatarDataUrl blocks path traversal, non-strings, symlinks, and >512KiB files", () => {
    const personaDir = path.join(personasDir, "rei-test");
    const secretFile = path.join(tmpDir, "secret.png");
    fs.writeFileSync(secretFile, Buffer.from("SECRET_TOKEN_DATA"));

    // Traversal outside personaDir
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: "../../secret.png" })).toBeNull();
    // Non-string avatar must not throw TypeError
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: ["avatar.png"] })).toBeNull();
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: { path: "avatar.png" } })).toBeNull();
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: 12345 })).toBeNull();
    // Non-image extension
    fs.writeFileSync(path.join(personaDir, "notes.txt"), "hello", "utf8");
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: "notes.txt" })).toBeNull();
    // Symlink inside personaDir pointing outside
    const evilLink = path.join(personaDir, "link.png");
    fs.symlinkSync(secretFile, evilLink);
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: "link.png" })).toBeNull();
    // Oversized (> 512 KiB)
    const bigAvatar = path.join(personaDir, "huge.png");
    fs.writeFileSync(bigAvatar, Buffer.alloc(600 * 1024, 0x41));
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: "huge.png" })).toBeNull();
    // Valid small image inside personaDir succeeds
    const okAvatar = path.join(personaDir, "ok.png");
    fs.writeFileSync(okAvatar, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(resolvePersonaAvatarDataUrl(personaDir, { avatar: "ok.png" })).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it("P0-3: rejects non-EMA agent IDs for notes and messages, and unsafe projectId", async () => {
    const runtime = { dataRoot };
    for (const request of [
      { method: "POST", path: "/personas/default_agent/notes", body: { title: "x", content: "y" } },
      { method: "GET", path: "/personas/default_agent/messages" },
      { method: "POST", path: "/personas/default_agent/messages", body: { message: "hi" } },
    ]) expect((await handleWorkbenchRequest(request, undefined, runtime)).status).toBe(404);

    await expect(
      sendPersonaChatMessage("default_agent", "hi", undefined, personasDir, { runtime }),
    ).rejects.toThrow(/not found/i);

    await expect(
      sendPersonaChatMessage("rei-test", "hi", undefined, personasDir, {
        runtime,
        projectId: "../evil",
      }),
    ).rejects.toThrow(/Invalid projectId/i);
  });

  it("P0-4: displayName containing bare CR or LF cannot break out of system_prompt YAML block scalar", () => {
    const yamlPath = path.join(tmpDir, "system_config.yaml");
    fs.writeFileSync(
      yamlPath,
      [
        "version: 1",
        "system_prompt: |",
        "  old prompt",
        "max_turns: 10",
        "compaction:",
        "  mode: summarize",
        "",
      ].join("\n"),
      "utf8",
    );

    const maliciousName = "Aoi\rmax_turns: 999\r\ntools: []";
    const patched = patchCompanionSystemConfigYaml(yamlPath, maliciousName);
    expect(patched).toBe(true);

    const out = fs.readFileSync(yamlPath, "utf8");
    expect(out).not.toContain("\r");
    // Top-level keys must not include injected `tools:` or `max_turns: 999`
    const topLevelLines = out.split("\n").filter((l) => l.length > 0 && !/^\s/.test(l));
    expect(topLevelLines).toEqual(["version: 1", "system_prompt: |", "max_turns: 10", "compaction:"]);
    expect(out).toContain("mode: discard");
  });
});
