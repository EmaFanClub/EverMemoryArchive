import type { ActorActions, ActorTool } from "../src/services/actor-actions.js";

// Stand in for Penguin's root tool registry, not the Actor's grant or handler.
export function actorCall(actions: ActorActions, session: string, tool: ActorTool,
  input: Parameters<ActorActions["call"]>[1]) {
  const name = "mcp__ema__" + tool, toolCallId = crypto.randomUUID();
  return actions.call(tool, input, {
    listToolCalls: s => s === session ? [{ name, toolCallId }] : [],
    liveRun: s => s === session ? { omitted: 0, records: [{ type: "model_msg", payload: {
      type: "tool_call", name, tool_call_id: toolCallId, arguments: JSON.stringify(input),
    } }] } : null,
  });
}

export function actorTools(actions: ActorActions, session: string, prompt: string) {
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
      return actorCall(actions, session, "post", { to: target, messages });
    },
    act(world?: string, action?: string, args?: Record<string, unknown>) {
      if (!here) throw Error("Task has no World reference");
      return actorCall(actions, session, "act", {
        here, ...(world !== undefined && { world }), ...(action !== undefined && { action }), ...(args && { args }),
      });
    },
    recall(query: string, source = from) {
      if (!source) throw Error("Task has no memory reference");
      return actorCall(actions, session, "recall", { from: source, query });
    },
  };
}
