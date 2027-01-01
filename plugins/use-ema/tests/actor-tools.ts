import type { ActorMcp, ActorTool } from "@prism-shadow/ema-actor/mcp.js";
import { actorBinding } from "@prism-shadow/EverMemoryArchive/actors/actor-binding";

export const managedAt = (root: string, offline = false) => (directory: string, project: string) =>
  ({ binding: actorBinding(directory, project, "studio:chat", root), offline });

// Only the host's view of the live root call is synthetic.
export function actorCall(mcp: ActorMcp, session: string, tool: ActorTool,
  input: Parameters<ActorMcp["call"]>[1]) {
  const call = { name: "mcp__ema__" + tool, toolCallId: crypto.randomUUID(), arguments: JSON.stringify(input) };
  return mcp.call(tool, input, id => id === session ? [call] : []);
}

export function actorTools(mcp: ActorMcp, session: string, prompt: string) {
  const grants = prompt.slice(prompt.lastIndexOf("\nfrom: ") + 1);
  const from = grants.match(/^from: ([\w-]+)$/m)?.[1];
  const targets = [...grants.matchAll(/^(.+)\nto: ([\w-]+)$/gm)];
  const to = targets.length === 1 ? targets[0][2] : undefined;
  const here = grants.match(/^here: (\S+)/m)?.[1];
  return {
    to, from, here,
    target(label: RegExp) {
      const matches = targets.filter(([, text]) => label.test(text));
      if (matches.length !== 1) throw Error("Expected one destination for " + label);
      return matches[0][2];
    },
    post(messages: string[], target = to) {
      if (!target) throw Error("Task has no unique post destination");
      return actorCall(mcp, session, "post", { to: target, messages });
    },
    act(world?: string, action?: string, args?: Record<string, unknown>) {
      if (!here) throw Error("Task has no World reference");
      return actorCall(mcp, session, "act", {
        here, ...(world !== undefined && { world }), ...(action !== undefined && { action }), ...(args && { args }),
      });
    },
    recall(query: string, source = from) {
      if (!source) throw Error("Task has no memory reference");
      return actorCall(mcp, session, "recall", { from: source, query });
    },
  };
}
