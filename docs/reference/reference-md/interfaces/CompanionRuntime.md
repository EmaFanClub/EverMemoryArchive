# CompanionRuntime

宿主接收来信、安排延后处理并协调后台整理的服务。

[use-ema](../packages/use-ema.md) · [`CompanionRuntime`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L64) · [相关运行路径](../resources.md)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`createCompanionRuntime`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L109)

## 源码声明

```ts
export interface CompanionRuntime {
  perceptionFor(id: string): { observe: ContextSink } & ReturnType<ReturnType<typeof responseAccess>["bind"]>;
  readonly inputBatcher: SimpleEmaInputBatcher;
  readonly deferManager: EmaChannelDeferManager;
  readonly microDreamCoordinators: Map<string, EmaMicroDreamCoordinator>;
  readonly activitySchedulers: Map<string, EmaActivityScheduler>;
  readonly personalMemoStores: Map<string, { dbPath: string; store: EmaPersonalMemoStore }>;
  readonly channelLastPersona: Map<string, string>;
  loadLatestConfig: () => EmaGlobalConfig;
  getOrCreatePersonalMemoStore: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ) => EmaPersonalMemoStore;
  getOrCreateActivityScheduler: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
    options?: { startTimer?: boolean },
  ) => EmaActivityScheduler | null;
  getOrCreateMicroDreamCoordinator: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ) => EmaMicroDreamCoordinator | null;
  dispatchToCompanion: (
    req: EmaWorldCompanionDispatchRequest,
  ) => Promise<EmaWorldCompanionDispatchResult | null>;
  enrichPendingMessage: (
    req: EmaWorldMediaEnrichRequest,
  ) => Promise<{ updatedInPlace: boolean } | null>;
  checkProactiveOutboundBrake: (
    req: ProactiveOutboundBrakeRequest,
  ) => ProactiveOutboundBrakeDecision;
  triggerWorldEvent: (event: CompanionWorldEventTrigger) => {
    accepted: boolean;
    scheduleId?: string;
    reason?: string;
  };
  start: () => void;
  dispose: () => void;
}
```

## 相关契约

声明中引用：[EmaWorldCompanionDispatchRequest](EmaWorldCompanionDispatchRequest.md) · [EmaWorldCompanionDispatchResult](EmaWorldCompanionDispatchResult.md) · [EmaWorldMediaEnrichRequest](EmaWorldMediaEnrichRequest.md)

[接口索引](index.md)
