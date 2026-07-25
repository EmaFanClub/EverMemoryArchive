import S0Prototype from "@/features/s0-prototype/S0Prototype";

export const metadata = { title: "EMA S0 共同生活原型", description: "Non-production, read-only deterministic prototype" };

export default async function S0PrototypePage({ searchParams }: { searchParams: Promise<{ scenario?: string; view?: string }> }) {
  const params = await searchParams;
  return <S0Prototype initialScenario={params.scenario} initialView={params.view} />;
}
