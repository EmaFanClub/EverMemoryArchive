import { describe, it, expect, vi } from "vitest";
import { GetSkillTool } from "../get_skill_tool";
import type { ToolResult } from "../base";
import { Skill } from "../../skills/base";

class StubSkill extends Skill {
  description = "stub";
  playbook: string;
  constructor(playbook: string, name: string = "stub") {
    super("/tmp", name);
    this.playbook = playbook;
  }
  get parameters() {
    return {};
  }
  async execute(): Promise<ToolResult> {
    return { success: true, content: "ok" };
  }
  async getPlaybook(): Promise<string> {
    return this.playbook;
  }
}

describe("GetSkillTool", () => {
  it("returns playbook when skill exists", async () => {
    const registry = { stub: new StubSkill("playbook") };
    const tool = new GetSkillTool(registry);
    const res = await tool.execute({ skill_name: "stub" });
    expect(res.success).toBe(true);
    expect(res.content).toBe("playbook");
  });

  it("enforces the host-issued task skill allowlist before reading playbooks", async () => {
    const allowedGetPlaybook = vi.fn(async () => "allowed playbook");
    const forbiddenGetPlaybook = vi.fn(async () => "forbidden playbook");
    class AllowedSkill extends StubSkill {
      async getPlaybook(): Promise<string> {
        return allowedGetPlaybook();
      }
    }
    class ForbiddenSkill extends StubSkill {
      async getPlaybook(): Promise<string> {
        return forbiddenGetPlaybook();
      }
    }
    const tool = new GetSkillTool({
      allowed: new AllowedSkill("allowed playbook", "allowed"),
      forbidden: new ForbiddenSkill("forbidden playbook", "forbidden"),
    });
    const context = { allowedSkillNames: new Set(["allowed"]) };

    await expect(
      tool.execute({ skill_name: "allowed" }, context),
    ).resolves.toEqual({ success: true, content: "allowed playbook" });
    await expect(
      tool.execute({ skill_name: "forbidden" }, context),
    ).resolves.toMatchObject({
      success: false,
      content: expect.stringContaining("not allowed for this task"),
    });
    expect(allowedGetPlaybook).toHaveBeenCalledOnce();
    expect(forbiddenGetPlaybook).not.toHaveBeenCalled();
  });

  it("does not let tool arguments grant access to a skill", async () => {
    const getPlaybook = vi.fn(async () => "forbidden playbook");
    class ForbiddenSkill extends StubSkill {
      async getPlaybook(): Promise<string> {
        return getPlaybook();
      }
    }
    const tool = new GetSkillTool({
      forbidden: new ForbiddenSkill("forbidden playbook", "forbidden"),
    });

    const result = await tool.execute(
      {
        skill_name: "forbidden",
        allowedSkillNames: ["forbidden"],
      },
      { allowedSkillNames: new Set(["allowed"]) },
    );

    expect(result.success).toBe(false);
    expect(getPlaybook).not.toHaveBeenCalled();
  });

  it("fails when skill missing", async () => {
    const tool = new GetSkillTool({});
    const res = await tool.execute({ skill_name: "missing" });
    expect(res.success).toBe(false);
    expect(res.content).toMatch(/does not exist/);
  });

  it("validates input schema", async () => {
    const registry = { stub: new StubSkill("playbook") };
    const tool = new GetSkillTool(registry);
    const res = await tool.execute({ skill_name: "" });
    expect(res.success).toBe(false);
    expect(res.content).toMatch(/Invalid get_skill_tool input/);
  });

  it("validates non-string input", async () => {
    const registry = { stub: new StubSkill("playbook") };
    const tool = new GetSkillTool(registry);
    const res = await tool.execute({ skill_name: 123 as any });
    expect(res.success).toBe(false);
    expect(res.content).toMatch(/Invalid get_skill_tool input/);
  });

  it("calls getPlaybook exactly once", async () => {
    const getPlaybook = vi.fn(async () => "doc");
    class SpySkill extends StubSkill {
      async getPlaybook(): Promise<string> {
        return getPlaybook();
      }
    }
    const registry = { spy: new SpySkill("doc", "spy") };
    const tool = new GetSkillTool(registry);
    const res = await tool.execute({ skill_name: "spy" });
    expect(res.success).toBe(true);
    expect(res.content).toBe("doc");
    expect(getPlaybook).toHaveBeenCalledTimes(1);
  });
});
