/** Actor action port. Host-owned definitions and observation are never derived
 * from dialogue. A menu is evidence, NOT authority. No dependency on a model,
 * a renderer, any particular World, or even a Node runtime. */
export type ActionBlock = "permission" | "offline" | "busy" | "location" | "occupied" |
  "requires_partner" | "requires_owner" | "not_needed" | "unsupported" | "paused";
export type ActionReason = ActionBlock | "changed" | "expired" | "unknown" | "interrupted" |
  "unconfirmed" | "failed" | "no_choice" | "declined";
export type ActionStage = "offered" | "selected" | "started" | "contact" |
  "completed" | "cancelled" | "rejected" | "failed" | "skipped";
export interface ActionDefinition {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  /** Required for protected operations. Status is read-only; discovery
   * cannot grant, request, or extend a permission. */
  readonly permission?: { readonly provider: string; readonly scope: string };
}
export interface WorldActionAccess {
  status(provider: string): { connected: boolean; permissions: Record<string, string> };
}
export interface ActionObservation {
  actor: string;
  revision: string | number;
  /** Optional host-only stamps for transient actions. Each stamp covers all
   * facts required by that action, not unrelated transport revisions.
   * Permissions, live availability and the original offer are still checked. */
  readonly actionKeys?: Readonly<Record<string,string>>;
  /** Absence is not a grant. Only explicit true enables a registered skill. */
  availability(id: string): true | ActionBlock;
}
export interface ActionMenu {
  readonly world: string;
  readonly available: readonly string[];
  readonly blocked: Readonly<Record<string, ActionBlock>>;
}
export interface ActionReceipt {
  readonly world: string;
  readonly stage: ActionStage;
  readonly id?: string;
  readonly reason?: ActionReason;
}
export interface ActorActionTurn {
  readonly menu: ActionMenu;
  readonly receipt: ActionReceipt;
  /** Consume at most one choice, including refusal. Only the host owns start.
   * For asynchronous preparation recheck immediately before the effect.
   * Protected effects must still use the host's WorldAccessPort.perform. */
  choose(id: unknown, start: (id: string, check: () => boolean) => boolean): ActionReceipt;
  report(stage: "contact" | "completed" | "failed" | "cancelled", reason?: ActionReason): ActionReceipt;
}
const valid = (s: string) => typeof s === "string" && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(s);
const blocks = new Set(["permission","offline","busy","location","occupied","requires_partner",
  "requires_owner","not_needed","unsupported","paused"]);
const reasons = new Set([...blocks,"changed","expired","unknown","interrupted","unconfirmed","failed","no_choice","declined"]);

export interface TurnOptions {
  now?: () => number; ttlMs?: number; onReceipt?: (r:ActionReceipt)=>void;
}
export interface WorldActionProvider {
  observe(actor:string):Omit<ActionObservation,"actor">;
  /** Return true only once started. Later report the observed outcome. */
  start(actor:string,id:string,check:()=>boolean,report:ActorActionTurn["report"]):boolean;
}
/** A world-scoped noun, not an action, capability or DOM selector. Only the
 * adapter constructs these; no visitor markup is parsed to resolve a noun. */
export type WorldObjectRef = Readonly<{id:string;label:string}>;
export type WorldFact = readonly (string|WorldObjectRef)[];
const escapeText=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
export function worldRefTag(ref:WorldObjectRef):string {
  if(!valid(ref.id)||!ref.label.trim()||ref.label.length>80||/[\u0000-\u001f]/.test(ref.label))
    throw Error("Invalid world reference");
  return '<X id="'+ref.id+'">'+escapeText(ref.label)+'</X>';
}
export function describeWorldFacts(rows:readonly WorldFact[]):string {
  return rows.map(row=>row.map(part=>typeof part==="string"?escapeText(part):worldRefTag(part)).join("")).join("\n");
}
function actionLabel(d:ActionDefinition,ref?:WorldObjectRef){
  if(!ref)return d.label;
  const at=d.label.indexOf(ref.label);
  return at<0?d.label+"→"+worldRefTag(ref):
    d.label.slice(0,at)+worldRefTag(ref)+d.label.slice(at+ref.label.length);
}

export function describeWorldActions(world:string, catalog:readonly ActionDefinition[],
    menu:Pick<ActionMenu,"available">, includeKnown=true, target?:(id:string)=>WorldObjectRef|undefined){
  const ids=new Set(menu.available);
  const enabled=catalog.filter(d=>ids.has(d.id)).map(d=>d.id+"="+actionLabel(d,target?.(d.id)));
  const other=catalog.filter(d=>!ids.has(d.id)).map(d=>d.label);
  return [
    world+" 此刻可选："+(enabled.join("，")||"无"),
    includeKnown&&other.length?"知道但本轮不可执行（有些需另一执行端或另行授权）："+other.join("、"):"",
  ].filter(Boolean).join("\n");
}
export class WorldActionRegistry {
  readonly world: string;
  #access?: WorldActionAccess;
  #definitions = new Map<string, ActionDefinition>();
  #generation = 0;
  #disposed = false;
  #binding?: WorldActionProvider;
  /** World-owned adapter; the host supplies the actor and routes the choice.
   * No raw input, URL, argument bag or client-chosen executor is accepted. */
  bind(provider: WorldActionProvider) {
    if(this.#disposed || this.#binding) throw Error("already bound");
    this.#binding=provider;
    this.#generation++;
    return {dispose:()=>{
      if(this.#binding===provider){this.#binding=undefined;this.#generation++;}
    }};
  }
  offer(actor:string, options:TurnOptions={}) {
    const provider=this.#binding;
    if(!provider || !actor || this.#disposed)return;
    const turn=this.open(()=>({...provider.observe(actor),actor}),options);
    return Object.freeze({
      menu:turn.menu,
      description:describeWorldActions(this.world,this.catalog(),turn.menu),
      get receipt(){return turn.receipt;},
      choose:(id:unknown)=>turn.choose(id,(key,check)=>provider.start(actor,key,check,turn.report))
    });
  }
  constructor(world: string, access?: WorldActionAccess) {
    if (typeof world!=="string" || !world.trim() || world.length>128 || /[\r\n<>]/.test(world)) throw Error("invalid world");
    this.world = world;
    this.#access = access;
  }
  register(definitions: readonly ActionDefinition[]) {
    const add = new Map<string, ActionDefinition>();
    if (this.#disposed || definitions.length + this.#definitions.size > 256) throw Error("invalid mount");
    for (const d of definitions) {
      if (!valid(d.id) || !valid(d.group) || typeof d.label !== "string" || !d.label.trim() ||
          d.label.length > 96 || /[<>\r\n]/.test(d.label) || add.has(d.id) || this.#definitions.has(d.id) ||
          d.permission && (!valid(d.permission.provider) || !valid(d.permission.scope))) throw Error("invalid capability");
      add.set(d.id, Object.freeze({id:d.id, group:d.group, label:d.label,
        ...(d.permission ? {permission:Object.freeze({...d.permission})} : {})}));
    }
    for (const [id,d] of add) this.#definitions.set(id,d);
    this.#generation++;
    return {dispose: () => {
      for (const [id,d] of add) if (this.#definitions.get(id)===d) {
        this.#definitions.delete(id); this.#generation++;
      }
    }};
  }
  dispose() { this.#generation++; this.#definitions.clear(); this.#disposed=true; }
  catalog(): readonly ActionDefinition[] { return Object.freeze([...this.#definitions.values()]); }
  #allowed(o: ActionObservation, d: ActionDefinition): true | ActionBlock {
    if (d.permission) {
      const {provider,scope}=d.permission;
      try {
        const grant=this.#access?.status(provider);
        if (!grant?.connected || grant.permissions[scope]!=="granted") return "permission";
      } catch { return "permission"; }
    }
    try {
      const state=o.availability(d.id);
      return state===true ? true : blocks.has(state) ? state : "unsupported";
    } catch { return "offline"; }
  }
  inspect(o: ActionObservation): ActionMenu {
    const available:string[]=[], blocked:Record<string,ActionBlock>=Object.create(null);
    for (const d of this.#definitions.values()) {
      const state=this.#allowed(o,d);
      if (state===true) available.push(d.id);
      else blocked[d.id]=state;
    }
    return Object.freeze({world:this.world,available:Object.freeze(available),blocked:Object.freeze(blocked)});
  }
  open(observe: () => ActionObservation, options: TurnOptions = {}): ActorActionTurn {
    const now=options.now ?? Date.now, start=now(), ttl=options.ttlMs ?? 60000;
    const generation=this.#generation, world=this.world;
    const initial=observe(), {actor,revision}=initial;
    if (this.#disposed || !actor || !Number.isFinite(start) || !Number.isFinite(ttl) || ttl<=0 ||
        !(typeof revision==="string" && revision.length || Number.isSafeInteger(revision))) throw Error("invalid turn");
    const menu=this.inspect(initial);
    // Snapshot strings, not an adapter's mutable map. Protected operations
    // and actions without a stamp retain the full revision fence.
    const stamps=new Map<string,string>();
    if(initial.actionKeys)for(const id of menu.available){
      const stamp=initial.actionKeys[id];
      if(!this.#definitions.get(id)?.permission && Object.hasOwn(initial.actionKeys,id) &&
          typeof stamp==="string" && stamp.length)stamps.set(id,stamp);
    }
    let receipt:ActionReceipt=Object.freeze({world,stage:"offered"});
    let selected:ActionDefinition|undefined;
    const emit=(stage:ActionStage, reason?:ActionReason) => {
      receipt=Object.freeze({world,stage,...(selected?{id:selected.id}:{}),
        ...(reason?{reason:reasons.has(reason)?reason:"failed" as const}:{})});
      try { options.onReceipt?.(receipt); } catch { /* diagnostics must not retry an action */ }
      return receipt;
    };
    const check=():ActionReason|undefined=>{
      try {
        const age=now()-start;
        if (!Number.isFinite(age)||age<0||age>=ttl) return "expired";
        if (!selected || generation!==this.#generation) return "changed";
        const live=observe();
        if (live.actor!==actor) return "changed";
        const stamp=stamps.get(selected.id);
        if(stamp===undefined){
          if(live.revision!==revision)return "changed";
        }else if(!live.actionKeys || !Object.hasOwn(live.actionKeys,selected.id) ||
            live.actionKeys[selected.id]!==stamp)return "changed";
        const why=this.#allowed(live,selected);
        if (why!==true) return why;
        return undefined;
      } catch {return "offline";}
    };
    return Object.freeze({
      menu, get receipt(){ return receipt; },
      choose:(id:unknown, execute:(id:string,check:()=>boolean)=>boolean)=>{
        if (receipt.stage!=="offered") return receipt;
        if (id==null) return emit("skipped","no_choice");
        if (typeof id!=="string" || !(selected=this.#definitions.get(id))) return emit("rejected","unknown");
        if (!menu.available.includes(id)) return emit("rejected",menu.blocked[id]??"changed");
        emit("selected");
        const why=check();
        if (why) return emit("rejected",why);
        try {
          const ok=execute(id,()=>["selected","started"].includes(receipt.stage)&&!check());
          return ok===true ? emit("started") : emit("failed","failed");
        } catch {return emit("failed","failed");}
      },
      report:(stage:"contact"|"completed"|"failed"|"cancelled",reason?:ActionReason)=>{
        if (!["started","contact"].includes(receipt.stage) ||
            !["contact","completed","failed","cancelled"].includes(stage) || stage===receipt.stage) return receipt;
        if (generation!==this.#generation) return emit("cancelled","changed");
        return emit(stage,reason);
      },
    });
  }
}