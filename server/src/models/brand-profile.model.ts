import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";

export interface BrandProfileRecord {
  companyId: Types.ObjectId;
  businessName: string;
  industry: string;
  businessDescription: string;
  targetAudience: string;
  targetLocations: string[];
  brandVoice: string;
  preferredLanguages: string[];
  brandColors: string[];
  logoUrl: string;
  visualStyle: string;
  productsAndServices: string[];
  marketingGoals: string[];
  preferredPlatforms: string[];
  websiteUrl: string;
  contactEmail: string;
  contactPhone: string;
  createdAt: Date;
  updatedAt: Date;
}

export type BrandProfileDocument = HydratedDocument<BrandProfileRecord>;

const brandProfileSchema = new Schema<BrandProfileRecord>(
  {
    companyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    businessName: { type: String, required: true, trim: true, minlength: 1, maxlength: 160 },
    industry: { type: String, trim: true, maxlength: 100, default: "" },
    businessDescription: { type: String, trim: true, maxlength: 2000, default: "" },
    targetAudience: { type: String, trim: true, maxlength: 2000, default: "" },
    targetLocations: {
      type: [{ type: String, trim: true, maxlength: 100 }],
      default: [],
    },
    brandVoice: { type: String, trim: true, maxlength: 1200, default: "" },
    preferredLanguages: {
      type: [{ type: String, trim: true, maxlength: 80 }],
      default: [],
    },
    brandColors: {
      type: [{ type: String, trim: true, match: /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i }],
      default: [],
    },
    logoUrl: { type: String, trim: true, maxlength: 2048, default: "" },
    visualStyle: { type: String, trim: true, maxlength: 1200, default: "" },
    productsAndServices: {
      type: [{ type: String, trim: true, maxlength: 200 }],
      default: [],
    },
    marketingGoals: {
      type: [{ type: String, trim: true, maxlength: 200 }],
      default: [],
    },
    preferredPlatforms: {
      type: [{ type: String, trim: true, maxlength: 80 }],
      default: [],
    },
    websiteUrl: { type: String, trim: true, maxlength: 2048, default: "" },
    contactEmail: { type: String, lowercase: true, trim: true, maxlength: 254, default: "" },
    contactPhone: { type: String, trim: true, maxlength: 40, default: "" },
  },
  { timestamps: true, versionKey: false },
);

brandProfileSchema.pre("validate", async function () {
  const company = await CompanyModel.findById(this.companyId)
    .select("+setupState")
    .session(this.$session() ?? null);
  if (!company || company.setupState !== "active") {
    this.invalidate("companyId", "Brand profiles must reference an active company.");
  }
});

brandProfileSchema.index(
  { companyId: 1 },
  { unique: true, name: "unique_company_brand_profile" },
);

export const BrandProfileModel =
  (models.BrandProfile as Model<BrandProfileRecord> | undefined) ??
  model<BrandProfileRecord>("BrandProfile", brandProfileSchema);
