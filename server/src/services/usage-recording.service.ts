import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { configuredProviderPricing, type ProviderPricingRule } from "../config/provider-pricing";
import type { CompanyContext } from "../authorization/company-context";
import { UsageEventModel, type UsageEventDocument } from "../models/usage-event.model";
import { AppError, isDuplicateKeyError } from "../shared/errors";

const identifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/)
  .transform((value) => value.toLowerCase());

const metadataStringSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]*$/);

const metadataSchema = z
  .object({
    model: metadataStringSchema.optional(),
    modelVersion: metadataStringSchema.optional(),
    region: metadataStringSchema.optional(),
    httpStatus: z.number().int().min(100).max(599).optional(),
    completionStatus: z
      .enum([
        "in_progress",
        "requires_action",
        "completed",
        "failed",
        "cancelled",
        "incomplete",
        "budget_exceeded",
        "queued",
        "idle",
        "requires_continuation",
        "unknown",
      ])
      .optional(),
    retryCount: z.number().int().min(0).max(100).optional(),
    durationMs: z.number().finite().min(0).max(86_400_000).optional(),
    imageCount: z.number().int().min(0).max(1_000_000).optional(),
    videoDurationSeconds: z.number().finite().min(0).max(31_536_000).optional(),
    whatsappMessageCount: z.number().int().min(0).max(1_000_000).optional(),
    publishOperation: metadataStringSchema.optional(),
    assetCount: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict();

const usageInputSchema = z
  .object({
    provider: identifierSchema,
    service: identifierSchema,
    operation: identifierSchema,
    status: z.enum(["succeeded", "failed", "partial"]),
    requestCount: z.number().int().min(1).max(1_000_000).default(1),
    inputTokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    outputTokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    unitsConsumed: z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    operationId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/),
    metadata: metadataSchema.default({}),
  })
  .strict();

const actualCostSchema = z
  .object({
    amount: z.number().finite().min(0).max(1_000_000_000_000),
    currency: z.string().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
  })
  .strict();

const pricingRuleSchema = z
  .object({
    provider: identifierSchema,
    service: identifierSchema,
    version: z.string().trim().min(1).max(120),
    source: z.string().trim().min(1).max(300),
    verified: z.literal(true),
    currency: z.string().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
    inputTokenCostPerMillion: z.number().finite().min(0).max(1_000_000_000).optional(),
    outputTokenCostPerMillion: z.number().finite().min(0).max(1_000_000_000).optional(),
    unitCost: z.number().finite().min(0).max(1_000_000_000).optional(),
  })
  .strict()
  .superRefine((rule, context) => {
    if (
      rule.inputTokenCostPerMillion === undefined &&
      rule.outputTokenCostPerMillion === undefined &&
      rule.unitCost === undefined
    ) {
      context.addIssue({
        code: "custom",
        message: "A pricing rule must define at least one token or unit rate.",
      });
    }
  });

export interface RecordUsageEventInput {
  provider: string;
  service: string;
  operation: string;
  status: "succeeded" | "failed" | "partial";
  requestCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  unitsConsumed?: number;
  operationId: string;
  metadata?: Record<string, unknown>;
}

export interface ActualProviderCost {
  amount: number;
  currency: string;
}

export interface RecordUsageEventOptions {
  actualProviderCost?: ActualProviderCost;
  pricingRules?: readonly ProviderPricingRule[];
}

function stableMetadata(metadata: z.infer<typeof metadataSchema>) {
  return Object.fromEntries(
    Object.entries(metadata).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function makeIdempotencyHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function toDecimalAmount(amount: number): Types.Decimal128 {
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000_000) {
    throw new AppError(400, "invalid_provider_cost", "Provider cost is outside the supported range.");
  }
  return Types.Decimal128.fromString(amount.toFixed(8));
}

function findConfiguredCost(
  input: z.infer<typeof usageInputSchema>,
  rules: readonly ProviderPricingRule[],
): { amount: number; currency: string; version: string; source: string } | undefined {
  const parsedRules = z.array(pricingRuleSchema).parse(rules);
  const matches = parsedRules.filter(
    (rule) => rule.provider === input.provider && rule.service === input.service,
  );
  if (matches.length > 1) {
    throw new Error("Provider pricing configuration has duplicate provider/service rules.");
  }

  const rule = matches[0];
  if (!rule) return undefined;

  const amount =
    ((rule.inputTokenCostPerMillion ?? 0) * input.inputTokens +
      (rule.outputTokenCostPerMillion ?? 0) * input.outputTokens) /
      1_000_000 +
    (rule.unitCost ?? 0) * input.unitsConsumed;

  return {
    amount: Number(amount.toFixed(8)),
    currency: rule.currency,
    version: rule.version,
    source: rule.source,
  };
}

function assertSameIdempotentRequest(
  existing: UsageEventDocument,
  idempotencyHash: string,
): UsageEventDocument {
  if (existing.idempotencyHash !== idempotencyHash) {
    throw new AppError(
      409,
      "usage_idempotency_conflict",
      "The operation ID has already been used for a different usage event.",
    );
  }
  return existing;
}

export async function recordUsageEvent(
  companyContext: CompanyContext,
  rawInput: RecordUsageEventInput,
  options: RecordUsageEventOptions = {},
): Promise<{ event: UsageEventDocument; created: boolean }> {
  const input = usageInputSchema.parse(rawInput);
  const actualCost = options.actualProviderCost
    ? actualCostSchema.parse(options.actualProviderCost)
    : undefined;
  const configuredCost = actualCost
    ? undefined
    : findConfiguredCost(input, options.pricingRules ?? configuredProviderPricing);
  const costAmount = actualCost?.amount ?? configuredCost?.amount;
  const currency = actualCost?.currency ?? configuredCost?.currency;
  const providerCost = costAmount === undefined ? undefined : toDecimalAmount(costAmount);
  const costSource = actualCost
    ? "provider_reported"
    : configuredCost
      ? "configured_pricing"
      : undefined;
  const metadata = stableMetadata(input.metadata);
  const idempotencyHash = makeIdempotencyHash({
    ...input,
    metadata,
    providerCost: providerCost?.toString(),
    currency,
    costSource,
    pricingVersion: configuredCost?.version,
    pricingSource: configuredCost?.source,
  });
  const companyId = companyContext.company._id;

  const existing = await UsageEventModel.findOne({
    companyId,
    operationId: input.operationId,
  }).select("+idempotencyHash");
  if (existing) {
    return {
      event: assertSameIdempotentRequest(existing, idempotencyHash),
      created: false,
    };
  }

  const event = new UsageEventModel({
    companyId,
    provider: input.provider,
    service: input.service,
    operation: input.operation,
    status: input.status,
    requestCount: input.requestCount,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    unitsConsumed: input.unitsConsumed,
    ...(providerCost ? { providerCost } : {}),
    ...(currency ? { currency } : {}),
    ...(costSource ? { costSource } : {}),
    ...(configuredCost
      ? {
          pricingVersion: configuredCost.version,
          pricingSource: configuredCost.source,
        }
      : {}),
    operationId: input.operationId,
    idempotencyHash,
    metadata,
  });

  try {
    await event.save();
    return { event, created: true };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;

    const concurrentEvent = await UsageEventModel.findOne({
      companyId,
      operationId: input.operationId,
    }).select("+idempotencyHash");
    if (!concurrentEvent) throw error;
    return {
      event: assertSameIdempotentRequest(concurrentEvent, idempotencyHash),
      created: false,
    };
  }
}
