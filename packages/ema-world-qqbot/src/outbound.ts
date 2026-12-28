/**
 * @penguinharness/ema-world-qqbot - Outbound Send & Recall Execution
 */

import {
  MINIMAX_VALID_EMOTIONS,
  sanitizeTextForMiniMaxTts,
  type EmaAttachment,
  type ResponseAction,
  type EmaTtsEmotion,
  type EmaTtsSynthesizer,
  type SqliteWorldStore,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  assertValidQQPathSegment,
  validateQQBotAttachmentUpload,
  type QQBotRestClient,
  type QQBotSendResult,
  type ValidatedQQBotAttachment,
} from "./rest.js";
import {
  parseQQBotChannelId,
  type LiveFlowChannelState,
  type ProactiveGroupPermissionState,
  type QQBotWorldConfig,
} from "./world-helpers.js";

/** A reply gate refused the post before it could reach QQ. */
export class QQPostBlocked extends Error {}

export interface QQBotOutboundDeps {
  /** The host owns embodiment; a live reply window is not proof of readiness. */
  readonly canRespond?:(channel:string)=>boolean|Promise<boolean>;
  readonly prepareResponse?:(channel:string,passive:boolean,via?:"phone"|"computer")=>Promise<ResponseAction>;
  readonly getConfig: () => QQBotWorldConfig;
  readonly getRest: () => QQBotRestClient | null;
  readonly store: SqliteWorldStore;
  readonly now: () => number;
  readonly resolveTtsSynthesizer: () => EmaTtsSynthesizer | null;
  readonly proactiveGroupPermissions: Map<string, ProactiveGroupPermissionState>;
  readonly liveFlowByChannel: Map<string, LiveFlowChannelState>;
  readonly onReplyRecorded: () => void;
  readonly onError?: (err: Error) => void;
}

export async function recallQQBotMessage(
  deps: QQBotOutboundDeps,
  channelId: string,
  messageId: string,
): Promise<void> {
  const rest = deps.getRest();
  if (!rest) {
    throw new Error("[EMA QQBot] Cannot recall message: appId/appSecret is not configured.");
  }
  const parsed = parseQQBotChannelId(channelId);
  if (!parsed) {
    throw new Error(
      `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`,
    );
  }
  const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");
  const safeMsgId = assertValidQQPathSegment(messageId, "messageId");

  const existing = deps.store.getChannelMessageById(channelId, safeMsgId);
  const expectedBotSender = `bot:${deps.getConfig().appId || "qqbot"}`;
  if (
    !existing ||
    existing.metadata?.direction !== "outbound" ||
    existing.sender.id !== expectedBotSender
  ) {
    throw new Error(
      "[EMA QQBot] Refusing recall: messageId is not an outbound message sent by this bot in the target channel.",
    );
  }
  if (existing.metadata?.recalled === true) {
    throw new Error("[EMA QQBot] Message has already been recalled.");
  }

  if (parsed.scope === "group") {
    await rest.recallGroupMessage(safeOpenId, safeMsgId);
  } else {
    await rest.recallC2CMessage(safeOpenId, safeMsgId);
  }
  deps.store.markMessageRecalled(channelId, safeMsgId, deps.now());
}

/**
 * Sends a message to a `qqbot:c2c:<openid>` or `qqbot:group:<group_openid>` channel.
 *
 * Strict ordering (sol-reviewed):
 * 1. Pure local validation (channel, attachment Base64/URL XOR & <= 5 MiB, TTS config & fail-closed
 *    private-block sanitization, audio-no-text, audio passive-only gate).
 * 2. Atomic SQLite reservation (`consumeReplyWindow` or `reserveDailyQuota`) BEFORE paying for TTS
 *    or uploading media — prevents concurrent races on the last passive slot from double-calling TTS.
 * 3. TTS synthesis (if `voiceText`) -> QQ REST upload & send -> verify positive platform `result.id`.
 * 4. Persist strictly projected outbound record (no Base64, no unverified client paths/hashes) in an
 *    isolated try/catch so a logging failure never masks a platform-sent message.
 */
export async function replyToQQBotChannel(
  deps: QQBotOutboundDeps,
  channelId: string,
  content: string,
  options: {
    attachment?: EmaAttachment | null;
    voiceText?: string;
    voiceEmotion?: EmaTtsEmotion;
    proactive?: boolean;
    via?: "phone" | "computer";
    replyToMsgId?: string;
  } = {},
): Promise<{
  mode: "passive" | "proactive";
  result: QQBotSendResult;
  logPersisted: boolean;
  voice?: { durationMs: number; bytes: number; sanitizedText: string; provider: string };
}> {
  const rest = deps.getRest();
  if (!rest) {
    throw new Error("[EMA QQBot] Cannot send message: appId/appSecret is not configured.");
  }
  const parsed = parseQQBotChannelId(channelId);
  if (!parsed) {
    throw new Error(
      `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`,
    );
  }
  const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");

  const trimmedContent = content.trim();
  const trimmedVoiceText = typeof options.voiceText === "string" ? options.voiceText.trim() : "";
  if (!trimmedContent && !options.attachment && !trimmedVoiceText) {
    throw new Error("[EMA QQBot] Message content, attachment, or voiceText is required.");
  }
  if (trimmedVoiceText && options.attachment) {
    throw new Error("[EMA QQBot] Cannot combine voiceText and attachment in the same send.");
  }

  let validatedAttachment: ValidatedQQBotAttachment | null = null;
  if (options.attachment) {
    validatedAttachment = validateQQBotAttachmentUpload(options.attachment);
  }

  const isAudioSend = Boolean(trimmedVoiceText) || validatedAttachment?.kind === "audio";
  if (isAudioSend && trimmedContent.length > 0) {
    throw new Error(
      "[EMA QQBot] QQ audio/voice bubbles do not carry simultaneous text content; send text separately.",
    );
  }

  let tts: EmaTtsSynthesizer | null = null;
  if (trimmedVoiceText) {
    tts = deps.resolveTtsSynthesizer();
    if (!tts || !tts.isConfigured) {
      throw new Error(
        "[EMA QQBot] Voice message requested, but no TTS synthesizer is configured in [senses.tts].",
      );
    }
    if (options.voiceEmotion && !MINIMAX_VALID_EMOTIONS.has(options.voiceEmotion)) {
      throw new Error("[EMA QQBot] Invalid voiceEmotion.");
    }
    const pub = tts.getPublicStatus();
    const previewSanitized = sanitizeTextForMiniMaxTts(trimmedVoiceText, {
      allowOfficialTags: pub.allowOfficialTags,
      maxChars: pub.maxChars,
    });
    if (!previewSanitized) {
      throw new Error("[EMA QQBot] voiceText is empty after sanitization.");
    }
  }

  const cfg = deps.getConfig();
  const available=async ()=>{
    try{return !deps.canRespond || await deps.canRespond(channelId)===true;}
    catch{return false;}
  };
  if(!await available())throw new QQPostBlocked("[EMA] Response blocked by actor availability.");
  const reserveNow = deps.now();
  const replyWindow = deps.store.consumeReplyWindow(channelId, reserveNow, options.replyToMsgId);
  let reservedProactiveQuota: { scope: string; day: string } | null = null;
  if (!replyWindow) {
    if (isAudioSend) {
      throw new Error(
        `[EMA QQBot] Audio/voice messages require an active 60-minute passive reply window for '${channelId}'; proactive audio push is disabled until scope contract is verified.`,
      );
    }
    if (options.proactive !== true) {
      throw new QQPostBlocked(
        `[EMA QQBot] No active 60-minute passive reply window for '${channelId}'. Pass proactive=true to send an active message.`,
      );
    }
    // Only an explicit operator policy limits proactive *messages*. The actor's
    // turn count and the platform's own response are different signals.
    const limit = cfg.proactiveDailyLimit;
    if (limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid proactiveDailyLimit");
      const today = new Date(reserveNow).toISOString().slice(0, 10);
      const scope = `qqbot:${cfg.appId || "default"}`;
      if (!deps.store.reserveDailyQuota(scope, today, limit)) {
        throw new QQPostBlocked(
          `[EMA QQBot] Proactive daily quota (${limit}) reached for ${today}. Refusing outbound active send.`,
        );
      }
      reservedProactiveQuota = { scope, day: today };
    }
  }

  const refundPreSendReservation = () => {
    try {
      if (replyWindow) {
        deps.store.refundReplyWindow(replyWindow.channelId, replyWindow.msgId, replyWindow.msgSeq);
      } else if (reservedProactiveQuota) {
        deps.store.refundDailyQuota(reservedProactiveQuota.scope, reservedProactiveQuota.day);
      }
    } catch {
      // Best-effort refund on local pre-send failure
    }
  };

  let outboundAttachment: EmaAttachment | null = options.attachment ?? null;
  let voiceMeta:
    | { durationMs: number; bytes: number; sanitizedText: string; provider: string }
    | undefined;

  if (trimmedVoiceText && tts) {
    try {
      const synthesized = await tts.synthesize({
        text: trimmedVoiceText,
        emotion: options.voiceEmotion,
        outputFormat: "silk",
      });
      outboundAttachment = {
        kind: "audio",
        mimeType: synthesized.mimeType,
        fileName: synthesized.fileName,
        size: synthesized.bytes.byteLength,
        fileDataBase64: Buffer.from(synthesized.bytes).toString("base64"),
      };
      validatedAttachment = validateQQBotAttachmentUpload(outboundAttachment);
      voiceMeta = {
        durationMs: synthesized.durationMs,
        bytes: synthesized.bytes.byteLength,
        sanitizedText: synthesized.sanitizedText,
        provider: synthesized.provider,
      };
    } catch (err) {
      refundPreSendReservation();
      throw err;
    }
  }

  // State can change while preparing an attachment or synthesizing speech.
  // Release a reservation only while we know no network send was attempted.
  let action: ResponseAction | undefined;
  try {
    if(deps.prepareResponse) action=await deps.prepareResponse(channelId,!!replyWindow && options.proactive!==true,options.via);
    if(!await available() || (deps.prepareResponse && !await action?.valid()))
      throw new Error("[EMA] Response blocked by actor availability.");
  }catch(err){
    action?.cancel?.();
    refundPreSendReservation();
    throw new QQPostBlocked(err instanceof Error ? err.message : String(err), { cause: err });
  }
  const wireContent = isAudioSend ? "" : trimmedContent;
  let result: QQBotSendResult;
  try {
    result =
      parsed.scope === "group"
        ? await rest.sendGroupMessage(safeOpenId, wireContent, replyWindow, outboundAttachment)
        : await rest.sendC2CMessage(safeOpenId, wireContent, replyWindow, outboundAttachment);
  } catch (err) {
    action?.cancel?.();
    const errMsg = err instanceof Error ? err.message : String(err);
    if (
      parsed.scope === "group" &&
      !replyWindow &&
      (errMsg.includes("40034105") || errMsg.includes("机器人主动在群聊内发言"))
    ) {
      const prev = deps.proactiveGroupPermissions.get(channelId);
      deps.proactiveGroupPermissions.set(channelId, {
        channelId,
        status: "denied",
        code: "40034105",
        detectedAt: deps.now(),
        guidance:
          "请在手机 QQ 群成员列表中点开机器人资料卡 -> 右上角设置 -> 开启「机器人主动在群聊内发言」开关",
        passiveHintSent: prev?.passiveHintSent ?? false,
      });
    }
    throw err;
  }

  if (parsed.scope === "group" && !replyWindow) {
    deps.proactiveGroupPermissions.set(channelId, {
      channelId,
      status: "allowed",
      code: "OK",
      detectedAt: deps.now(),
      guidance: "群主动发言权限正常",
      passiveHintSent: false,
    });
  }

  if (!result.id || !result.id.trim()) {
    action?.cancel?.();
    throw new Error("[EMA QQBot] Platform send did not return a positive message id.");
  }

  const persistedAttachment: EmaAttachment | undefined = validatedAttachment
    ? {
        kind: validatedAttachment.kind,
        ...(validatedAttachment.source === "url" && validatedAttachment.url
          ? { url: validatedAttachment.url }
          : {}),
        ...(validatedAttachment.mimeType ? { mimeType: validatedAttachment.mimeType } : {}),
        ...(validatedAttachment.fileName ? { fileName: validatedAttachment.fileName } : {}),
        ...(validatedAttachment.verifiedByteLength !== undefined
          ? { size: validatedAttachment.verifiedByteLength }
          : {}),
      }
    : undefined;

  const sendNow = deps.now();
  let logPersisted = true;
  try {
    deps.store.appendMessage(channelId, {
      id: result.id,
      world: "qqbot",
      partId: channelId,
      sender: { id: `bot:${cfg.appId || "qqbot"}`, name: "EMA Bot" },
      content: voiceMeta ? `[语音] ${voiceMeta.sanitizedText}` : wireContent,
      timestamp: sendNow,
      replyTo: replyWindow?.msgId,
      attachments: persistedAttachment ? [persistedAttachment] : undefined,
      metadata: {
        direction: "outbound",
        mode: replyWindow ? "passive" : "proactive",
        msgSeq: replyWindow?.msgSeq,
        ...(voiceMeta
          ? {
              voiceDurationMs: voiceMeta.durationMs,
              voiceProvider: voiceMeta.provider,
            }
          : {}),
      },
    });
  } catch (err) {
    logPersisted = false;
    deps.onError?.(
      err instanceof Error
        ? err
        : new Error("[EMA QQBot] Failed to persist outbound message log after platform ACK."),
    );
  }

  // Publish posted only after the same World read used by the screen can see the ACK.
  // Never retry a real post just because its body receipt could not be saved.
  try{await action?.posted();}catch{/* no inferred success in the life record */}
  deps.onReplyRecorded();
  if (channelId.startsWith("qqbot:group:")) {
    const flow = deps.liveFlowByChannel.get(channelId);
    const sentText = (voiceMeta ? voiceMeta.sanitizedText : wireContent).trim();
    if (flow) {
      flow.lastBotReplyMs = sendNow;
      flow.lastBotReplyText = sentText;
    } else {
      deps.liveFlowByChannel.set(channelId, {
        channelId,
        groupOpenId: channelId.slice("qqbot:group:".length),
        lastAtMs: sendNow,
        lastBotReplyMs: sendNow,
        lastOfficialText: "",
        lastBotReplyText: sentText,
        targetPersona: cfg.defaultPersona,
        closingCueSeen: false,
      });
    }
  }
  return {
    mode: replyWindow ? "passive" : "proactive",
    result,
    logPersisted,
    ...(voiceMeta ? { voice: voiceMeta } : {}),
  };
}
