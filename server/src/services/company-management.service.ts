import { randomUUID } from "node:crypto";
import { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { assertCompanyPermission } from "../authorization/company-access";
import type { CompanyContext } from "../authorization/company-context";
import { AgencyClientAccessModel } from "../models/agency-client-access.model";
import { CompanyModel, type CompanyDocument } from "../models/company.model";
import { AppError, isDuplicateKeyError } from "../shared/errors";
import { writeAuditEvent } from "./audit.service";
import { runWithTransactionFallback } from "./mongo-transaction.service";

const agencyIdentitySchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .max(180)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  })
  .strict();

const clientFields = {
  name: z.string().trim().min(1).max(160),
  industry: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(2000),
  contactEmail: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  contactPhone: z.string().trim().min(1).max(40),
  website: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      if (!value) return true;
      try {
        return ["http:", "https:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, "Website must be a valid HTTP or HTTPS URL.")
    .optional(),
  country: z.string().trim().min(1).max(100),
  timeZone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, "Time zone must be a valid IANA time zone."),
};

const createClientSchema = z.object(clientFields).strict();
const updateClientSchema = z
  .object(clientFields)
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one client field is required.");

type CreateClientInput = z.infer<typeof createClientSchema>;
type UpdateClientInput = z.infer<typeof updateClientSchema>;

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(400, "invalid_company_data", parsed.error.issues[0]?.message ?? "Invalid company data.");
  }
  return parsed.data;
}

function assertAgencyContext(
  context: CompanyContext,
  permission: "agency:clients:create" | "agency:clients:view" | "agency:owner-only",
): void {
  if (context.company.type !== "agency" || context.accessType !== "direct_membership") {
    throw new AppError(404, "company_not_found", "Company not found.");
  }
  assertCompanyPermission(context, permission);
}

function assertAuthorizedClientContext(
  agencyContext: CompanyContext,
  clientContext: CompanyContext,
): void {
  assertAgencyContext(agencyContext, "agency:clients:view");
  if (
    clientContext.company.type !== "client" ||
    clientContext.accessType !== "agency_client_grant" ||
    clientContext.company.agencyCompanyId?.toString() !== agencyContext.company.id
  ) {
    throw new AppError(404, "client_not_found", "Client company not found.");
  }
}

function profileFor(company: CompanyDocument) {
  return {
    id: company.id,
    name: company.name,
    slug: company.slug,
    type: company.type,
    agencyCompanyId: company.agencyCompanyId?.toString(),
    status: company.status ?? "active",
    industry: company.industry ?? "",
    description: company.description ?? "",
    contactEmail: company.contactEmail ?? "",
    contactPhone: company.contactPhone ?? "",
    website: company.website ?? "",
    country: company.country ?? "",
    timeZone: company.timeZone ?? "",
    createdAt: company.createdAt.toISOString(),
    updatedAt: company.updatedAt.toISOString(),
  };
}

function slugBase(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 150)
    .replace(/-+$/g, "");
  return slug || "client";
}

async function findAvailableClientSlug(
  name: string,
  session?: ClientSession,
): Promise<string> {
  const base = slugBase(name);
  for (let suffix = 1; suffix <= 1000; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`;
    const query = CompanyModel.exists({ slug: candidate });
    if (session) query.session(session);
    if (!(await query)) return candidate;
  }
  throw new AppError(409, "client_slug_unavailable", "Could not generate a unique client slug.");
}

async function saveAudit(
  values: Parameters<typeof writeAuditEvent>[0],
  session?: ClientSession,
): Promise<void> {
  await writeAuditEvent({ ...values, operationId: randomUUID() }, session);
}

export async function renameAgency(
  context: CompanyContext,
  input: unknown,
  userId: string,
): Promise<CompanyDocument> {
  assertAgencyContext(context, "agency:owner-only");
  const { name, slug } = parseInput(agencyIdentitySchema, input);
  const agency = context.company;
  const existing = await CompanyModel.findOne({ slug, _id: { $ne: agency._id } });
  if (existing) {
    throw new AppError(409, "company_slug_taken", "That company slug is already in use.");
  }

  const oldIdentity = { name: agency.name, slug: agency.slug };
  try {
    return await runWithTransactionFallback(async (session) => {
      const currentAgency = await CompanyModel.findById(agency._id).session(session ?? null);
      if (!currentAgency || currentAgency.type !== "agency") {
        throw new AppError(404, "company_not_found", "Company not found.");
      }
      currentAgency.name = name;
      currentAgency.slug = slug;
      await currentAgency.save(session ? { session } : undefined);
      await saveAudit(
        {
          companyId: currentAgency.id,
          userId,
          action: "agency_identity_updated",
          resourceType: "company",
          resourceId: currentAgency.id,
          metadata: {
            previousName: oldIdentity.name,
            name,
            previousSlug: oldIdentity.slug,
            slug,
          },
        },
        session,
      );
      return currentAgency;
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, "company_slug_taken", "That company slug is already in use.");
    }
    throw error;
  }
}

export async function createAgencyClient(
  context: CompanyContext,
  input: unknown,
  userId: string,
): Promise<ReturnType<typeof profileFor>> {
  assertAgencyContext(context, "agency:clients:create");
  const values: CreateClientInput = parseInput(createClientSchema, input);
  const agency = context.company;
  const creatorId = new Types.ObjectId(userId);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    let createdClientId: Types.ObjectId | undefined;
    try {
      return await runWithTransactionFallback(async (session) => {
        const slug = await findAvailableClientSlug(values.name, session);
        const client = new CompanyModel({
          ...values,
          website: values.website || undefined,
          agencyCompanyId: agency._id,
          type: "client",
          slug,
          status: "active",
          setupState: "active",
        });
        await client.save(session ? { session } : undefined);
        createdClientId = client._id;

        const grant = new AgencyClientAccessModel({
          agencyCompanyId: agency._id,
          clientCompanyId: client._id,
          userId: creatorId,
          grantedByUserId: creatorId,
        });
        await grant.save(session ? { session } : undefined);
        await saveAudit(
          {
            companyId: agency.id,
            userId,
            action: "client_company_created",
            resourceType: "company",
            resourceId: client.id,
            metadata: { clientSlug: slug },
          },
          session,
        );
        return profileFor(client);
      });
    } catch (error) {
      if (createdClientId) {
        await AgencyClientAccessModel.deleteMany({ clientCompanyId: createdClientId });
        await CompanyModel.deleteOne({ _id: createdClientId });
      }
      if (!isDuplicateKeyError(error)) throw error;
      if (attempt === 4) {
        throw new AppError(409, "client_slug_unavailable", "Could not generate a unique client slug.");
      }
    }
  }
  throw new AppError(409, "client_slug_unavailable", "Could not generate a unique client slug.");
}

export async function listAuthorizedAgencyClients(
  context: CompanyContext,
  userId: string,
): Promise<ReturnType<typeof profileFor>[]> {
  assertAgencyContext(context, "agency:clients:view");
  const grants = await AgencyClientAccessModel.find({
    agencyCompanyId: context.company._id,
    userId,
  });
  if (grants.length === 0) return [];

  const clients = await CompanyModel.find({
    _id: { $in: grants.map((grant) => grant.clientCompanyId) },
    agencyCompanyId: context.company._id,
    type: "client",
    status: { $ne: "inactive" },
  }).sort({ createdAt: -1 });
  return clients.map(profileFor);
}

export function getAuthorizedAgencyClient(
  agencyContext: CompanyContext,
  clientContext: CompanyContext,
): ReturnType<typeof profileFor> {
  assertAuthorizedClientContext(agencyContext, clientContext);
  return profileFor(clientContext.company);
}

export async function updateAuthorizedAgencyClient(
  agencyContext: CompanyContext,
  clientContext: CompanyContext,
  input: unknown,
  userId: string,
): Promise<ReturnType<typeof profileFor>> {
  assertAuthorizedClientContext(agencyContext, clientContext);
  assertCompanyPermission(clientContext, "company:manage");
  const updates: UpdateClientInput = parseInput(updateClientSchema, input);
  const changedFields = Object.keys(updates);

  const client = await runWithTransactionFallback(async (session) => {
    const currentClient = await CompanyModel.findOne({
      _id: clientContext.company._id,
      agencyCompanyId: agencyContext.company._id,
      type: "client",
    }).session(session ?? null);
    if (!currentClient) throw new AppError(404, "client_not_found", "Client company not found.");

    Object.assign(currentClient, updates);
    if (updates.website === "") currentClient.website = undefined;
    await currentClient.save(session ? { session } : undefined);
    await saveAudit(
      {
        companyId: currentClient.id,
        userId,
        action: "client_company_updated",
        resourceType: "company",
        resourceId: currentClient.id,
        metadata: { changedFields: changedFields.join(",") },
      },
      session,
    );
    return currentClient;
  });
  return profileFor(client);
}
