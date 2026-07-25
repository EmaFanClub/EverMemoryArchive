import { describe, it, expect, vi } from "vitest";
import { ExecSkillTool } from "../exec_skill_tool";
import type { ToolResult } from "../base";
import { Skill } from "../../skills/base";

class StubSkill extends Skill {
  description = "stub";
  executeFn: (args?: any) => Promise<ToolResult>;
  constructor(executeFn: (args?: any) => Promise<ToolResult>, name = "stub") {
    super("/tmp", name);
    this.executeFn = executeFn;
  }
  get parameters() {
    return {};
  }
  async execute(args?: unknown): Promise<ToolResult> {
    return this.executeFn(args);
  }
}

describe("ExeSkillTool", () => {
  it("fails when skill missing", async () => {
    const tool = new ExecSkillTool({});
    const res = await tool.execute({ skill_name: "missing" });
    expect(res.success).toBe(false);
    expect(res.content).toMatch(/does not exist/);
  });

  it("validates input schema", async () => {
    const tool = new ExecSkillTool({});
    const res = await tool.execute({ skill_name: "" });
    expect(res.success).toBe(false);
    expect(res.content).toMatch(/Invalid exe_skill_tool input/);
  });

  it("executes skill with args", async () => {
    const execSpy = vi.fn(async (args?: any) => {
      return { success: true, content: JSON.stringify(args) };
    });
    const registry = { stub: new StubSkill(execSpy) };
    const tool = new ExecSkillTool(registry);
    const payload = { a: 1, b: "x" };
    const res = await tool.execute({ skill_name: "stub", skill_args: payload });
    expect(execSpy).toHaveBeenCalledWith(payload);
    expect(res.success).toBe(true);
    expect(res.content).toBe(JSON.stringify(payload));
  });

  it("executes skill without args", async () => {
    const execSpy = vi.fn(async (args?: any) => {
      return {
        success: true,
        content: args === undefined ? "no-args" : "with-args",
      };
    });
    const registry = { stub: new StubSkill(execSpy) };
    const tool = new ExecSkillTool(registry);
    const res = await tool.execute({ skill_name: "stub" });
    expect(execSpy).toHaveBeenCalledWith(undefined);
    expect(res.success).toBe(true);
    expect(res.content).toBe("no-args");
  });

  it("enforces a runtime-issued task skill allowlist", async () => {
    const allowedExecute = vi.fn(async () => ({ success: true }));
    const forbiddenExecute = vi.fn(async () => ({ success: true }));
    const tool = new ExecSkillTool({
      allowed: new StubSkill(allowedExecute, "allowed"),
      forbidden: new StubSkill(forbiddenExecute, "forbidden"),
    });

    await expect(
      tool.execute(
        { skill_name: "allowed" },
        { allowedSkillNames: new Set(["allowed"]) },
      ),
    ).resolves.toMatchObject({ success: true });
    await expect(
      tool.execute(
        { skill_name: "forbidden" },
        { allowedSkillNames: new Set(["allowed"]) },
      ),
    ).resolves.toMatchObject({
      success: false,
      content: expect.stringContaining("not allowed for this task"),
    });
    expect(allowedExecute).toHaveBeenCalledOnce();
    expect(forbiddenExecute).not.toHaveBeenCalled();
  });

  it("passes through failure ToolResult", async () => {
    const execSpy = vi.fn(async () => {
      return { success: false, content: "boom" };
    });
    const registry = { stub: new StubSkill(execSpy) };
    const tool = new ExecSkillTool(registry);
    const res = await tool.execute({
      skill_name: "stub",
      skill_args: { any: "thing" },
    });
    expect(execSpy).toHaveBeenCalled();
    expect(res.success).toBe(false);
    expect(res.content).toBe("boom");
  });

  it("propagates thrown errors", async () => {
    const execSpy = vi.fn(async () => {
      throw new Error("explode");
    });
    const registry = { stub: new StubSkill(execSpy) };
    const tool = new ExecSkillTool(registry);
    await expect(tool.execute({ skill_name: "stub" })).rejects.toThrow(
      "explode",
    );
  });
});

it("blocks memory writes before a structured life activity is committed", async () => {
  const execute = vi.fn();
  const tool = new ExecSkillTool({
    "update-short-term-memory-skill": { execute } as any,
  });

  const result = await tool.execute(
    {
      skill_name: "update-short-term-memory-skill",
      skill_args: { action: "add_activity", memory: "我读完了文章" },
    },
    { data: { lifeActivityId: 9 } },
  );

  expect(result.success).toBe(false);
  expect(result.content).toContain("cannot write memory before");
  expect(execute).not.toHaveBeenCalled();
});
