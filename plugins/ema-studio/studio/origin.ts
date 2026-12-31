import { apiUrl, editing, state, escapeHtml as esc } from "./state.js";
import { editFetch } from "./changes.js";
import { editFields, editorSignal, finishEdit } from "./panels.js";
import {
  describe,
  facets,
  descriptions,
  validTaste,
  type Facet,
  type Taste,
  type OriginState,
} from "@penguinharness/use-ema/companion-contract";

const template = (): Taste => ({ facets: [...facets], skipGags: true, seek: [], skip: [] });
const blank = (): Taste => ({ facets: [], skipGags: false, seek: [], skip: [] });

const names: Record<Facet, string> = {
  home: "自己的小世界",
  story: "读进故事里",
  sound: "喜欢听歌",
  wander: "顺着好奇心",
};
const sketch = `<svg aria-hidden="true" class="origin-art" viewBox="0 0 440 126" fill="none">
<defs>
<linearGradient id="leaves" x2="0" y2="1"><stop stop-color="#fff0c9"/><stop offset="1" stop-color="#c8a996"/></linearGradient>
<linearGradient id="desk"><stop stop-color="#524361" stop-opacity=".2"/><stop offset=".62" stop-color="#af7374" stop-opacity=".75"/><stop offset="1" stop-color="#544366" stop-opacity=".2"/></linearGradient>
</defs>
<path d="M0 104Q145 86 440 99V126H0" fill="url(#desk)"/>
<g fill="#f8dda9"><path d="M96 23q1 9 7 10-6 1-7 10-1-9-7-10 6-1 7-10M362 14l2 6 5 2-5 1-2 7-1-7-6-1 6-2Z"/><circle cx="212" cy="22" r="1.6"/><circle cx="58" cy="66" r="2"/><circle cx="402" cy="54" r="1.5"/></g>
<ellipse cx="235" cy="109" rx="144" ry="8" fill="#251f36" opacity=".6"/>
<g stroke="#f4ba94" opacity=".62"><path d="M52 88Q125 35 226 62T391 47"/><path d="M55 93Q125 40 226 67T391 52"/></g>
<path d="M153 38v-17l21-6v18" stroke="#ffdd9d" stroke-width="2"/><g fill="#ffdd9d"><ellipse cx="149" cy="38" rx="5" ry="3.5"/><ellipse cx="170" cy="33" rx="5" ry="3.5"/></g>
<path d="M265 81Q251 13 303 12Q351 10 350 77" stroke="#1c2640" stroke-width="12" stroke-linecap="round"/>
<path d="M262 65Q259 9 304 9Q343 8 349 57" stroke="#aabde7" stroke-width="4"/>
<g transform="rotate(-12 272 78)"><rect x="258" y="63" width="25" height="40" rx="12" fill="#8595c1"/><rect x="269" y="59" width="19" height="47" rx="9" fill="#25324f" stroke="#ebc48e" stroke-width="2"/></g>
<g transform="rotate(14 339 80)"><rect x="325" y="61" width="30" height="41" rx="12" fill="#889bc5"/><rect x="319" y="57" width="19" height="49" rx="9" fill="#212b48" stroke="#ebc48e" stroke-width="2"/><path d="M351 83q2 22 32 13" stroke="#9aafde" stroke-width="2"/></g>
<path d="M192 111Q139 105 92 110l21-35 170-2 17 36q-58-3-108 2" fill="#97565e" stroke="#403048" stroke-width="3"/>
<path d="M192 106Q143 100 100 106l18-40q49-10 77 6 38-17 77-7l20 40q-53-4-100 1" fill="url(#leaves)"/>
<path d="M193 105Q160 85 108 99l16-39q42-8 71 12 36-20 70-14l20 40q-45-9-92 7" fill="#ffedcb"/>
<path d="M193 105l2-33" stroke="#bb9683" stroke-width="2"/>
<g stroke="#cfa797" stroke-linecap="round"><path d="M133 68q26-4 46 6M130 74q24-4 48 6M127 80q23-4 49 5M125 86q20-4 30 0M210 74q26-12 45-8M210 80q26-12 48-8M212 85q26-11 49-8M214 90q14-6 29-6"/></g>
<path d="M242 60l16 53-6-3-3 6-14-55" fill="#b55256"/>
</svg>`;

let controller: AbortController | undefined;
const drafts = new Map<string, { rev: number; taste: Taste }>();
const root = () => document.getElementById("ema-origin-panel");
export function leaveOrigin() {
  controller?.abort();
  controller = undefined;
  const el = root();
  el?.querySelector("dialog")?.close();
  el?.replaceChildren();
}
export async function loadOrigin() {
  const el = root(),
    id = state.currentId;
  if (!el || !id || state.persona?.id !== id || !editing("step-origin")) return;
  leaveOrigin();
  controller = new AbortController();
  const { signal } = controller;
  const current = () => !signal.aborted && state.currentId === id && editing("step-origin");
  const url = apiUrl("persona/origin-taste?id=" + encodeURIComponent(id));
  const name = state.persona?.profile?.displayName || id;
  el.innerHTML = '<p role="status">正在读取出场设定…</p>';
  try {
    const r = await fetch(url, { signal, cache: "no-store" });
    if (!r.ok) throw Error();
    const doc: OriginState = await r.json();
    if (!current()) return;
    if (doc.id !== id || !Array.isArray(doc.editions)) throw Error();
    draw(el, doc, editFields());
  } catch {
    if (current()) {
      el.innerHTML =
        '<p role="alert">暂时无法读取设定。原角色没有变化。</p><button type="button">重新读取</button>';
      el.querySelector("button")!.onclick = () => void loadOrigin();
    }
  }
  function draw(panel: HTMLElement, doc: OriginState, fields: ReturnType<typeof editFields> = {}) {
    const bound = doc.editions[0]?.taste ?? null;
    const kept = drafts.get(id);
    const suggested = Object.keys(fields).length > 0;
    const seed =
      kept?.rev === doc.revision
        ? kept.taste
        : (bound ?? (id === "sakana-kawaii" && !doc.revision ? template() : blank()));
    panel.innerHTML = `
 <header class="ot-head"><span>${doc.revision ? "第 " + doc.revision + " 版 · " : ""}${bound ? "已应用" : "沿用原角色"}</span></header>
 <div class="ot-columns">
 <div class="ot-edit"><div class="ot-title"><h3>角色底色</h3><button type="button" data-preset>书页与耳机</button></div>
 <p>选一选独处时的样子。修订设定不会改写过去，聊天也不会改写这里。</p>
 <div class="ot-facets">${facets.map((key) => `<label><input type="checkbox" value="${key}"><span><b>${names[key]}</b><small>${descriptions[key]}</small></span></label>`).join("")}</div>
 <label class="ot-pass"><input type="checkbox" id="ot-pass">不主动找搞笑段子，保留自然的幽默</label>
 <details class="ot-terms"><summary>补充个人口味</summary>
 <label>多留意<input placeholder="例如：悬疑小说、室内乐" maxlength="108" id="ot-seek"></label>
 <label>通常略过<input placeholder="例如：整蛊合集" maxlength="108" id="ot-skip"></label>
 <small>用顿号分隔，每栏最多 6 个短词。</small></details>
 </div>
 <section class="ot-page">
 <h3>设定预览</h3>
 ${sketch}
 <div id="ot-preview" aria-live="polite"></div>
 <small>你可以为「${esc(name)}」填写想多留意或通常略过的主题。</small>
 </section></div>
 <footer class="ot-foot"><div><b id="ot-draft"></b><small>保留原有记忆和关系，不发送消息。</small></div>
 <div><button type="button" data-reset>还原</button><button type="button" data-apply class="ot-primary">核对并应用</button></div></footer>
 <p role="status" id="ot-note"></p>
 ${
   doc.revision
     ? `<details class="ot-versions"><summary>最近的版本 · ${doc.editions.length}</summary>
 ${doc.editions
   .map(
     (
       e,
       i,
     ) => `<div><p>第 ${e.revision} 版 · ${new Date(e.updated).toLocaleDateString()}<small>${e.taste ? esc(describe(e.taste).join("")) : "沿用原角色"}</small></p>
 ${i ? `<button type="button" data-edition="${i}">核对并恢复</button>` : ""}</div>`,
   )
   .join("")}
 ${bound ? '<button type="button" data-unset>停用出场补充</button>' : ""}</details>`
     : ""
 }
 <dialog aria-labelledby="ot-question"><h3 id="ot-question">应用到「${esc(name)}」？</h3>
 <small>当前 · ${bound ? "第 " + doc.revision + " 版" : "原角色"}</small><p>${bound ? esc(describe(bound).join("")) : "没有出场补充。"}</p>
 <small>确认后</small><p id="ot-next"></p>
 <small>设定不改写过去的经历。最近 8 版可恢复。</small>
 <div><button type="button" data-cancel>再想想</button><button type="button" class="ot-primary" data-confirm>确认应用</button></div></dialog>`;
    const get = <E extends HTMLElement = HTMLElement>(q: string) => panel.querySelector<E>(q)!;
    const boxes = Array.from(panel.querySelectorAll<HTMLInputElement>(".ot-facets input"));
    const seek = get<HTMLInputElement>("#ot-seek"),
      skip = get<HTMLInputElement>("#ot-skip"),
      pass = get<HTMLInputElement>("#ot-pass");
    const apply = get<HTMLButtonElement>("[data-apply]"),
      note = get("#ot-note");
    const words = (v: string) =>
      v
        .split(/[,，、\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
    const read = (): Taste => ({
      facets: boxes.filter((b) => b.checked).map((b) => b.value as Facet),
      skipGags: pass.checked,
      seek: words(seek.value),
      skip: words(skip.value),
    });
    function preview() {
      const t = read(),
        empty = JSON.stringify(t) === JSON.stringify(blank());
      const changed = JSON.stringify(t) !== JSON.stringify(bound ?? blank());
      const valid = validTaste(t);
      apply.disabled = !changed || !valid;
      get("#ot-draft").textContent = !changed
        ? "当前设定"
        : empty
          ? "请选择一项，或停用补充"
          : valid
            ? "草稿 · 尚未应用"
            : "请检查口味短词";
      note.textContent =
        valid || empty
          ? ""
          : "每栏最多 6 个短词，每个 1–16 字，仅限文字、数字、空格、间隔号或连字符，不要重复。";
      if (!suggested) {
        if (changed) drafts.set(id, { rev: doc.revision, taste: t });
        else drafts.delete(id);
      }
      get("#ot-preview").textContent = valid
        ? describe(t).join("\n")
        : empty
          ? "选择一项，或补充个人口味。"
          : "请先检查口味短词。";
    }
    function set(t: Taste) {
      for (const b of boxes) b.checked = t.facets.includes(b.value as Facet);
      seek.value = t.seek.join("、");
      skip.value = t.skip.join("、");
      pass.checked = t.skipGags;
      get<HTMLDetailsElement>(".ot-terms").open = !!(t.seek.length || t.skip.length);
      preview();
    }
    const dialog = get<HTMLDialogElement>("dialog");
    const confirm = get<HTMLButtonElement>("[data-confirm]");
    let pending: Taste | null = null;
    function review(t: Taste | null) {
      if (!current() || (t && !validTaste(t))) return;
      pending = t;
      get("#ot-next").textContent = t ? describe(t).join("") : "停用补充，沿用原角色。";
      dialog.showModal();
      get("[data-cancel]").focus();
    }
    get("[data-cancel]").onclick = () => dialog.close();
    apply.onclick = () => review(read());
    get("[data-preset]").onclick = () => set(template());
    get("[data-reset]").onclick = () => set(bound ?? blank());
    const off = get("[data-unset]");
    if (off) off.onclick = () => review(null);
    panel
      .querySelectorAll<HTMLElement>("[data-edition]")
      .forEach((el) => (el.onclick = () => review(doc.editions[Number(el.dataset.edition)].taste)));
    panel.querySelectorAll("input").forEach((el) => (el.oninput = preview));
    confirm.onclick = async () => {
      if (!current() || !dialog.open || confirm.disabled) return;
      confirm.disabled = true;
      get<HTMLButtonElement>("[data-cancel]").disabled = true;
      dialog.oncancel = (e) => e.preventDefault();
      try {
        const editor = editorSignal();
        const r = await editFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, revision: doc.revision, taste: pending, confirm: true }),
        });
        const next = await r.json();
        if (!current()) return;
        if (!r.ok || next.id !== id || !Array.isArray(next.editions)) throw Error();
        drafts.delete(id);
        dialog.close();
        draw(panel, next);
        get("#ot-note").textContent = pending ? "已应用出场补充。" : "已停用出场补充。";
        finishEdit(editor, true);
      } catch {
        if (current()) {
          dialog.close();
          note.innerHTML =
            '未能确认保存结果，请先核对当前版本。 <button type="button">重新加载</button>';
          note.querySelector("button")!.onclick = () => void loadOrigin();
          confirm.disabled = false;
          get<HTMLButtonElement>("[data-cancel]").disabled = false;
          dialog.oncancel = null;
        }
      }
    };
    if (!suggested) return set(seed);
    // Suggestions start from the applied edition, not an unrelated manual draft.
    const base = bound ?? blank();
    const chosen = typeof fields.facets === "string" ? words(fields.facets) : base.facets;
    set({
      facets: chosen.every((f): f is Facet => facets.includes(f as Facet)) ? chosen : base.facets,
      seek: typeof fields.seek === "string" ? words(fields.seek) : base.seek,
      skip: typeof fields.skip === "string" ? words(fields.skip) : base.skip,
      skipGags: typeof fields.skip_gags === "boolean" ? fields.skip_gags : base.skipGags,
    });
  }
}
