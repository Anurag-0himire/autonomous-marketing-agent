import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { assertCompanyPermission } from "../authorization/company-access";
import type { CompanyContext } from "../authorization/company-context";
import {
  BrandProfileModel,
  type BrandProfileDocument,
  type BrandProfileRecord,
} from "../models/brand-profile.model";
import { AppError, isDuplicateKeyError } from "../shared/errors";
import { writeAuditEvent } from "./audit.service";
import { runWithTransactionFallback } from "./mongo-transaction.service";

const textList = (maxItems: number, maxLength: number) =>
  z
    .array(z.string().trim().min(1).max(maxLength))
    .max(maxItems);

function validHttpUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname.length > 0 &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

const urlField = z
  .string()
  .trim()
  .max(2048)
  .refine(validHttpUrl, "URL must be a valid HTTP or HTTPS address without credentials.");

const brandProfileFields = {
  businessName: z.string().trim().min(1).max(160),
  industry: z.string().trim().max(100),
  businessDescription: z.string().trim().max(2000),
  targetAudience: z.string().trim().max(2000),
  targetLocations: textList(50, 100),
  brandVoice: z.string().trim().max(1200),
  preferredLanguages: textList(30, 80),
  brandColors: z
    .array(z.string().trim().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i))
    .max(12),
  logoUrl: urlField,
  visualStyle: z.string().trim().max(1200),
  productsAndServices: textList(50, 200),
  marketingGoals: textList(50, 200),
  preferredPlatforms: textList(30, 80),
  websiteUrl: urlField,
  contactEmail: z
    .string()
    .trim()
    .max(254)
    .refine((value) => value === "" || z.email().safeParse(value).success, "Contact email must be valid.")
    .transform((value) => value.toLowerCase()),
  contactPhone: z
    .string()
    .trim()
    .max(40)
    .regex(/^[+\d\s().-]*$/, "Contact phone contains unsupported characters."),
};

const brandProfileSchema = z
  .object({
    ...brandProfileFields,
    industry: brandProfileFields.industry.default(""),
    businessDescription: brandProfileFields.businessDescription.default(""),
    targetAudience: brandProfileFields.targetAudience.default(""),
    targetLocations: brandProfileFields.targetLocations.default([]),
    brandVoice: brandProfileFields.brandVoice.default(""),
    preferredLanguages: brandProfileFields.preferredLanguages.default([]),
    brandColors: brandProfileFields.brandColors.default([]),
    logoUrl: brandProfileFields.logoUrl.default(""),
    visualStyle: brandProfileFields.visualStyle.default(""),
    productsAndServices: brandProfileFields.productsAndServices.default([]),
    marketingGoals: brandProfileFields.marketingGoals.default([]),
    preferredPlatforms: brandProfileFields.preferredPlatforms.default([]),
    websiteUrl: brandProfileFields.websiteUrl.default(""),
    contactEmail: brandProfileFields.contactEmail.default(""),
    contactPhone: brandProfileFields.contactPhone.default(""),
  })
  .strict();

const brandProfileUpdateSchema = z
  .object({
    businessName: brandProfileFields.businessName.optional(),
    industry: brandProfileFields.industry.optional(),
    businessDescription: brandProfileFields.businessDescription.optional(),
    targetAudience: brandProfileFields.targetAudience.optional(),
    targetLocations: brandProfileFields.targetLocations.optional(),
    brandVoice: brandProfileFields.brandVoice.optional(),
    preferredLanguages: brandProfileFields.preferredLanguages.optional(),
    brandColors: brandProfileFields.brandColors.optional(),
    logoUrl: brandProfileFields.logoUrl.optional(),
    visualStyle: brandProfileFields.visualStyle.optional(),
    productsAndServices: brandProfileFields.productsAndServices.optional(),
    marketingGoals: brandProfileFields.marketingGoals.optional(),
    preferredPlatforms: brandProfileFields.preferredPlatforms.optional(),
    websiteUrl: brandProfileFields.websiteUrl.optional(),
    contactEmail: brandProfileFields.contactEmail.optional(),
    contactPhone: brandProfileFields.contactPhone.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one brand profile field is required.");

export type BrandProfileInput = z.infer<typeof brandProfileSchema>;
type BrandProfileUpdate = z.infer<typeof brandProfileUpdateSchema>;

const profileFields: (keyof BrandProfileRecord)[] = [
  "businessName",
  "industry",
  "businessDescription",
  "targetAudience",
  "targetLocations",
  "brandVoice",
  "preferredLanguages",
  "brandColors",
  "logoUrl",
  "visualStyle",
  "productsAndServices",
  "marketingGoals",
  "preferredPlatforms",
  "websiteUrl",
  "contactEmail",
  "contactPhone",
];

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      400,
      "invalid_brand_profile",
      parsed.error.issues[0]?.message ?? "Brand profile data is invalid.",
    );
  }
  return parsed.data;
}

function serializeBrandProfile(profile: BrandProfileDocument) {
  return {
    id: profile.id,
    companyId: profile.companyId.toString(),
    businessName: profile.businessName,
    industry: profile.industry,
    businessDescription: profile.businessDescription,
    targetAudience: profile.targetAudience,
    targetLocations: profile.targetLocations,
    brandVoice: profile.brandVoice,
    preferredLanguages: profile.preferredLanguages,
    brandColors: profile.brandColors,
    logoUrl: profile.logoUrl,
    visualStyle: profile.visualStyle,
    productsAndServices: profile.productsAndServices,
    marketingGoals: profile.marketingGoals,
    preferredPlatforms: profile.preferredPlatforms,
    websiteUrl: profile.websiteUrl,
    contactEmail: profile.contactEmail,
    contactPhone: profile.contactPhone,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

function assertProfilePermission(
  context: CompanyContext,
  permission: "company:view" | "company:manage",
): void {
  assertCompanyPermission(context, permission);
}

export async function getCompanyBrandProfile(
  context: CompanyContext,
): Promise<ReturnType<typeof serializeBrandProfile> | null> {
  assertProfilePermission(context, "company:view");
  const profile = await BrandProfileModel.findOne({ companyId: context.company._id });
  return profile ? serializeBrandProfile(profile) : null;
}

export async function createCompanyBrandProfile(
  context: CompanyContext,
  input: unknown,
  userId: string,
): Promise<ReturnType<typeof serializeBrandProfile>> {
  assertProfilePermission(context, "company:manage");
  const values: BrandProfileInput = parseInput(brandProfileSchema, input);
  let createdProfileId: Types.ObjectId | undefined;

  try {
    return await runWithTransactionFallback(async (session) => {
      const existing = await BrandProfileModel.findOne({
        companyId: context.company._id,
      }).session(session ?? null);
      if (existing) {
        throw new AppError(409, "brand_profile_exists", "This company already has a brand profile.");
      }

      const profile = new BrandProfileModel({
        ...values,
        companyId: context.company._id,
      });
      await profile.save(session ? { session } : undefined);
      createdProfileId = profile._id;

      await writeAuditEvent(
        {
          companyId: context.company.id,
          userId,
          action: "brand_profile_created",
          resourceType: "brand_profile",
          resourceId: profile.id,
          operationId: randomUUID(),
          metadata: { changedFields: profileFields.join(",") },
        },
        session,
      );
      return serializeBrandProfile(profile);
    });
  } catch (error) {
    if (createdProfileId) {
      await BrandProfileModel.deleteOne({ _id: createdProfileId });
    }
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, "brand_profile_exists", "This company already has a brand profile.");
    }
    throw error;
  }
}

export async function updateCompanyBrandProfile(
  context: CompanyContext,
  input: unknown,
  userId: string,
): Promise<ReturnType<typeof serializeBrandProfile>> {
  assertProfilePermission(context, "company:manage");
  const updates: BrandProfileUpdate = parseInput(brandProfileUpdateSchema, input);
  const changedFields = Object.keys(updates);
  let profileId: Types.ObjectId | undefined;
  let savedUpdatedAt: Date | undefined;
  let originalValues: Record<string, unknown> | undefined;

  try {
    return await runWithTransactionFallback(async (session) => {
      const profile = await BrandProfileModel.findOne({
        companyId: context.company._id,
      }).session(session ?? null);
      if (!profile) {
        throw new AppError(404, "brand_profile_not_found", "This company does not have a brand profile yet.");
      }

      const original = profile.toObject();
      profileId = profile._id;
      originalValues = Object.fromEntries(
        profileFields.map((field) => [field, original[field]]),
      );
      profile.set(updates);
      await profile.save(session ? { session } : undefined);
      savedUpdatedAt = profile.updatedAt;

      await writeAuditEvent(
        {
          companyId: context.company.id,
          userId,
          action: "brand_profile_updated",
          resourceType: "brand_profile",
          resourceId: profile.id,
          operationId: randomUUID(),
          metadata: { changedFields: changedFields.join(",") },
        },
        session,
      );
      return serializeBrandProfile(profile);
    });
  } catch (error) {
    if (profileId && savedUpdatedAt && originalValues) {
      await BrandProfileModel.updateOne(
        { _id: profileId, updatedAt: savedUpdatedAt },
        { $set: originalValues },
      );
    }
    throw error;
  }
}
