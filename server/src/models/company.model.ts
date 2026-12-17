import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";

export const COMPANY_TYPES = ["agency", "client"] as const;
export type CompanyType = (typeof COMPANY_TYPES)[number];
export type CompanySetupState = "initializing" | "active";
export const COMPANY_STATUSES = ["active", "inactive"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export interface CompanyRecord {
  name: string;
  slug: string;
  type: CompanyType;
  agencyCompanyId?: Types.ObjectId;
  industry?: string;
  description?: string;
  contactEmail?: string;
  contactPhone?: string;
  website?: string;
  country?: string;
  timeZone?: string;
  status?: CompanyStatus;
  setupState: CompanySetupState;
  createdAt: Date;
  updatedAt: Date;
}

export type CompanyDocument = HydratedDocument<CompanyRecord>;

const companySchema = new Schema<CompanyRecord>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 160 },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 180,
    },
    type: { type: String, enum: COMPANY_TYPES, required: true },
    agencyCompanyId: {
      type: Schema.Types.ObjectId,
      ref: "Company",
      default: undefined,
    },
    industry: { type: String, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 2000 },
    contactEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
    contactPhone: { type: String, trim: true, maxlength: 40 },
    website: { type: String, trim: true, maxlength: 2048 },
    country: { type: String, trim: true, maxlength: 100 },
    timeZone: { type: String, trim: true, maxlength: 100 },
    status: { type: String, enum: COMPANY_STATUSES, required: true, default: "active" },
    setupState: {
      type: String,
      enum: ["initializing", "active"],
      default: "active",
      select: false,
    },
  },
  { timestamps: true, versionKey: false },
);

companySchema.pre("validate", function () {
  if (this.type === "client" && !this.agencyCompanyId) {
    this.invalidate("agencyCompanyId", "Client companies must reference their agency company.");
  }
  if (this.type === "agency" && this.agencyCompanyId) {
    this.invalidate("agencyCompanyId", "Agency companies cannot belong to another agency.");
  }
});

companySchema.pre("validate", async function () {
  if (this.type !== "client" || !this.agencyCompanyId) return;

  const agency = await CompanyModel.findById(this.agencyCompanyId)
    .select("+setupState")
    .session(this.$session() ?? null);
  if (!agency || agency.type !== "agency" || agency.setupState !== "active") {
    this.invalidate("agencyCompanyId", "Client companies must reference an active agency company.");
  }
});

companySchema.index({ slug: 1 }, { unique: true, name: "unique_company_slug" });
companySchema.index(
  { type: 1 },
  {
    unique: true,
    partialFilterExpression: { type: "agency" },
    name: "single_agency_company",
  },
);
companySchema.index({ agencyCompanyId: 1, type: 1 });

export const CompanyModel =
  (models.Company as Model<CompanyRecord> | undefined) ??
  model<CompanyRecord>("Company", companySchema);
