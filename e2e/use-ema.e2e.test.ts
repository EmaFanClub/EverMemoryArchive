/**
 * Single-instance headful Electron E2E smoke suite for the EMA service, Studio,
 * the HD0 World and two persona card plugins.
 *
 * Verifies the real runtime paths inside PenguinHarness desktop shell:
 *   1. Activating the headless service and the separate Studio plugin.
 *   2. Applying both to `default_agent`; only Studio owns `workbenches/ema` and onboarding.
 *   3. Opening Studio with 0 companions lands on Ema, with manual creation still available.
 *   4. Adding HD0 and both persona cards to an existing Studio wires the World and persona contributions:
 *      - The first companion is created by name, a second imported from a card.
 *      - Switch chats, pause and restart activity, read back edits, and connect a local World.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveHarnessRoot(): string {
  if (process.env.PENGUIN_HARNESS?.trim()) {
    return path.resolve(process.env.PENGUIN_HARNESS.trim());
  }
  const candidates = [
    path.resolve(REPO_ROOT, "..", "penguin-harness"),
    path.join(os.homedir(), "work", "ts", "penguin-harness"),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, "plugins", "penguin-testing-electron", "dist", "driver.mjs"))) {
      return dir;
    }
  }
  return candidates[0]!;
}

const HARNESS_ROOT = resolveHarnessRoot();
const DRIVER_PATH = path.join(
  HARNESS_ROOT,
  "plugins",
  "penguin-testing-electron",
  "dist",
  "driver.mjs",
);
const DESKTOP_MAIN = path.join(HARNESS_ROOT, "packages", "desktop", "dist", "main.js");

const hasDisplay =
  process.platform === "linux"
    ? (process.env.DISPLAY ?? process.env.WAYLAND_DISPLAY) !== undefined
    : !process.env.CI || process.env.PENGUIN_E2E_ELECTRON === "1";

const available = hasDisplay && existsSync(DRIVER_PATH) && existsSync(DESKTOP_MAIN);

interface ElectronDriver {
  launchHarness(opts: {
    root: string;
    dataDir: string;
    lang?: "en" | "zh";
    timeoutMs?: number;
  }): Promise<{
    base: string;
    project: string;
    authHeaders: Record<string, string>;
    window: any;
  }>;
  installPlugin(harness: unknown, pluginDir: string, opts?: { force?: boolean }): Promise<string>;
  waitForActive(harness: unknown, name: string, timeoutMs?: number): Promise<void>;
  closeHarness(harness: unknown): Promise<void>;
}

describe.skipIf(!available)("use-ema headful electron e2e", () => {
  it(
    "installs the EMA service and Studio, adds HD0 and two persona cards, and verifies icons, DI, editing and inspection in Electron",
    async () => {
      const driver = (await import(pathToFileURL(DRIVER_PATH).href)) as ElectronDriver;
      const dataDir = await mkdtemp(path.join(os.tmpdir(), "ema-electron-"));

      const harness = await driver.launchHarness({
        root: HARNESS_ROOT,
        dataDir,
        lang: "zh",
        timeoutMs: 90_000,
      });
      const pageErrors: string[] = [];
      harness.window.on("pageerror", (err: Error) => pageErrors.push(err.message));

      try {
        const { window, base, project, authHeaders } = harness;

        // The throwaway project needs a price to start an actor, not a live model.
        // No credentials; even one reservation costs more than the daily allowance.
        expect(new URL(base).hostname).toMatch(/^(localhost|127\.0\.0\.1|\[::1\])$/);
        const model = { provider: "custom", modelId: "offline-model" };
        const pricing = { cacheRead: 1, cacheWrite: 10, output: 10 };
        const configured = await fetch(`${base}/api/projects/${encodeURIComponent(project)}/models`, {
          method: "PUT",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({ defaultModel: model, models: [{ ...model, pricing }] }),
        });
        expect(configured.ok).toBe(true);

        // The host may run alone. This desktop journey explicitly selects both packages.
        const plugins = ["use-ema", "ema-studio"];
        for (const dir of plugins) {
          const name = await driver.installPlugin(harness, path.join(REPO_ROOT, "packages", dir), { force: true });
          expect(name).toBe(`@penguinharness/${dir}`);
          await driver.waitForActive(harness, name, 60_000);
        }

        // Verify plugin icon endpoint serves the real PNG EMA logo
        const iconRes = await fetch(`${base}/api/plugins/use-ema/icon`, { headers: authHeaders });
        expect(iconRes.status).toBe(200);
        expect(iconRes.headers.get("content-type")).toContain("image/png");

        // Verify library catalog exposes onboarding: "ema"
        const libRes = await fetch(`${base}/api/plugins`, { headers: authHeaders });
        expect(libRes.ok).toBe(true);
        const libBody = (await libRes.json()) as {
          groups?: Array<{
            id?: string;
            plugins?: Array<{ name?: string; onboarding?: string; workbenches?: Array<{ name?: string }> }>;
          }>;
        };
        const allPlugins = (libBody.groups ?? []).flatMap((g) => g.plugins ?? []);
        const useEmaEntry = allPlugins.find((p) => p.name === "use-ema");
        expect(useEmaEntry).toBeDefined();
        expect(useEmaEntry?.onboarding).toBeFalsy();
        expect(allPlugins.filter((p) => p.onboarding === "ema").map((p) => p.name)).toEqual(["ema-studio"]);
        expect(allPlugins.filter((p) => p.workbenches?.some((w) => w.name === "ema")).map((p) => p.name))
          .toEqual(["ema-studio"]);

        // An older installation can still own the same workbench name. Do not
        // delete it or rewrite its owner: Penguin must manage that transition.
        const agentPlugins = `${base}/api/projects/${encodeURIComponent(project)}/agents/default_agent/plugins`;
        const owners = async () => {
          const res = await fetch(agentPlugins, { headers: authHeaders });
          expect(res.ok).toBe(true);
          const { workbenches } = await res.json() as { workbenches: Array<{ name: string; plugin: string }> };
          return workbenches.filter((w) => w.name === "ema").map((w) => w.plugin);
        };
        expect(await owners()).toEqual([]);
        const agentInstallRes = await fetch(agentPlugins, {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({ names: plugins }),
        });
        expect(agentInstallRes.ok).toBe(true);
        expect(await owners()).toEqual(["ema-studio"]);

        // 3. Open EMA Studio before installing persona cards -> lands on Ema
        const appUrl = `${base}/app/${encodeURIComponent(project)}/default_agent/ema/ema`;
        await window.goto(appUrl, { waitUntil: "domcontentloaded" });

        const laterBtn = window.getByRole("button", { name: /^(Later|稍后)$/ }).first();
        if (await laterBtn.isVisible().catch(() => false)) {
          await laterBtn.click();
          await laterBtn.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
        }

        const studioSrc = `/api/projects/${encodeURIComponent(project)}/agents/default_agent/workbenches/ema/ui/index.html`;
        const studioFrame = window.frameLocator(`iframe[src*="${studioSrc}"]`);
        const composer = studioFrame.locator("#use-chat-input");
        const errorBanner = studioFrame.locator("#error-banner");
        const editor = studioFrame.locator("#studio-editor");
        const inspector = studioFrame.locator("dialog#studio-inspector");
        // Penguin renders each open menu in a portal inside the Studio frame.
        const view = studioFrame.locator("#view-trigger");
        const modify = studioFrame.locator("#modify-trigger");
        const menu = (name: string) => studioFrame.getByRole("menu", { name, exact: true });
        const pick = async (name: "修改" | "查看", item: string) => {
          await (name === "修改" ? modify : view).click();
          await studioFrame.getByRole("menuitem", { name: item, exact: true }).click();
        };
        const expectChat = async (name: string, draft?: string) => {
          await studioFrame.locator("#step-use").waitFor({ state: "visible", timeout: 20_000 });
          await studioFrame.locator("#use-chat-input:visible, #error-banner:visible").first().waitFor({ state: "visible" });
          expect(await errorBanner.isVisible()).toBe(false);
          await studioFrame.locator("#step-teacher").waitFor({ state: name === "Ema" ? "visible" : "hidden" });
          await expect.poll(() => studioFrame.locator("#nav-companion-name").textContent()).toBe(name);
          expect(await composer.isEditable()).toBe(true);
          if (draft !== undefined) expect(await composer.inputValue()).toBe(draft);
        };
        const expectEditor = async (name: string, panel: string) => {
          await editor.locator(panel).waitFor({ state: "visible" });
          await expectChat(name);
        };
        const closeEditor = async () => {
          await editor.locator("#editor-close").click();
          await editor.waitFor({ state: "hidden" });
        };
        const expectInspector = async (panel: string) => {
          await inspector.locator(panel).waitFor({ state: "visible" });
        };
        const closeInspector = async () => {
          await inspector.locator("#inspector-close").click();
          await inspector.waitFor({ state: "hidden" });
        };
        await expectChat("Ema");
        await composer.fill("先想一想名字");
        await pick("修改", "创建伙伴");
        await expectEditor("Ema", "#step-create");
        await editor.locator("#input-persona-name").fill("取消创建");
        await closeEditor();
        await expectChat("Ema", "先想一想名字");
        await composer.fill("");

        // 4. An existing Studio needs the HD0 World on its host, not the Room viewer.
        for (const dir of ["ema-world-room-hd0", "ema-persona-aoi-rei", "ema-persona-sakana"]) {
          const name = await driver.installPlugin(harness, path.join(REPO_ROOT, "packages", dir), { force: true });
          expect(name).toBe(`@penguinharness/${dir}`);
          await driver.waitForActive(harness, name, 60_000);
        }
        const worldRes = await fetch(`${base}/api/plugins/@penguinharness/use-ema/world-config`, {
          headers: authHeaders,
        });
        expect(worldRes.status).toBe(200);
        const worlds = (await worldRes.json()) as {
          worldPlugins: Array<{ worldId: string; packageName?: string }>;
          server: { activeWorlds: string[] };
        };
        expect(worlds.worldPlugins).toContainEqual(expect.objectContaining({
          worldId: "hd0", packageName: "@penguinharness/ema-world-room-hd0",
        }));
        expect(worlds.server.activeWorlds).toContain("hd0");

        // Verify Penguin DI wired both persona card contributions into UseEmaPlugin.personas
        const healthRes = await fetch(`${base}/api/plugins/@penguinharness/use-ema/health`, {
          headers: authHeaders,
        });
        expect(healthRes.status).toBe(200);
        const health = (await healthRes.json()) as {
          status?: string;
          builtinPersonas?: Array<{ id?: string; packageName?: string }>;
        };
        expect(health.status).toBe("ok");
        expect(health.builtinPersonas).toHaveLength(2);

        // Verify contributed cards live in /persona-cards (NOT auto-created in /personas)
        const personasBefore = (await (
          await fetch(`${base}/api/plugins/@penguinharness/use-ema/personas`, { headers: authHeaders })
        ).json()) as { personas: Array<any> };
        expect(personasBefore.personas).toEqual([]);

        const cardsRes = await fetch(`${base}/api/plugins/@penguinharness/use-ema/persona-cards`, {
          headers: authHeaders,
        });
        expect(cardsRes.status).toBe(200);
        const cardsBody = (await cardsRes.json()) as {
          cards: Array<{ id: string; imported?: boolean; avatarDataUrl?: string }>;
        };
        expect(cardsBody.cards).toHaveLength(2);
        for (const c of cardsBody.cards) {
          expect(c.imported).toBe(false);
          expect(c.avatarDataUrl).toMatch(/^data:image\/png;base64,/);
        }

        // 5. Create the first companion; entering their chat is an explicit choice.
        await window.reload({ waitUntil: "domcontentloaded" });
        await expectChat("Ema");
        const rail = studioFrame.getByRole("navigation", { name: "会话列表" });
        const choose = async (name: string) => {
          if (!await rail.isVisible()) await studioFrame.locator("#companion-trigger").click();
          await rail.getByRole("button", { name }).click();
        };
        let opened = 0;
        let sent = 0;
        const onPage = () => { opened++; };
        const onRequest = (request: { method(): string; url(): string }) => {
          if (request.method() !== "POST") return;
          const { pathname } = new URL(request.url());
          if (pathname.endsWith("/persona/chat") || /\/api\/sessions\/[^/]+\/tasks$/.test(pathname)) sent++;
        };
        window.context().on("page", onPage);
        window.on("request", onRequest);
        try {
          const emaDraft = "她最近在整理记忆吗？";
          const draft = "葵，周五去观星吗？";
          await composer.fill(emaDraft);
          await studioFrame.getByRole("button", { name: "手动创建伙伴" }).click();
          await expectEditor("Ema", "#step-create");
          await editor.getByLabel("伙伴名字").fill("星野葵");
          await editor.getByLabel("伙伴怎么称呼我").fill("阿怜");
          await editor.getByRole("button", { name: "创建伙伴", exact: true }).click();
          await editor.waitFor({ state: "hidden" });
          await expectChat("Ema", emaDraft);
          await studioFrame.getByRole("button", { name: "和星野葵聊聊" }).click();
          await expectChat("星野葵", "");
          await composer.fill(draft);

          await pick("修改", "记忆与待办");
          const note = editor.locator("#mem-title-input");
          await note.fill("未写入的笔记");
          await pick("查看", "记忆档案");
          await expectInspector("#memory-drawer");
          expect(await inspector.locator("#btn-add-memory").isVisible()).toBe(false);
          await closeInspector();
          expect(await note.inputValue()).toBe("未写入的笔记");
          await closeEditor();

          // Read the saved state from another surface, not just the button we clicked.
          await pick("查看", "自主活动");
          await inspector.getByRole("button", { name: "暂停", exact: true }).click();
          await inspector.getByText(/自主活动已暂停/).waitFor();
          await closeInspector();
          await studioFrame.locator("#activity-notice").click();
          await inspector.getByRole("button", { name: "启动", exact: true }).click();
          await inspector.getByText(/自主活动正在运行/).waitFor();
          await closeInspector();
          await pick("查看", "日常作息");
          await inspector.getByText(/自主活动正在运行/).waitFor();
          await closeInspector();
          await expectChat("星野葵", draft);

          await choose("Ema");
          await expectChat("Ema", emaDraft);
          await pick("修改", "创建伙伴");
          const card = editor.locator(".persona-card-tile").filter({ hasText: "苍星怜" });
          await card.getByRole("button", { name: "导入" }).click();
          await editor.waitFor({ state: "hidden" });
          await expectChat("Ema", emaDraft);

          // Edit one companion from Ema, then verify the result in the right chat.
          await pick("修改", "记忆与待办");
          await menu("选择伙伴").getByRole("menuitem", { name: "星野葵" }).click();
          await expectEditor("Ema", "#memory-drawer");
          await editor.locator("#mem-title-input").fill("观星约定");
          await editor.locator("#mem-content-input").fill("周五晚上一起看星星。");
          await editor.locator("#btn-add-memory").click();
          await editor.locator("#memory-list").getByText("观星约定").waitFor();
          await closeEditor();
          await expectChat("Ema", emaDraft);
          await choose("苍星怜");
          await expectChat("苍星怜", "");
          await choose("星野葵");
          await expectChat("星野葵", draft);
          await pick("修改", "资料与称呼");
          await expectEditor("星野葵", "#step-create");
          expect(await editor.getByLabel("伙伴怎么称呼我").inputValue()).toBe("阿怜");
          await closeEditor();
          await pick("查看", "记忆档案");
          await expectInspector("#memory-drawer");
          await inspector.locator("#memory-list").getByText("观星约定").waitFor();
          await closeInspector();
          await expectChat("星野葵", draft);
        } finally {
          window.off("request", onRequest);
          window.context().off("page", onPage);
        }
        expect(opened).toBe(0);
        expect(sent).toBe(0);

        // Configure only the local Web connector in the current conversation.
        await pick("修改", "世界连接");
        await expectEditor("星野葵", "#step-world");
        await studioFrame.locator("#btn-open-world-catalog").click();
        await studioFrame.locator("#world-catalog-panel").waitFor({ state: "visible", timeout: 10_000 });
        await editor.locator('#world-catalog-list [data-install-world="web"]').click();
        await editor.locator('#world-installed-list [data-uninstall-world="web"]').waitFor({
          state: "visible",
          timeout: 15_000,
        });
        await closeEditor();
        await expectChat("星野葵");

        expect(pageErrors).toEqual([]);
      } finally {
        await driver.closeHarness(harness);
        await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    180_000,
  );
});
