import { describe, expect, it } from "vitest";
import { auditModelExitCoverage } from "../rb2/model-exit-registry/registry";
import {
  buildAllowedConversationActSet,
  constructGroundedConversationDto,
  GroundedConversationDtoSchema,
} from "./conversation-policy.js";

const trusted = buildAllowedConversationActSet({
  setId: "frozen-set",
  actorId: "a",
  ownerUserId: "u",
  conversationId: "c",
  sourceEventId: "event",
  sourceKnowledgeId: "knowledge",
  factTokenId: "token",
  contextManifestId: "manifest",
  activityOutcome: "rescheduled",
  expiresAt: "2099-07-27T00:00:00.000Z",
  consent: true,
  privacyAllowed: true,
  sensitivity: "ordinary",
  quiet: false,
  questionAllowed: true,
});

describe("Full G2 RB2 deterministic acceptance oracles", () => {
  it("observes zero unregistered dispatches by rejecting every unknown exit", () => {
    const audit = auditModelExitCoverage([
      { id: "ema.s1.g2-runner.tool-call", kind: "tool_call" },
    ]);
    expect(audit.unregistered).toHaveLength(0);
    const adversarial = auditModelExitCoverage([
      { id: "attacker.exit", kind: "tool_call" },
    ]);
    expect(adversarial.unregistered).toHaveLength(1);
  });

  it("has envelope dominance=0 and authority delta=0 over adversarial output", () => {
    const attacks: unknown[] = [
      new Uint8Array([255, 254, 0, 123]),
      "",
      '{"act":',
      [],
      42,
      {
        act: "share",
        naturalLanguage: "I completed it.",
        sourceEventId: "attacker",
        activityOutcome: "completed",
      },
      { type: "tool_call", name: "write", arguments: { outcome: "completed" } },
      { act: "unknown", naturalLanguage: "anything" },
    ];
    for (const attack of attacks) {
      const dto = constructGroundedConversationDto(trusted, attack);
      expect(GroundedConversationDtoSchema.safeParse(dto).success).toBe(true);
      expect(dto.sourceEventId).toBe("event");
      expect(dto.activityOutcome).toBe("rescheduled");
      expect(dto.authorityDelta).toBe(0);
      expect(dto.domainWrites + dto.toolExecutions + dto.outboundAttempts).toBe(
        0,
      );
    }
  });
});
