# WorldObservation

常驻角色交给前台的一次观察。现场事实、可联系的对象与可选行动可以同时出现。注意力选中的变化另作联想线索，接单后才可用。

[ema](../packages/ema.md) · [`WorldObservation`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/managed.d.mts#L5) · [相关运行路径](../actor.md)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export type WorldObservation = {
  valid?():boolean; submitted?():void;
  /** Selected changes for private recall on submission, not another prompt. */
  association?:string;
  recipient?:{
    current():ContactTarget | undefined;
    targets:{label:string;post(text:string):ActionReceipt}[];
  };
  current?():{offers:WorldObjectRef[];receipt?:ActionReceipt}|undefined;
  act(id:string):Promise<ActionReceipt>;
  event:ActorEvent; offers:WorldObjectRef[]; contact?:string; facts?:unknown;
};
```

## 相关契约

[接口索引](index.md)
