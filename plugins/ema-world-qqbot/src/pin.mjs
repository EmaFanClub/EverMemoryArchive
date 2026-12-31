import { createHash } from "node:crypto";

export function routePin(actor,appId,channel,group) {
 return createHash("sha256").update(JSON.stringify([actor,String(appId),channel,String(group)])).digest("hex");
}

// Check the original table. Cleaning up a malformed list or trimming a binding
// must never turn multiple destinations into one authorized conversation.
export function pinnedGroup(actor, binding, world, channel, allowDrift, qq) {
  const groups = qq?.observer_groups, links = qq?.observer_group_map;
  if (!actor || binding !== actor || world !== "qqbot" || allowDrift !== false ||
      !qq?.app_id || qq.default_persona !== actor || typeof channel !== "string" ||
      !channel.startsWith("qqbot:group:") || !Array.isArray(groups) || groups.length !== 1 ||
      !groups[0] || !links || typeof links !== "object" || Array.isArray(links) ||
      Object.keys(links).length !== 1 ||
      String(links[channel] ?? links[channel.slice("qqbot:group:".length)]) !== String(groups[0])) return;
  return { channel, appId: String(qq.app_id), group: String(groups[0]) };
}

// A proactive grant pins a group, not an individual observer. Unlike reading
// a device, it does not require a member mapping.
export function configured(actor, config) {
  const preference = config?.activities?.personas?.[actor];
  const route = pinnedGroup(actor, config?.world?.bindings?.qqbot, preference?.world,
    preference?.channel_id, preference?.allow_route_drift, config?.world?.qqbot);
  if (!route || !/^qqbot:group:[\w-]{5,160}$/.test(route.channel)) return;
  const { channel, appId, group } = route;
  return { world: "qqbot", channel, pin: routePin(actor, appId, channel, group) };
}

// An outgoing preference can never select a destination or grant delivery.
export function audienceFor(actor, config, grant) {
  const target = configured(actor, config);
  if (target && grant?.actor === actor && target.pin === grant.pin)
    return { world: target.world, channel: target.channel,
      outgoing: config.activities.personas[actor].initiative === "outgoing" };
}
