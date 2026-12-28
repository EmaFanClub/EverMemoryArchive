# ActorStatus

宿主对外报告的托管状态、当前活动和下次检查时间。角色在线与本轮能否发言是两项判断。

[use-ema](../packages/use-ema.md) · [`ActorStatus`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L18) · [相关运行路径](../boot.md#挂载与运行状态)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`ActorHost.status`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L103)

## 源码声明

```ts
export type ActorStatus = {
  state: "online" | "offline" | "paused" | "unmanaged" | "starting";
  activity?: string;
  attention?: string;
  reason?: string;
  nextAt?: number;
};
```

## 相关契约

[接口索引](index.md)
