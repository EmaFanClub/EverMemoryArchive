import "server-only";

import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { ensureEmaServer } from "@/server/ema-server";

const require = createRequire(import.meta.url);
const Wechat = require("wechat4u") as WechatConstructor;
const qrcode = require("qrcode") as {
  toDataURL(
    value: string,
    options: { margin: number; width: number },
  ): Promise<string>;
};

interface WechatContact {
  UserName?: string;
  RemarkName?: string;
  DisplayName?: string;
  NickName?: string;
}

interface WechatMessage {
  isSendBySelf?: boolean;
  MsgType?: number;
  FromUserName?: string;
  MsgId?: string | number;
  NewMsgId?: string | number;
  Content?: string;
  CreateTime?: number;
  getPeerUserName(): string;
}

interface WechatBot {
  CONF: { MSGTYPE_TEXT: number };
  contacts?: Record<string, WechatContact>;
  ContactList?: WechatContact[];
  user?: WechatContact;
  on(event: string, listener: (...args: unknown[]) => void): void;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendText(
    text: string,
    to: string,
  ): Promise<{ MsgID?: string; LocalID?: string }>;
}

interface WechatConstructor {
  new (): WechatBot;
}

type BridgeStatus =
  | "stopped"
  | "starting"
  | "waiting_scan"
  | "scanned"
  | "logged_in"
  | "error";

interface BridgeState {
  status: BridgeStatus;
  actorId: string | null;
  qrCodeUrl: string | null;
  qrCodeDataUrl: string | null;
  userName: string | null;
  nickName: string | null;
  error: string | null;
  updatedAt: number;
}

interface WechatBridgeStore {
  state: BridgeState;
  bot: WechatBot | null;
  bridgeToken: string;
  callbackBaseUrl: string;
  ownerPeerUid: string | null;
}

type WechatBridgeGlobal = typeof globalThis & {
  __emaWechatBridgeStore?: WechatBridgeStore;
};

const store = ((globalThis as WechatBridgeGlobal).__emaWechatBridgeStore ??= {
  state: {
    status: "stopped",
    actorId: null,
    qrCodeUrl: null,
    qrCodeDataUrl: null,
    userName: null,
    nickName: null,
    error: null,
    updatedAt: Date.now(),
  },
  bot: null,
  bridgeToken: "",
  callbackBaseUrl: "http://127.0.0.1:3000",
  ownerPeerUid: null,
});

store.ownerPeerUid ??= null;

const state = store.state;

function update(patch: Partial<BridgeState>) {
  Object.assign(state, patch, { updatedAt: Date.now() });
}

function publicState() {
  return { ...state, tokenConfigured: Boolean(store.bridgeToken) };
}

function textOf(value: unknown) {
  return value instanceof Error ? value.message : String(value);
}

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/u, "") || "http://127.0.0.1:3000";
}

function bridgeBaseUrl(baseUrl: string) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1beta1/wechat/bridge`;
}

function contactName(uid: string) {
  const contact =
    store.bot?.contacts?.[uid] ??
    store.bot?.ContactList?.find?.((item) => item?.UserName === uid);
  return (
    contact?.RemarkName || contact?.DisplayName || contact?.NickName || uid
  );
}

export async function getWechatBridgeState() {
  return publicState();
}

export function isWechatBridgeTokenValid(token: string | null): boolean {
  return Boolean(store.bridgeToken) && token === store.bridgeToken;
}

export async function startWechatBridge(input: {
  actorId: string;
  token?: string;
  callbackBaseUrl?: string;
}) {
  store.bridgeToken = input.token?.trim() || randomUUID();
  store.callbackBaseUrl = normalizeBaseUrl(
    input.callbackBaseUrl ?? "http://127.0.0.1:3000",
  );
  await configureActorWechatChannel(
    input.actorId,
    store.bridgeToken,
    store.callbackBaseUrl,
  );

  if (store.bot) {
    update({ actorId: input.actorId, error: null });
    return publicState();
  }
  update({
    status: "starting",
    actorId: input.actorId,
    qrCodeUrl: null,
    qrCodeDataUrl: null,
    userName: null,
    nickName: null,
    error: null,
  });

  store.bot = new Wechat();
  store.bot.on("uuid", async (...args: unknown[]) => {
    const uuid = String(args[0] ?? "");
    const url = `https://login.weixin.qq.com/l/${uuid}`;
    try {
      const dataUrl = await qrcode.toDataURL(url, { margin: 1, width: 256 });
      update({
        status: "waiting_scan",
        qrCodeUrl: url,
        qrCodeDataUrl: dataUrl,
        error: null,
      });
    } catch (error) {
      update({
        status: "waiting_scan",
        qrCodeUrl: url,
        qrCodeDataUrl: null,
        error: textOf(error),
      });
    }
  });
  store.bot.on("user-avatar", () => update({ status: "scanned" }));
  store.bot.on("login", () => {
    update({
      status: "logged_in",
      userName: store.bot?.user?.UserName ?? null,
      nickName: store.bot?.user?.NickName ?? null,
      error: null,
    });
  });
  store.bot.on("logout", () => {
    store.bot = null;
    update({ status: "stopped", qrCodeUrl: null, qrCodeDataUrl: null });
  });
  store.bot.on("error", (error: unknown) =>
    update({ status: "error", error: textOf(error) }),
  );
  store.bot.on("message", (msg: unknown) => {
    void handleWechatMessage(msg);
  });

  void store.bot.start().catch((error: unknown) => {
    store.bot = null;
    update({ status: "error", error: textOf(error) });
  });

  return publicState();
}

export async function stopWechatBridge() {
  if (store.bot) {
    const stopping = store.bot;
    store.bot = null;
    try {
      await stopping.stop();
    } catch {
      // best effort
    }
  }
  update({ status: "stopped", qrCodeUrl: null, qrCodeDataUrl: null });
  return publicState();
}

export async function sendWechatBridgeText(input: {
  to: string;
  text: string;
  type?: string;
}) {
  if (!store.bot || state.status !== "logged_in") {
    throw new Error("微信桥接尚未登录。");
  }
  if (!input.to.trim() || !input.text.trim()) {
    throw new Error("发送目标和文本不能为空。");
  }
  const requestedTo = input.to.trim();
  const to =
    requestedTo === "owner" && store.ownerPeerUid
      ? store.ownerPeerUid
      : requestedTo;
  console.info("[wechat-bridge] send text", {
    to,
    requestedTo,
    type: input.type,
  });
  const result = (await store.bot.sendText(input.text, to)) as {
    MsgID?: string;
    LocalID?: string;
  };
  const messageId = String(
    result?.MsgID ?? result?.LocalID ?? `wechat4u-${Date.now()}`,
  );
  console.info("[wechat-bridge] send accepted", { to, messageId });
  return { messageId };
}

async function handleWechatMessage(value: unknown) {
  const msg = value as WechatMessage;
  if (!store.bot || state.status !== "logged_in" || !state.actorId) {
    return;
  }
  if (msg.isSendBySelf || msg.MsgType !== store.bot.CONF.MSGTYPE_TEXT) {
    return;
  }
  const peerUid = msg.getPeerUserName();
  const type =
    typeof peerUid === "string" && peerUid.startsWith("@@") ? "group" : "chat";
  if (type === "chat") {
    store.ownerPeerUid = peerUid;
  }
  const uid = type === "chat" ? "owner" : peerUid;
  const name = type === "chat" ? "微信大号" : contactName(peerUid);
  const speakerUid = msg.FromUserName || peerUid;
  const speakerName = contactName(speakerUid);
  try {
    await ensureWechatBridgeConversation(state.actorId, { type, uid, name });
    if (type === "chat") {
      await bindWechatPeerAsOwner(state.actorId, peerUid);
    }
  } catch (error) {
    console.warn("[wechat-bridge] prepare conversation failed", error);
    update({ error: `微信会话准备失败：${textOf(error)}` });
  }
  console.info("[wechat-bridge] inbound text", {
    actorId: state.actorId,
    type,
    uid,
    speakerUid,
  });
  const payload = {
    actorId: state.actorId,
    type,
    uid,
    speakerUid,
    speakerName,
    messageId: msg.MsgId || msg.NewMsgId || `${Date.now()}`,
    text: msg.Content,
    token: store.bridgeToken || undefined,
    time:
      typeof msg.CreateTime === "number" ? msg.CreateTime * 1000 : Date.now(),
  };
  const response = await fetch(
    `${store.callbackBaseUrl}/api/v1beta1/wechat/callback`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const result = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    conversationId?: number;
    msgId?: number;
  };
  if (!response.ok || result.ok === false) {
    update({ error: `微信消息回调失败：HTTP ${response.status}` });
    return;
  }
}

async function configureActorWechatChannel(
  actorId: string,
  token: string,
  baseUrl: string,
) {
  const server = await ensureEmaServer();
  const coreActorId = Number.parseInt(actorId, 10);
  if (!Number.isFinite(coreActorId)) {
    throw new Error("Invalid actorId.");
  }
  await server.controller.channel.saveWechatConnectionConfig(coreActorId, {
    baseUrl: bridgeBaseUrl(baseUrl),
    token,
  });
  await server.controller.channel.setWechatEnabled(coreActorId, true);
}

async function bindWechatPeerAsOwner(actorId: string, uid: string) {
  const server = await ensureEmaServer();
  const coreActorId = Number.parseInt(actorId, 10);
  if (!Number.isFinite(coreActorId) || !uid.trim()) return;
  const status = await server.controller.setup.getStatus();
  const ownerId = status.owner?.id ?? 1;
  await server.dbService.externalIdentityBindingDB.upsertExternalIdentityBinding(
    {
      userId: ownerId,
      channel: "wechat",
      uid: uid.trim(),
      updatedAt: Date.now(),
    },
  );
}

export async function ensureWechatBridgeConversation(
  actorId: string,
  input: { type: "chat" | "group"; uid: string; name: string },
) {
  const server = await ensureEmaServer();
  const coreActorId = Number.parseInt(actorId, 10);
  if (!Number.isFinite(coreActorId)) return;
  const uid = input.uid.trim();
  if (!uid) return;
  const session = `wechat-${input.type}-${uid}`;
  if (await server.dbService.getConversationBySession(coreActorId, session)) {
    return;
  }
  try {
    await server.dbService.createConversation(
      coreActorId,
      session,
      input.name.trim() || uid,
      "由本机微信桥接登录后自动添加",
      false,
    );
  } catch (error) {
    if (await server.dbService.getConversationBySession(coreActorId, session)) {
      return;
    }
    throw error;
  }
}
