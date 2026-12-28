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

export async function readOwner(id: string): Promise<string> {
  const owner = (await readPersona(id)).profile?.owner;
  if (typeof owner !== "string" || !owner.trim()) throw Error("未能核实当前称呼。");
  return owner;
}

type Profile = { owner: string; displayName?: string };

export async function saveProfile(id: string, before: Profile, after: Profile, check?: () => Promise<void>) {
  const owner = after.owner !== before.owner ? after.owner : undefined;
  const displayName = after.displayName !== before.displayName ? after.displayName : undefined;
  if (owner !== undefined && !validOwner(owner)) throw Error("请填写单行称呼，不要加括注。");
  if (owner === undefined && displayName === undefined) return;
  const expected = {
    owner: owner !== undefined ? before.owner : undefined,
    displayName: displayName !== undefined ? before.displayName : undefined,
  };
  if (check) await check();
  const saved = await personaResult(id, await fetch(apiUrl("persona/profile"), {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, owner, displayName, expected }),
  }));
  if ((owner !== undefined && saved.profile?.owner !== owner) ||
      (displayName !== undefined && saved.profile?.displayName !== displayName)) {
    throw Error("返回的资料与提交内容不符，请重新核对。");
  }
  const target = state.persona;
  if (state.currentId === id && target?.id === id && target.profile) {
    if (owner !== undefined) target.profile.owner = owner;
    if (displayName !== undefined) target.profile.displayName = displayName;
  }
}

export async function saveOwner(id: string, before: string, owner: string, check?: () => Promise<void>): Promise<void> {
  if (!before.trim() || before === owner) throw Error("请核对当前称呼并填写新的称呼。");
  return saveProfile(id, { owner: before }, { owner }, check);
}
