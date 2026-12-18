import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";

export const CAMPAIGN_GENERATION_STATES = ["generating", "ready", "failed"] as const;
export type CampaignGenerationState = (typeof CAMPAIGN_GENERATION_STATES)[number];

export const CAMPAIGN_DAY_STATUSES = ["draft", "ready"] as const;
export type CampaignDayStatus = (typeof CAMPAIGN_DAY_STATUSES)[number];

export interface CampaignPosterCopyRecord {
  headline?: string;
  supportingText?: string;
  ctaText?: string;
}

export interface CampaignDayRecord {
  _id: Types.ObjectId;
  dayNumber: number;
  date: string;
  objective: string;
  topic: string;
  creativeBrief: string;
  posterPrompt: string;
  caption: string;
  hashtags: string[];
  platform: string;
  suggestedPublishingTime: string;
  status: CampaignDayStatus;
  lastOperationId?: string;
  currentPosterId?: Types.ObjectId;
  posterCopy?: CampaignPosterCopyRecord;
}

export interface CampaignRecord {
  companyId: Types.ObjectId;
  createOperationId: string;
  createRequestHash: string;
  generationState: CampaignGenerationState;
  generationErrorCode?: string;
  title: string;
  objective: string;
  brief: string;
  startDate: string;
  endDate: string;
  timeZone: string;
  days: CampaignDayRecord[];
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type CampaignDocument = HydratedDocument<CampaignRecord>;

const campaignDaySchema = new Schema<CampaignDayRecord>(
  {
    dayNumber: { type: Number, required: true, min: 1, max: 7 },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    objective: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
    topic: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
    creativeBrief: { type: String, required: true, trim: true, minlength: 1, maxlength: 1200 },
    posterPrompt: { type: String, required: true, trim: true, minlength: 1, maxlength: 1200 },
    caption: { type: String, required: true, trim: true, minlength: 1, maxlength: 3000 },
    hashtags: {
      type: [{ type: String, trim: true, maxlength: 60 }],
      required: true,
      validate: {
        validator: (value: string[]) =>
          value.length <= 15 && value.every((tag) => /^#[\p{L}\p{N}_]+$/u.test(tag)),
        message: "Hashtags must be valid hashtag values.",
      },
    },
    platform: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    suggestedPublishingTime: {
      type: String,
      required: true,
      match: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
    },
    status: { type: String, enum: CAMPAIGN_DAY_STATUSES, required: true, default: "draft" },
    lastOperationId: { type: String, maxlength: 100 },
    currentPosterId: {
      type: Schema.Types.ObjectId,
      ref: "CampaignPoster",
      default: undefined,
    },
    posterCopy: {
      type: new Schema<CampaignPosterCopyRecord>(
        {
          headline: { type: String, trim: true, minlength: 1, maxlength: 120 },
          supportingText: { type: String, trim: true, minlength: 1, maxlength: 220 },
          ctaText: { type: String, trim: true, minlength: 1, maxlength: 36 },
        },
        { _id: false, strict: "throw" },
      ),
      default: undefined,
    },
  },
  { versionKey: false },
);

const campaignSchema = new Schema<CampaignRecord>(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: CompanyModel.modelName,
      required: true,
      immutable: true,
    },
    createOperationId: { type: String, required: true, trim: true, maxlength: 36, immutable: true },
    createRequestHash: { type: String, required: true, select: false, immutable: true },
    generationState: {
      type: String,
      enum: CAMPAIGN_GENERATION_STATES,
      required: true,
      default: "generating",
    },
    generationErrorCode: { type: String, trim: true, maxlength: 100, select: false },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 160 },
    objective: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
    brief: { type: String, trim: true, maxlength: 2000, default: "" },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    timeZone: { type: String, required: true, trim: true, maxlength: 100 },
    days: { type: [campaignDaySchema], required: true, default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: "__v", optimisticConcurrency: true, strict: "throw" },
);

function containsCurrentPosterAssignment(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsCurrentPosterAssignment);
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, child]) =>
    key.split(".").at(-1) === "currentPosterId" ||
    containsCurrentPosterAssignment(child),
  );
}

campaignSchema.pre("validate", async function () {
  const company = await CompanyModel.findById(this.companyId)
    .select("+setupState")
    .session(this.$session() ?? null);
  if (!company || company.setupState !== "active") {
    this.invalidate("companyId", "Campaigns must belong to an active company.");
  }

  if (this.days.some((day) => day.currentPosterId)) {
    const { CampaignPosterModel } = await import("./campaign-poster.model");
    for (const [index, day] of this.days.entries()) {
      if (!day.currentPosterId) continue;
      const poster = await CampaignPosterModel.findOne({
        _id: day.currentPosterId,
        companyId: this.companyId,
        campaignId: this._id,
        campaignDayId: day._id,
        status: "ready",
      })
        .select("_id")
        .session(this.$session() ?? null);
      if (!poster) {
        this.invalidate(
          `days.${index}.currentPosterId`,
          "Current poster must be ready and belong to this campaign day.",
        );
      }
    }
  }

  if (this.generationState === "ready") {
    const dayNumbers = this.days.map((day) => day.dayNumber);
    const dates = this.days.map((day) => day.date);
    if (
      this.days.length !== 7 ||
      new Set(dayNumbers).size !== 7 ||
      new Set(dates).size !== 7 ||
      ![1, 2, 3, 4, 5, 6, 7].every((dayNumber) => dayNumbers.includes(dayNumber))
    ) {
      this.invalidate("days", "A ready campaign must contain exactly seven distinct days.");
    }
  } else if (this.days.length !== 0) {
    this.invalidate("days", "Incomplete campaign generations cannot contain daily content.");
  }
});

const rejectQueryPosterAssignment = function (this: {
  getUpdate(): unknown;
}) {
  if (containsCurrentPosterAssignment(this.getUpdate())) {
    throw new Error("currentPosterId may only be changed through poster selection services.");
  }
};

campaignSchema.pre("updateOne", rejectQueryPosterAssignment);
campaignSchema.pre("updateMany", rejectQueryPosterAssignment);
campaignSchema.pre("findOneAndUpdate", rejectQueryPosterAssignment);
campaignSchema.pre("replaceOne", rejectQueryPosterAssignment);

campaignSchema.index(
  { companyId: 1, createOperationId: 1 },
  { unique: true, name: "unique_company_campaign_create_operation" },
);
campaignSchema.index(
  { companyId: 1, generationState: 1, updatedAt: -1 },
  { name: "company_campaign_listing" },
);

export const CampaignModel =
  (models.Campaign as Model<CampaignRecord> | undefined) ??
  model<CampaignRecord>("Campaign", campaignSchema);
