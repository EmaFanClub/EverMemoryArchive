import { createHash } from "node:crypto";
import type { MutationCommand, TrustedContext } from "./types";
import { MutationError } from "./types";

function canonical(value: unknown, seen = new Set<object>()): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new MutationError(
        "INVALID_COMMAND",
        "Non-finite number is not canonical",
      );
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (Array.isArray(value))
    return `[${value.map((v) => canonical(v, seen)).join(",")}]`;
  if (typeof value === "object") {
    if (seen.has(value))
      throw new MutationError(
        "INVALID_COMMAND",
        "Cyclic value is not canonical",
      );
    seen.add(value);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null)
      throw new MutationError(
        "INVALID_COMMAND",
        "Only plain JSON objects are accepted",
      );
    const result = `{${Object.keys(value as object)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k], seen)}`,
      )
      .join(",")}}`;
    seen.delete(value);
    return result;
  }
  throw new MutationError("INVALID_COMMAND", "Unsupported JSON value");
}
export const canonicalJson = (value: unknown): string => canonical(value);
export const sha256 = (value: string): string =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
export function payloadHash(
  context: TrustedContext,
  command: MutationCommand,
): string {
  const envelope = {
    schemaVersion: command.schemaVersion,
    principal: context.principal,
    ownerId: context.ownerId,
    realmId: command.realmId,
    worldId: command.worldId,
    actorId: command.actorIds[0],
    actionType: command.actionType,
    targetRefs: [...command.targetRefs].sort((a, b) =>
      `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`),
    ),
    expectedRevisions: [...command.expectedRevisions].sort((a, b) =>
      `${a.ref.type}:${a.ref.id}`.localeCompare(`${b.ref.type}:${b.ref.id}`),
    ),
    capabilityId: command.capabilityId,
    authority: command.authority,
    payload: command.payload,
  };
  return sha256(canonicalJson(envelope));
}
