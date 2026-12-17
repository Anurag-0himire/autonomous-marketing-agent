import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyModel } from "./company.model";
import { COMPANY_TYPES, type CompanyType } from "./company.model";

export const MEMBERSHIP_ROLES = [
  "agency_owner",
  "agency_admin",
  "editor",
  "analyst",
  "support",
  "client_admin",
  "client_viewer",
] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export interface CompanyMembershipRecord {
  userId: Types.ObjectId;
  companyId: Types.ObjectId;
  role: MembershipRole;
  createdAt: Date;
  updatedAt: Date;
}

export type CompanyMembershipDocument = HydratedDocument<CompanyMembershipRecord>;

const companyMembershipSchema = new Schema<CompanyMembershipRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    companyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    role: { type: String, enum: MEMBERSHIP_ROLES, required: true },
  },
  { timestamps: true, versionKey: false },
);

companyMembershipSchema.index(
  { userId: 1, companyId: 1 },
  { unique: true, name: "unique_user_company_membership" },
);
companyMembershipSchema.index({ companyId: 1, role: 1 });

export function isRoleCompatibleWithCompany(
  role: MembershipRole,
  companyType: CompanyType,
): boolean {
  const agencyRoles: MembershipRole[] = ["agency_owner", "agency_admin"];
  return companyType === COMPANY_TYPES[0]
    ? agencyRoles.includes(role)
    : !agencyRoles.includes(role);
}

companyMembershipSchema.pre("validate", async function () {
  const company = await CompanyModel.findById(this.companyId)
    .select("type")
    .session(this.$session() ?? null);

  if (!company) {
    this.invalidate("companyId", "Membership company does not exist.");
  } else if (!isRoleCompatibleWithCompany(this.role, company.type)) {
    this.invalidate("role", "Membership role is not compatible with the company type.");
  }
});

export const CompanyMembershipModel =
  (models.CompanyMembership as Model<CompanyMembershipRecord> | undefined) ??
  model<CompanyMembershipRecord>("CompanyMembership", companyMembershipSchema);
