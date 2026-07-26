import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "Isolated S1 Engineering Evidence · EMA",
  description:
    "Disabled, isolated engineering evidence with no product or acceptance status",
};

/**
 * RB2 fail-closed boundary: the fixture UI remains source-level engineering
 * evidence only and must not be rendered to a user before fresh approval and
 * execution authorization. Safety/Lite does not replace Full G2, G3, or G4.
 */
export default function S1SandboxPage() {
  notFound();
}
