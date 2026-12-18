import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";

export interface PosterVersionCounterRecord {
  companyId: Types.ObjectId;
  campaignId: Types.ObjectId;
  campaignDayId: Types.ObjectId;
  lastVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export type PosterVersionCounterDocument = HydratedDocument<PosterVersionCounterRecord>;

const posterVersionCounterSchema = new Schema<PosterVersionCounterRecord>(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: CompanyModel.modelName,
      required: true,
      immutable: true,
    },
    campaignId: {
      type: Schema.Types.ObjectId,
      ref: "Campaign",
      required: true,
      immutable: true,
    },
    campaignDayId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    lastVersion: { type: Number, required: true, min: 0, default: 0 },
  },
  { timestamps: true, versionKey: false, strict: "throw" },
);

posterVersionCounterSchema.index(
  { companyId: 1, campaignId: 1, campaignDayId: 1 },
  { unique: true, name: "unique_company_campaign_day_poster_counter" },
);

export const PosterVersionCounterModel =
  (models.PosterVersionCounter as Model<PosterVersionCounterRecord> | undefined) ??
  model<PosterVersionCounterRecord>("PosterVersionCounter", posterVersionCounterSchema);
