import { AutoLLMClient, type UniEvent } from "@prismshadow/agenthub";

import { GlobalConfig, type EmbeddingConfig } from "../config";
import { ModelExecutionGuard } from "../llm/execution_guard";
import { resolveEmbeddingModelConfig } from "./embedding_models";
import {
  modelExecutionReservation,
  resolveModelProviderAdmission,
  type ModelCallsiteAdmission,
} from "../rb2/model-exit-registry/registry";

export interface EmbeddingVectorProbeResult {
  values: number[];
  dimensions: number;
}

export class EmbeddingClient {
  private readonly client: AutoLLMClient;
  private readonly config: ReturnType<typeof resolveEmbeddingModelConfig>;

  constructor(config: EmbeddingConfig) {
    this.config = resolveEmbeddingModelConfig(
      GlobalConfig.resolveRuntimeEmbeddingConfig(config),
    );
    this.client = new AutoLLMClient({
      model: this.config.model,
      apiKey: this.config.apiKey,
      baseUrl: this.config.baseUrl,
      clientType: this.config.clientType,
    });
  }

  async createEmbedding(
    dim: number | undefined,
    input: string,
    admission: ModelCallsiteAdmission,
  ): Promise<number[] | undefined> {
    if (GlobalConfig.isModelExecutionBlocked) {
      throw new Error(
        "Sandbox embedding calls are blocked: no maintained mock provider is available.",
      );
    }
    const registration = resolveModelProviderAdmission(admission);
    const embeddingContent = input.trim();
    if (!embeddingContent) {
      return undefined;
    }

    const dimensions = dim ?? this.config.dimensions;
    return await ModelExecutionGuard.global
      .execute(
        async (signal) => {
          const events: UniEvent[] = [];
          for await (const event of this.client.streamingResponse({
            messages: [
              {
                role: "user",
                content_items: [{ type: "text", text: embeddingContent }],
              },
            ],
            signal,
            config: {
              embedding_config:
                dimensions !== undefined ? { dimensions } : undefined,
            },
          })) {
            events.push(event);
          }

          return {
            vector: events
              .flatMap((event) => event.content_items)
              .find((item) => item.type === "embedding")?.embedding,
            usage: events.find((event) => event.usage_metadata)?.usage_metadata,
          };
        },
        undefined,
        modelExecutionReservation(
          registration,
          admission.naturalKey,
          Math.ceil(Buffer.byteLength(embeddingContent, "utf8") / 3),
          0,
        ),
        (result) => ({
          ...(result.usage?.prompt_tokens == null
            ? {}
            : { inputTokens: result.usage.prompt_tokens }),
          outputTokens: 0,
        }),
      )
      .then((result) => result.vector);
  }

  async probe(
    input = "EMA embedding probe",
  ): Promise<EmbeddingVectorProbeResult> {
    const exitId = "ema.settings.embedding-probe.embedding";
    const values = await this.createEmbedding(undefined, input, {
      exitId,
      kind: "embedding",
      naturalKey: `settings-probe:${input}`,
      stage: "production",
      stageApproval: `ema-stage-approval:production:${exitId}`,
    });
    if (!values?.length) {
      throw new Error("Embedding provider returned an empty vector.");
    }
    return {
      values,
      dimensions: values.length,
    };
  }
}
