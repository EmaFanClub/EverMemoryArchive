import { describe, expect, it } from "vitest";
import { assertRb2G2RunnerCommandAllowed } from "./rb2-runner-policy.js";

describe("Full G2 RB2 runner policy", () => {
  it.each(["execute-diagnostic", "execute-stage"])(
    "revokes historical paid command %s",
    (command) => {
      expect(() => assertRb2G2RunnerCommandAllowed(command)).toThrow(
        "RB2_FULL_G2_NO_GO",
      );
    },
  );

  it.each(["prepare", "matrix", "status", "pause", "resume", "run-p0"])(
    "retains non-provider command %s",
    (command) => {
      expect(() => assertRb2G2RunnerCommandAllowed(command)).not.toThrow();
    },
  );
});
