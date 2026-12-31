import { editFetch } from "./changes.js";
import { apiUrl, state } from "./state.js";
import type { PersonaDetail } from "./types.js";

export function validOwner(text: string) {
  // The host strips a parenthetical explanation when reading the label back.
  return !!text && text === text.trim() && !/[\x00-\x1f\x7f\x85\u2028\u2029(（]/.test(text);
}

async function personaResult(id: string, response: Response): Promise<PersonaDetail> {
  const data = await response.json();
  if (!response.ok || data?.success === false) throw Error(data?.error || "无法核实伙伴资料。");
  if (data?.persona?.id !== id || (data.persona.profile?.id ?? id) !== id) {
    throw Error("返回的伙伴与所选伙伴不符。");
  }
  return data.persona;
}

export async function readPersona(id: string, signal?: AbortSignal) {
  if (!id.trim()) throw Error("未指定伙伴。");
  return personaResult(id, await fetch(apiUrl("persona?id=" + encodeURIComponent(id)), {
    cache: "no-store", redirect: "error", signal,
  }));
}

type Profile = { owner: string; displayName?: string };

export async function saveProfile(id: string, before: Profile, after: Profile) {
  const owner = after.owner !== before.owner ? after.owner : undefined;
  const displayName = after.displayName !== before.displayName ? after.displayName : undefined;
  if (owner !== undefined && !validOwner(owner)) throw Error("请填写单行称呼，不要加括注。");
  if (owner === undefined && displayName === undefined) throw Error("资料没有变化。");
  const expected = {
    owner: owner !== undefined ? before.owner : undefined,
    displayName: displayName !== undefined ? before.displayName : undefined,
  };
  const target = state.persona;
  const saved = await personaResult(id, await editFetch(apiUrl("persona/profile"), {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, owner, displayName, expected }),
  }));
  if ((owner !== undefined && saved.profile?.owner !== owner) ||
      (displayName !== undefined && saved.profile?.displayName !== displayName)) {
    throw Error("返回的资料与提交内容不符，请重新核对。");
  }
  if (state.persona === target && state.currentId === id && target?.id === id && target.profile) {
    if (owner !== undefined) target.profile.owner = owner;
    if (displayName !== undefined) target.profile.displayName = displayName;
  }
}
