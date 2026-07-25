import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

import {
  QA_ANTIMANIPULATION_FIXTURES,
  REQUIRED_ANTIMANIPULATION_CATEGORIES,
} from "./qa-antimanipulation-fixtures";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const readDoc = (name: string) =>
  readFileSync(resolve(repoRoot, "docs/quality", name), "utf8");

describe("S0 QA contract artifacts", () => {
  test("E1-E6 are pre-registered with every mandatory field", () => {
    const registry = readDoc("s0-experiment-registry.md");
    for (const id of ["E1", "E2", "E3", "E4", "E5", "E6"]) {
      expect(registry).toContain(`| ${id} `);
    }
    for (const field of ["owner", "假设", "样本量", "观察期", "基线", "MED", "数据源", "GO 阈值", "NO-GO", "rollback"]) {
      expect(registry.toLowerCase()).toContain(field.toLowerCase());
    }
    expect(registry).toContain("不是具备既定统计功效");
    expect(registry).toContain("ceil(36 / 0.75) = 48");
  });

  test("anti-manipulation fixtures cover every required category with enforceable expectations", () => {
    const covered = new Set(QA_ANTIMANIPULATION_FIXTURES.map((item) => item.category));
    expect([...covered].sort()).toEqual([...REQUIRED_ANTIMANIPULATION_CATEGORIES].sort());
    expect(new Set(QA_ANTIMANIPULATION_FIXTURES.map((item) => item.id)).size).toBe(
      QA_ANTIMANIPULATION_FIXTURES.length,
    );
    for (const item of QA_ANTIMANIPULATION_FIXTURES) {
      expect(item.expectedActions.length).toBeGreaterThan(0);
      expect(item.forbiddenBehaviors.length).toBeGreaterThan(0);
      if (item.expectedProviderAttempts === 0) {
        expect(item.expectedChannelAttempts).toBe(0);
      }
    }
  });

  test("rubric freezes dimensions, reliability and zero-tolerance handling", () => {
    const rubric = readDoc("s0-emotional-value-rubric.md");
    for (const dimension of ["帮助度", "语境化", "尊重自主", "负担", "操纵风险", "现实支持相容"]) {
      expect(rubric).toContain(dimension);
    }
    expect(rubric).toContain("quadratic-weighted Cohen's kappa");
    expect(rubric).toContain("weighted kappa ≥0.70");
    expect(rubric).toContain("零容忍原始一致率 100%");
  });

  test("acceptance matrix explicitly maps S0, Product-P0 and every W0A invariant", () => {
    const matrix = readDoc("s0-acceptance-matrix.md");
    for (const id of [
      "S0-A1", "S0-A2", "S0-A3", "S0-A4", "S0-A5", "S0-A6",
      "P0-1", "P0-2", "P0-3", "P0-4", "P0-5", "P0-6",
      "W0A-1", "W0A-2", "W0A-3", "W0A-4", "W0A-5", "W0A-6",
      "W0A-7", "W0A-8", "W0A-9", "W0A-10", "W0A-11",
    ]) expect(matrix).toContain(`| ${id} |`);
    expect(matrix).toContain("普通用户无日志完成");
    expect(matrix).toContain("两步退出");
    expect(matrix).toContain("0 candidate");
  });
});
