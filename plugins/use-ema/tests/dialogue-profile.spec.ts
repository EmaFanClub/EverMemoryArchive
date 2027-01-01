import { describe, expect, it, afterEach } from "vitest";
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EmaPersonalMemoStore } from "@prism-shadow/ema-action/notebook.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { loadOrCreateCognitiveState, saveCognitiveState } from "@prism-shadow/ema-persona/state.js";
import {
  syncCompanionAgentState, ACTOR_MEMORY_MARKER, NATIVE_DIALOGUE_MARKER,
} from "@prism-shadow/ema-persona/sync.js";
import { computeAgentsStylePrefixHash, readActorIdentity, refreshDialoguePrefix } from "../src/services/persona-sync.js";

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
    '[speech_style]\ntone="gentle"\nrhythm="legacy usage quotas"\n[invariants]\nprotect="keep boundaries"\nalways_os_grounded="former-output-rule"',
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
  const cfg = ensureEmaGlobalConfig({ dataRoot: app, appDataDir: app, personasDir: join(app, "personas") });
  cfg.cognition = { personas: { shared: { dialogue: "native", memory: "standard" } } };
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
    expect(existsSync(join(dir, "cold-archive.sqlite"))).toBe(false);
  });

  it("refreshes from the committed archive instead of an older dialogue snapshot", () => {
    const { dir, path, statePath, cfg, state } = setup();
    state.memoryIndex[0].keyFacts = ["updated fact"];
    saveCognitiveState(statePath, state);
    writeFileSync(statePath, "{");
    refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    expect(readFileSync(path, "utf8")).toContain("updated fact");
    expect(readFileSync(statePath, "utf8")).toBe("{");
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
    for (const s of ["keep boundaries", "true fact", "keep-route", "Partner"])
      expect(native).toContain(s);
    expect(native).not.toMatch(/scripted-example|legacy usage quotas|<OS>|ema memory|sceneId|epochId|mcp__ema__/);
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
    const assisted = readFileSync(path, "utf8");
    expect(assisted).toContain("scripted-example");
    expect(assisted).toContain("keep boundaries");
    expect(assisted).not.toMatch(/former-output-rule|<OS>|<Action>|ema memory|sceneId|epochId|(?:chapters|persona)\.toml/);
    expect(assisted).not.toContain("mcp__ema__");
  });
  it("refreshes generated action guidance once without changing authored text, policy or memory", () => {
    const { dir, path, statePath, cfg } = setup();
    const snapshot=readFileSync(statePath), state=join(path,"..");
    const yaml=join(state,"system_config.yaml"), folder=join(state,"skills","ema-world");
    mkdirSync(folder,{recursive:true});
    const skill=join(folder,"SKILL.md");
    writeFileSync(skill,"handwritten skill");
    const previousGuide = [
      `- 需要向外部世界（如 QQ）发消息时，必须亲自通过 \`exec_command\` 调用 \`ema world post\`；你在回合结束时输出的纯文本仅作为内部记录，不会自动发给用户。`,
      `- 主会话保持轻量、不阻塞：定时提醒与自主作息走 Penguin 原生 \`penguin schedule\`，任何耗时重活通过 \`run_subagent\`（\`run_in_background: true\`）或委托其他专职 Agent 异步完成，绝不在主会话里跑 \`sleep\` 或长时间阻塞操作。`,
    ];
    const formerInvariant = "- **always_os_grounded**: 每次回应前先以第一人称进行简短真实的内心思考 (<OS>)，再输出自然回复 (<Action>)。";
    const header="system_prompt: |\r\n  My own greeting\r\n";
    const footer="\r\n  My other rules\r\nmode: read-only\r\n";
    writeFileSync(yaml,header+previousGuide.map(line=>"  "+line).join("\r\n")+footer);
    writeFileSync(path,"# Fish — EMA Companion Agent\n"+formerInvariant+"\n作者的语气");
    const refresh=()=>refreshDialoguePrefix({...cfg,cognition:undefined},"shared","shared",dir,path);
    refresh();
    const next=readFileSync(yaml,"utf8");
    expect(next.startsWith(header) && next.endsWith(footer)).toBe(true);
    expect(next).toContain("mcp__ema__act({here})");
    expect(next).toContain("mcp__ema__post({to, messages})");
    expect(next).toContain("mcp__ema__recall({from, query})");
    expect(next).not.toMatch(/ema world post|penguin ema act|exec_command|penguin schedule|\b(?:via|delivery|focus)\b/);
    expect(readFileSync(path,"utf8")).toBe("# Fish — EMA Companion Agent\n\n作者的语气");
    refresh();
    expect(readFileSync(yaml,"utf8")).toBe(next);
    expect(readFileSync(skill,"utf8")).toBe("handwritten skill");
    expect(readFileSync(statePath)).toEqual(snapshot);
  });
  it("upgrades the last choice contract without rewriting a customized action or role", () => {
    const { dir, path, cfg } = setup();
    const yaml = join(path, "..", "system_config.yaml");
    const previous = [
      "system_prompt: |",
      "  我叫小鱼。",
      "  - 想说给对方听，用 mcp__ema__post({to, messages})。从本轮给出的 to 里选，没给就不发。messages 是正文数组。最后的普通文字只留给自己。",
      "  - 要行动，用 mcp__ema__act({choice})。从眼前的选项中选，现场变化后用新引用，以回执为准。",
      "  - 本轮有记忆来源 from 时，可用 mcp__ema__recall({from, query}) 核对旧事。query 填关键词或一小段原话。摘要不是原话。",
      "mode: read-only",
    ].join("\n");
    const refresh = () => refreshDialoguePrefix({ ...cfg, cognition: undefined }, "shared", "shared", dir, path);
    writeFileSync(yaml, previous);
    refresh();
    const next = readFileSync(yaml, "utf8");
    expect(next).toMatch(/mcp__ema__act\(\{here\}\).*world.*action.*args/);
    expect(next.replace(/^  - .*mcp__ema__act.*$/m, "")).toBe(previous.replace(/^  - .*mcp__ema__act.*$/m, ""));
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(next);
    const custom = previous.replace("要行动", "我想行动");
    writeFileSync(yaml, custom);
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(custom);
  });
  it.each([
    "外部来信需要回复时用 ema world post；主动联系用现场给出的设备。Studio 直接说话。动作只通过真实工具执行，不在台词里写标签。",
    "工坊和 Room 直接说话，动作只用现场工具执行。外部发言只用 mcp__ema__post：to 取本轮末尾给出的值，messages 是正文数组，每项一条气泡，仅在本轮提供设备时选用 via。没有 to 就不发，不拼命令。外部回合的最后文字只留给自己。",
  ])("updates only the shipped World guide, preserving edited lines and unrelated YAML (%#)", previous => {
    const { dir, path, cfg } = setup();
    const yaml = join(path, "..", "system_config.yaml");
    const block = [
      "  - " + previous,
      "  - 可用 penguin ema act 查看现场，以实际回执为准。想留一句自己的感受可用 penguin ema act note 加一句话，不用逐轮记录。",
    ].join("\r\n");
    const refresh = () => refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    const header = "system_prompt: |\r\n  Own rules\r\n";
    const tail = "\r\nnotes: |\r\n" + block + "\r\n";
    writeFileSync(yaml, header + block + tail);
    refresh();
    const next = readFileSync(yaml, "utf8");
    expect(next.startsWith(header) && next.endsWith(tail)).toBe(true);
    const prompt = next.slice(header.length, -tail.length);
    expect(prompt).toContain("mcp__ema__post");
    expect(prompt).toContain("mcp__ema__act");
    expect(prompt).toContain("mcp__ema__recall");
    expect(prompt).not.toMatch(/直接说话|penguin ema act|ema world post/);
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(next);
    const edited = header + block + "（自定义）" + tail;
    writeFileSync(yaml, edited);
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(edited);
  });
  it("moves an installed three-tool contract out of the persona without rewriting authored text", () => {
    const { dir, path, cfg } = setup();
    const yaml = join(path, "..", "system_config.yaml");
    const post = "工坊、Room 和外部对话都一样，想发言才用 mcp__ema__post。to 只取本轮末尾给出的值，没有 to 就不发。messages 传字符串数组。QQ 每项一条气泡，工坊和 Room 私聊合为一段台词。正文分段用真实换行。仅当本轮列出可用设备时才传 via（phone 或 computer）。以回执为准，不重复发送。最后的普通文字只留给自己。";
    const act = "想行动时用 mcp__ema__act，choice 取当前行动的引用，回执更新了现场就改用新引用。该项另列了细项，才可从中选填 focus。以结果为准，不把打算当成经历。";
    const recall = "需要核对旧事时用 mcp__ema__recall，from 取本轮给出的自身经历引用，query 用关键词或记得的一小段原话。没找到就保留不确定，不猜原话或数字。";
    const lines = (values: string[]) => values.join("\r\n");
    const old = lines(["system_prompt: |", "  我的称呼", ...[post, act, recall].map(s => "  - " + s), "max_turns: 5"]);
    const prefix = lines(["# 我的角色", "## 7. 情景记忆索引", ACTOR_MEMORY_MARKER, recall,
      "我的经历", "---", "", "## 8. 对话与行动", post, act, "我的约定"]);
    const refresh = () => refreshDialoguePrefix({ ...cfg, cognition: undefined }, "shared", "shared", dir, path);
    writeFileSync(yaml, old);
    writeFileSync(path, prefix);
    refresh();
    const next = readFileSync(yaml, "utf8"), memory = readFileSync(path, "utf8");
    expect(memory).toBe(lines(["# 我的角色", "## 7. 情景记忆索引", ACTOR_MEMORY_MARKER, "我的经历", "我的约定"]));
    expect(next).toContain("  我的称呼\r\n");
    expect(next).toContain("max_turns: 5");
    const skill = readFileSync(join(path, "..", "skills", "ema-world", "SKILL.md"), "utf8");
    for (const body of [next, skill]) {
      expect(body.match(/mcp__ema__\w+\(\{[^}]+\}\)/g)).toEqual([
        "mcp__ema__post({to, messages})", "mcp__ema__act({here})", "mcp__ema__recall({from, query})",
      ]);
      expect(body).not.toMatch(/\b(?:via|delivery|focus)\b/);
    }
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(next);
    expect(readFileSync(path, "utf8")).toBe(memory);
    const personal = old.replace(act, "我自己写的行动说明");
    const custom = prefix.replace(act, "自定规则").replace(recall, "手写回忆");
    writeFileSync(yaml, personal);
    writeFileSync(path, custom);
    refresh();
    expect(readFileSync(yaml, "utf8")).toBe(personal);
    expect(readFileSync(path, "utf8")).toBe(custom);
  });
  it("does not truncate a handwritten identity at an ordinary numbered heading", () => {
    const { dir } = setup(), path = join(dir, "AGENTS.md");
    writeFileSync(path, "自定义身份\n## 7. 舞台\n保留这句话");
    const before = computeAgentsStylePrefixHash(path);
    expect(readActorIdentity(dir)).toContain("保留这句话");
    writeFileSync(path, "自定义身份\n## 7. 舞台\n换成另一句话");
    expect(computeAgentsStylePrefixHash(path)).not.toBe(before);
  });
  it("does not recognize other YAML fields or quoted setup text as the default role", () => {
    const { dir, path, cfg } = setup();
    const yaml = join(path, "..", "system_config.yaml");
    const stock = "  You are PenguinHarness, an agent that completes the user's requests.";
    const refresh = () => refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    for (const body of [["  Custom role", stock], ["  # Role", stock, "", "  Custom instructions"]]) {
      const own = ["system_prompt: |", ...body, "notes: |", stock].join("\n");
      writeFileSync(yaml, own);
      refresh();
      expect(readFileSync(yaml, "utf8")).toBe(own);
    }
    writeFileSync(yaml, ["system_prompt: >-", "  # Role", stock, "max_turns: 5"].join("\n"));
    refresh();
    const patched = readFileSync(yaml, "utf8");
    expect(patched).toContain("mcp__ema__post");
    expect(patched).toContain("max_turns: 5");
    expect(patched).not.toMatch(/\{\{(?:VAULT|CWD|SCHEDULES|SHELL|PROJECT_DIR|MEMORY)\}\}/);
  });
  it("does not replace an agent's prompt from another persona's snapshot", () => {
    const { dir, path, statePath, cfg, state } = setup();
    const old = readFileSync(path);
    writeFileSync(statePath, JSON.stringify({ ...state, agentId: "another" }));
    expect(() => refreshDialoguePrefix(cfg, "shared", "shared", dir, path)).toThrow(/inconsistent/);
    expect(readFileSync(path)).toEqual(old);
  });
});

it("keeps scoped pursuits and keepsakes in the memo store, not the shared dialogue prefix", () => {
  const { dir, cfg, path } = setup();
  const db = new EmaPersonalMemoStore(join(dir, "personal-memo.sqlite"));
  const put = (title: string, scope: string, tag = "pursuit") =>
    db.addItem({ kind: "memo", title, scope, tags: [tag] });
  try {
    const plan = put("a question", "here");
    put("found", "here", "keepsake");
    put("another room", "elsewhere");
    db.addItem({ kind: "memo", title: "not yet verified", tags: ["pursuit", "keepsake"], scope: "here" });
    refreshDialoguePrefix(cfg, "shared", "shared", dir, path);
    expect(readFileSync(path, "utf8")).not.toMatch(/a question|another room|not yet verified/);
    const open = (tag: string) => db.listItems({ scope: "here", status: "open", tag }).map(m => m.title).sort();
    expect(open("pursuit")).toEqual(["a question", "not yet verified"]);
    expect(open("keepsake")).toEqual(["found", "not yet verified"]);
    db.archiveItem(plan.id, "here");
    expect(open("pursuit")).toEqual(["not yet verified"]);
  } finally { db.dispose(); }
});
