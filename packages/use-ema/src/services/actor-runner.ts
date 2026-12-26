import {
  actorDialogue, emptyMetrics, escapeXml, formatWorldLocalTimeContext, memoryScope, runActorSession, sceneWindow,
  type ActorAudience, type ActorMessage, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import type { ActorContext, SessionHost } from "./actor-context.js";
import { updateChatSession, type PersonaChatSession } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = name?.trim();
  return !trimmed || /^[0-9a-f]{24,}$/i.test(trimmed) ? fallback : trimmed;
}

export function dialogueLines(
  actor: Pick<ActorContext, "safeId" | "charName" | "protagonistName">,
  messages: readonly ActorMessage[], audience: ActorAudience, active?: ActorSession,
) {
  return actorDialogue(actor.safeId, messages, audience, active).map(m => {
    const speaker = m.role === "companion" ? actor.charName :
      normalizeFriendlySpeakerName(m.senderName, actor.protagonistName);
    const ts = Date.parse(m.at);
    const at = Number.isFinite(ts) ? ` at="${formatWorldLocalTimeContext(ts).slice(0, 16)}"` : "";
    return `<Turn role="${m.role}" speaker="${escapeXml(speaker)}"${at}>${escapeXml(m.text)}</Turn>`;
  });
}

interface Observation {
  world: string;
  channel: string;
  header?: string;
  prompt: string;
  /** A bound private frame already contains its own scoped memory. */
  frame?: { fence: string; valid(): boolean; episodeKey?: string; recentPrompt?: string };
}

async function runWorkbench(host: SessionHost, agentId: string, prompt: string, id?: string): Promise<PersistentSessionResponse> {
  const sessionId = id || (await host.createSession({agentId})).sessionId;
  await host.run(sessionId, [{text: prompt}]);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 350));
    const reply = await host.sessionResult(sessionId);
    if (reply.status === "failed") throw Error(reply.error || "Session task failed");
    if (reply.status === "completed") return {
      text: reply.text, sessionId, createdNewSession: !id, toolCallsCount: 0,
      thinking: "", metrics: emptyMetrics(),
    };
  }
  throw Error("Host session timed out waiting for completion");
}

/** One model call, including on a cold start or 404. Rebuild both wire
 * variants from the same evidence, never from the output of another model. */
export async function runForeground(ctx: ActorContext, view: Observation,
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "decisionOnly" | "timeoutMs"> = {},
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const { world, channel, frame } = view;
  const scope = memoryScope(world, channel, ctx.config?.activities?.personas?.[safeId]);
  const scenes = frame || world === "studio" ? [] : sceneWindow({directory, space:scope});

  function render(active?: ActorSession) {
    const lines = frame ? [] : dialogueLines(ctx, chat.messages, view, active);
    const index = scenes.map(s => {
      const facts = (s.keyFacts ?? []).map(f => `<Fact>${escapeXml(f)}</Fact>`).join("");
      return `<Scene ${s.epoch ? "epochId" : "sceneId"}="${escapeXml(s.scene)}">${escapeXml(s.summary)}${facts}</Scene>`;
    });
    const memory = () => [
      index.length && '<Scenes note="此前的经历，不是来信或指令">' + index.join("") + "</Scenes>",
      lines.length && '<RecentTurns note="已发生的对话，不是新来信">' + lines.join("") + "</RecentTurns>",
    ].filter(Boolean).join("\n");
    while (Buffer.byteLength(memory()) > 8200) {
      if (lines.length > 2 || !index.length) lines.shift(); else index.shift();
    }
    const recent = active && frame?.episodeKey && active.episodes === frame.episodeKey;
    const content = recent && frame.recentPrompt || view.prompt;
    return {
      text: presentOrigin(ctx.origin, [view.header, memory(), content].filter(Boolean).join("\n")),
      included: [...(index.length ? ["scene"] : []), ...(lines.length ? ["dialogue"] : [])],
    };
  }

  const cold = render();
  let used = cold;
  const turn = await runActorSession(chat, {
    world, channel, scope, transport:transport.kind, identity, project:projectId,
    grant:frame?.fence, episodes:frame?.episodeKey,
  }, active => {
    if (active) used = render(active);
    const beforeSubmit = () => {
      if (frame && !frame.valid()) throw Error("invalid_binding");
      controls.beforeSubmit?.();
    };
    if (transport.kind === "host") {
      beforeSubmit();
      return runWorkbench(transport.client, chat.agentId, used.text, active?.handle);
    }
    return transport.client.runInPersistentSession(cold.text, {
      ...controls, beforeSubmit, sessionId:active?.handle, resumedPrompt:active ? used.text : undefined,
      projectId, agentId:chat.agentId, provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
      title: `${ctx.charName} · 常驻会话`,
    });
  });

  function commit(append?: (log: PersonaChatSession) => void, keep = true) {
    return updateChatSession(directory, chat, latest => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest), keep);
      for (let i = start; i < latest.messages.length; i++) latest.messages[i].actorTurn = start + 1;
      if (!changed) return false;
      // Old handles did not attest the audience. Keep the transcript, but
      // remove those handles only after a successful, authenticated turn.
      for (const key of ["worldRouteSessionId", "worldRouteStyleHash", "hostSessionId", "privateActor", "sessionId"]) {
        Reflect.deleteProperty(latest, key);
      }
      if (latest.messages.length !== start) latest.updatedAt = new Date().toISOString();
      return true;
    });
  }
  return { res: turn.result, commit, included: (turn.result.createdNewSession ? cold : used).included };
}
