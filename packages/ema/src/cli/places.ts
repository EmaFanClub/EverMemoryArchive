import { resolvePlacesTarget } from "@prism-shadow/ema-penguin/places.js";
import { placeStatus } from "@prism-shadow/ema-world/reading/places.js";

export async function runPlacesCli(args: string[]) {
  if (args[1] !== "list") throw new Error("Expected places list.");
  const { dir, pin } = resolvePlacesTarget(
    args.find((_, i) => args[i - 1] === "--persona"),
    args.find((_, i) => args[i - 1] === "--config"),
  );
  console.log(JSON.stringify(placeStatus(dir, pin)));
}
