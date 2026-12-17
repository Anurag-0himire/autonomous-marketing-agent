import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";
import { CompanyMembershipModel } from "./company-membership.model";
import { CompanyModel } from "./company.model";

export interface AgencyClientAccessRecord {
  agencyCompanyId: Types.ObjectId;
  clientCompanyId: Types.ObjectId;
  userId: Types.ObjectId;
  grantedByUserId: Types.ObjectId;
  createdAt: Date;
}

export type AgencyClientAccessDocument = HydratedDocument<AgencyClientAccessRecord>;

const agencyClientAccessSchema = new Schema<AgencyClientAccessRecord>(
  {
    agencyCompanyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    clientCompanyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    grantedByUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

agencyClientAccessSchema.pre("validate", async function () {
  const [agency, client, targetMembership, grantorMembership] = await Promise.all([
    CompanyModel.findById(this.agencyCompanyId).select("+setupState").session(this.$session() ?? null),
    CompanyModel.findById(this.clientCompanyId).session(this.$session() ?? null),
    CompanyMembershipModel.findOne({
      userId: this.userId,
      companyId: this.agencyCompanyId,
      role: { $in: ["agency_owner", "agency_admin"] },
    }).session(this.$session() ?? null),
    CompanyMembershipModel.findOne({
      userId: this.grantedByUserId,
      companyId: this.agencyCompanyId,
      role: { $in: ["agency_owner", "agency_admin"] },
    }).session(this.$session() ?? null),
  ]);

  if (
    !agency ||
    agency.type !== "agency" ||
    agency.setupState !== "active" ||
    !client ||
    client.type !== "client" ||
    client.agencyCompanyId?.toString() !== this.agencyCompanyId.toString()
  ) {
    this.invalidate("clientCompanyId", "Access grant must reference a client of the specified agency.");
  }
  if (!targetMembership) {
    this.invalidate("userId", "Access can only be granted to a member of the agency.");
  }
  if (!grantorMembership) {
    this.invalidate("grantedByUserId", "Access must be granted by an agency owner or administrator.");
  }
});

agencyClientAccessSchema.index(
  { userId: 1, clientCompanyId: 1 },
  { unique: true, name: "unique_user_client_scope" },
);
agencyClientAccessSchema.index({ agencyCompanyId: 1, clientCompanyId: 1 });

export const AgencyClientAccessModel =
  (models.AgencyClientAccess as Model<AgencyClientAccessRecord> | undefined) ??
  model<AgencyClientAccessRecord>("AgencyClientAccess", agencyClientAccessSchema);
