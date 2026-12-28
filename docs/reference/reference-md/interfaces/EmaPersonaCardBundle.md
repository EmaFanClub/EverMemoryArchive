# EmaPersonaCardBundle

角色卡插件返回的只读素材目录及来源包名。

[use-ema](../packages/use-ema.md) · [`EmaPersonaCardBundle`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L26) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/persona-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L1)

## 源码声明

```ts
export interface EmaPersonaCardBundle {
  /** Absolute path to the package's read-only persona directory (`persona.toml`, `script/`, `avatar.png`). */
  personaDir: string;
  /** Optional npm package name for attribution. */
  packageName?: string;
}
```

## 相关契约

[接口索引](index.md)
