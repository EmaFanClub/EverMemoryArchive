# LiveConversationTurn

后台整理的一轮输入。在线路径按已提交的外部交谈分批，分别保留来信、确认的发言和可选的私有表达。

[ema](../packages/ema.md) · [`LiveConversationTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/types.ts#L328) · [相关运行路径](../memory.md#后台整理与回忆索引)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`liveItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/turn-evidence.ts#L82)

## 源码声明

```ts
export interface LiveConversationTurn {
  /** End cursor: message count in the Actor log, turn count in a replay. */
  turnIndex: number;
  /** Stable turn identifier, e.g. "session-619e98db#turn-004" */
  turnId: string;
  /** ISO-8601 timestamp when the user message arrived */
  timestamp: string;
  /** Parsed sender display name or user ID */
  sender: string;
  /** Present when built from the committed Actor log, not a formatted trace. */
  speech?: SpeechSource;
  /** Normalized World from a trusted input or a committed receipt. */
  world?: string;
  /** Parsed channel or world context (e.g. "qq:group:2000000001", "direct") */
  channel: string;
  /** A wake, a batch or an unknown speaker cannot attest a personal follow-up. */
  ambiguousSource?: true;
  /** Resolved locally while reading the Actor log; never export the sender ID. */
  sameSourceAsPrevious?: boolean;
  /** User input text */
  inputText: string;
  /** Online: the note saved with the first confirmed post, if any. Trace replay reads the recorded private expression. */
  latentOS: string;
  /** Online: confirmed posts in this batch. Trace replay uses routed receipts or the recorded local speech. */
  actionText: string;
}
```

## 相关契约

[接口索引](index.md)
