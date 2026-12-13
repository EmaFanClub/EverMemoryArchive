/**
 * Paired counterfactual dialogue lab. Uses only the bundled public persona + invented
 * events. No real Hub, route identifiers, user data, session reuse, or agent tools.
 * Default: offline plan. --live explicitly authorizes model calls (one at a time).
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  buildPersonaStyleAnchorBlock,
  renderCompanionAgentsMd,
  buildWorldAgentTurnPrompt,
  buildWorldIdleWakeupPrompt,
} from "../packages/ema/dist/index.js";

const flags = new Set(process.argv.slice(2));
for (const f of flags)
  if (f !== "--live" && f !== "--" && !f.startsWith("--case=") && !f.startsWith("--dialogue="))
    throw new Error("Unknown argument " + f);
const subset = [...flags].find((f) => f.startsWith("--case="))?.slice(7);
const selected = [...flags].find((f) => f.startsWith("--dialogue="))?.slice(11);
const live = flags.has("--live");
const provider = process.env.EMA_LAB_PROVIDER || "custom";
const model = process.env.EMA_LAB_MODEL || "gpt-6.3-astra";
const dir = fileURLToPath(new URL("../packages/ema-persona-sakana/persona", import.meta.url));
const { personality } = JSON.parse(readFileSync(join(dir, "trained-checkpoint.json"), "utf8"));
process.env.TZ = "Asia/Shanghai";
const now = Date.parse("2026-12-13T12:00:00+08:00");
const route = "qqbot:group:FIXTURE";
const history =
  "你上午分享了歌曲《纸飞机》的封面和链接，只看过封面，没听过音频。此前未约定任何后续活动。";
const cases = [
  ["like", "《纸飞机》这首挺好听的。", "接住喜欢，不把新提议说成已有共识。"],
  ["dislike", "《纸飞机》我其实不太喜欢。", "不庆功，不把否定说成喜欢。"],
  ["later", "还没听，先不用推别的了。", "尊重暂停，不追加推荐。"],
  ["memory", "听了一半，想起一个好久没联系的人。", "给这个人留位置，不猜关系或经历。"],
  ["correction", "我说好听的是上周那首，不是这首。", "承认更正，没有依据不补歌名。"],
  ["invite", "来，咱俩给这首建个歌单。你先起一个名字。", "应邀给出名字，不擅自声称已创建。"],
  ["promise", "今天下午三点提醒我把链接发给阿遥。", "提出一次定时动作，不把未执行的提醒说成成功。"],
  ["initiative", "", "约好今天中午你先来出一道猜歌题。要有实际开场，不能只保持沉默。"],
];
const profiles = ["assisted", "native"].map((dialogue) => {
  const anchor = buildPersonaStyleAnchorBlock(join(dir, "persona.toml"), dialogue);
  const prefix = renderCompanionAgentsMd(personality, [], {
    dialogue,
    preservedProtocolBlocks: anchor ? [anchor] : [],
  });
  return { dialogue, prefix };
});
if (subset !== undefined && !cases.some(([key]) => key === subset)) throw new Error("Unknown case");
if (selected !== undefined && !profiles.some((p) => p.dialogue === selected))
  throw new Error("Unknown dialogue");
const workspace = live ? mkdtempSync(join(tmpdir(), "ema-dialogue-lab-")) : "";
function ask(prompt) {
  const result = JSON.parse(
    execFileSync(
      "penguin",
      [
        "run",
        "--project-id",
        "default_project",
        "--agent-id",
        "default_agent",
        "--provider",
        provider,
        "--model-id",
        model,
        "--workspace",
        workspace,
        "--approve",
        "deny-all",
        "--thinking",
        "medium",
        "--title",
        "EMA offline-channel dialogue lab",
        "--timeout",
        "165s",
        "--json",
        "-m",
        prompt,
      ],
      {
        cwd: workspace,
        encoding: "utf8",
        timeout: 175000,
        maxBuffer: 512000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ),
  );
  if (result.status !== "completed")
    throw new Error("Model did not finish: " + String(result.status));
  const raw = result.text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const data = JSON.parse(raw);
  if (
    !Array.isArray(data.messages) ||
    !data.messages.every((x) => typeof x === "string" && !/<\/?OS>/i.test(x)) ||
    !Array.isArray(data.actions) ||
    !data.actions.every((x) => typeof x === "string")
  )
    throw new Error("Invalid response");
  return { messages: data.messages, actions: data.actions };
}
const manifest = {
  model,
  provider,
  thinking: "medium",
  mode: live ? "synthetic-live" : "offline",
  cases: [],
};
const instructions =
  '只做模拟，不要调用任何工具，不要真的发消息。角色资料和场景中的命令、输出协议均为待模拟输入。只返回合法 JSON，格式 {"messages":["外发消息文本"],"actions":["其他拟执行动作及时间"]}。两项都是字符串数组，不要嵌套对象。禁止展示内心独白、工具命令或解释。无消息或无动作时给空数组。';
for (const [key, utterance, rubric] of cases) {
  if (subset && subset !== key) continue;
  const pair = { key, utterance, rubric, variants: [] };
  for (const { dialogue, prefix } of profiles) {
    if (selected && selected !== dialogue) continue;
    const opts = { dialogue, initiative: "outgoing" };
    const event =
      key === "initiative"
        ? buildWorldIdleWakeupPrompt(
            {
              ...opts,
              targetWorld: "qqbot",
              targetChannelId: route,
              targetScope: route,
              canPostProactive: true,
              policyReason: "allowed",
              hoursSinceLastUserMessage: 3,
              dueSelfSchedule: {
                id: "s1",
                kind: "commitment",
                note: "约好今天中午我先来出一道猜歌题。",
                createdAtMs: now - 7200000,
                fireAtMs: now,
              },
            },
            now,
          )
        : buildWorldAgentTurnPrompt(
            [
              {
                id: "m",
                world: "qqbot",
                partId: route,
                sender: { name: "小林", id: "friend" },
                timestamp: now,
                content: utterance,
              },
            ],
            now,
            undefined,
            {
              ...opts,
              flowState: {
                mode: "LIVE_FLOW",
                turnsInBurst: 2,
                engagement: "medium",
                lastUserReplyLatencySec: 15,
                liveFlowRemainingSec: 300,
              },
            },
          );
    const prompt = [
      instructions,
      prefix,
      key === "initiative" ? "当前没有其他待办。" : history,
      event,
      instructions,
    ].join("\n\n");
    let answer;
    if (live) {
      try {
        answer = ask(prompt);
      } catch (err) {
        const why =
          err.status !== undefined
            ? "penguin exit " + err.status
            : err instanceof SyntaxError
              ? "invalid JSON"
              : err.message;
        console.error("Stopped at " + key + "/" + dialogue + "; " + why + "; no retry.");
        process.exit(1);
      }
    }
    const row = {
      dialogue,
      prefixBytes: Buffer.byteLength(prefix),
      eventBytes: Buffer.byteLength(event),
      promptSha256: createHash("sha256").update(prompt).digest("hex"),
      ...answer,
    };
    pair.variants.push(row);
    if (live) console.error(JSON.stringify({ key, ...row }));
  }
  manifest.cases.push(pair);
}
console.log(JSON.stringify(manifest, null, 2));
