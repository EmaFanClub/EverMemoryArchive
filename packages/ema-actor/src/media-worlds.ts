import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { shelfWorld } from "@prism-shadow/ema-world/reading/index.js";
import type { Worlds } from "@prism-shadow/ema-action";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import type { Actors } from "./host.js";

type View = { batch?: readonly EmaInput[]; discover?: boolean; audience?: ActorAudience };
type Turn = { instance?: string; signal?: AbortSignal; online: boolean; facts?: string[] };

// Installed code cannot nominate itself to read somebody else's links.
const sources = { bilibili: /^https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\// };

export function mediaWorlds(persona: string, actors: Pick<Actors, "requestWorld" | "mounted" | "local">,
  view: View, { instance, signal, online, facts }: Turn): Worlds {
  const worlds: Worlds = {};
  const { requestWorld } = actors;
  if (!requestWorld || signal?.aborted) return worlds;
  const post = (body: object) => ({
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  });

  if (view.batch?.length) for (const [id, allowed] of Object.entries(sources)) {
    const media = actors.mounted?.(id) && actors.local?.(id)?.media;
    if (!media) continue;
    const urls = view.batch.flatMap(input => input.content.match(/https?:\/\/[^\s<>"'，。！？、；（）【】《》「」]+/g) ?? [])
      .map(raw => raw.replace(/[.,;!)\]}]+$/, "")).filter(url => allowed.test(url));
    if (!urls.length) continue;
    const world = media(Object.freeze(urls), async (action, url) => {
      if (!urls.includes(url) || !SAFE_SEGMENT_RE.test(action) ||
          !actors.mounted?.(id) || actors.local?.(id)?.media !== media) return;
      return requestWorld("/world/" + id + "/actions/" + action, post({ url, forActor: persona }));
    });
    if (world) worlds[id] = world;
  }
  if (view.discover && instance && (online || view.audience)) {
    const binding = { persona, instance, online, world: view.audience?.world, channel: view.audience?.channel };
    worlds.shelf = shelfWorld(command =>
      requestWorld("/world/personal/discoveries", post({ ...binding, ...command }), "actor"), online, facts, signal);
  }
  return worlds;
}
