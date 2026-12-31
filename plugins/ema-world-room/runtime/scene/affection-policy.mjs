// These are motor identifiers, not words to search for in conversation.
export const touches = Object.freeze(["hug", "pat", "kiss"]);
export const permits = (scope, kind) =>
  touches.includes(kind) && (scope === "all" || (scope === "side" && kind === "hug") || (scope === "gentle" && kind !== "hug"));
const clean = (text) =>
  (typeof text === "string" ? text : "")
    .trim()
    .replace(/[，,。！!？?～~、\s]+$/gu, "")
    .replace(/^(?:鱼鱼|Sakana|苍星怜|怜|Rei)[，, ]*/iu, "")
    .replace(/[，, ]/gu, "");
export const resumeTouch = (words) =>
  /^(可以主动靠近了|可以靠近了|恢复亲近|恢复主动亲近)$/.test(clean(words));

// Only a direct stop or refusal is a safety control. Match whole clauses:
// a question or a quotation containing a negative fragment is not a stop.
// No other phrasing (including an invitation) turns permission back on.
const stop = /^(?:停(?:止|下(?:来)?|一下|一停)?|放开我?|松开我?|放手|住手|收手|等等|等一下|够了|不要了?|不用了|不想了|算了吧?|取消|别这样|离我远点|(?:别|不要)继续|(?:有点)?不舒服)(?:吧|了)?$/u;
const refusal = /^(?:别|不要|不用|不想|不许|不可以|不准|不让|不愿意|拒绝|不能|停止|不需要|不)(?:再|继续)?(?:被|让)?你?(?:再|主动|来)?(?:拥抱|抱抱?|摸摸?|亲亲?|触?碰|靠近|过来|接触)我?(?:的?(?:头发?|脸颊?|手|身体))?(?:了|吧)?$/u;
export function stopWords(text) {
  if (typeof text !== "string") return false;
  return text.split(/[，,。！!？?；;\n]/u).some(line => {
    const request = clean(line).replace(/^(?:请|麻烦)?(?:我|你|我们)?(?:现在|今天|暂时)?(?:先|快|马上|还)?/u, "");
    return stop.test(request) || refusal.test(request);
  });
}
