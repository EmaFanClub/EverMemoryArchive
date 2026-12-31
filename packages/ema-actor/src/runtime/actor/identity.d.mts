export const ROOT: string;
export function installation(directory?: string): {actor:string; installed:boolean; state:string; persona:string};
export function stateHome(identity?: Pick<ReturnType<typeof installation>, "state" | "installed">): string;
type Grant = [string, {v:1; actor:string; space:string; source:string}];
export function privateGrant(home: string, root?: string | {root:string},
  options?: {state:string; persona:string}): Grant | null;
export function permitted(bound: Grant, request: unknown, now: number): boolean;
