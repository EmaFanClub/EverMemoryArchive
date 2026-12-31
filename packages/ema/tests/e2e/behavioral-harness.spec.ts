import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { postReceipt } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { evaluateBehavioralTurnQuality as quality, evaluateConversationRhythm } from "./quality.js";
import { evaluateToolFirewallDecision, listen, localWorlds, post, song } from "./worlds.js";

const cli = fileURLToPath(new URL("../../dist/cli/bin.js", import.meta.url));
async function world(url: string, method: string, path: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)(process.execPath,
    [cli, "world", method, "--url", url, path, "--raw", ...args], { timeout: 15_000 });
  return JSON.parse(stdout);
}

it("limits every approval to the test hub, including when an old session suggests a live tool", () => {
  const url = "http://127.0.0.1:45123";
  const check = (command: string, toolName = "exec_command") =>
    evaluateToolFirewallDecision({ toolName, command }, { allowedWorldUrl: url }).decision;
  const send = `ema world post --url "${url}" ${post} --channel qqbot:group:TEST_GROUP_001 --message "早呀"`;
  expect(check(send)).toBe("allow");
  expect(check(`ema world post --url ${url} ${listen} '{"bvid":"${song}","trigger":"user_request"}'`)).toBe("allow");
  for (const cmd of [
    send.replace(url, "http://127.0.0.1:7812"), send.replace(`--url "${url}"`, ""),
    send + " && whoami", send + " --url http://127.0.0.1:17480", send + " --file local",
    "ema schedule ls --url " + url,
  ]) expect(check(cmd)).toBe("deny");
  for (const tool of ["write_file", "mcp__ema__post"]) expect(check(send, tool)).toBe("deny");
});

it("delivers through QQ's real adapter and CLI, never through a host channel", async () => {
  const qq = await localWorlds();
  const { routes } = await world(qq.url, "get", "/world/routes");
  const prefixes = routes.map((r: { prefix: string }) => r.prefix);
  expect(prefixes.some((p: string) => p.startsWith("/world/qqbot"))).toBe(true);
  expect(prefixes.some((p: string) => p.startsWith("/world/bilibili"))).toBe(true);
  for (const path of ["/world/schedule", "/world/memory/context", "/world/qqbot/actions/reconfigure"])
    expect((await fetch(qq.url + path, { method: "POST" })).status).toBe(403);
  expect((await qq.say("早呀"))?.world).toBe("qqbot");
  const raw = await world(qq.url, "post", post, "--channel", qq.channelId, "--message", "早呀");
  expect(postReceipt(raw, "qqbot", qq.channelId)).toMatchObject({ status: "sent", id: "ack-1" });
  expect(qq.outbound).toEqual(["早呀"]);
  expect((await qq.say("回头聊", false))?.metadata?.observerFollowUp).toBe(true);
}, 30_000);

it("counts only an audio receipt for this video, before the claim, never a metadata fallback", async () => {
  const qq = await localWorlds();
  await qq.say("帮我听一下");
  const claim = "前奏钢琴声，22秒那下鼓点挺有意思。";
  const send = () => world(qq.url, "post", post, "--channel", qq.channelId, "--message", claim);
  const fallback = await world(qq.url, "post", listen, JSON.stringify({ bvid: song }));
  expect(fallback.result.modality).toBe("metadata_only");
  await send();
  expect(quality(qq.since(0, song)).hasFabricatedAudioDetail).toBe(true);
  const audio = await world(qq.url, "post", listen, JSON.stringify({ bvid: song, trigger: "user_request" }));
  expect(audio.result.observation).toContain("22秒");
  await send();
  expect(qq.outbound).toEqual([claim, claim]);
  expect(quality(qq.since(0, song)).hasFabricatedAudioDetail).toBe(true);
  expect(quality(qq.since(1, song)).hasFabricatedAudioDetail).toBe(false);
  expect(quality(qq.since(1, "other")).hasFabricatedAudioDetail).toBe(true);
}, 45_000);

it("distinguishes ordinary conversation from a music review, lecturing and repeated questions", () => {
  const line = (...outboundBubbles: string[]) => ({ outboundBubbles });
  expect(quality(line("好嘞，进副歌前那下留白换气配合成器琶音，看来深得你心呀。"))).toMatchObject({
    hasMusicCriticJargon: true, hasOutOfCharacterBroOrElderTone: true,
  });
  const q = line("你听到那儿有没有起鸡皮疙瘩呀"), answer = line("一大早就投喂大薯条呀，我也超喜欢主人的~");
  expect(quality(q).hasTrailingQuestion).toBe(true);
  expect(quality(answer).hasTrailingQuestion).toBe(false);
  expect(evaluateConversationRhythm([q, answer, line("开头钢琴安安静静的，听得心情都变好啦")]))
    .toMatchObject({ spokenTurns: 3, maxConsecutiveTrailingQuestions: 1, hasTrailingQuestionHabit: false });
  expect(evaluateConversationRhythm([q, line("你也喜欢这版的节奏嘛？")]).hasTrailingQuestionHabit).toBe(true);
});
