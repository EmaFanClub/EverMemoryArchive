import { createHash } from "node:crypto";

export function routePin(actor: string, appId: string, channel: string, group: string) {
  return createHash("sha256").update(JSON.stringify([actor, String(appId), channel, String(group)])).digest("hex");
}

// Read the original records: cleaning a malformed list or trimming a binding
// must never turn multiple destinations into one authorized conversation.
export function fields(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function pinnedGroup(actor: string, binding: unknown, world: unknown, channel: unknown,
  allowDrift: unknown, raw: unknown) {
  const qq = fields(raw), groups = qq?.observer_groups, links = fields(qq?.observer_group_map);
  if (!actor || binding !== actor || world !== "qqbot" || allowDrift !== false ||
      !qq?.app_id || qq.default_persona !== actor || typeof channel !== "string" ||
      !channel.startsWith("qqbot:group:") || !Array.isArray(groups) || groups.length !== 1 ||
      !groups[0] || !links || Object.keys(links).length !== 1 ||
      String(links[channel] ?? links[channel.slice("qqbot:group:".length)]) !== String(groups[0])) return;
  return { channel, appId: String(qq.app_id), group: String(groups[0]) };
}

function preference(actor: string, config: unknown) {
  const activities = fields(fields(config)?.activities);
  return fields(fields(activities?.personas)?.[actor]);
}

// A proactive grant pins a group, not an individual observer. Unlike reading
// a device, it does not require a member mapping.
export function configured(actor: string, config: unknown) {
  const target = preference(actor, config), world = fields(fields(config)?.world);
  const route = pinnedGroup(actor, fields(world?.bindings)?.qqbot, target?.world,
    target?.channel_id, target?.allow_route_drift, world?.qqbot);
  if (!route || !/^qqbot:group:[\w-]{5,160}$/.test(route.channel)) return;
  const { channel, appId, group } = route;
  return { world: "qqbot", channel, pin: routePin(actor, appId, channel, group) };
}

// An outgoing preference can never select a destination or grant delivery.
export function audienceFor(actor: string, config: unknown, grant: unknown) {
  const target = configured(actor, config), bound = fields(grant);
  if (!target || bound?.actor !== actor || target.pin !== bound.pin) return;
  return { world: target.world, channel: target.channel, outgoing: preference(actor, config)?.initiative === "outgoing" };
}
