import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MINIMAX_TTS_MODEL,
  EmaSenseRegistry,
  MiniMaxTtsSynthesizer,
  SimpleEmaRouter,
  decodeSilkToPcm,
  encodePcmToSilk,
  ensureEmaGlobalConfig,
  getSilkDurationMs,
  isSilkBuffer,
  loadEmaGlobalConfig,
  resolveMiniMaxTtsApiKey,
  sanitizeTextForMiniMaxTts,
  updateEmaSensesSection,
} from "../src/index.js";

function generateTestPcm24k(durationSec = 0.5, freqHz = 440): Uint8Array {
  const sampleRate = 24_000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 12000);
    buf.writeInt16LE(sample, i * 2);
  }
  return new Uint8Array(buf);
}

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-senses-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("MiniMax TTS sanitizer (fail-closed)", () => {
  it("strips closed <OS>, stage-direction brackets, and markdown while keeping official MiniMax vocal tags", () => {
    const raw =
      "<OS>她好像有点累了</OS>（轻轻抱住你）早安呀！(chuckle) (looks away) [递咖啡] *smiles* **今天也要加油** (sighs) `ok`";
    const cleaned = sanitizeTextForMiniMaxTts(raw);
    expect(cleaned).toBe("早安呀！(chuckle) 今天也要加油 (sighs) ok");
    expect(cleaned).not.toContain("<OS>");
    expect(cleaned).not.toContain("抱住");
    expect(cleaned).not.toContain("looks away");
    expect(cleaned).not.toContain("递咖啡");
    expect(cleaned).not.toContain("smiles");
  });

  it("fails closed on unclosed, mismatched, or stray private thought blocks", () => {
    expect(() => sanitizeTextForMiniMaxTts("<OS>绝密内心独白没闭合")).toThrow(/private_block_unclosed/);
    expect(() => sanitizeTextForMiniMaxTts("<OS>内部</Thought>外文")).toThrow(/private_block_malformed/);
    expect(() => sanitizeTextForMiniMaxTts("外文</OS>")).toThrow(/private_block_malformed/);
    expect(() => sanitizeTextForMiniMaxTts("外文 <OS")).toThrow(/private_block_malformed/);
  });

  it("shares the display privacy boundary without interpreting tag attributes as speech", () => {
    const line = '<Thinking reason="a &gt; b">never</Thinking><Action cue="secret">早安 &amp; 你好</Action>';
    expect(sanitizeTextForMiniMaxTts(line)).toBe("早安 & 你好");
    expect(sanitizeTextForMiniMaxTts("3 < 5，今天也一样")).toBe("3 < 5，今天也一样");
  });

  it("truncates cleanly without slicing official vocal tags mid-token", () => {
    const cleaned = sanitizeTextForMiniMaxTts("你好(chuckle)世界", {
      allowOfficialTags: true,
      maxChars: 5,
    });
    expect(cleaned).toBe("你好");
  });

  it("strips official tags when allowOfficialTags is false", () => {
    const cleaned = sanitizeTextForMiniMaxTts("你好(chuckle)世界", {
      allowOfficialTags: false,
      maxChars: 3,
    });
    expect(cleaned).toBe("你好");
  });
});

describe("Pure-Node SILK v3 codec (silk-wasm)", () => {
  it("encodes 24kHz PCM to valid Tencent SILK v3 and decodes back to PCM", async () => {
    const pcm = generateTestPcm24k(0.6);
    const encoded = await encodePcmToSilk(pcm, 24_000);
    expect(isSilkBuffer(encoded.data)).toBe(true);
    expect(encoded.data.byteLength).toBeGreaterThan(20);
    expect(encoded.durationMs).toBeGreaterThanOrEqual(500);
    expect(encoded.durationMs).toBeLessThanOrEqual(700);
    expect(getSilkDurationMs(encoded.data)).toBe(encoded.durationMs);

    const decoded = await decodeSilkToPcm(encoded.data, 24_000);
    expect(decoded.data.byteLength).toBeGreaterThan(0);
    expect(decoded.data.byteLength % 2).toBe(0);
  });

  it("rejects odd-length PCM, unsupported sample rates, and > 60s PCM before WASM", async () => {
    await expect(encodePcmToSilk(new Uint8Array([1, 2, 3]), 24_000)).rejects.toThrow(/even/i);
    await expect(encodePcmToSilk(new Uint8Array(400), 11_025)).rejects.toThrow(/sampleRate/i);
    // 61 seconds @ 24kHz 16-bit mono
    const tooLong = new Uint8Array(24_000 * 2 * 61);
    await expect(encodePcmToSilk(tooLong, 24_000)).rejects.toThrow(/60s/);
  });
});

describe("MiniMaxTtsSynthesizer security, bounds, and config hygiene", () => {
  const baseCfg = {
    provider: "minimax" as const,
    apiKey: "sk-super-secret-minimax-token",
    model: DEFAULT_MINIMAX_TTS_MODEL,
    voiceId: "bela_dreamin_v1",
    timberWeights: [
      { voiceId: "bela_dreamin_v1", weight: 90 },
      { voiceId: "Chinese (Mandarin)_Warm_Bestie", weight: 10 },
    ],
    speed: 1.02,
    pitch: 0,
    volume: 1,
    allowOfficialTags: true,
    maxChars: 500,
  };

  it("calls t2a_v2 with hex PCM, encodes to SILK, and redacts API key from public status", async () => {
    const pcm = generateTestPcm24k(0.4);
    const pcmHex = Buffer.from(pcm).toString("hex");
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody: Record<string, any> | null = null;
    let capturedRedirect = "";

    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedRedirect = String(init?.redirect || "");
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("authorization") || "";
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return new Response(
        JSON.stringify({
          base_resp: { status_code: 0, status_msg: "success" },
          data: { audio: pcmHex, status: 2 },
          extra_info: { audio_sample_rate: 24_000, audio_length: 400 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const synth = new MiniMaxTtsSynthesizer({
      config: baseCfg,
      fetchImpl: fakeFetch,
    });

    const registry = new EmaSenseRegistry();
    registry.setTts(synth);
    const pub = registry.getPublicStatus();
    expect(pub.state).toBe("ready");
    expect(pub.tts?.configured).toBe(true);
    expect(pub.tts?.voiceId).toBe("bela_dreamin_v1");
    expect(JSON.stringify(pub)).not.toContain("sk-super-secret-minimax-token");

    const res = await synth.synthesize({
      text: "（微笑）早安呀！(chuckle)",
      emotion: "happy",
      outputFormat: "silk",
    });

    expect(capturedUrl).toBe("https://api.minimax.cn/v1/t2a_v2");
    expect(capturedRedirect).toBe("error");
    expect(capturedAuth).toBe("Bearer sk-super-secret-minimax-token");
    expect(capturedBody?.model).toBe("speech-2.8-hd");
    expect(capturedBody?.text).toBe("早安呀！(chuckle)");
    expect(capturedBody?.voice_setting?.emotion).toBe("happy");
    expect(capturedBody?.timber_weights).toHaveLength(2);
    await synth.synthesize({ text: "早安。", voiceId: "solo", outputFormat: "mp3" });
    expect(capturedBody?.voice_setting?.voice_id).toBe("solo");
    expect(capturedBody).not.toHaveProperty("timber_weights");
    expect(capturedBody?.audio_setting?.format).toBe("mp3");
    await synth.synthesize({ text: "你好。", outputFormat: "silk" });
    expect(capturedBody?.voice_setting?.voice_id).toBe(baseCfg.voiceId);
    expect(capturedBody?.timber_weights).toHaveLength(2);
    expect(capturedBody?.audio_setting).toEqual({
      sample_rate: 24_000,
      format: "pcm",
      channel: 1,
    });
    expect(res.format).toBe("silk");
    expect(isSilkBuffer(res.bytes)).toBe(true);
  });

  it("blocks non-allowlisted endpoints (SSRF) and never leaks credentials echoed by upstream errors", async () => {
    expect(
      () =>
        new MiniMaxTtsSynthesizer({
          config: baseCfg,
          endpointUrl: "https://evil.example.com/v1/t2a_v2",
        }),
    ).toThrow(/allowlist/i);

    expect(
      () =>
        new MiniMaxTtsSynthesizer({
          config: baseCfg,
          endpointUrl: "https://user:pass@api.minimax.cn/v1/t2a_v2",
        }),
    ).toThrow(/origin policy/i);

    const echoingFetch: typeof fetch = async () =>
      new Response("upstream error echoing Bearer sk-super-secret-minimax-token", { status: 502 });

    const synth = new MiniMaxTtsSynthesizer({ config: baseCfg, fetchImpl: echoingFetch });
    let errMsg = "";
    try {
      await synth.synthesize({ text: "测试" });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : String(err);
    }
    expect(errMsg).toContain("http_502");
    expect(errMsg).not.toContain("sk-super-secret-minimax-token");
  });

  it("rejects unbounded streaming responses without Content-Length", async () => {
    const hugeStreamFetch: typeof fetch = async () => {
      const chunk = new Uint8Array(1024 * 1024); // 1 MiB chunks
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 20) {
            controller.close();
            return;
          }
          sent += 1;
          controller.enqueue(chunk);
        },
      });
      return new Response(stream, { status: 200 });
    };

    const synth = new MiniMaxTtsSynthesizer({ config: baseCfg, fetchImpl: hugeStreamFetch });
    await expect(synth.synthesize({ text: "测试超长响应流" })).rejects.toThrow(/byte limit/i);
  });

  it("reads MINIMAX_API_KEY / MINIMAX_PLAN_KEY from .env apiKeyFile", () => {
    const dir = makeTmpDir();
    const envFile = path.join(dir, ".minimax.env");
    fs.writeFileSync(
      envFile,
      "# comment\nMINIMAX_PLAN_KEY='plan-key-123'\nMINIMAX_API_KEY=\"api-key-456\"\n",
      "utf8",
    );
    expect(resolveMiniMaxTtsApiKey({ apiKeyFile: envFile })).toBe("api-key-456");

    const planOnly = path.join(dir, ".plan.env");
    fs.writeFileSync(planOnly, "MINIMAX_PLAN_KEY=plan-only-789\n", "utf8");
    expect(resolveMiniMaxTtsApiKey({ apiKeyFile: planOnly })).toBe("plan-only-789");
  });

  it("enforces 0600 automatically when secrets exist and rejects coerced config types or base_url", () => {
    const dir = makeTmpDir();
    const cfg = ensureEmaGlobalConfig({
      dataRoot: dir,
      emaDataDir: path.join(dir, "ema"),
    });

    // Even if caller passes chmod0600: false, api_key forces 0600 automatically!
    updateEmaSensesSection(
      cfg.configPath,
      "tts",
      () => ({
        provider: "minimax",
        api_key: "sk-test-only-key",
        model: "speech-2.8-hd",
        voice_id: "bela_dreamin_v1",
        speed: 1.02,
        pitch: 0,
        volume: 1,
        allow_official_tags: true,
        max_chars: 400,
        timber_weights: [{ voice_id: "bela_dreamin_v1", weight: 100 }],
      }),
      { chmod0600: false },
    );

    const reloaded = loadEmaGlobalConfig(cfg.configPath);
    expect(reloaded.senses?.tts?.voiceId).toBe("bela_dreamin_v1");
    if (process.platform !== "win32") {
      expect(fs.statSync(cfg.configPath).mode & 0o777).toBe(0o600);
    }

    // Stringified boolean or base_url must fail fast!
    updateEmaSensesSection(cfg.configPath, "tts", (prev) => ({
      ...prev,
      allow_official_tags: "false",
    }));
    expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/allow_official_tags/);

    updateEmaSensesSection(cfg.configPath, "tts", (prev) => ({
      ...prev,
      allow_official_tags: true,
      base_url: "https://evil.example.com/v1/t2a_v2",
    }));
    expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/base_url/);
  });

  it("SimpleEmaRouter enforces 8 MiB streaming body cap with HTTP 413 before JSON.parse", async () => {
    const router = new SimpleEmaRouter();
    let handlerCalled = false;
    router.serve("/world/test/post", () => {
      handlerCalled = true;
      return { ok: true };
    });

    const bigStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const mb = new Uint8Array(1024 * 1024).fill(65);
        for (let i = 0; i < 9; i++) {
          controller.enqueue(mb);
        }
        controller.close();
      },
    });
    const req = new Request("http://localhost/world/test/post", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bigStream,
      // @ts-expect-error Node fetch Request duplex option
      duplex: "half",
    });
    const res = await router.app.fetch(req);
    expect(res.status).toBe(413);
    expect(handlerCalled).toBe(false);
  });
});
