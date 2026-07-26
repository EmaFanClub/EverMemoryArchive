import type { Metadata } from "next";
import S1GroundedConversation from "../../features/s1-grounded-conversation/S1GroundedConversation";

export const metadata: Metadata = {
  title: "Allowlisted S1 Conversation Sandbox · EMA",
  description:
    "Session-only synthetic S1 grounded conversation contract sandbox",
};

export default async function S1SandboxPage({
  searchParams,
}: {
  searchParams: Promise<{ allowlisted?: string | string[] }>;
}) {
  const query = await searchParams;
  return (
    <S1GroundedConversation initialAllowlisted={query.allowlisted === "1"} />
  );
}
