import { actorCurrent, type Episode } from "@prism-shadow/ema-cognition/context-perception.js";
import { escapeXml } from "@prism-shadow/ema-cognition/input-xml.js";
import { buildPrivateTurnPrompt, formatWorldLocalTimeContext } from "@prism-shadow/ema-cognition/world-turn.js";
import type { MemoryBudget, OpenTurn, Slice } from "@prism-shadow/ema-memory";
import { actorDialogue, DEFAULT_ACTOR_CONTEXT_BYTES } from "@prism-shadow/ema-memory/cognition/dialogue.js";
import type { ActorSession, ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { WorldState } from "@prism-shadow/ema-world/world-state.js";

/** A single live observation reserves its space before the installed memory
 * selects history. Pausing hides current activity, not verified experience. */
export function prepareActorTurn<Source extends { now: number; binding?: Parameters<typeof actorCurrent>[0] }>(
  source: Source,
  memory: { archive?: object; open(input: NoInfer<Source> & MemoryBudget): OpenTurn },
  { identity = "", ceiling, offline, snapshot }: {
    identity?: string; ceiling?: number; offline?: boolean;
    snapshot?: { body?: unknown; recorded?: MemoryBudget["recorded"] };
  },
) {
  const experience: Episode[] | undefined = source.binding && memory.archive ? [] : undefined;
  const live = source.binding && actorCurrent(source.binding, source.now, snapshot?.body, experience);
  const available = (ceiling ?? DEFAULT_ACTOR_CONTEXT_BYTES) - Buffer.byteLength(identity);
  const block = live && !offline
    ? "<ActorContext>" + JSON.stringify({current:live}).replaceAll("<","\\u003c") + "</ActorContext>" : undefined;
  const size = block ? Buffer.byteLength(block) : 0;
  const current = size <= available ? block : undefined;
  const reserved = current ? size + 1 : 0;
  const turn = memory.open({
    ...source, budget: Math.max(0, available - reserved), elastic: ceiling === undefined,
    experience, recorded: experience && snapshot?.recorded,
  });
  return { identity, current, reserved, memory: turn };
}

/** The SDK may refit the same turn, but may not read a replacement installation. */
export function previewActorTurn(
  { memory, identity, reserved, current }: ReturnType<typeof prepareActorTurn>, valid: () => boolean,
) {
  const { forSession, prepare, refit, ...initial } = memory;
  function preview(slice: Slice & Pick<OpenTurn, "recall">, limit = Infinity) {
    const { context, recentContext, ...facts } = slice === memory ? initial : slice;
    const scene = reserved - 1 <= limit ? current : undefined;
    const complete = (text: string) => [text, scene].filter(Boolean).join("\n");
    return { ...facts, context: complete(context),
      ...(recentContext !== undefined && { recentContext: complete(recentContext) }) };
  }
  return { identity, current, valid, ...preview(initial),
    prepare:prepare && (async ({active, ...request}: Parameters<typeof prepare>[0] & {active?:ActorSession}) => {
      const read = await prepare({...request, bound:request.bound ?? active});
      if (!read) return;
      const {forSession:select, ...callbacks} = read;
      return {...callbacks, project:(active?: ActorSession) => preview(select(active))};
    }),
    refit(limit?: number, active?: ActorSession) {
      if (!valid()) return;
      const slice = refit ? refit(limit === undefined ? undefined : limit - reserved, active) : initial;
      return slice && preview(slice, limit);
    },
  };
}

/** Standalone callers can supply history. Live Studio uses the current session. */
export function buildCompanionChatPrompt<Line extends ActorStoreMessage>(options: {
  charName: string;
  personaId?: string;
  history?: ReadonlyArray<Line>;
  currentBatch: ReadonlyArray<EmaInput>;
  noStageBrackets?: boolean;
  room?: {hint:string};
  privateWorld?: WorldState;
  nowMs?: number;
}): string {
  const { charName, history, currentBatch, noStageBrackets = false, nowMs = Date.now() } = options;
  const first = currentBatch[0];
  const primaryWorld = first?.world || "webui";
  const channel = first?.partId;

  // Legacy standalone prompts carry a display name, not necessarily a persona ID.
  const speaker = options.personaId ?? history?.find(m =>
    m.role === "companion" && m.world === primaryWorld && m.channel === channel)?.speaker;
  const recentHistory = history?.length && channel ? actorDialogue(speaker ?? charName, history,
    {world:primaryWorld, channel}).map(m => {
    const name = m.role === "companion" ? charName : m.senderName || "用户";
    const source = `world="${escapeXml(m.world)}"${m.elsewhere ? ' elsewhere="true"' : ""}`;
    const at = formatWorldLocalTimeContext(Date.parse(m.at)).slice(0, 16);
    return `<Turn role="${m.role}" speaker="${escapeXml(name)}" ${source} at="${at}">${escapeXml(m.text)}</Turn>`;
  }).join("\n") : "";
  return buildPrivateTurnPrompt(currentBatch, nowMs, {
    roomHint:options.room?.hint, privateWorld:options.privateWorld, noStageBrackets,
  }, recentHistory);
}
