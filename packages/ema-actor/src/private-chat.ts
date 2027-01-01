import { visionModel } from "@prism-shadow/ema-penguin/vision-model.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { openTextWorld } from "./text-world.js";
import { canVisit, dialogueSightHint, sightTool, type SightReceipt } from "@prism-shadow/ema-world/scene";
import type { BoundRoom } from "@prism-shadow/ema-world/children.js";
import { receivePrivate } from "./world.js";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { assertSafeId, sanitizeSingleLineText } from "@prism-shadow/ema-core/config.js";
import { getPersonasDir, resolveEmaConfig, type EmaGlobalConfig, type EmaPaths } from "@prism-shadow/ema-penguin/project.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { turnReceipt } from "@prism-shadow/ema-transcript/turn-receipts.js";
import { ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { noteTurn } from "@prism-shadow/ema-transcript/trajectory.js";
import { recordSessionBudgetSpend } from "@prism-shadow/ema-penguin/meter.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";
import { chatStore, enqueueCompanionTurn, type PersonaChatMessage, type PersonaChatSession } from "./chat.js";
import { resolveActorContext, type ActorOptions, type SessionHost } from "./connection.js";

const roomOrigin = { world:"hd0", partId:"hd0:room" } as const;
type RoomHost = EmaPaths & ActorOptions["runtime"];
interface ChatOptions extends ActorOptions {
  room?: unknown;
  fromRoom?: boolean;
  onMotion?: (motion: object) => void;
  viewChannel?: { channel: unknown; turn: string; report(r: SightReceipt): void };
}
interface ChatResult {
  chat: PersonaChatSession;
  reply: PersonaChatMessage;
  motion?: object;
  model?: { provider: string; modelId: string };
}

// A Room turn without a scene is still a Room turn, never a grant to text tools.
function isRoom({ fromRoom, room }: ChatOptions) {
  return fromRoom === true || room != null;
}

/** A numbered send claims its place before queueing. A lookup can only read the saved pair. */
export async function privateTurn(id: string, words: string | undefined, host: Partial<SessionHost> | undefined,
  turnId: string | undefined, options: ChatOptions & { globalCfg: EmaGlobalConfig }) {
  const { personasDir } = options.globalCfg;
  const send = (receiptKey?: string) => {
    if (words === undefined) throw Error("Missing message");
    return sendPersonaChatMessage(id, words, host, personasDir, { ...options, receiptKey });
  };
  if (turnId === undefined) return { result: await send() };

  const room = isRoom(options);
  const scope = (room ? "studio:" : "webui:") + options.projectId;
  const store = chatStore(path.join(personasDir, id));
  let result: ChatResult | undefined;
  const receipt = await turnReceipt(store, scope, turnId, words, ({ pair, chat }) => {
    if (!pair) return;
    const [input, reply] = pair, origin = privateOrigin(input.world, input.channel);
    if (input.role !== "user" || reply.role !== "companion" || reply.speaker !== id || typeof reply.text !== "string" ||
        reply.world !== input.world || reply.channel !== input.channel ||
        (room ? origin !== roomOrigin.world && origin !== "studio" : origin !== "webui")) return;
    if (chat) result = { chat, reply };
    return reply.text;
  }, async key => {
    result = await send(key);
    const { reply, motion } = result;
    return { say: reply.text, motion, voiceId: reply.text.trim() ? reply.id : undefined };
  }, room ? "pair" : "chat");
  return { receipt, result };
}

export async function sendPersonaChatMessage(
  personaId: string, userMessage: string, host?: Partial<SessionHost>, personasDir = getPersonasDir(),
  options: ChatOptions & { receiptKey?: string } = {},
): Promise<ChatResult> {
  const safeId = assertSafeId(personaId, "persona id");
  if (options.projectId) assertSafeId(options.projectId, "projectId");
  if (!personaExists(safeId, personasDir)) throw new Error(`Persona '${safeId}' not found.`);
  const { receiptKey, viewChannel: channel, onMotion } = options;
  const { actors, dataRoot } = options.runtime ?? {};
  const port = actors?.port(safeId);
  const ref = crypto.randomUUID(), key = receiptKey ?? ref;
  const fromRoom = isRoom(options);
  const input: EmaInput = {
    id: `msg_u_${key}`, timestamp: Date.now(), content: userMessage.trim(),
    ...(fromRoom ? roomOrigin : { world:"webui", partId:"webui:chat" }),
    sender: { id:"player", name:"用户" }, metadata: { targetPersona: safeId },
  };
  const route = { world: input.world, channel: input.partId };
  port?.input(ref, "queued");
  return enqueueCompanionTurn(safeId, async () => {
    const personaPath = path.join(personasDir, safeId);
    const stat = () => fs.statSync(personaPath, { bigint: true, throwIfNoEntry: false });
    const startedIn = stat();
    if (!startedIn) throw new ActorStoreError("changed");
    const checkDirectory = () => {
      const current = stat();
      if (!current || current.dev !== startedIn.dev || current.ino !== startedIn.ino)
        throw new ActorStoreError("changed");
    };
    // A reset already in the queue can retire this claim before its turn.
    const claim = receiptKey && chatStore(personaPath);
    function checkClaim() {
      if (claim && claim.receipt(key)?.phase !== "claimed") throw new ActorStoreError("changed");
    }
    checkClaim();
    const home = fromRoom ? actors?.residence : undefined;
    if (fromRoom && (home?.id !== input.world || !home.code.chat || !actors?.mounted?.(home.id)))
      throw Error("Room unavailable");
    const room = home?.code.chat?.(options.room, onMotion && (motion => {
      checkDirectory();
      checkClaim();
      onMotion(motion);
    }));
    const actor = await resolveActorContext(safeId, personasDir, options, host);
    const { directory, projectId: project, model } = actor;
    const nowMs = Date.now();
    // Only a standalone pairing can present its own camera grant and meter.
    const lens = channel && dataRoot && actors?.status(safeId).state === "unmanaged"
      ? await room?.lens?.({ channel: channel.channel, actorId: safeId, turn: channel.turn, project, directory,
          vision: id => visionModel(dataRoot, project, id) }) : undefined;
    const sight = lens && sightTool(lens);
    const turn = actor.turn({
      nowMs, audience:route, batch:[input], transient:!!lens,
      finish({metrics}) {
        if (model) recordSessionBudgetSpend({
          personaId: safeId, personasDir, instance:actor.instance ?? "", track:"essential", category:"chat_reply",
          world:input.world, provider:model.provider, model:model.modelId, metrics,
          summary: `对话回复：${input.content.slice(0, 40)}`, trigger:"user_request",
        });
        checkDirectory();
      },
    });
    const managed = !!turn.grant;
    const isText = managed && !fromRoom && !channel;
    const textTurn = isText ? await openTextWorld(directory, project, input.id, () => actors?.port(safeId)) : undefined;
    if (isText) turn.checkGrant();
    const visible = turn.memory.shared;
    const shared = managed ? actor.encounter?.local({
      at: nowMs, input, chat: turn.start, scene:textTurn?.frame.world, visible,
      binding:visible?.length ? actor.installation()?.binding : undefined,
    }) : undefined;
    const { res, saved, reply } = await receivePrivate(turn, {
      input, key, receiptKey, textTurn,
      worlds: { ...shared?.worlds, room:room?.world ?? textTurn?.room, sight:sight?.world },
      options: {
        protagonistName: sanitizeSingleLineText(actor.protagonistName ?? ""),
        noStageBrackets: !!room || actor.noStageBrackets, roomHint: room?.hint,
        privateWorld: isText ? textTurn?.frame ?? false : undefined,
        sharedHint: shared?.hint,
        sightHint: lens ? dialogueSightHint(lens) : managed && room ? false : undefined,
      },
    });
    if (sight?.receipt) channel?.report(sight.receipt);
    shared?.finish(!!reply.text.trim());
    noteTurn(directory, { ...route, kind: "chat",
      started: nowMs, ended: Date.now(), received: 1, posted: reply.text ? 1 : 0, shown: 0, preview: false, failed: false }, res.toolCalls);
    const motion = room?.finish();
    return { chat: saved, reply, ...(motion && { motion }), ...(model && { model }) };
  }, personasDir).finally(() => port?.input(ref, "done"));
}

export class RoomReceiptError extends Error {
  constructor(readonly reason: "invalid" | "missing") { super(reason); }
}

// No submission means lookup. Neither a scene nor a camera can replay a completed turn.
export async function roomReceipt(id: string, turnId: string, projectId: unknown, runtime: RoomHost,
  send?: { message: unknown; room?: unknown; channel?: unknown; onMotion?: ChatOptions["onMotion"] },
  host?: Partial<SessionHost>, globalCfg = resolveEmaConfig(runtime)) {
  const { message, room, channel, onMotion } = send ?? {};
  if (!id || typeof turnId !== "string" || typeof projectId !== "string" || !projectId ||
      (send && (typeof message !== "string" || !message.trim() || message.length > 480))) throw new RoomReceiptError("invalid");
  const actor = assertSafeId(id, "persona id");
  const project = assertSafeId(projectId, "projectId");
  if (!personaExists(actor, globalCfg.personasDir)) throw new RoomReceiptError("missing");
  const words = typeof message === "string" ? message.trim() : undefined;
  let eyes: SightReceipt | undefined;
  const { receipt } = await privateTurn(actor, words, host, turnId, {
    projectId: project, room, fromRoom: true, runtime, globalCfg, onMotion,
    viewChannel: channel ? { channel, turn: turnId, report: v => { eyes = v; } } : undefined,
  });
  return { ...receipt, turnId, version: 1, ...(eyes && receipt?.state === "done" && !receipt.recovered && { eyes }) };
}

export function pairedRoom(id: string, app: RoomHost): BoundRoom | undefined {
  const actors = app.actors;
  const actor = actors?.port(id);
  if (!actors || !canVisit(actor)) return;
  const current = () => {
    if (actors.port(id) !== actor) throw Error("Room actor offline");
    return actor;
  };
  const home = actors.residence;
  return {
    open: peer => current().open(peer),
    watch: deliver => current().watch(deliver),
    chat: home?.id === roomOrigin.world && home.code.chat ? async (words, scene, turnId, lookup, onMotion) => {
      current();
      const result = await roomReceipt(id, turnId, DEFAULT_PENGUIN_PROJECT_ID, app, lookup ? undefined : {
        message: words, room: scene, onMotion: onMotion && (m => { if (actors.port(id) === actor) onMotion(m); }),
      });
      current();
      return result;
    } : undefined,
  };
}
