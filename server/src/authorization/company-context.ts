import type { CompanyDocument } from "../models/company.model";
import type { MembershipRole } from "../models/company-membership.model";
import type { Permission } from "./permissions";

export interface CompanyContext {
  company: CompanyDocument;
  role: MembershipRole;
  membershipId: string;
  accessType: "direct_membership" | "agency_client_grant";
  permissions: readonly Permission[];
}
