import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  EmaPersonalMemoStore,
  loadOrCreateCognitiveState,
  syncCompanionAgentState,
  ACTOR_MEMORY_MARKER,
  NATIVE_DIALOGUE_MARKER,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { readOpeningContext } from "../src/services/companion-lifecycle.js";
import { refreshDialoguePrefix } from "../src/services/persona-sync.js";
import { computeAgentsStylePrefixHash } from "../src/services/world-dispatch.js";

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});
function setup() {
  const app = mkdtempSync(join(tmpdir(), "ema-profile-"));
  roots.push(app);
  const agentId = "shared",
    dir = join(app, "personas", "shared");
  mkdirSync(dir, { recursive: true });
  const statePath = join(dir, "cognitive-state.json");
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: "small fish",
    protagonistName: "Partner",
  });
  state.personality.goldenExemplars = [
    { input: "in", scenario: "A", os: "x", action: "scripted-example" },
  ];
  state.memoryIndex = [
    {
      sceneId: "s1",
      order: 0,
      chapter: "context",
      setting: "common",
      title: "first",
      summary: "two people",
      innerOSArc: "",
      keyFacts: ["true fact"],
      archiveRef: "cold://S1",
    },
  ];
  writeFileSync(statePath, JSON.stringify(state));
  const personaTomlPath = join(dir, "persona.toml");
  writeFileSync(
    personaTomlPath,
    '[speech_style]\ntone="gentle"\nrhythm="legacy usage quotas"\n[invariants]\nprotect="keep boundaries"',
  );
  const opts = {
    appDataDir: app,
    agentId,
    memoryIndex: state.memoryIndex,
    personality: state.personality,
    protagonistName: state.protagonistName,
    personaTomlPath,
  };
  const path = syncCompanionAgentState(opts).agentsMdPath;
  writeFileSync(
    path,
    readFileSync(path, "utf8") +
      "\n<!-- EMA_EXAMPLE_START -->\nkeep-route\n<!-- EMA_EXAMPLE_END -->\n",
  );
  const cfg = {
    appDataDir: app,
    cognition: { personas: { shared: { dialogue: "native", memory: "standard" } } },
  } as EmaGlobalConfig;
  return { state, dir, path, opts, statePath, cfg };
}
describe("Live dialogue projection", () => {
  it("upgrades the same dialogue mode without putting live or mixed memories in the shared identity", () => {
    const { state, dir, path, statePath, cfg } = setup();
    const original = state.memoryIndex[0];
    state.memoryIndex = [
      { ...original, rolledUpIntoEpochId:"mixed" },
      { ...original, sceneId:"live_1", chapter:"live_runtime", summary:"unscoped-live", keyFacts:[] },
      { ...original, sceneId:"live_2", chapter:"live_runtime", scope:"friends",
        summary:"group-only", keyFacts:[], rolledUpIntoEpochId:"mixed" },
    ];
    state.l1MemoryIndex = [{ epochId:"mixed", order:1, title:"one", timeSpan:"week",
      sourceSceneIds:["s1","live_2"], summary:"mixed-summary", emotionalEvolutionArc:"",
      consolidatedKeyFacts:["mixed-fact"] }];
    const snapshot = JSON.stringify(state);
    writeFileSync(statePath, snapshot);
    const refresh = () => refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    refresh();
    const current = readFileSync(path, "utf8");
    expect(current).toContain("true fact");
    expect(current).not.toMatch(/unscoped-live|group-only|mixed-summary|mixed-fact/);
    writeFileSync(path, current.replace(ACTOR_MEMORY_MARKER, "legacy-live"));
    refresh();
    expect(readFileSync(path, "utf8")).toBe(current);
    expect(readFileSync(statePath, "utf8")).toBe(snapshot);
  });

  it("switches the prefix, not the actor, private snapshot or archive; opt-out is reversible", () => {
    const { state, dir, path, opts, statePath, cfg } = setup();
    const hash0 = computeAgentsStylePrefixHash(path);
    const raw = readFileSync(statePath);
    refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    const hash1 = computeAgentsStylePrefixHash(path);
    expect(hash0).not.toBe(hash1);
    const native = readFileSync(path, "utf8");
    expect(native.startsWith(NATIVE_DIALOGUE_MARKER)).toBe(true);
    for (const s of ["keep boundaries", "true fact", "keep-route", "ema memory read", "Partner"])
      expect(native).toContain(s);
    expect(native).not.toMatch(/scripted-example|legacy usage quotas|<OS>/);
    refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    expect(readFileSync(path, "utf8")).toBe(native);
    syncCompanionAgentState({
      ...opts,
      memoryIndex: state.memoryIndex.map((x) => ({ ...x, summary: "newer fact" })),
    });
    expect(readFileSync(path, "utf8")).toContain("newer fact");
    expect(computeAgentsStylePrefixHash(path)).toBe(hash1);
    expect(readFileSync(statePath)).toEqual(raw);
    refreshDialoguePrefix({ ...cfg, cognition: undefined }, "shared", "shared", dir, path);
    expect(computeAgentsStylePrefixHash(path)).toBe(hash0);
    expect(readFileSync(path, "utf8")).toContain("scripted-example");
  });
  it("does not replace an agent's prompt from another persona's snapshot", () => {
    const { dir, path, statePath, cfg, state } = setup();
    const old = readFileSync(path);
    writeFileSync(statePath, JSON.stringify({ ...state, agentId: "another" }));
    expect(() => refreshDialoguePrefix(cfg, "shared", "shared", dir, path)).toThrow(/inconsistent/);
    expect(readFileSync(path)).toEqual(old);
  });
});

it("restores only open personal pursuits for the exact scope, separately from discoveries", () => {
  const dir = mkdtempSync(join(tmpdir(), "ema-pursuit-"));
  roots.push(dir);
  const db = new EmaPersonalMemoStore(join(dir, "personal-memo.sqlite"));
  const put = (title: string, scope: string, tag = "pursuit") =>
    db.addItem({ kind: "memo", title, scope, tags: [tag] });
  try {
    const plan = put("a question", "here");
    put("found", "here", "keepsake");
    put("another room", "elsewhere");
    db.addItem({ kind: "memo", title: "not yet verified", tags: ["pursuit", "keepsake"], scope: "here" });
    expect(readOpeningContext(dir, "", true)).toEqual({});
    const context = readOpeningContext(dir, "here", true);
    expect(context.pursuits?.map(m => m.title).sort()).toEqual(["a question", "not yet verified"]);
    expect(context.keepsakes?.map(m => m.title)).toEqual(["found"]);
    expect(readOpeningContext(dir, "here", false).pursuits).toBeUndefined();
    db.archiveItem(plan.id, "here");
    expect(readOpeningContext(dir, "here", true).pursuits?.map(m => m.title)).toEqual(["not yet verified"]);
  } finally { db.dispose(); }
});
