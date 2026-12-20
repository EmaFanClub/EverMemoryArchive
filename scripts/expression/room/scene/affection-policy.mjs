// Only the local owner enables unsolicited contact. An invitation is a
// capability for one specific action; it never widens a standing permission.
export const touches = ["hug", "pat", "kiss"];
export const permits = (scope, kind) =>
  touches.includes(kind) && (scope === "all" || (scope === "side" && kind === "hug") || (scope === "gentle" && kind !== "hug"));
const clean = (text) =>
  text
    .trim()
    .replace(/[，,。！!？?～~、\s]+$/gu, "")
    .replace(/^(?:鱼鱼|Sakana|苍星怜|怜|Rei)[，, ]*/iu, "")
    .replace(/[，, ]/gu, "");
export const resumeTouch = (words) =>
  /^(可以主动靠近了|可以靠近了|恢复亲近|恢复主动亲近)$/.test(clean(words));
export function stopWords(text) {
  return (
    /^(?:停|停止|停一下|先停下?|快停下?|请停一下|算了吧|先不要|请放开|放手|停下来|别过来|别碰我|停下|停一停|等一下|先等等|够了|不要|不用了|算了|取消|先别过来|请?松开我?|放开我?|先放开|住手|收手|不要了|不想了)$/.test(
      clean(text),
    ) ||
    /(?:别|不要|不用|不想|不许|不可以|先不|不准|不让|不愿意|拒绝|不能|停止|不需要|还不想).{0,8}(?:亲|抱|碰|摸|靠近|过来|接触)|(?:松开我|放开我|请停下|别这样|离我远点|不舒服|放手|快松开|先松开|别继续|不要继续)/.test(
      text,
    )
  );
}
