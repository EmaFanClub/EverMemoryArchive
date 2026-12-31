/** Synchronous, one instance per running actor. Times are Unix seconds. */
export type Notebook = {
  observe(input:{at:number; kind:string; facts:Readonly<Record<string,unknown>>}):readonly string[]|undefined;
  record(receipt:{at:number; source:string; action:string; status:string;
    turn?:number|null; ticket?:string}):void;
};
/** prior() returns undefined when no World provides a notebook. */
export type AutonomousMemory = (owner:{id:string; prior():Notebook|undefined})=>Notebook|undefined;
export const autonomous: AutonomousMemory;
export function bindMemory<T extends {binding?:{persona:string}}>(
  loop:T, make?:AutonomousMemory|null, notebook?:(loop:T)=>Notebook
):Notebook|null;
