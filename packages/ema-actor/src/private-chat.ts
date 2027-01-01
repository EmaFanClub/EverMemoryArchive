import { visionModel } from "@prism-shadow/ema-penguin/vision-model.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { openTextWorld } from "./text-world.js";
import { canVisit, dialogueSightHint, sightTool, type SightReceipt } from "@prism-shadow/ema-world/scene";
import type { BoundRoom } from "@prism-shadow/ema-world/children.js";
import { receivePrivate } from "./world.js";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { asRecord, assertSafeId, sanitizeSingleLineText } from "@prism-shadow/ema-core/config.js";
import { getPersonasDir, resolveEmaConfig, type EmaGlobalConfig, type EmaPaths } from "@prism-shadow/ema-penguin/project.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { turnReceipt } from "@prism-shadow/ema-transcript/turn-receipts.js";
import { ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { noteTurn } from "@prism-shadow/ema-transcript/trajectory.js";
import { recordSessionBudgetSpend } from "@prism-shadow/ema-penguin/meter.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";
import { chatStore, enqueueCompanionTurn, type PersonaChatSession } from "./chat.js";
import { actorConnection, resolveActorContext, type ActorOptions, type SessionHost } from "./connection.js";

// The original Room's receipt namespace is not shared with other residences.
const roomOrigin = { world:"hd0", partId:"hd0:room" } as const;
type RoomHost = EmaPaths & ActorOptions["runtime"];

export async function sendPersonaChatMessage(
  personaId: string,
  userMessage: string,
  host?: Partial<SessionHost>,
  personasDir = getPersonasDir(),
  options?: ActorOptions & {
    receiptKey?: string;
    viewChannel?: {channel:unknown; turn:string; report:(r:SightReceipt)=>void};
    room?: unknown;
    fromRoom?: boolean;
    onMotion?: (m: object) => void;
  },
) {
  const safeId = assertSafeId(personaId, "persona id");
  if (options?.projectId) assertSafeId(options.projectId, "projectId");
  if (!personaExists(safeId, personasDir)) throw new Error(`Persona '${safeId}' not found.`);
  const actors=options?.runtime?.actors;
  const port=actors?.port(safeId);
  const ref=crypto.randomUUID();
  const key = options?.receiptKey ?? ref;
  // A Room receipt can carry words without sharing a scene. Neither the
  // sender nor the message body can supply a route or grant a tool.
  const fromRoom = options?.fromRoom === true || options?.room != null;
  const input: EmaInput = {
    id: `msg_u_${key}`, timestamp: Date.now(), content: userMessage.trim(),
    ...(fromRoom ? roomOrigin : { world:"webui", partId:"webui:chat" }),
    sender: { id:"player", name:"用户" }, metadata: { targetPersona: safeId },
  };
  const route = { world: input.world, channel: input.partId };
  port?.input(ref,"queued");
  return enqueueCompanionTurn(safeId, async () => {
    const personaPath = path.join(personasDir, safeId);
    const startedIn = fs.statSync(personaPath, { bigint: true, throwIfNoEntry: false });
    if (!startedIn) throw new ActorStoreError("changed");
    const checkDirectory = () => {
      const current = fs.statSync(personaPath, { bigint: true, throwIfNoEntry: false });
      if (!current || current.dev !== startedIn.dev || current.ino !== startedIn.ino)
        throw new ActorStoreError("changed");
    };
    // A reset already in the queue can retire this claim before its turn.
    const claim = options?.receiptKey && chatStore(personaPath);
    function checkClaim() {
      if (claim && claim.receipt(key)?.phase !== "claimed") throw new ActorStoreError("changed");
    }
    checkClaim();
    // The original Room client has a fixed origin. Never reinterpret its
    // scene, camera grant or text-only turn as another residence's input.
    const home = fromRoom ? actors?.residence : undefined;
    if (fromRoom && (home?.id !== input.world || !home.code.chat || !actors?.mounted?.(home.id)))
      throw Error("Room unavailable");
    const handoff = options?.onMotion;
    const room = home?.code.chat?.(options?.room, handoff && (motion => {
      checkDirectory();
      checkClaim();
      handoff(motion);
    }));
    const ctx = await resolveActorContext(safeId, personasDir, options, host);
    const { chat, directory, projectId:project } = ctx;
    const nowMs = Date.now();
    const channel=options?.viewChannel;
    // Only a standalone pairing can present its own camera grant and meter.
    // A paused, offline or revoked managed actor must not borrow them.
    const dataRoot = options?.runtime?.dataRoot;
    const lens=channel&&dataRoot&&actors?.status(safeId).state==="unmanaged"
      ? await room?.lens?.({channel:channel.channel,actorId:safeId,turn:channel.turn,project,directory,vision:id=>visionModel(dataRoot,project,id)}) : undefined;
    const sight=lens && sightTool(lens);
    const usedModel = ctx.transport.kind === "host" ? undefined : {provider: ctx.provider, modelId: ctx.modelId};
    const connection = actorConnection(ctx, {
      nowMs, audience:route, batch:[input], transient:!!lens,
      finish({metrics}) {
        if (usedModel) recordSessionBudgetSpend({
          personaId: safeId, personasDir, instance:ctx.instance ?? "", track:"essential", category:"chat_reply",
          world:input.world, provider:ctx.provider, model:ctx.modelId, metrics,
          summary: `对话回复：${input.content.slice(0, 40)}`, trigger:"user_request",
        });
        checkDirectory();
      },
    });
    // A missing or rejected scene must not fall back to the private text tools.
    const managed = !!connection.grant;
    const isText = managed && !fromRoom && !channel;
    const textTurn = isText ? await openTextWorld(directory, project, input.id, () => actors?.port(safeId)) : undefined;
    if (isText) connection.checkGrant();
    const visible = connection.memory.shared;
    const shared = managed ? ctx.encounter?.local({
      at: nowMs, input, chat, scene:textTurn?.frame.world, visible,
      binding:visible?.length ? ctx.installation()?.binding : undefined,
    }) : undefined;
    const { res, saved, speech } = await receivePrivate(chat, connection, {
      input, key, receiptKey: options?.receiptKey,
      worlds: { ...shared?.worlds, room:room?.world ?? textTurn?.room, sight:sight?.world },
      options: {
        protagonistName: sanitizeSingleLineText(ctx.protagonistName ?? ""),
        noStageBrackets: !!room || ctx.noStageBrackets, roomHint: room?.hint,
        privateWorld: isText ? textTurn?.frame ?? false : undefined,
        sharedHint: shared?.hint,
        sightHint: lens ? dialogueSightHint(lens) : managed && room ? false : undefined,
      },
      worldReceipt: () => textTurn?.receipt,
    });
    if (sight?.receipt) channel?.report(sight.receipt);
    shared?.finish(!!speech.trim());
    noteTurn(directory, { ...route, kind: "chat",
      started: nowMs, ended: Date.now(), received: 1, posted: speech ? 1 : 0, shown: 0, preview: false, failed: false }, res.toolCalls);

    const motion = room?.finish();
    const transcript: PersonaChatSession = saved;
    return {
      reply: transcript.messages.at(-1)!,
      ...(motion ? { motion } : {}),
      chat: transcript,
      ...(usedModel ? { model: usedModel } : {}),
    };
  }, personasDir).finally(()=>port?.input(ref,"done"));
}

export class RoomReceiptError extends Error {
  constructor(readonly reason: "invalid" | "missing") { super(reason); }
}

// A paired Room and HTTP use the same turn. A status probe never sends or emits motion.
export async function roomReceipt(input: unknown, runtime: RoomHost,
  onMotion?: (motion: object) => void, host?: Partial<SessionHost>, globalCfg = resolveEmaConfig(runtime)) {
  const { id, projectId, turnId, op, message, room, channel } = asRecord(input);
  if (typeof id !== "string" || !id || typeof turnId !== "string" ||
      typeof projectId !== "string" || !projectId || (op !== "status" && op !== "send") ||
      (op === "send" && (typeof message !== "string" || !message.trim() || message.length > 480))) throw new RoomReceiptError("invalid");
  const actor = assertSafeId(id, "persona id");
  const project = assertSafeId(projectId, "projectId");
  const { personasDir } = globalCfg;
  if (!personaExists(actor, personasDir)) throw new RoomReceiptError("missing");
  const words = op === "send" ? (message as string).trim() : undefined;
  let eyes: SightReceipt | undefined;
  const { receipt } = await privateTurn(actor, words, host, turnId, {
    projectId: project, room, fromRoom: true, runtime, globalCfg, onMotion,
    ...(channel ? { viewChannel: { channel, turn: turnId, report: (v: SightReceipt) => { eyes = v; } } } : {}),
  });
  return { ...receipt, turnId, version: 1, ...(eyes && receipt?.state === "done" && !receipt.recovered && { eyes }) };
}

// A claim alone cannot supply a reply; only an adjacent pair can.
type ChatResult = Awaited<ReturnType<typeof sendPersonaChatMessage>>;
export async function privateTurn(id: string, words: string | undefined, host: Partial<SessionHost> | undefined,
  turnId: string | undefined, options: Parameters<typeof sendPersonaChatMessage>[4] & { globalCfg: EmaGlobalConfig }) {
  const { personasDir } = options.globalCfg;
  const send = (receiptKey?: string) => sendPersonaChatMessage(id, words!, host, personasDir, { ...options, receiptKey });
  if (turnId === undefined) return { result: await send() };
  // Preserve the Room nonce namespace, even for speech without a scene.
  const source = options.fromRoom ? "hd0" : "webui";
  const scope = (source === "hd0" ? "studio:" : "webui:") + options.projectId;
  const store = chatStore(path.join(personasDir, id));
  let result: ChatResult | undefined;
  const read = ({ pair, chat }: ReturnType<typeof store.turn>) => {
    if (!pair) return;
    const [input, reply] = pair, origin = privateOrigin(input.world, input.channel);
    if (input.role !== "user" || reply.role !== "companion" || reply.speaker !== id ||
        reply.world !== input.world || reply.channel !== input.channel ||
        (origin !== source && !(source === "hd0" && origin === "studio"))) return;
    if (chat) result = { chat, reply };
    return reply.text ?? "";
  };
  const receipt = await turnReceipt(store, scope, turnId, words, read, async key => {
    result = await send(key);
    const { reply, motion } = result;
    return { say: reply.text ?? "", motion, voiceId: reply.text?.trim() ? reply.id : undefined };
  }, source === "webui" ? "chat" : "pair");
  return { receipt, result };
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
      const result = await roomReceipt({
        id, projectId: DEFAULT_PENGUIN_PROJECT_ID, turnId, op: lookup ? "status" : "send",
        ...(!lookup && {message: words, room: scene}),
      }, app, onMotion && (m => { if (actors.port(id) === actor) onMotion(m); }));
      current();
      return result;
    } : undefined,
  };
}
