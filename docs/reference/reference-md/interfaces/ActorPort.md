# ActorPort

宿主启动常驻角色后取得的本地端口。它转交来信通知和房间请求，也可订阅现场变化。

[ema](../packages/ema.md) · [`ActorPort`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/managed.d.mts#L17) · [相关运行路径](../actor.md)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`startActor`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/managed.mjs#L37)

## 源码声明

```ts
export type ActorPort = {
  readonly directory:string;
  readonly source:string;
  readonly key:string;
  input(ref:string, stage:string):void;
  notice(world:string, valid:()=>boolean):()=>void;
  world(request:object):Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown}>;
  refresh():void;
  room(packet:object):Promise<unknown>;
  watch(listener:(frame:object|null)=>void):()=>void;
};
```

## 相关契约

[接口索引](index.md)
