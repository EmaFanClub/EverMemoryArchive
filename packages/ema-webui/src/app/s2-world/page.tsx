import type { Metadata } from "next";
import S2LightWorld from "../../features/s2-light-world/S2LightWorld";

export const metadata: Metadata = {
  title: "Experimental S2 Light World · EMA",
  description: "Session-only synthetic S2 light-world engineering surface",
};

export default async function S2WorldPage({
  searchParams,
}: {
  searchParams: Promise<{ experimental?: string | string[] }>;
}) {
  const query = await searchParams;
  return <S2LightWorld initialExperimental={query.experimental === "1"} />;
}
