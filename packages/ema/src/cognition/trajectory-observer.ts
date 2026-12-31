/**
 * Read-only role boundary. Observer data does not enter ActorTurn, change a
 * prompt, or affect a choice. No hidden scratch, fallback trace, dialogue,
 * page content or external command is a valid source.
 */
import {reviewTag, type ObserverFinding, type ReviewScope} from "#actor/cognition/trajectory-review.js";

export type ReviewVoice = "os" | "feeling" | "wish" | "note";
export interface ReviewMaterial extends ReviewScope {
  turn: number; at: number; kind: ReviewVoice; body: string;
}
export interface ObserverLexeme {
  label: string;
  aliases: readonly string[];
  /** Optional mapping in the world's broader concept dictionary, not a grant. */
  capability?: string;
}
export interface ObserverInput {
  source: string; at: number; kind: ReviewVoice; body: string;
}
export interface ObserverVerdict {
  source: string;
  topic?: string;
  intention?: string;
  capability?: string;
}
export type PrivateReviewer = (input: readonly ObserverInput[]) => Promise<readonly ObserverVerdict[]>;

const voice=new Set(["os","wish","note","feeling"]);
const validKey=(v:unknown):v is string=>typeof v==="string"&&/^[a-z][a-z0-9_]{0,39}$/.test(v);
const safeBody=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>1&&s.length<=240&&
  !/[\p{C}<>{}\x60]|https?:|www\.|@|\d{6}/iu.test(s);

/** No model required. Return catalogue concepts only, not excerpts. The
 * local reader can detect recurrence but cannot infer positive sentiment
 * from a mention, nor a wish from conversation. */
export function catalogReader(words: readonly ObserverLexeme[]): PrivateReviewer {
  return async items=>items.flatMap(item=>{
    const text=item.body.normalize("NFKC");
    const hits=words.filter(w=>w.aliases.some(a=>a.length>=2&&text.includes(a)));
    const match=hits.length===1?hits[0]:undefined;
    if(!match)return [];
    return [{ source:item.source,topic:match.label,...(item.kind==="wish"?
      {intention:match.label,capability:match.capability}:{}) }];
  });
}

/** A provider sees pseudonymous references and explicitly authored character
 * material only. Its output is a projection separate from the journal. */
export async function observeTrajectory(scope: ReviewScope, rows: readonly ReviewMaterial[],
  reviewer: PrivateReviewer, now: number):Promise<ObserverFinding[]> {
  if(!scope.actor||!scope.space||!Number.isSafeInteger(now))return [];
  const selected=rows.filter(e=>e.actor===scope.actor && e.space===scope.space &&
    voice.has(e.kind)&&Number.isSafeInteger(e.turn)&&e.turn>0&&Number.isSafeInteger(e.at)&&
    e.at<=now&&e.at>now-30*86400&&safeBody(e.body));
  if(!selected.length)return [];
  const refs=new Map<string,ReviewMaterial>();
  const input=selected.map((row,i)=>{
    const source="e"+i;
    refs.set(source,row);
    return {source,at:row.at,kind:row.kind,body:row.body};
  });
  const decisions=await reviewer(input);
  const results=new Map<number,ObserverFinding>();
  for(const item of decisions){
    const origin=refs.get(item?.source);
    if(!origin)continue;
    const topic=reviewTag(item.topic),intention=reviewTag(item.intention);
    const current=results.get(origin.turn)??{turn:origin.turn};
    if(topic&&!current.topic)current.topic=topic;
    if(intention&&["wish","os"].includes(origin.kind)&&!current.desire){
      current.desire={label:intention};
      if(validKey(item.capability))current.desire.skill=item.capability;
    }
    if(current.desire||current.topic)results.set(origin.turn,current);
  }
  return [...results.values()];
}
