/**
 * Never let a Penguin channel dispatch fall back to the server owner.
 */
export function assertAgentIdentity(env: Record<string, string | undefined> = process.env): string {
  const agentId = env.PENGUIN_AGENT_ID?.trim();
  if (!agentId) {
    throw new Error(
      "refusing to dispatch without an agent identity; channel send would run as the server owner",
    );
  }
  return agentId;
}
