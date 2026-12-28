# Choice

宿主把一项行动的说明和执行函数绑定在一起。角色用临时引用选择这项行动。

[use-ema](../packages/use-ema.md) · [`Choice`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L12) · [相关运行路径](../actor.md#任务与回复)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export type Choice = {
  label: string;
  run(check: () => void): unknown;
};
```

## 相关契约

[接口索引](index.md)
