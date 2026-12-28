# EmaPersonaCardContribution

工坊展示角色卡所需的标识、名称和简介。

[use-ema](../packages/use-ema.md) · [`EmaPersonaCardContribution`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L12) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/persona-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L1)

## 源码声明

```ts
export interface EmaPersonaCardContribution {
  /** Persona directory and API identifier (e.g. `"aoi_rei"`, `"sakana-kawaii"`). */
  personaId: string;
  /** Short canonical character name (e.g. `"苍星怜"`, `"大肥鱼"`). */
  name: string;
  /** Display name shown in the Studio companion selector. */
  displayName: string;
  /** Optional short description for the character card. */
  description?: string;
  /** Optional npm package name contributing this persona card. */
  packageName?: string;
}
```

## 相关契约

本册中引用它的声明：[EmaPersonaRegistrySlots](EmaPersonaRegistrySlots.md)

[接口索引](index.md)
