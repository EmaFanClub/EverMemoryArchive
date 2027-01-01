import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ACTOR_STORE_FILE, ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { MiniMaxTtsSynthesizer, DEFAULT_MINIMAX_TTS_MODEL } from "@prism-shadow/ema-cognition/senses/index.js";
import type { PersonaChatMessage } from "@prism-shadow/EverMemoryArchive/actors/chat-session";
import { voiceDelivery } from "@prism-shadow/EverMemoryArchive/management/delivery";
import { createUseEmaRoutes } from "../src/routes.js";
const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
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
  const file = join(home, ACTOR_STORE_FILE);
  const base: PersonaChatMessage = {
    id: "one",
    at: "2026-12-24T12:00:00Z",
    role: "companion",
    speaker: id,
    text: "<OS>never</OS> Hello.",
    os: "hidden",
    action: "stage",
  };
  const save = (messages: PersonaChatMessage[]) =>
    new ActorStore(home).update(
      { personaId: id, agentId: id, title: "", updatedAt: base.at, messages: [] },
      chat => {
        chat.messages.push(...messages);
        return "write";
      },
    );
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
    legacy: join(home, "chat-session.json"),
    state: (s: string) => {
      mode = s;
    },
  };
}

describe("Studio voice, without an actor or QQ", () => {
  it("adapts known delivery cues to the configured speech rate and its limits", () => {
    expect(voiceDelivery("unknown.soft", 1)).toEqual({});
    expect(voiceDelivery("joy.clear", 1.25)).toEqual({ emotion: "happy", speed: 1.3 });
    expect(voiceDelivery("care.soft", 0.5)).toEqual({ emotion: "calm", speed: 0.5 });
    expect(voiceDelivery("joy.clear", 2).speed).toBe(2);
  });

  it("passes only the visible speech through the real MP3 encoder path with an offline transport", async () => {
    const { select, save, base, calls, file } = fixture();
    save([base]);
    const original = readFileSync(file);
    const readAll = vi.spyOn(ActorReader.prototype, "read");
    const r = await select();
    expect(r.status).toBe(200);
    expect(readAll).not.toHaveBeenCalled();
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
    for (const [origin, styled] of [
      [{ world: "webui", channel: "webui:chat" }, true],
      [null, true],
      [{ world: "hd0", channel: "hd0:room" }, false],
      [{ world: "webui", channel: "other" }, false],
      [{ channel: "webui:chat" }, false],
    ] as const) {
      const { select, save, base, calls, legacy } = fixture();
      const messages: PersonaChatMessage[] = [{ ...base, ...origin, delivery: "joy.clear" }];
      if (origin) save(messages);
      else writeFileSync(legacy, JSON.stringify({ personaId: base.speaker, messages }));
      expect((await select()).status).toBe(200);
      const voice = calls.at(-1)!.voice_setting;
      expect(voice.emotion).toBe(styled ? "happy" : undefined);
      expect(voice.speed).toBe(styled ? 1.04 : 1);
    }
  });
  it("will not create or reset a missing session, or use another speaker's bubble", async () => {
    const { select, base, calls, file, legacy } = fixture();
    expect((await select()).status).toBe(404);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(legacy)).toBe(false);
    writeFileSync(legacy, JSON.stringify({ personaId: "other", messages: [base] }));
    expect((await select()).status).toBe(404);
    expect(existsSync(file)).toBe(false);
    expect(calls).toHaveLength(0);
    for (const messages of [
      [],
      [base, base],
      [{ ...base, world: "webui", channel: "webui:chat" }, { ...base, world: "hd0", channel: "hd0:room" }],
      [{ ...base, role: "user" as const }],
      [{ ...base, speaker: "other" }],
    ]) {
      const attempt = fixture();
      attempt.save(messages);
      // A missed or ambiguous id in the active store must not resurrect an old bubble.
      writeFileSync(attempt.legacy, JSON.stringify({ personaId: base.speaker, messages: [base] }));
      expect((await attempt.select()).status).toBe(404);
      expect(attempt.calls).toHaveLength(0);
    }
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
    for (const text of ["<OS>never</OS>", "<Thinking>not heard", "z".repeat(61)]) {
      const { select, save, base, calls } = fixture();
      save([{ ...base, text }]);
      expect((await select()).status).toBe(422);
      expect(calls).toHaveLength(0);
    }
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
