// An isolated Room client: no renderer, owner files, SSH, persona or model.
import { openReality, roomReality } from "../../../../scripts/expression/room/server/real-world.mjs";

const port = openReality(true);
process.on("message", async ({ probe }) => {
  if (probe) process.send({ frame: await roomReality(port, probe), parent: process.ppid });
});
process.once("disconnect", () => process.exit(0));
process.send({ type: "ema-room-ready", port: Number(process.argv[2]) });
