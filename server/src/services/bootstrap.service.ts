import type { ClientSession } from "mongoose";
import { CompanyMembershipModel } from "../models/company-membership.model";
import { CompanyModel, type CompanyDocument } from "../models/company.model";
import type { UserDocument } from "../models/user.model";
import { mongoose } from "../database/connection";
import { AppError, isDuplicateKeyError } from "../shared/errors";
import { logger } from "../shared/logger";
import type { BootstrapConfiguration } from "../types/auth";
import { writeAuditEvent } from "./audit.service";
import { ensureCompanyMembership } from "./membership.service";

function isTransactionsUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    ("code" in error && error.code === 20) ||
    /transactions are not supported|transaction numbers are only allowed/i.test(error.message)
  );
}

function validateBootstrapConfiguration(config: BootstrapConfiguration): asserts config is
  Required<BootstrapConfiguration> {
  if (!config.enabled || !config.agencyName || !config.agencySlug || !config.ownerFirebaseUid) {
    throw new AppError(503, "bootstrap_not_configured", "Agency bootstrap is not enabled or configured.");
  }
}

function assertSameBootstrapOwner(
  company: CompanyDocument,
  config: Required<BootstrapConfiguration>,
): void {
  if (company.name !== config.agencyName || company.slug !== config.agencySlug) {
    throw new AppError(
      409,
      "bootstrap_configuration_mismatch",
      "An incomplete agency bootstrap uses different configured agency details.",
    );
  }
}

async function ensureBootstrapRecords(
  owner: UserDocument,
  config: Required<BootstrapConfiguration>,
  session?: ClientSession,
): Promise<CompanyDocument> {
  const options = session ? { session } : {};
  let agency = await CompanyModel.findOne({ type: "agency" }).select("+setupState").session(session ?? null);

  if (agency?.setupState === "active") {
    throw new AppError(409, "agency_already_initialized", "The agency has already been initialized.");
  }

  if (agency) {
    assertSameBootstrapOwner(agency, config);
  } else {
    try {
      [agency] = await CompanyModel.create(
        [
          {
            name: config.agencyName,
            slug: config.agencySlug,
            type: "agency",
            setupState: "initializing",
          },
        ],
        options,
      );
    } catch (error) {
      if (!isDuplicateKeyError(error) || session) throw error;
      agency = await CompanyModel.findOne({ type: "agency" }).select("+setupState");
      if (!agency) throw error;
      if (agency.setupState === "active") {
        throw new AppError(409, "agency_already_initialized", "The agency has already been initialized.");
      }
      assertSameBootstrapOwner(agency, config);
    }
  }

  const existingOwnerMembership = await CompanyMembershipModel.findOne({
    companyId: agency._id,
    role: "agency_owner",
  }).session(session ?? null);
  const ownerCompanyMembership = await CompanyMembershipModel.findOne({
    companyId: agency._id,
    userId: owner._id,
  }).session(session ?? null);

  if (ownerCompanyMembership && ownerCompanyMembership.role !== "agency_owner") {
    throw new AppError(409, "bootstrap_owner_conflict", "The configured account already has an incompatible agency role.");
  }

  if (existingOwnerMembership && !existingOwnerMembership.userId.equals(owner._id)) {
    throw new AppError(409, "bootstrap_owner_conflict", "The agency already has a different owner.");
  }

  await ensureCompanyMembership(owner._id, agency._id, "agency_owner", session);

  await writeAuditEvent(
    {
      companyId: agency.id,
      userId: owner.id,
      action: "agency_bootstrap_completed",
      resourceType: "company",
      resourceId: agency.id,
      operationId: `agency-bootstrap:${agency.id}`,
      metadata: { slug: agency.slug },
    },
    session,
  );

  await CompanyModel.updateOne(
    { _id: agency._id, setupState: "initializing" },
    { $set: { setupState: "active" } },
    options,
  );
  agency = (await CompanyModel.findById(agency._id).select("+setupState").session(session ?? null))!;
  return agency;
}

export async function bootstrapAgency(
  owner: UserDocument,
  config: BootstrapConfiguration,
): Promise<{ company: CompanyDocument }> {
  validateBootstrapConfiguration(config);
  if (owner.firebaseUid !== config.ownerFirebaseUid) {
    throw new AppError(403, "bootstrap_forbidden", "This account is not authorized to initialize the agency.");
  }

  try {
    const company = await mongoose.connection.transaction((session) =>
      ensureBootstrapRecords(owner, config, session),
    );
    return { company };
  } catch (error) {
    if (error instanceof AppError) throw error;

    if (isTransactionsUnavailable(error)) {
      logger.warn("MongoDB transactions unavailable; using idempotent bootstrap fallback");
      try {
        const company = await ensureBootstrapRecords(owner, config);
        return { company };
      } catch (fallbackError) {
        if (fallbackError instanceof AppError) throw fallbackError;
        throw fallbackError;
      }
    }

    if (isDuplicateKeyError(error)) {
      const existingAgency = await CompanyModel.findOne({ type: "agency" }).select("+setupState");
      if (existingAgency?.setupState === "active") {
        throw new AppError(409, "agency_already_initialized", "The agency has already been initialized.");
      }
    }

    throw error;
  }
}

