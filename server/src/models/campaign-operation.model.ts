import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";

export const CAMPAIGN_OPERATION_STATES = ["in_progress", "succeeded", "failed"] as const;
export type CampaignOperationState = (typeof CAMPAIGN_OPERATION_STATES)[number];

export interface CampaignOperationRecord {
  companyId: Types.ObjectId;
  campaignId: Types.ObjectId;
  dayId: Types.ObjectId;
  operationId: string;
  requestHash: string;
  status: CampaignOperationState;
  failureCode?: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type CampaignOperationDocument = HydratedDocument<CampaignOperationRecord>;

const campaignOperationSchema = new Schema<CampaignOperationRecord>(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: CompanyModel.modelName,
      required: true,
      immutable: true,
    },
    campaignId: { type: Schema.Types.ObjectId, ref: "Campaign", required: true, immutable: true },
    dayId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    operationId: { type: String, required: true, trim: true, maxlength: 36, immutable: true },
    requestHash: { type: String, required: true, select: false, immutable: true },
    status: { type: String, enum: CAMPAIGN_OPERATION_STATES, required: true },
    failureCode: { type: String, trim: true, maxlength: 100 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false, strict: "throw" },
);

campaignOperationSchema.index(
  { companyId: 1, operationId: 1 },
  { unique: true, name: "unique_company_campaign_operation" },
);
campaignOperationSchema.index(
  { companyId: 1, campaignId: 1, dayId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "in_progress" },
    name: "one_campaign_day_regeneration_at_a_time",
  },
);
campaignOperationSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "campaign_operation_expiry" },
);

export const CampaignOperationModel =
  (models.CampaignOperation as Model<CampaignOperationRecord> | undefined) ??
  model<CampaignOperationRecord>("CampaignOperation", campaignOperationSchema);
