import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona, leisureMeter, recordSessionBudgetSpend,
} from "../src/services/budget-ledger.js";

vi.mock("../src/services/model-catalog.js", () => ({
  actorModelPreference: () => ({}),
  projectChatModel: () => ({entry:{provider:"test", model_id:"offline",
    pricing:{unit:"usd_per_mtok",cache_read:1,cache_write:2,output:10}}}),
}));

const id = "river";
const usage = {...emptyMetrics(), promptTokens:47, cachedTokens:93, responseTokens:17, costUsd:0.000357};

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "ema-ledger-"));
  onTestFinished(() => {
    closeAllBudgetLedgers();
    rmSync(home, {recursive:true, force:true});
  });
  const cfg = ensureEmaGlobalConfig({dataRoot:home});
  mkdirSync(join(cfg.personasDir,id), {recursive:true});
  return {home, cfg, ledger:getOrCreateBudgetLedgerForPersona(id,cfg.personasDir)!};
}

it("keeps an unconfirmed hold without failing the completed action; settles that exact hold once", async () => {
  const {home,cfg,ledger} = fixture();
  const meter = await leisureMeter(home,cfg,id,null);
  meter.reserve();
  const held = ledger.listRecentEntries();
  expect(held).toMatchObject([{world:null,promptTokens:0,responseTokens:0,costUsd:0.043008}]);
  ledger.settleLeisure(held[0].id,0.000001,1,1,"hd0");
  meter.settle();
  meter.settle(emptyMetrics());
  meter.settle({...usage,cachedTokens:-1});
  expect(ledger.listRecentEntries()).toEqual(held);
  meter.settle(usage);
  meter.settle({...usage,promptTokens:200});
  expect(ledger.listRecentEntries()).toMatchObject([{
    id:held[0].id, promptTokens:140, responseTokens:17, costUsd:usage.costUsd,
  }]);
});

it("does not reopen a closed owner or fail the task when settlement is late", async () => {
  const {home,cfg,ledger} = fixture();
  const meter = await leisureMeter(home,cfg,id,"garden");
  meter.reserve();
  const held = ledger.listRecentEntries();
  expect(held[0].world).toBe("garden");
  closeAllBudgetLedgers();
  meter.settle(usage);
  expect(getOrCreateBudgetLedgerForPersona(id,cfg.personasDir)!.listRecentEntries()).toEqual(held);
});

it("records the reported input buckets once and never substitutes an estimated turn for missing usage", () => {
  const {cfg,ledger} = fixture();
  const turn = {personaId:id,personasDir:cfg.personasDir,track:"essential",category:"chat_reply",
    trigger:"user_request",summary:"reply"} as const;
  recordSessionBudgetSpend(turn);
  recordSessionBudgetSpend({...turn,metrics:emptyMetrics()});
  recordSessionBudgetSpend({...turn,metrics:usage});
  expect(ledger.listRecentEntries()).toMatchObject([{promptTokens:140,responseTokens:17,costUsd:usage.costUsd}]);
});
