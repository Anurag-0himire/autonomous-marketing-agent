import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env";

const REQUEST_TIMEOUT_MS = 30_000;

export type GeminiFailureKind =
  | "not_configured"
  | "rate_limited"
  | "invalid_response"
  | "provider_rejected"
  | "network_failure";

export interface GeminiTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface GeminiGenerationConfig {
  maxOutputTokens: number;
  seed?: number;
  thinkingLevel?: "minimal" | "low" | "medium" | "high" | "xhigh";
}

export interface GeminiTextRequest {
  systemInstruction: string;
  userPrompt: string;
  generationConfig: GeminiGenerationConfig;
  responseFormat?: { schema: Record<string, unknown> };
}

export interface GeminiTextResult extends GeminiTokenUsage {
  text: string;
  model: string;
}

interface GeminiProviderConfig {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

export interface GeminiExecutorConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export type GeminiExecutor = (
  config: GeminiExecutorConfig,
  request: GeminiTextRequest,
) => Promise<GeminiTextResult>;

export class GeminiProviderError extends Error {
  constructor(
    public readonly kind: GeminiFailureKind,
    public readonly usage?: GeminiTokenUsage,
    public readonly providerStatus?: number,
  ) {
    super("Gemini text generation failed.");
    this.name = "GeminiProviderError";
  }
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : undefined;
}

function tokenUsage(value: unknown): GeminiTokenUsage {
  if (typeof value !== "object" || value === null) return {};
  const usage = value as Record<string, unknown>;
  const inputTokens = tokenCount(usage.total_input_tokens);
  const outputTokens = tokenCount(usage.total_output_tokens);
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

function statusCodeFrom(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return undefined;
  }
  const status = error.status;
  return typeof status === "number" && Number.isInteger(status) ? status : undefined;
}

async function executeWithGoogleSdk(
  config: GeminiExecutorConfig,
  request: GeminiTextRequest,
): Promise<GeminiTextResult> {
  const client = new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: { timeout: config.timeoutMs },
  });
  const generationConfig = {
    max_output_tokens: request.generationConfig.maxOutputTokens,
    ...(request.generationConfig.seed === undefined
      ? {}
      : { seed: request.generationConfig.seed }),
    ...(request.generationConfig.thinkingLevel === undefined
      ? {}
      : { thinking_level: request.generationConfig.thinkingLevel }),
  };
  const response = await client.interactions.create(
    {
      model: config.model,
      input: request.userPrompt,
      system_instruction: request.systemInstruction,
      generation_config: generationConfig,
      ...(request.responseFormat
        ? {
            response_format: {
              type: "text" as const,
              mime_type: "application/json" as const,
              schema: request.responseFormat.schema,
            },
          }
        : {}),
      store: false,
    },
    { timeout_ms: config.timeoutMs },
  );
  const usage = tokenUsage(response.usage);
  const text = response.output_text;
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new GeminiProviderError("invalid_response", usage);
  }
  return { text, model: config.model, ...usage };
}

export class GeminiProviderAdapter {
  private readonly config: GeminiProviderConfig;
  private readonly executor: GeminiExecutor;

  constructor(
    config: GeminiProviderConfig = {
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL,
    },
    executor: GeminiExecutor = executeWithGoogleSdk,
  ) {
    this.config = config;
    this.executor = executor;
  }

  get modelName(): string {
    return this.config.model?.trim() || "unconfigured";
  }

  async generateText(request: GeminiTextRequest): Promise<GeminiTextResult> {
    const apiKey = this.config.apiKey?.trim();
    const model = this.config.model?.trim();
    if (!apiKey || !model) {
      throw new GeminiProviderError("not_configured");
    }

    const timeoutMs = this.config.timeoutMs ?? REQUEST_TIMEOUT_MS;
    try {
      const result = await this.executor({ apiKey, model, timeoutMs }, request);
      if (typeof result.text !== "string" || result.text.trim().length === 0) {
        throw new GeminiProviderError("invalid_response", {
          ...(tokenCount(result.inputTokens) === undefined
            ? {}
            : { inputTokens: tokenCount(result.inputTokens) }),
          ...(tokenCount(result.outputTokens) === undefined
            ? {}
            : { outputTokens: tokenCount(result.outputTokens) }),
        });
      }
      return {
        ...result,
        model,
        ...(tokenCount(result.inputTokens) === undefined
          ? { inputTokens: undefined }
          : { inputTokens: tokenCount(result.inputTokens) }),
        ...(tokenCount(result.outputTokens) === undefined
          ? { outputTokens: undefined }
          : { outputTokens: tokenCount(result.outputTokens) }),
      };
    } catch (error) {
      if (error instanceof GeminiProviderError) throw error;

      const status = statusCodeFrom(error);
      if (status === 429) {
        throw new GeminiProviderError("rate_limited", undefined, status);
      }
      if (status !== undefined && status >= 400 && status < 500) {
        throw new GeminiProviderError("provider_rejected", undefined, status);
      }
      if (status !== undefined && status >= 500) {
        throw new GeminiProviderError("network_failure", undefined, status);
      }
      throw new GeminiProviderError("network_failure");
    }
  }
}

export const geminiProvider = new GeminiProviderAdapter();
