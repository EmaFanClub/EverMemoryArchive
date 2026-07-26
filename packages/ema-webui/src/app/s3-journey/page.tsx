import type { Metadata } from "next";
import S3Journey from "../../features/s3-journey/S3Journey";

export const metadata: Metadata = {
  title: "Experimental S3 Journey · EMA",
  description: "Session-only synthetic authenticated S3 journey",
};
export default async function S3JourneyPage({
  searchParams,
}: {
  searchParams: Promise<{ experimental?: string | string[] }>;
}) {
  const query = await searchParams;
  return <S3Journey initialExperimental={query.experimental === "1"} />;
}
