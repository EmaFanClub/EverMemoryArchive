import { expect, it, vi } from "vitest";
import { renderUseChatStream } from "../studio/chat.js";
import { state } from "../studio/state.js";

const draw = vi.hoisted(() => vi.fn());
vi.mock("../studio/view.js", () => ({ studioView: { renderCompanionThread: draw } }));
vi.mock("../studio/state.js", () => ({
  currentDesk: () => ({ id: "rei", name: "怜", machineId: undefined }),
  state: { showOsByDefault: true, osToggleIds: new Set() },
  editing: () => false, inspecting: () => false,
}));
vi.mock("../studio/sound-stage.js", () => ({ connectStage() {} }));
vi.mock("../studio/budget.js", () => ({}));

it("keeps Studio and Room on my side but renders an external sender without platform identifiers", () => {
  const local = { role: "user", speaker: "player", text: "同一句" };
  const external = {
    ...local, world: "qqbot", channel: "qqbot:group:private-group", id: "private-platform-id",
    senderId: "private-account", senderName: "private-account", os: "hidden",
    byline: { source: "QQ 群聊", name: "访客·c0ffee12" },
  };
  state.chat = { messages: [
    { ...local, id: "studio", world: "webui", channel: "webui:chat" },
    { ...local, id: "room", world: "hd0", channel: "hd0:room" },
    external,
    { ...external, byline: { source: "QQ 私聊", name: "小林" } },
    { id: "reply", role: "companion", speaker: "rei", text: "你好", os: "感想",
      worldReceipt: { stage: "completed", label: "开灯" } },
    { id: "post", role: "companion", speaker: "rei", text: "大家好",
      world: "qqbot", channel: "qqbot:group:private-group", destination: "QQ 群聊" },
  ] };
  vi.stubGlobal("document", { getElementById: () => ({}) });
  try {
    renderUseChatStream();
    expect(draw.mock.calls[0][0]).toEqual([
      { kind: "user", id: "studio", text: "同一句" },
      { kind: "user", id: "room", text: "同一句" },
      { kind: "incoming", author: "访客·c0ffee12", source: "QQ 群聊", text: "同一句" },
      { kind: "incoming", author: "小林", source: "QQ 私聊", text: "同一句" },
      { kind: "companion", id: "reply", text: "你好", hasOs: true, os: "感想", voice: true, receipt: "已完成 · 开灯" },
      { kind: "companion", id: "post", text: "大家好", hasOs: false, voice: true, destination: "QQ 群聊" },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
