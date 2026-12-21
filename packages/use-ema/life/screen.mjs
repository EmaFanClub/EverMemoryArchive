// Host-only adapter: no new QQ connection, subscription, transcript or credential.
import { readFileSync, lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parse } from "smol-toml";
import { readQQScreen } from "../src/services/qq-screen.ts";

const prefix = "/api/plugins/@penguinharness/use-ema";
const digest = input => createHash("sha256").update(input).digest("hex");
function read(file) {
  const st = lstatSync(file);
  if (!st.isFile() || st.size > 1048576) throw Error("invalid binding");
  return readFileSync(file, "utf8");
}
function binding(id) {
  const local = file => read(new URL(file, import.meta.url));
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || local("./installed-resident").trim() !== id) throw Error();
  const identity = JSON.parse(local("./identities.json"))[id];
  if (!identity || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/.test(identity.root) || !identity.root.endsWith("/"+id)) throw Error();
  const base = join(homedir(), ".penguin/data/projects/default_project/agents/system_agent/app/data/ema");
  const table = read(join(base, "config.toml"));
  const raw = parse(table);
  const q = raw.world.qqbot, pin = raw.activities.personas[id], channel = pin.channel_id;
  const grant = JSON.parse(local("./outside-grant.json"));
  const hash = digest(JSON.stringify([id, String(q.app_id), channel, String(q.observer_groups[0])]));
  if (grant.actor !== id || grant.pin !== hash || !/^qqbot:group:[\w-]{5,160}$/.test(channel)) throw Error();
  // readQQScreen checks both identity namespaces, unique group, actor-space
  // grants and the live device lease. Never accept a client-supplied route.
  return {
    stamp: digest(JSON.stringify([table, identity.root, hash])),
    cfg: {
      personasDir: dirname(join(base, identity.root)),
      activities: {personas: {[id]: {world:pin.world, channelId:channel, allowRouteDrift:pin.allow_route_drift}}},
      world: {bindings:raw.world.bindings, qqbot: {
        appId:q.app_id, defaultPersona:q.default_persona, observerGroups:q.observer_groups,
        observerGroupMap:q.observer_group_map, observerUserMap:q.observer_user_map,
        observerBotUserId:q.observer_bot_user_id
      }}
    }
  };
}

export async function screen(client, input) {
  const denied = {ok:false};
  try {
    const {id} = input;
    const {cfg, stamp} = binding(id);
    const page = await readQQScreen(cfg, input, async uri => {
      const live = await client.request("GET", prefix+"/world/qqbot/status");
      if (live?.configured !== true || live.gatewayState !== "ready" || live.defaultPersona !== id ||
          String(live.appId) !== String(cfg.world.qqbot.appId) || binding(id).stamp !== stamp) throw Error();
      // The route check can span a device change or a revocation.
      let result;
      await readQQScreen(cfg, input, async fresh => {
        if (fresh !== uri) throw Error();
        result = await client.request("GET", prefix+uri);
        return result;
      });
      return result;
    });
    return page.ok && binding(id).stamp === stamp ? page : denied;
  } catch { return denied; }
}
