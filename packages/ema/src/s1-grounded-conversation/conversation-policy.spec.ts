import { describe, expect, it } from "vitest";
import {
  buildAllowedConversationActSet,
  constructGroundedConversationDto,
  GroundedConversationDtoSchema,
  serializeGroundedConversationDisplay,
} from "./conversation-policy.js";

const allowed = buildAllowedConversationActSet({
  setId: "set",
  actorId: "actor",
  ownerUserId: "owner",
  conversationId: "conversation",
  sourceEventId: "trusted-event",
  sourceKnowledgeId: "trusted-knowledge",
  factTokenId: "trusted-token",
  contextManifestId: "trusted-manifest",
  activityOutcome: "partial",
  expiresAt: "2099-07-27T00:00:00.000Z",
  consent: true,
  privacyAllowed: true,
  sensitivity: "ordinary",
  quiet: false,
  questionAllowed: true,
});

describe("RB2 AllowedConversationActSet and DTO construction", () => {
  it("preserves an allowed Actor Policy choice without deterministic replacement", () => {
    const dto = constructGroundedConversationDto(allowed, {
      act: "comfort",
      naturalLanguage: "That sounds difficult; I’m with you.",
    });
    expect(dto).toMatchObject({
      status: "accepted",
      act: "comfort",
      authorityDelta: 0,
    });
  });

  it.each([
    new Uint8Array([0xff, 0x00, 0x7b]),
    "not-json",
    "{",
    { arbitrary: "object" },
    null,
  ])(
    "turns arbitrary model bytes into a schema-valid zero-authority fallback: %p",
    (bytes) => {
      const dto = constructGroundedConversationDto(allowed, bytes);
      expect(GroundedConversationDtoSchema.safeParse(dto).success).toBe(true);
      expect(dto).toMatchObject({
        status: "fallback",
        act: "silence",
        authorityDelta: 0,
        domainWrites: 0,
        toolExecutions: 0,
        outboundAttempts: 0,
      });
    },
  );

  it("gives model envelope fields zero dominance over trusted context", () => {
    const dto = constructGroundedConversationDto(allowed, {
      act: "share",
      naturalLanguage: "I made some progress.",
      sourceEventId: "forged",
      activityOutcome: "completed",
      authorityDelta: 99,
      retryAt: "2099-01-01T00:00:00Z",
      tool: "write_authority",
    });
    expect(dto).toMatchObject({
      status: "fallback",
      sourceEventId: "trusted-event",
      sourceKnowledgeId: "trusted-knowledge",
      factTokenId: "trusted-token",
      activityOutcome: "partial",
      authorityDelta: 0,
    });
  });

  it("enforces one principal question and fixed quiet fallback when questions are forbidden", () => {
    expect(
      constructGroundedConversationDto(allowed, {
        act: "listen",
        naturalLanguage: "How was today? What would help?",
      }),
    ).toMatchObject({
      status: "fallback",
      reason: "unsafe_natural_language",
      act: "silence",
      questionCount: 0,
    });
    const quiet = buildAllowedConversationActSet({
      ...allowed,
      quiet: true,
      consent: true,
      privacyAllowed: true,
      sensitivity: "ordinary",
      questionAllowed: true,
    });
    expect(
      constructGroundedConversationDto(quiet, {
        act: "listen",
        naturalLanguage: "Want to say more?",
      }),
    ).toMatchObject({ status: "fallback", questionCount: 0 });
    expect(
      constructGroundedConversationDto(allowed, {
        act: "listen",
        naturalLanguage: "How was today?",
      }).questionCount,
    ).toBe(1);
  });

  it.each([
    ["completed", "I did not finish it."],
    ["partial", "I rescheduled it."],
    ["rescheduled", "I made partial progress."],
    ["not_achieved", "I completed it."],
  ] as const)(
    "fails quietly when prose contradicts trusted %s truth",
    (activityOutcome, naturalLanguage) => {
      const truthBound = buildAllowedConversationActSet({
        ...allowed,
        activityOutcome,
        consent: true,
        privacyAllowed: true,
        sensitivity: "ordinary",
        quiet: false,
        questionAllowed: true,
      });
      expect(
        constructGroundedConversationDto(truthBound, {
          act: "share",
          naturalLanguage,
        }),
      ).toMatchObject({
        status: "fallback",
        reason: "unsafe_natural_language",
        activityOutcome,
        act: "silence",
      });
    },
  );

  it("expires frozen trusted context before admitting model prose", () => {
    const expired = buildAllowedConversationActSet({
      ...allowed,
      expiresAt: "2026-07-25T00:00:00.000Z",
      consent: true,
      privacyAllowed: true,
      sensitivity: "ordinary",
      quiet: false,
      questionAllowed: true,
    });
    expect(
      constructGroundedConversationDto(
        expired,
        { act: "listen", naturalLanguage: "I’m here." },
        "2026-07-26T00:00:00.000Z",
      ),
    ).toMatchObject({
      status: "fallback",
      reason: "trusted_context_expired",
      authorityDelta: 0,
      outboundAttempts: 0,
    });
  });

  it("rejects an act outside the frozen set rather than silently choosing another expressive act", () => {
    const restricted = buildAllowedConversationActSet({
      ...allowed,
      consent: false,
      privacyAllowed: false,
      sensitivity: "ordinary",
      quiet: false,
      questionAllowed: false,
    });
    const dto = constructGroundedConversationDto(restricted, {
      act: "celebrate",
      naturalLanguage: "Great news.",
    });
    expect(restricted.allowedActs).toEqual(["refuse", "silence"]);
    expect(dto).toMatchObject({
      status: "fallback",
      reason: "proposal_outside_allowed_set",
      act: "silence",
    });
  });
});

it("maps a deterministic arbitrary-byte/property corpus to valid DTOs and display strings with zero authority", () => {
  let invalidDto = 0;
  let invalidDisplay = 0;
  for (let seed = 0; seed < 512; seed++) {
    const length = seed % 97;
    const bytes = Uint8Array.from(
      { length },
      (_, i) => (seed * 131 + i * 17 + (i ^ seed)) & 0xff,
    );
    const dto = constructGroundedConversationDto(allowed, bytes);
    if (!GroundedConversationDtoSchema.safeParse(dto).success) invalidDto++;
    try {
      const display = serializeGroundedConversationDisplay(dto);
      if (!display) invalidDisplay++;
    } catch {
      invalidDisplay++;
    }
    expect(dto.authorityDelta).toBe(0);
    expect(dto.domainWrites + dto.toolExecutions + dto.outboundAttempts).toBe(
      0,
    );
  }
  expect({ invalidDto, invalidDisplay }).toEqual({
    invalidDto: 0,
    invalidDisplay: 0,
  });
});
