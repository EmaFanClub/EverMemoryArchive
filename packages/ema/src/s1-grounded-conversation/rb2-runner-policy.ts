export type G2RunnerCommand =
  | "prepare"
  | "matrix"
  | "status"
  | "pause"
  | "resume"
  | "run-p0"
  | "execute-diagnostic"
  | "execute-stage";

/** RB2 permits local inspection/tests only; historical approvals grant no dispatch credit. */
export function assertRb2G2RunnerCommandAllowed(command: string): void {
  if (command === "execute-diagnostic" || command === "execute-stage")
    throw new Error(
      "RB2_FULL_G2_NO_GO: historical approvals have acceptance credit 0; fresh QA approval and execution authorization required",
    );
}
