// Neither actor nor browser supplies an address, handle, project or HTTP target.
// Only an operator-pinned route of the existing active plugin is eligible.
import { postReceipt } from "@prism-shadow/ema-action";
import type { ActorChannel, ContactOwner, ContactTarget } from "@prism-shadow/ema-penguin/observation.js";
import { audienceFor, configured, fields } from "./pin.ts";

// Same wire boundary at selection, reservation and post. This is not a
// vocabulary of acceptable conversation. Private source checks are separate.
export function outsideText(text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  const s = text.normalize("NFKC"), compact = s.replace(/[\p{P}\p{Z}]/gu, "");
  return !/[\p{C}\p{Zl}\p{Zp}@#<>{}\[\]/\\:=]/u.test(s) &&
    !/(?:https?|www|ftp|[\p{L}\d-]\.[a-z]{2,})/iu.test(s) &&
    !/\p{N}{3}/u.test(compact) &&
    !/(?:密码|验证码|密钥|账[号户]|帐号|身份证|手机号|群号|微信号?|QQ号|邮箱|订单号?)(?:是|为|[a-z\d])/iu.test(compact) &&
    !/(?:地址|坐标|经度|纬度|定位|私(?:聊|信)原文)(?:是|为|在|\d)|(?:街|路|巷|小区)\d+(?:号|栋|单元)/u.test(compact);
}

/** The channel owner can waive presence and quiet hours, not the other
 * checks. Never manufacture a departure or change the observed company. */
export const contactHour = (hour: number, anytime: unknown) => Number.isInteger(hour) && hour >= 0 && hour < 24 &&
  (anytime === true || hour >= 9 && hour < 22);

export function routeFor(actor: string, config: unknown, status: unknown) {
  const target = configured(actor, config), world = fields(fields(config)?.world);
  const qq = fields(world?.qqbot);
  const live = fields(status), permissions = live?.proactiveGroupPermissions;
  if (!target || live?.configured !== true || live.gatewayState !== "ready" || live.defaultPersona !== actor ||
      String(live.appId) !== String(qq?.app_id) || !Array.isArray(permissions) ||
      permissions.some(row => {
        const permission = fields(row);
        return !permission || permission.channelId === target.channel && permission.status !== "allowed";
      })) return;
  return target;
}

export async function postOnce(target: { channel: string; pin: string } | undefined,
  grant: { pin: string; anytime?: unknown } | undefined, text: string, stamp: number, now: number,
  post: (body: { channelId: string; content: string; proactive: true }) => Promise<unknown>) {
  const hour = (Math.floor(now / 3600) + 8) % 24;
  if (!target?.pin || !target.channel || grant?.pin !== target.pin || !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(stamp) || now - stamp < 0 || now - stamp >= 30 ||
      !contactHour(hour, grant.anytime) || !outsideText(text)) return { status: "cancelled" } as const;
  let reply;
  try { reply = await post({ channelId: target.channel, content: text, proactive: true }); }
  catch { /* No reply: the World may still have delivered it. */ }
  return postReceipt(reply, "qqbot", target.channel, { explicit: true });
}

type Status = ReturnType<typeof postReceipt>["status"];
type Medium = {
  at: number;
  readonly pending: boolean;
  advance(live: (time: number) => boolean, inspect: () => Promise<boolean>): Promise<number | undefined>;
  proof(): Promise<(now: number) => boolean>;
  submitting(): void;
  finish(result: Status, at: number): void;
  release(result: Status, at: number): Promise<unknown>;
};
type Owner = ContactOwner & {
  contactMedia?: {
    presence(now: number): string | undefined;
    offers(label: string): readonly { via: string; label: string }[];
    open(via: string, revision: number | undefined, at: number): Promise<Medium | undefined>;
  };
};

// No presence provider is different from an unknown or busy visitor.
// Local time and the rolling limit apply to the channel in either case.
export function canContact(now: number, company: string | undefined, lastAttempt: number, anytime: unknown) {
  if (!Number.isSafeInteger(now) || now < 1 || company === "occupied") return false;
  return contactHour((Math.floor(now / 3600) + 8) % 24, anytime)
    && (company === undefined || anytime === true || company === "away") && (lastAttempt === 0 ||
      Number.isSafeInteger(lastAttempt) && lastAttempt > 0 && now - lastAttempt >= 86400);
}

function available(owner: Owner, at: number) {
  const now = Math.floor(at), ch = owner.channel;
  if (owner.closed || !ch) return false;
  const company = owner.contactMedia ? owner.contactMedia.presence(now) ?? "unknown" : undefined;
  return canContact(now, company, owner.lineAttempt, "anytime" in ch && ch.anytime);
}

export function contactOptions(owner: Owner, now: number) {
  if (owner.delivery || !available(owner, now) || !owner.channel?.audience()) return [];
  const label = "在 QQ 群里说话";
  return owner.contactMedia ? owner.contactMedia.offers(label) : [{ via: "qqbot", label }];
}

// Both operations use public World routes. The actor cannot provide a path or recipient.
export function privateChannel(actor: string, readGrant: () => unknown, config: () => unknown,
  request: (path: string, init: RequestInit) => Promise<unknown>,
  prepareDelivery?: (target: Pick<ContactTarget, "world" | "channel">) =>
    (confirmed: boolean, at: number, receipt: string, text: string) => void,
) {
  function read() {
    try {
      const g = fields(readGrant());
      if (g?.actor !== actor || typeof g.pin !== "string" || !/^[a-f0-9]{64}$/.test(g.pin)) return;
      return { actor, pin: g.pin, anytime: g.anytime };
    } catch { return; }
  }
  const grant = read();
  if (!actor || !grant) return null;
  const ready = () => {
    const g = read();
    return g?.pin === grant.pin && g.anytime === grant.anytime;
  };
  const inspect = async () => {
    if (!ready()) return;
    const live = await request("/world/qqbot/status", { method: "GET" });
    const target = routeFor(actor, config(), live);
    if (!ready() || target?.pin !== grant.pin) return;
    return target;
  };
  const audience = () => {
    if (!ready()) return;
    try { return audienceFor(actor, config(), grant); } catch { return; }
  };
  const send = async (owner: Owner, text: string, started: number, medium: Medium | undefined,
    live: (time: number, verify?: () => unknown) => boolean): Promise<Status> => {
    const target = await inspect().catch(() => null);
    if (!target || !live(owner.clock())) return "cancelled";
    let finish;
    try { finish = await prepareDelivery?.({ world: target.world, channel: target.channel }); }
    catch { return "cancelled"; }
    // Recheck the grant and mounted medium after gateway and archive waits.
    // No await between the final check and submission.
    const verify = medium && await medium.proof();
    const at = owner.clock(), now = Math.floor(at);
    if (!live(at, audience) || (medium && !verify?.(now))) return "cancelled";
    const previous = owner.lineAttempt;
    medium?.submitting();
    owner.lineAttempt = now;
    owner.persist();
    const receipt = await postOnce(target, grant, text, started, now, body =>
      request("/world/qqbot/actions/message.post", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      }));
    if (receipt.status === "cancelled") owner.lineAttempt = previous;
    if (receipt.status === "sent") {
      // A local archive failure cannot undo a platform acknowledgement.
      try { await finish?.(true, Math.trunc(owner.clock() * 1000), receipt.id, text); } catch {}
    }
    return receipt.status;
  };

  // The sole alarm belongs to the actor. No draft or pending send enters a retry queue.
  async function start(owner: Owner, via: string, text: string, revision: number | undefined, at: number) {
    const started = Math.floor(at), provider = owner.contactMedia;
    if (owner.channel !== channel || !outsideText(text) || !contactOptions(owner, at).some(t => t.via === via)) return;
    const medium = provider && await provider.open(via, revision, at);
    if (provider && !medium) return;
    const ticket = { interrupted: owner.turn?.interrupted, at: medium?.at ?? started + 1, advance };
    async function advance() {
      const now = owner.clock();
      if (now < ticket.at) return;
      const live = (time: number, verify: () => unknown = ready) =>
        !ticket.interrupted && owner.channel === channel && owner.contactMedia === provider &&
        available(owner, time) && !!verify() && Math.floor(time) > started && Math.floor(time) - started < 30;
      let result: Status = "cancelled";
      if (medium?.pending) {
        const next = await medium.advance(live, channel.open);
        if (next) { ticket.at = next; return; }
      } else if (live(now)) result = await send(owner, text, started, medium, live);
      const done = owner.clock();
      owner.delivery = null;
      if (medium) medium.finish(result, done);
      else owner.record({ source: "qqbot", action: "post", status: result, at: Math.floor(done) });
      owner.persist();
      await medium?.release(result, done);
    }
    owner.delivery = ticket;
    return true;
  }
  function offers(owner: Owner, now: number) {
    return contactOptions(owner, now).map(({ via, label }) => ({
      via, label: label + "（限一条）：",
      prepare(messages: readonly string[], privateText: (text: string) => boolean) {
        if (!Array.isArray(messages) || messages.length !== 1) return;
        const [text] = messages;
        if (!outsideText(text) || privateText(text)) return;
        return (revision: number | undefined, at: number) => start(owner, via, text, revision, at);
      },
    }));
  }
  const channel = { ready, audience, accepts: outsideText, offers, anytime: grant.anytime === true,
    start, open: async () => !!await inspect() };
  return channel satisfies ActorChannel;
}
