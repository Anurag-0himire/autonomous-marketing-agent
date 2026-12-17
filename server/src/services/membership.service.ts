import type { ClientSession, Types } from "mongoose";
import {
  CompanyMembershipModel,
  isRoleCompatibleWithCompany,
  type CompanyMembershipDocument,
  type MembershipRole,
} from "../models/company-membership.model";
import { CompanyModel } from "../models/company.model";
import { AppError, isDuplicateKeyError } from "../shared/errors";

export async function ensureCompanyMembership(
  userId: Types.ObjectId,
  companyId: Types.ObjectId,
  role: MembershipRole,
  session?: ClientSession,
): Promise<CompanyMembershipDocument> {
  const company = await CompanyModel.findById(companyId)
    .select("type")
    .session(session ?? null);
  if (!company) throw new AppError(404, "company_not_found", "Company not found.");
  if (!isRoleCompatibleWithCompany(role, company.type)) {
    throw new AppError(400, "incompatible_membership_role", "Membership role is not compatible with the company type.");
  }

  const existing = await CompanyMembershipModel.findOne({ userId, companyId }).session(session ?? null);
  if (existing) {
    if (existing.role !== role) {
      throw new AppError(409, "membership_role_conflict", "This account already has a different role in the company.");
    }
    return existing;
  }

  try {
    const membership = new CompanyMembershipModel({ userId, companyId, role });
    if (session) membership.$session(session);
    await membership.save();
    return membership;
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;

    const concurrentMembership = await CompanyMembershipModel.findOne({ userId, companyId }).session(
      session ?? null,
    );
    if (concurrentMembership?.role === role) return concurrentMembership;
    throw new AppError(409, "membership_role_conflict", "This account already has a different role in the company.");
  }
}
