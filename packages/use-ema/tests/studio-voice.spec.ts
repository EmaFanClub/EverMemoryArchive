import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MiniMaxTtsSynthesizer, DEFAULT_MINIMAX_TTS_MODEL } from "@prism-shadow/EverMemoryArchive";
import { createUseEmaRoutes } from "../src/routes.js";
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ema-speak-"));
  dirs.push(dir);
  const personasDir = join(dir, "personas"),
    id = "water",
    home = join(personasDir, id);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "persona.toml"), '[persona]\nid="water"\n');
  const file = join(home, "chat-session.json");
  const base = {
    id: "one",
    role: "companion",
    speaker: id,
    text: "<OS>never</OS> Hello.",
    os: "hidden",
    action: "stage",
  };
  const save = (messages: unknown[], personaId = id) =>
    writeFileSync(file, JSON.stringify({ personaId, messages }));
  const calls: Record<string, any>[] = [];
  let mode = "ok";
  const tts = new MiniMaxTtsSynthesizer({
    config: {
      provider: "minimax",
      model: DEFAULT_MINIMAX_TTS_MODEL,
      voiceId: "test",
      apiKey: "offline-only",
      speed: 1,
      volume: 1,
      pitch: 0,
      allowOfficialTags: true,
      maxChars: 60,
    },
    fetchImpl: async (_, init) => {
      calls.push(JSON.parse(String(init?.body)));
      if (mode === "outage") throw Error("never echo this detail");
      return Response.json({
        base_resp: { status_code: 0 },
        data: { audio: "49443301020304050607" },
      });
    },
  });
  const app = createUseEmaRoutes({
    appDataDir: dir,
    configPath: join(dir, "config.toml"),
    personasDir,
    getTtsSynthesizer: () => (mode === "off" ? null : tts),
  });
  const route = "/api/plugins/@penguinharness/use-ema/persona/voice";
  const select = (patch: Record<string, unknown> = {}, contentType = "application/json") =>
    app.request(route, {
      method: "POST",
      headers: { "content-type": contentType },
      body: JSON.stringify({ id, messageId: "one", ...patch }),
    });
  return {
    app,
    route,
    select,
    save,
    base,
    calls,
    file,
    state: (s: string) => {
      mode = s;
    },
  };
}

describe("Studio voice, without an actor or QQ", () => {
  it("passes only the visible speech through the real MP3 encoder path with an offline transport", async () => {
    const { select, save, base, calls, file } = fixture();
    save([base]);
    const original = readFileSync(file);
    const r = await select();
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toContain("no-store");
    expect(r.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await r.arrayBuffer()).toString("hex")).toBe("49443301020304050607");
    expect(calls).toHaveLength(1);
    expect(calls[0].audio_setting.format).toBe("mp3");
    expect(calls[0].text).toBe("Hello.");
    expect(JSON.stringify(calls)).not.toMatch(/never|hidden|stage/);
    expect(readFileSync(file)).toEqual(original);
  });
  it("uses the saved Studio delivery only for WebUI chat and untagged legacy bubbles", async () => {
    const { select, save, base, calls } = fixture();
    for (const [origin, styled] of [
      [{ world: "webui", channel: "webui:chat" }, true],
      [{}, true],
      [{ world: "hd0", channel: "hd0:room" }, false],
      [{ world: "webui", channel: "other" }, false],
      [{ channel: "webui:chat" }, false],
    ] as const) {
      save([{ ...base, ...origin, delivery: "joy.clear" }]);
      expect((await select()).status).toBe(200);
      const voice = calls.at(-1)!.voice_setting;
      expect(voice.emotion).toBe(styled ? "happy" : undefined);
      expect(voice.speed).toBe(styled ? 1.04 : 1);
    }
  });
  it("will not create or reset a missing session, or use another speaker's bubble", async () => {
    const { select, save, base, calls, file } = fixture();
    expect((await select()).status).toBe(404);
    expect(existsSync(file)).toBe(false);
    for (const messages of [
      [],
      [base, base],
      [{ ...base, role: "user" }],
      [{ ...base, speaker: "other" }],
    ]) {
      save(messages);
      expect((await select()).status).toBe(404);
    }
    save([base], "other");
    expect((await select()).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
  it("rejects arbitrary text, provider overrides, inaccessible selections and non JSON", async () => {
    const { app, route, select, save, base, calls } = fixture();
    save([base]);
    for (const patch of [
      { id: "" },
      { text: "unrelated" },
      { voiceId: "another" },
      { messageId: 0 },
    ])
      expect((await select(patch)).status).toBe(400);
    expect((await select({ messageId: "gone" })).status).toBe(404);
    expect((await select({}, "text/plain")).status).toBe(415);
    expect((await app.request(route)).status).toBe(405);
    expect(calls).toHaveLength(0);
  });
  it("rejects private-only, malformed or overlong text instead of silently truncating", async () => {
    const { select, save, base, calls } = fixture();
    for (const text of ["<OS>never</OS>", "<Thinking>not heard", "z".repeat(61)]) {
      save([{ ...base, text }]);
      expect((await select()).status).toBe(422);
    }
    expect(calls).toHaveLength(0);
  });
  it("handles a disabled service and failures without leaking provider diagnostics or retrying", async () => {
    const { select, save, base, calls, state } = fixture();
    save([base]);
    state("off");
    expect((await select()).status).toBe(503);
    state("outage");
    const res = await select();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "voice_unavailable" });
    expect(calls).toHaveLength(1);
  });
});
