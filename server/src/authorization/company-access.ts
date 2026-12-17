import { Types } from "mongoose";
import { AgencyClientAccessModel } from "../models/agency-client-access.model";
import { CompanyMembershipModel, isRoleCompatibleWithCompany } from "../models/company-membership.model";
import { CompanyModel, type CompanyDocument } from "../models/company.model";
import { AppError } from "../shared/errors";
import type { AuthenticatedContext } from "../types/auth";
import type { CompanyContext } from "./company-context";
import { hasPermission, type Permission, permissionsForRole } from "./permissions";

function isAgencyRole(role: string): role is "agency_owner" | "agency_admin" {
  return role === "agency_owner" || role === "agency_admin";
}

export async function resolveCompanyContext(
  auth: AuthenticatedContext,
  companyId: string,
): Promise<CompanyContext> {
  if (!Types.ObjectId.isValid(companyId)) {
    throw new AppError(404, "company_not_found", "Company not found.");
  }

  const company = await CompanyModel.findById(companyId).select("+setupState");
  if (!company || company.setupState !== "active") {
    throw new AppError(404, "company_not_found", "Company not found.");
  }

  const membership = await CompanyMembershipModel.findOne({
    userId: auth.user._id,
    companyId: company._id,
  });

  if (membership && isRoleCompatibleWithCompany(membership.role, company.type)) {
    return {
      company,
      role: membership.role,
      membershipId: membership.id,
      accessType: "direct_membership",
      permissions: permissionsForRole(membership.role),
    };
  }

  if (company.type === "client" && company.agencyCompanyId) {
    const [accessGrant, agencyMembership, agency] = await Promise.all([
      AgencyClientAccessModel.findOne({
        userId: auth.user._id,
        clientCompanyId: company._id,
        agencyCompanyId: company.agencyCompanyId,
      }),
      CompanyMembershipModel.findOne({
        userId: auth.user._id,
        companyId: company.agencyCompanyId,
      }),
      CompanyModel.findById(company.agencyCompanyId).select("+setupState"),
    ]);

    if (
      accessGrant &&
      agencyMembership &&
      isAgencyRole(agencyMembership.role) &&
      agency &&
      agency.type === "agency" &&
      agency.setupState === "active"
    ) {
      return {
        company,
        role: agencyMembership.role,
        membershipId: agencyMembership.id,
        accessType: "agency_client_grant",
        permissions: permissionsForRole(agencyMembership.role),
      };
    }
  }

  throw new AppError(404, "company_not_found", "Company not found.");
}

export function assertCompanyPermission(
  context: CompanyContext,
  permission: Permission,
): void {
  if (!hasPermission(context.role, permission)) {
    throw new AppError(403, "permission_denied", "You do not have permission to perform this action.");
  }
}

export function serializeCompany(company: CompanyDocument) {
  return {
    id: company.id,
    name: company.name,
    slug: company.slug,
    type: company.type,
    agencyCompanyId: company.agencyCompanyId?.toString(),
    status: company.status ?? "active",
    createdAt: company.createdAt.toISOString(),
    updatedAt: company.updatedAt.toISOString(),
  };
}
