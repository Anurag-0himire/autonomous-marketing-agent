import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";

export const USAGE_STATUSES = ["succeeded", "failed", "partial"] as const;
export type UsageStatus = (typeof USAGE_STATUSES)[number];

export type UsageCostSource = "provider_reported" | "configured_pricing";

export interface UsageMetadata {
  model?: string;
  modelVersion?: string;
  region?: string;
  httpStatus?: number;
  completionStatus?:
    | "in_progress"
    | "requires_action"
    | "completed"
    | "failed"
    | "cancelled"
    | "incomplete"
    | "budget_exceeded"
    | "queued"
    | "idle"
    | "requires_continuation"
    | "unknown";
  retryCount?: number;
  durationMs?: number;
  imageCount?: number;
  videoDurationSeconds?: number;
  whatsappMessageCount?: number;
  publishOperation?: string;
  assetCount?: number;
}

export interface UsageEventRecord {
  companyId: Types.ObjectId;
  provider: string;
  service: string;
  operation: string;
  status: UsageStatus;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  unitsConsumed: number;
  providerCost?: Types.Decimal128;
  currency?: string;
  costSource?: UsageCostSource;
  pricingVersion?: string;
  pricingSource?: string;
  operationId: string;
  idempotencyHash: string;
  metadata: UsageMetadata;
  createdAt: Date;
}

export type UsageEventDocument = HydratedDocument<UsageEventRecord>;

const usageEventSchema = new Schema<UsageEventRecord>(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: CompanyModel.modelName,
      required: true,
      immutable: true,
    },
    provider: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      immutable: true,
    },
    service: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      immutable: true,
    },
    operation: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      immutable: true,
    },
    status: { type: String, enum: USAGE_STATUSES, required: true, immutable: true },
    requestCount: { type: Number, required: true, min: 1, default: 1, immutable: true },
    inputTokens: { type: Number, required: true, min: 0, default: 0, immutable: true },
    outputTokens: { type: Number, required: true, min: 0, default: 0, immutable: true },
    unitsConsumed: { type: Number, required: true, min: 0, default: 0, immutable: true },
    providerCost: {
      type: Schema.Types.Decimal128,
      min: 0,
      immutable: true,
    },
    currency: { type: String, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
    costSource: {
      type: String,
      enum: ["provider_reported", "configured_pricing"],
      immutable: true,
    },
    pricingVersion: { type: String, trim: true, maxlength: 120, immutable: true },
    pricingSource: { type: String, trim: true, maxlength: 300, immutable: true },
    operationId: { type: String, required: true, trim: true, maxlength: 200, immutable: true },
    idempotencyHash: {
      type: String,
      required: true,
      select: false,
      immutable: true,
    },
    metadata: { type: Schema.Types.Mixed, required: true, default: {}, immutable: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    strict: "throw",
  },
);

usageEventSchema.pre("validate", function () {
  const hasCost = this.providerCost !== undefined && this.providerCost !== null;
  if (hasCost && (!this.currency || !this.costSource)) {
    this.invalidate("providerCost", "A recorded provider cost requires a currency and cost source.");
  }
  if (!hasCost && (this.currency || this.costSource || this.pricingVersion || this.pricingSource)) {
    this.invalidate("providerCost", "Cost metadata cannot be stored without a provider cost.");
  }
  if (
    this.costSource === "configured_pricing" &&
    (!this.pricingVersion || !this.pricingSource)
  ) {
    this.invalidate("pricingVersion", "Configured pricing requires a version and source.");
  }
});

usageEventSchema.pre("save", function () {
  if (!this.isNew) throw new Error("Usage events are append-only.");
});

usageEventSchema.index(
  { companyId: 1, operationId: 1 },
  { unique: true, name: "unique_company_usage_operation" },
);
usageEventSchema.index({ companyId: 1, createdAt: -1 }, { name: "company_usage_timeline" });
usageEventSchema.index(
  { companyId: 1, provider: 1, createdAt: -1 },
  { name: "company_usage_provider_timeline" },
);
usageEventSchema.index(
  { companyId: 1, service: 1, createdAt: -1 },
  { name: "company_usage_service_timeline" },
);

usageEventSchema.pre(
  [
    "updateOne",
    "updateMany",
    "findOneAndUpdate",
    "replaceOne",
    "findOneAndReplace",
    "deleteOne",
    "deleteMany",
    "findOneAndDelete",
  ],
  function () {
    throw new Error("Usage events are append-only.");
  },
);

export const UsageEventModel =
  (models.UsageEvent as Model<UsageEventRecord> | undefined) ??
  model<UsageEventRecord>("UsageEvent", usageEventSchema);
