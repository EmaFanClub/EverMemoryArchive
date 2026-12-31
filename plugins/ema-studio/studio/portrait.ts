import type { ModelData } from "./live2d.js";

type Change = { id: string; value: number; blend: "Add" | "Multiply" | "Overwrite" };
export interface Expression {
  name: string;
  changes: Change[];
}
export type Portrait = { model: ModelData; active: number[] };
type Ref = { Name?: unknown; File?: unknown; Action?: unknown };

// VTube Studio packs can declare buttons only in the sidecar, not in model3.
export async function readExpressions(manifest: File, files: readonly File[], declared: unknown) {
  const path = (f: File) => f.webkitRelativePath || f.name;
  const base = path(manifest).slice(0, -manifest.name.length);
  const name = manifest.name.replace(/(?:\.\d{3,5})?\.model3\.json$/i, "");
  const entries = new Map(files.map((f) => [path(f), f]));
  const sidecar = entries.get(base + name + ".vtube.json");
  const refs: Ref[] = [];
  if (sidecar && sidecar.size <= 1024 * 1024) {
    try {
      const doc = JSON.parse((await sidecar.text()).replace(/^\uFEFF/, ""));
      if (Array.isArray(doc?.Hotkeys))
        refs.push(
          ...doc.Hotkeys.slice(0, 126).filter((r: Ref) => r?.Action === "ToggleExpression"),
        );
    } catch {
      /* Optional inventory. Never let a malformed sidecar block the model. */
    }
  }
  if (Array.isArray(declared)) refs.push(...declared.slice(0, 96));
  const result: Expression[] = [];
  const seen = new Set<File>();
  for (const r of refs) {
    if (
      !r ||
      typeof r.File !== "string" ||
      typeof r.Name !== "string" ||
      !r.Name.trim() ||
      r.Name.length > 64
    )
      continue;
    if (/[:\\?#\0]|^\/|(?:^|\/)\.\.(?:\/|$)/.test(r.File) || !r.File.endsWith(".exp3.json"))
      continue;
    const file = entries.get(base + r.File.replace(/^\.\//, ""));
    if (!file || seen.has(file) || file.size > 65536) continue;
    seen.add(file);
    if (seen.size > 48) break;
    try {
      const doc = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      if (!Array.isArray(doc?.Parameters) || doc.Parameters.length > 128) continue;
      const changes: Change[] = [];
      for (const p of doc.Parameters) {
        if (
          !p ||
          typeof p.Id !== "string" ||
          p.Id.length > 128 ||
          !p.Id ||
          !Number.isFinite(p.Value)
        )
          continue;
        const blend = p.Blend ?? "Add";
        if (blend === "Add" || blend === "Multiply" || blend === "Overwrite")
          changes.push({ id: p.Id, value: p.Value, blend });
      }
      if (changes.length) result.push({ name: r.Name.trim(), changes });
    } catch {
      /* Ignore just this entry. */
    }
  }
  return result;
}

export function portraitKey(path: string, owner: string) {
  // Partition by browser origin (IndexedDB), proxied machine, project, agent, workbench and role.
  return JSON.stringify([path.split("/ui/")[0], owner]);
}

// Directory inputs may be OS-backed Files. Take a snapshot of referenced resources
// only, with synthetic names. No directory handles, path names, hotkey docs or scripts.
export async function snapshot(data: ModelData): Promise<ModelData> {
  const copy = async (f: File, name: string) =>
    new File([await f.arrayBuffer()], name, { type: f.type });
  return {
    name: data.name,
    moc: await copy(data.moc, "model.moc3"),
    physics: data.physics && (await copy(data.physics, "physics.json")),
    textures: await Promise.all(data.textures.map((f, i) => copy(f, i + ".png"))),
    groups: data.groups,
    expressions: data.expressions,
  };
}

export async function portraitStore(
  key: string,
  value?: Portrait | null,
): Promise<Portrait | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("ema-portrait-v1", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("roles");
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  });
  try {
    return await new Promise<Portrait | undefined>((resolve, reject) => {
      const t = db.transaction("roles", value === undefined ? "readonly" : "readwrite");
      const s = t.objectStore("roles");
      const request =
        value === undefined ? s.get(key) : value === null ? s.delete(key) : s.put(value, key);
      t.oncomplete = () => resolve(value === undefined ? request.result : undefined);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

// Consent is per import. No expression is auto-enabled on another person's model.
export function choosePortrait(
  data: ModelData,
  role: string,
): Promise<"apply" | "save" | "preview" | "cancel"> {
  const d = document.createElement("dialog");
  d.id = "ema-portrait-confirm";
  const native = data.expressions.some((x) => x.name === "去水印");
  d.innerHTML =
    '<form method="dialog"><header>本机形象<button value="cancel" aria-label="取消">×</button></header><strong></strong><p>仅为「<span></span>」保存在当前浏览器。下次打开对话时自动载入，不上传。</p>' +
    (native
      ? '<button class="ema-confirm-main" value="apply" id="ema-portrait-apply">启用「去水印」并记住</button>'
      : "") +
    '<button value="save" id="ema-portrait-save" class="' +
    (native ? "" : "ema-confirm-main") +
    '">' +
    (native ? "按原样记住" : "在本机记住") +
    "</button>" +
    '<button value="preview" id="ema-preview">仅本次预览</button></form>';
  d.querySelector("strong")!.textContent = data.name;
  d.querySelector("span")!.textContent = role;
  document.body.append(d);
  return new Promise((resolve) => {
    d.onclose = () => {
      d.remove();
      const v = d.returnValue;
      resolve(v === "apply" || v === "save" || v === "preview" ? v : "cancel");
    };
    d.showModal();
  });
}
