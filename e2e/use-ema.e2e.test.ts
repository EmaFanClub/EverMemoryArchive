/**
 * Single-instance headful Electron E2E smoke suite for `@penguinharness/use-ema` and its
 * two built-in persona card contribution plugins (`@penguinharness/ema-persona-aoi-rei` and
 * `@penguinharness/ema-persona-sakana`).
 *
 * Verifies the real runtime paths inside PenguinHarness desktop shell:
 *   1. Linking & activating `@penguinharness/use-ema` (HttpModule.routes + PNG icon + `onboarding: "ema"`).
 *   2. Installing `use-ema` onto `default_agent` so `workbenches/ema` (with traced EMA `ui/icon.svg`) mounts cleanly.
 *   3. Opening Studio with 0 companions lands on Ema, with manual creation still available.
 *   4. Linking & activating both built-in character card packages wires `UseEmaPlugin.personas` via Penguin DI:
 *      - `/health` and `/personas` expose both `aoi_rei` (苍星怜) and `sakana-kawaii` (大肥鱼) with real avatars;
 *      - Fresh installs open Ema; the manual path can import both built-in cards;
 *      - Switching companions, adding memory, installing a World connector, and creating a custom companion all persist with 0 pageerrors.
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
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
    "installs use-ema + two persona card plugins and verifies icons, DI, inline editing and inspection in Electron",
    async () => {
      const driver = (await import(pathToFileURL(DRIVER_PATH).href)) as ElectronDriver;
      const dataDir = path.join(HARNESS_ROOT, ".data", "penguin-use-ema-e2e");
      await rm(dataDir, { recursive: true, force: true });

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

        // 1. Link & activate @penguinharness/use-ema hybrid plugin on the server
        const useEmaDir = path.join(REPO_ROOT, "packages", "use-ema");
        const pluginName = await driver.installPlugin(harness, useEmaDir, { force: true });
        expect(pluginName).toBe("@penguinharness/use-ema");
        await driver.waitForActive(harness, pluginName, 60_000);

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
        expect(useEmaEntry?.onboarding).toBe("ema");
        expect(useEmaEntry?.workbenches?.some((w) => w.name === "ema")).toBe(true);

        // 2. Install library plugin onto default_agent (copies zero-dep workbenches/ema)
        const agentInstallRes = await fetch(
          `${base}/api/projects/${encodeURIComponent(project)}/agents/default_agent/plugins`,
          {
            method: "POST",
            headers: { ...authHeaders, "content-type": "application/json" },
            body: JSON.stringify({ names: ["use-ema"] }),
          },
        );
        expect(agentInstallRes.ok).toBe(true);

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
          await menu(name).getByRole("menuitem", { name: item, exact: true }).click();
        };
        const expectChat = async (name: string, draft?: string) => {
          await studioFrame.locator("#step-use").waitFor({ state: "visible", timeout: 20_000 });
          await studioFrame.locator("#use-chat-input:visible, #error-banner:visible").first().waitFor({ state: "visible" });
          expect(await errorBanner.isVisible()).toBe(false);
          await studioFrame.locator("#step-teacher").waitFor({ state: name === "Ema" ? "visible" : "hidden" });
          expect(await studioFrame.locator("#nav-companion-name").textContent()).toBe(name);
          expect(await composer.count()).toBe(1);
          expect(await composer.isEditable()).toBe(true);
          if (draft !== undefined) expect(await composer.inputValue()).toBe(draft);
        };
        const expectEditor = async (name: string, panel: string) => {
          const stream = name === "Ema" ? "#step-teacher" : "#use-messages-stream";
          await studioFrame.locator(`${stream} > #studio-editor #studio-edit-body ${panel}`).waitFor({ state: "visible" });
          expect(await editor.count()).toBe(1);
          await expectChat(name);
        };
        const closeEditor = async () => {
          await editor.locator("#editor-close").click();
          await editor.waitFor({ state: "hidden" });
        };
        const expectInspector = async (panel: string) => {
          await inspector.locator(`#studio-inspect-body ${panel}`).waitFor({ state: "visible" });
          expect(await inspector.evaluate((dialog: Element) => dialog.matches(":modal"))).toBe(true);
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

        // 4. Link & activate the 2 built-in persona card plugins (contributed via UseEmaPlugin.personas)
        const aoiPkgName = await driver.installPlugin(
          harness,
          path.join(REPO_ROOT, "packages", "ema-persona-aoi-rei"),
          { force: true },
        );
        expect(aoiPkgName).toBe("@penguinharness/ema-persona-aoi-rei");
        await driver.waitForActive(harness, aoiPkgName, 60_000);

        const sakanaPkgName = await driver.installPlugin(
          harness,
          path.join(REPO_ROOT, "packages", "ema-persona-sakana"),
          { force: true },
        );
        expect(sakanaPkgName).toBe("@penguinharness/ema-persona-sakana");
        await driver.waitForActive(harness, sakanaPkgName, 60_000);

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
        const builtinIds = (health.builtinPersonas ?? []).map((p) => p.id).sort();
        expect(builtinIds).toEqual(["aoi_rei", "sakana-kawaii"]);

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
        expect(cardsBody.cards.map((c) => c.id).sort()).toEqual(["aoi_rei", "sakana-kawaii"]);
        for (const c of cardsBody.cards) {
          expect(c.imported).toBe(false);
          expect(c.avatarDataUrl).toMatch(/^data:image\/png;base64,/);
        }

        // 5. Reload Studio -> opens Ema with the 2 built-in cards ready to import!
        await window.reload({ waitUntil: "domcontentloaded" });
        await expectChat("Ema");
        await pick("修改", "创建伙伴");
        await expectEditor("Ema", "#step-create");
        const sharedEditor = await editor.elementHandle();
        if (!sharedEditor) throw new Error("Studio's inline editor did not mount");
        await studioFrame.locator("#persona-cards-section").waitFor({ state: "visible", timeout: 15_000 });
        const cardsText = (await studioFrame.locator("#persona-cards-grid").textContent()) ?? "";
        expect(cardsText).toContain("苍星怜");
        expect(cardsText).toContain("大肥鱼");

        // Import changes the roster, not the conversation.
        await studioFrame.locator('[data-import-card="aoi_rei"]').click();
        await editor.waitFor({ state: "hidden" });
        await expectChat("Ema");

        // Switch in place without sending either draft. Ema owns a separate conversation.
        const rail = studioFrame.locator("#companion-trigger");
        const railOpen = async () => (await rail.getAttribute("aria-expanded")) === "true";
        const choose = async (selector: string) => {
          if (!await railOpen()) await rail.click();
          await studioFrame.locator("#companion-dropdown").locator(selector).click();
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
          const reiDraft = "怜，周五去观星吗？";
          const emaDraft = "她最近在整理记忆吗？";
          await choose('[data-persona-id="aoi_rei"]');
          await expectChat("苍星怜");
          expect(await railOpen()).toBe(await rail.evaluate(() => matchMedia("(min-width: 860px)").matches));
          await composer.fill(reiDraft);
          await view.click();
          await menu("查看").getByRole("menuitem", { name: "记忆档案", exact: true }).press("Escape");
          await menu("查看").waitFor({ state: "hidden" });
          expect(await studioFrame.locator("#view-trigger:focus").count()).toBe(1);
          await pick("查看", "今日开销");
          await expectInspector("#step-budget");
          await inspector.locator("#inspector-close").press("Escape");
          await inspector.waitFor({ state: "hidden" });
          await studioFrame.locator("#topbar-budget-pill").click();
          await expectInspector("#step-budget");
          await closeInspector();
          await expectChat("苍星怜", reiDraft);

          // The same editor moves between streams, outside the React transcript root.
          await pick("修改", "记忆与待办");
          await expectEditor("苍星怜", "#memory-drawer");
          expect(await sharedEditor.evaluate((el: Element) => el.parentElement?.id)).toBe("use-messages-stream");
          expect(await studioFrame.locator("#use-messages-stream > #companion-thread").count()).toBe(1);
          await editor.locator("#mem-title-input").fill("未写入的笔记");
          await pick("查看", "记忆档案");
          await expectInspector("#memory-drawer");
          expect(await studioFrame.locator("#memory-drawer").count()).toBe(1);
          expect(await inspector.locator("#btn-add-memory").isVisible()).toBe(false);
          await closeInspector();
          await expectEditor("苍星怜", "#memory-drawer");
          expect(await editor.locator("#mem-title-input").inputValue()).toBe("未写入的笔记");
          await closeEditor();
          await expectChat("苍星怜", reiDraft);
          await choose("#pick-teacher");
          await expectChat("Ema", "");
          await composer.fill(emaDraft);
          await choose('[data-persona-id="aoi_rei"]');
          await expectChat("苍星怜", reiDraft);
          await composer.fill("");
          await studioFrame.locator("#model-trigger").waitFor({ state: "visible", timeout: 10_000 });

          if (await railOpen()) await studioFrame.locator("#close-rail").click();
          await studioFrame.locator("#teacher-open").click();
          await expectChat("Ema", emaDraft);

          // Adding a companion opens the manual form directly, even when already talking to Ema.
          await choose("#btn-new-companion");
          await expectEditor("Ema", "#step-create");
          await studioFrame.locator("#input-persona-name").fill("星野葵");
          await studioFrame.locator("#input-persona-id").fill("hoshino-aoi");
          await studioFrame.locator("#input-persona-owner").fill("阿怜");
          await studioFrame.locator("#btn-identity-to-train").click();
          await editor.waitFor({ state: "hidden" });
          await expectChat("Ema", emaDraft);

          // Picking a second companion as an edit target must not switch away from Ema.
          await studioFrame.locator('#companion-dropdown-list [data-persona-id="hoshino-aoi"]').waitFor({ state: "attached" });
          await pick("修改", "记忆与待办");
          const people = menu("选择伙伴");
          await people.getByRole("menuitem", { name: "苍星怜", exact: true }).waitFor({ state: "visible" });
          await people.getByRole("menuitem", { name: "星野葵", exact: true }).click();
          await expectEditor("Ema", "#memory-drawer");
          expect(await editor.locator("#editor-title").textContent()).toContain("星野葵");
          expect(await sharedEditor.evaluate((el: Element) => el.parentElement?.id)).toBe("step-teacher");
          expect(await editor.locator("#mem-title-input").inputValue()).toBe("");
          await editor.locator("#mem-title-input").fill("观星约定");
          await editor.locator("#mem-content-input").fill("周五晚上一起看星星。");
          await editor.locator("#btn-add-memory").click();
          await editor.locator("#memory-list").getByText("观星约定").waitFor({ state: "visible" });
          await closeEditor();
          await expectChat("Ema", emaDraft);
          await choose('[data-persona-id="hoshino-aoi"]');
          await expectChat("星野葵", "");
          await pick("查看", "塑造记录");
          await expectInspector("#step-train");
          await closeInspector();
          await pick("查看", "记忆档案");
          await expectInspector("#memory-drawer");
          await inspector.locator("#memory-list").getByText("观星约定").waitFor({ state: "visible" });
          await closeInspector();
        } finally {
          window.off("request", onRequest);
          window.context().off("page", onPage);
          await sharedEditor.dispose();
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
