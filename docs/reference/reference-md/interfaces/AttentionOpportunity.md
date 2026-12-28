# AttentionOpportunity

判断结果：有关联、多项变化或暂无机会，并列出匹配的线索。

[ema](../packages/ema.md) · [`AttentionOpportunity`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/world-attention.ts#L29) · [相关运行路径](../attention.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface AttentionOpportunity {
  kind: "related" | "group" | "none";
  links: AttentionLink[];
}
```

## 相关契约

[接口索引](index.md)
