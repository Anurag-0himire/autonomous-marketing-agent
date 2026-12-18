import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CampaignModel } from "./campaign.model";
import { CompanyModel } from "./company.model";
import { POSTER_MIME_TYPES, type PosterMimeType } from "../types/poster";

export const CAMPAIGN_POSTER_STATUSES = [
  "queued",
  "generating",
  "ready",
  "failed",
] as const;
export type CampaignPosterStatus = (typeof CAMPAIGN_POSTER_STATUSES)[number];

export const CAMPAIGN_POSTER_FAILURE_CODES = [
  "generation_failed",
  "generation_timeout",
  "composition_failed",
  "invalid_output",
  "storage_failed",
  "interrupted",
  "persistence_failed",
] as const;
export type CampaignPosterFailureCode = (typeof CAMPAIGN_POSTER_FAILURE_CODES)[number];

export const CAMPAIGN_POSTER_ASPECT_RATIOS = ["1:1", "4:5"] as const;
export type CampaignPosterAspectRatio = (typeof CAMPAIGN_POSTER_ASPECT_RATIOS)[number];

export interface CampaignPosterRecord {
  companyId: Types.ObjectId;
  campaignId: Types.ObjectId;
  campaignDayId: Types.ObjectId;
  version: number;
  status: CampaignPosterStatus;
  provider: string;
  model: string;
  storageKey: string;
  mimeType?: PosterMimeType;
  width?: number;
  height?: number;
  createdBy: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  activeGeneration: boolean;
  baseCurrentPosterId?: Types.ObjectId;
  failureCode?: CampaignPosterFailureCode;
  layoutId?: string;
  compositionVersion?: string;
  outputAspectRatio?: CampaignPosterAspectRatio;
  brandProfileUpdatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type CampaignPosterDocument = HydratedDocument<CampaignPosterRecord>;

const storageKeyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const campaignPosterSchema = new Schema<CampaignPosterRecord>(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: CompanyModel.modelName,
      required: true,
      immutable: true,
    },
    campaignId: {
      type: Schema.Types.ObjectId,
      ref: CampaignModel.modelName,
      required: true,
      immutable: true,
    },
    campaignDayId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    version: { type: Number, required: true, min: 1, immutable: true },
    status: {
      type: String,
      enum: CAMPAIGN_POSTER_STATUSES,
      required: true,
      default: "queued",
    },
    provider: { type: String, required: true, trim: true, minlength: 1, maxlength: 80, immutable: true },
    model: { type: String, required: true, trim: true, minlength: 1, maxlength: 120, immutable: true },
    storageKey: {
      type: String,
      required: true,
      match: storageKeyPattern,
      immutable: true,
      select: false,
    },
    mimeType: { type: String, enum: POSTER_MIME_TYPES },
    width: { type: Number, min: 1, max: 10_000 },
    height: { type: Number, min: 1, max: 10_000 },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 36,
      immutable: true,
      select: false,
    },
    requestHash: {
      type: String,
      required: true,
      match: /^[0-9a-f]{64}$/i,
      immutable: true,
      select: false,
    },
    activeGeneration: { type: Boolean, required: true, default: true, select: false },
    baseCurrentPosterId: {
      type: Schema.Types.ObjectId,
      ref: "CampaignPoster",
      immutable: true,
      select: false,
    },
    failureCode: { type: String, enum: CAMPAIGN_POSTER_FAILURE_CODES },
    layoutId: { type: String, trim: true, maxlength: 80, match: /^[a-z0-9-]+$/ },
    compositionVersion: { type: String, trim: true, maxlength: 32, match: /^\d+\.\d+\.\d+$/ },
    outputAspectRatio: { type: String, enum: CAMPAIGN_POSTER_ASPECT_RATIOS },
    brandProfileUpdatedAt: { type: Date },
  },
  { timestamps: true, versionKey: false, strict: "throw" },
);

campaignPosterSchema.pre("validate", async function () {
  const campaign = await CampaignModel.findOne({
    _id: this.campaignId,
    companyId: this.companyId,
    generationState: "ready",
    "days._id": this.campaignDayId,
  })
    .select("_id")
    .session(this.$session() ?? null);
  if (!campaign) {
    this.invalidate("campaignDayId", "Poster must reference a day in its tenant-owned campaign.");
  }
  if (this.baseCurrentPosterId) {
    const previousPoster = await CampaignPosterModel.findOne({
      _id: this.baseCurrentPosterId,
      companyId: this.companyId,
      campaignId: this.campaignId,
      campaignDayId: this.campaignDayId,
      status: "ready",
    })
      .select("_id")
      .session(this.$session() ?? null);
    if (!previousPoster) {
      this.invalidate("baseCurrentPosterId", "The previous poster must belong to this campaign day.");
    }
  }

  const activeStatus = this.status === "queued" || this.status === "generating";
  if (this.activeGeneration !== activeStatus) {
    this.invalidate("activeGeneration", "Poster activity must match its generation status.");
  }
  if (
    this.status === "ready" &&
    (!this.mimeType || !this.width || !this.height || !this.storageKey)
  ) {
    this.invalidate("status", "A ready poster requires stored image metadata.");
  }
  if (this.status === "failed" && !this.failureCode) {
    this.invalidate("failureCode", "A failed poster requires a safe failure code.");
  }
  if (this.status !== "failed" && this.failureCode) {
    this.invalidate("failureCode", "Only failed posters may contain a failure code.");
  }
});

campaignPosterSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, name: "unique_company_poster_idempotency" },
);
campaignPosterSchema.index(
  { companyId: 1, campaignId: 1, campaignDayId: 1, version: 1 },
  { unique: true, name: "unique_company_campaign_day_poster_version" },
);
campaignPosterSchema.index(
  { storageKey: 1 },
  { unique: true, name: "unique_poster_storage_key" },
);
campaignPosterSchema.index(
  { companyId: 1, campaignId: 1, campaignDayId: 1, activeGeneration: 1 },
  {
    unique: true,
    partialFilterExpression: { activeGeneration: true },
    name: "one_active_poster_generation_per_day",
  },
);
campaignPosterSchema.index(
  { companyId: 1, campaignId: 1, campaignDayId: 1, createdAt: -1 },
  { name: "company_campaign_day_poster_history" },
);

export const CampaignPosterModel =
  (models.CampaignPoster as Model<CampaignPosterRecord> | undefined) ??
  model<CampaignPosterRecord>("CampaignPoster", campaignPosterSchema);
