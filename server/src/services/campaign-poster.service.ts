import { createHash, randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { assertCompanyPermission } from "../authorization/company-access";
import type { CompanyContext } from "../authorization/company-context";
import { CampaignModel, type CampaignDayRecord, type CampaignDocument } from "../models/campaign.model";
import {
  CampaignPosterModel,
  CAMPAIGN_POSTER_ASPECT_RATIOS,
  CAMPAIGN_POSTER_FAILURE_CODES,
  type CampaignPosterAspectRatio,
  type CampaignPosterDocument,
  type CampaignPosterFailureCode,
  type CampaignPosterStatus,
} from "../models/campaign-poster.model";
import { PosterVersionCounterModel } from "../models/poster-version-counter.model";
import {
  runWithRequiredTransaction,
  runWithTransactionFallback,
} from "./mongo-transaction.service";
import { writeAuditEvent } from "./audit.service";
import { isDuplicateKeyError, AppError } from "../shared/errors";
import { logger } from "../shared/logger";
import { createPosterStorage } from "../integrations/poster-storage.factory";
import {
  PosterStorageError,
  type PosterStorage,
} from "../integrations/poster-storage";
import {
  PosterRasterValidationError,
  validatePosterRaster,
} from "../integrations/poster-raster-validation";
import type { PosterMimeType } from "../types/poster";

const objectIdSchema = z.string().regex(/^[0-9a-f]{24}$/i);
const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const fingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/i);

const reservePosterSchema = z
  .object({
    campaignId: objectIdSchema,
    campaignDayId: objectIdSchema,
    idempotencyKey: uuidSchema,
    requestFingerprint: fingerprintSchema,
    provider: z.string().trim().min(1).max(80).regex(/^[a-z0-9-]+$/i),
    model: z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9._/-]+$/),
  })
  .strict();

const failureCodeSchema = z.enum(CAMPAIGN_POSTER_FAILURE_CODES);
const compositionMetadataSchema = z
  .object({
    layoutId: z.string().regex(/^[a-z0-9-]{1,80}$/),
    compositionVersion: z.string().regex(/^\d+\.\d+\.\d+$/).max(32),
    outputAspectRatio: z.enum(CAMPAIGN_POSTER_ASPECT_RATIOS),
    brandProfileUpdatedAt: z.date().optional(),
  })
  .strict();

export interface SerializedCampaignPoster {
  id: string;
  companyId: string;
  campaignId: string;
  campaignDayId: string;
  version: number;
  status: CampaignPosterStatus;
  provider: string;
  model: string;
  mimeType?: PosterMimeType;
  width?: number;
  height?: number;
  createdBy: string;
  failureCode?: CampaignPosterFailureCode;
  layoutId?: string;
  compositionVersion?: string;
  outputAspectRatio?: CampaignPosterAspectRatio;
  brandProfileUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PosterAssetInput {
  bytes: Buffer;
  mimeType: PosterMimeType;
  width: number;
  height: number;
  composition?: {
    layoutId: string;
    compositionVersion: string;
    outputAspectRatio: CampaignPosterAspectRatio;
    brandProfileUpdatedAt?: Date;
  };
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AppError(400, "invalid_poster_request", message);
  return parsed.data;
}

function asObjectId(value: string, message: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) throw new AppError(404, "campaign_not_found", message);
  return new Types.ObjectId(value);
}

function serializePoster(poster: CampaignPosterDocument): SerializedCampaignPoster {
  return {
    id: poster.id,
    companyId: poster.companyId.toString(),
    campaignId: poster.campaignId.toString(),
    campaignDayId: poster.campaignDayId.toString(),
    version: poster.version,
    status: poster.status,
    provider: poster.provider,
    model: poster.model,
    ...(poster.mimeType ? { mimeType: poster.mimeType } : {}),
    ...(poster.width === undefined ? {} : { width: poster.width }),
    ...(poster.height === undefined ? {} : { height: poster.height }),
    createdBy: poster.createdBy.toString(),
    ...(poster.failureCode ? { failureCode: poster.failureCode } : {}),
    ...(poster.layoutId ? { layoutId: poster.layoutId } : {}),
    ...(poster.compositionVersion ? { compositionVersion: poster.compositionVersion } : {}),
    ...(poster.outputAspectRatio ? { outputAspectRatio: poster.outputAspectRatio } : {}),
    ...(poster.brandProfileUpdatedAt
      ? { brandProfileUpdatedAt: poster.brandProfileUpdatedAt.toISOString() }
      : {}),
    createdAt: poster.createdAt.toISOString(),
    updatedAt: poster.updatedAt.toISOString(),
  };
}

function requestHash(input: z.infer<typeof reservePosterSchema>): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        campaignId: input.campaignId.toLowerCase(),
        campaignDayId: input.campaignDayId.toLowerCase(),
        provider: input.provider,
        model: input.model,
        requestFingerprint: input.requestFingerprint.toLowerCase(),
      }),
    )
    .digest("hex");
}

function requestMismatch(): AppError {
  return new AppError(
    409,
    "poster_idempotency_conflict",
    "This Idempotency-Key was already used for a different poster request.",
  );
}

function mapStorageError(error: unknown): AppError {
  if (error instanceof PosterStorageError && error.kind === "not_found") {
    return new AppError(404, "poster_asset_not_found", "Poster image not found.");
  }
  return new AppError(
    503,
    "poster_storage_unavailable",
    "Poster storage is temporarily unavailable.",
  );
}

function mapPersistenceError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && error.name === "VersionError") {
    return new AppError(
      409,
      "campaign_changed",
      "The campaign changed while the poster was being processed. Try again.",
    );
  }
  logger.warn("Campaign poster persistence operation failed", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return new AppError(
    503,
    "poster_operation_unavailable",
    "The poster operation could not be completed.",
  );
}

export async function allocatePosterVersion(
  companyId: Types.ObjectId,
  campaignId: Types.ObjectId,
  campaignDayId: Types.ObjectId,
): Promise<number> {
  const filter = { companyId, campaignId, campaignDayId };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const counter = await PosterVersionCounterModel.findOneAndUpdate(
        filter,
        { $inc: { lastVersion: 1 } },
        { returnDocument: "after", upsert: true, setDefaultsOnInsert: true },
      );
      if (counter) return counter.lastVersion;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw new AppError(
          503,
          "poster_version_unavailable",
          "A poster version could not be allocated.",
        );
      }

      try {
        const counter = await PosterVersionCounterModel.findOneAndUpdate(
          filter,
          { $inc: { lastVersion: 1 } },
          { returnDocument: "after", upsert: false },
        );
        if (counter) return counter.lastVersion;
      } catch {
        throw new AppError(
          503,
          "poster_version_unavailable",
          "A poster version could not be allocated.",
        );
      }
    }
  }
  throw new AppError(
    503,
    "poster_version_unavailable",
    "A poster version could not be allocated.",
  );
}

export class CampaignPosterService {
  constructor(private readonly storage: PosterStorage | null = createPosterStorage()) {}

  async reserveGeneration(
    context: CompanyContext,
    rawInput: unknown,
    userId: string,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const input = parseOrThrow(
      reservePosterSchema,
      rawInput,
      "Poster generation details are invalid.",
    );
    const creatorId = asObjectId(userId, "Poster creator was not found.");
    const campaignId = new Types.ObjectId(input.campaignId);
    const campaignDayId = new Types.ObjectId(input.campaignDayId);
    const { campaign, day } = await this.loadCampaignDay(context, campaignId, campaignDayId);
    const hash = requestHash(input);
    const existing = await CampaignPosterModel.findOne({
      companyId: context.company._id,
      idempotencyKey: input.idempotencyKey,
    }).select("+idempotencyKey +requestHash +storageKey +activeGeneration +baseCurrentPosterId");
    if (existing) {
      if (existing.requestHash !== hash) throw requestMismatch();
      await this.assertPosterDay(context, existing);
      return serializePoster(existing);
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const version = await allocatePosterVersion(
        context.company._id,
        campaign._id,
        day._id,
      );
      const posterId = new Types.ObjectId();
      const storageKey = randomUUID();
      try {
        const created = await runWithTransactionFallback(async (session) => {
          const poster = new CampaignPosterModel({
            _id: posterId,
            companyId: context.company._id,
            campaignId: campaign._id,
            campaignDayId: day._id,
            version,
            status: "queued",
            provider: input.provider,
            model: input.model,
            storageKey,
            createdBy: creatorId,
            idempotencyKey: input.idempotencyKey,
            requestHash: hash,
            activeGeneration: true,
            ...(day.currentPosterId ? { baseCurrentPosterId: day.currentPosterId } : {}),
          });
          poster.$session(session ?? null);
          await poster.save(session ? { session } : undefined);
          await writeAuditEvent(
            {
              companyId: context.company.id,
              userId,
              action: "campaign_poster_generation_queued",
              resourceType: "campaign_poster",
              resourceId: poster.id,
              operationId: `campaign-poster-queued:${poster.id}`,
              metadata: {
                campaignId: campaign.id,
                campaignDayId: day._id.toString(),
                version,
                provider: input.provider,
                model: input.model,
              },
            },
            session,
          );
          return serializePoster(poster);
        });
        return created;
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw mapPersistenceError(error);
        const sameOperation = await CampaignPosterModel.findOne({
          companyId: context.company._id,
          idempotencyKey: input.idempotencyKey,
        }).select("+idempotencyKey +requestHash +storageKey +activeGeneration +baseCurrentPosterId");
        if (sameOperation) {
          if (sameOperation.requestHash !== hash) throw requestMismatch();
          await this.assertPosterDay(context, sameOperation);
          return serializePoster(sameOperation);
        }
        const active = await CampaignPosterModel.findOne({
          companyId: context.company._id,
          campaignId,
          campaignDayId,
          activeGeneration: true,
        });
        if (active) {
          throw new AppError(
            409,
            "poster_generation_in_progress",
            "A poster is already being generated for this campaign day.",
          );
        }
      }
    }
    throw new AppError(
      503,
      "poster_version_unavailable",
      "A poster version could not be allocated.",
    );
  }

  async markGenerating(
    context: CompanyContext,
    posterId: string,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const id = asObjectId(posterId, "Campaign poster not found.");
    const poster = await this.loadPoster(context, id);
    await this.assertPosterDay(context, poster);
    if (
      (poster.status !== "queued" && poster.status !== "generating") ||
      !poster.activeGeneration
    ) {
      throw new AppError(409, "poster_state_conflict", "This poster cannot be started.");
    }

    try {
      return await runWithTransactionFallback(async (session) => {
        if (poster.status === "generating") {
          const current = await this.loadPoster(context, id, session);
          await writeAuditEvent(
            {
              companyId: context.company.id,
              action: "campaign_poster_generation_started",
              resourceType: "campaign_poster",
              resourceId: current.id,
              operationId: `campaign-poster-started:${current.id}`,
              metadata: {
                campaignId: current.campaignId.toString(),
                campaignDayId: current.campaignDayId.toString(),
                version: current.version,
              },
            },
            session,
          );
          return serializePoster(current);
        }
        const updated = await CampaignPosterModel.findOneAndUpdate(
          {
            _id: id,
            companyId: context.company._id,
            campaignId: poster.campaignId,
            campaignDayId: poster.campaignDayId,
            status: "queued",
            activeGeneration: true,
          },
          { $set: { status: "generating" } },
          { returnDocument: "after", runValidators: true, session },
        ).select("+storageKey +idempotencyKey +requestHash +activeGeneration +baseCurrentPosterId");
        if (!updated) {
          const current = await this.loadPoster(context, id, session);
          if (current.status === "generating") return serializePoster(current);
          throw new AppError(409, "poster_state_conflict", "This poster cannot be started.");
        }
        await writeAuditEvent(
          {
            companyId: context.company.id,
            action: "campaign_poster_generation_started",
            resourceType: "campaign_poster",
            resourceId: updated.id,
            operationId: `campaign-poster-started:${updated.id}`,
            metadata: {
              campaignId: updated.campaignId.toString(),
              campaignDayId: updated.campaignDayId.toString(),
              version: updated.version,
            },
          },
          session,
        );
        return serializePoster(updated);
      });
    } catch (error) {
      throw mapPersistenceError(error);
    }
  }

  async completeGeneration(
    context: CompanyContext,
    posterId: string,
    asset: PosterAssetInput,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const id = asObjectId(posterId, "Campaign poster not found.");
    const poster = await this.loadPoster(context, id);
    await this.assertPosterDay(context, poster);
    if (poster.status === "ready") return serializePoster(poster);
    if (poster.status !== "generating" || !poster.activeGeneration) {
      throw new AppError(409, "poster_state_conflict", "This poster is not being generated.");
    }
    const validatedAsset = await this.validateAsset(asset);
    if (!this.storage) {
      throw new AppError(
        503,
        "poster_storage_unavailable",
        "Poster storage is not configured.",
      );
    }

    try {
      await this.storage.put(poster.storageKey, validatedAsset.bytes, validatedAsset.mimeType);
    } catch (error) {
      if (error instanceof PosterStorageError && error.kind === "already_exists") {
        let storedBytes: Buffer;
        try {
          storedBytes = await this.storage.read(poster.storageKey);
        } catch (readError) {
          const current = await this.findPosterForRecovery(context, id);
          if (current?.status === "ready") return serializePoster(current);
          if (current?.status === "failed") {
            throw new AppError(409, "poster_state_conflict", "This poster has already failed.");
          }
          throw mapStorageError(readError);
        }

        const current = await this.findPosterForRecovery(context, id);
        if (current?.status === "ready") return serializePoster(current);
        if (current?.status === "failed") {
          throw new AppError(409, "poster_state_conflict", "This poster has already failed.");
        }
        if (!storedBytes.equals(validatedAsset.bytes)) {
          throw new AppError(
            409,
            "poster_asset_conflict",
            "A different image is already stored for this poster.",
          );
        }
      } else {
        const current = await this.findPosterForRecovery(context, id);
        if (current?.status === "ready") return serializePoster(current);
        try {
          await this.markFailed(context, poster.id, "storage_failed");
        } catch {
          const latest = await this.findPosterForRecovery(context, id);
          if (latest?.status === "ready") return serializePoster(latest);
        }
        throw mapStorageError(error);
      }
    }

    try {
      return await runWithRequiredTransaction(async (session) => {
        const currentPoster = await this.loadPoster(context, id, session);
        await this.assertPosterDay(context, currentPoster, session);
        if (currentPoster.status === "ready") {
          return serializePoster(currentPoster);
        }
        if (currentPoster.status !== "generating" || !currentPoster.activeGeneration) {
          throw new AppError(409, "poster_state_conflict", "This poster is not being generated.");
        }

        const readyPoster = await CampaignPosterModel.findOneAndUpdate(
          {
            _id: currentPoster._id,
            companyId: context.company._id,
            campaignId: currentPoster.campaignId,
            campaignDayId: currentPoster.campaignDayId,
            status: "generating",
            activeGeneration: true,
          },
          {
            $set: {
              status: "ready",
              activeGeneration: false,
              mimeType: validatedAsset.mimeType,
              width: validatedAsset.width,
              height: validatedAsset.height,
              ...(validatedAsset.composition
                ? {
                    layoutId: validatedAsset.composition.layoutId,
                    compositionVersion: validatedAsset.composition.compositionVersion,
                    outputAspectRatio: validatedAsset.composition.outputAspectRatio,
                    ...(validatedAsset.composition.brandProfileUpdatedAt
                      ? { brandProfileUpdatedAt: validatedAsset.composition.brandProfileUpdatedAt }
                      : {}),
                  }
                : {}),
            },
            $unset: { failureCode: 1 },
          },
          { returnDocument: "after", runValidators: true, session },
        ).select("+storageKey +idempotencyKey +requestHash +activeGeneration +baseCurrentPosterId");
        if (!readyPoster) {
          const latest = await this.loadPoster(context, id, session);
          if (latest.status === "ready") return serializePoster(latest);
          throw new AppError(409, "poster_state_conflict", "This poster is no longer generating.");
        }

        const campaign = await CampaignModel.findOne({
          _id: readyPoster.campaignId,
          companyId: context.company._id,
          generationState: "ready",
          "days._id": readyPoster.campaignDayId,
        }).session(session ?? null);
        if (!campaign) {
          throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
        }
        const day = campaign.days.find((item) => item._id.equals(readyPoster.campaignDayId));
        if (!day) throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
        const baseStillCurrent =
          readyPoster.baseCurrentPosterId === undefined
            ? day.currentPosterId === undefined
            : day.currentPosterId?.equals(readyPoster.baseCurrentPosterId) === true;
        const alreadySelected = day.currentPosterId?.equals(readyPoster._id) === true;
        if (baseStillCurrent && !alreadySelected) {
          await this.assertReadyPosterReference(
            context,
            campaign,
            day,
            readyPoster._id,
            session,
          );
          day.currentPosterId = readyPoster._id;
          campaign.$session(session ?? null);
          await campaign.save(session ? { session } : undefined);
        }

        await writeAuditEvent(
          {
            companyId: context.company.id,
            userId: readyPoster.createdBy.toString(),
            action: "campaign_poster_ready",
            resourceType: "campaign_poster",
            resourceId: readyPoster.id,
            operationId: `campaign-poster-ready:${readyPoster.id}`,
            metadata: {
              campaignId: readyPoster.campaignId.toString(),
              campaignDayId: readyPoster.campaignDayId.toString(),
              version: readyPoster.version,
              selectedAsCurrent: baseStillCurrent || alreadySelected,
            },
          },
          session,
        );
        return serializePoster(readyPoster);
      });
    } catch (error) {
      const persisted = await this.findPosterForRecovery(context, id);
      if (persisted?.status === "ready") return serializePoster(persisted);
      if (persisted?.status === "failed") {
        await this.cleanupStoredAsset(context, poster.id, poster.storageKey);
      } else if (persisted && (persisted.status === "queued" || persisted.status === "generating")) {
        await this.markFailed(context, poster.id, "persistence_failed").catch(() => {
          logger.warn("Campaign poster failure state could not be finalized", {
            posterId: poster.id,
            failureCode: "persistence_failed",
          });
        });
        const latest = await this.findPosterForRecovery(context, id);
        if (latest?.status === "ready") return serializePoster(latest);
        if (latest?.status === "failed") {
          await this.cleanupStoredAsset(context, poster.id, poster.storageKey);
        }
      }
      throw mapPersistenceError(error);
    }
  }

  async markFailed(
    context: CompanyContext,
    posterId: string,
    rawFailureCode: unknown,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const id = asObjectId(posterId, "Campaign poster not found.");
    const failureCode = parseOrThrow(
      failureCodeSchema,
      rawFailureCode,
      "The poster failure code is invalid.",
    );
    const poster = await this.loadPoster(context, id);
    await this.assertPosterDay(context, poster);

    try {
      const result = await runWithTransactionFallback(async (session) => {
        const current = await CampaignPosterModel.findOneAndUpdate(
          {
            _id: id,
            companyId: context.company._id,
            campaignId: poster.campaignId,
            campaignDayId: poster.campaignDayId,
            status: { $in: ["queued", "generating"] },
            activeGeneration: true,
          },
          {
            $set: {
              status: "failed",
              activeGeneration: false,
              failureCode,
            },
          },
          { returnDocument: "after", runValidators: true, session },
        ).select("+storageKey +idempotencyKey +requestHash +activeGeneration +baseCurrentPosterId");

        if (!current) {
          const latest = await this.loadPoster(context, id, session);
          if (latest.status === "failed") {
            return { poster: latest, transitioned: false };
          }
          if (latest.status === "ready") {
            throw new AppError(
              409,
              "poster_state_conflict",
              "A ready poster cannot be marked failed.",
            );
          }
          throw new AppError(
            409,
            "poster_state_conflict",
            "This poster is no longer eligible to fail.",
          );
        }

        await writeAuditEvent(
          {
            companyId: context.company.id,
            userId: current.createdBy.toString(),
            action: "campaign_poster_failed",
            resourceType: "campaign_poster",
            resourceId: current.id,
            operationId: `campaign-poster-failed:${current.id}`,
            metadata: {
              campaignId: current.campaignId.toString(),
              campaignDayId: current.campaignDayId.toString(),
              version: current.version,
              failureCode,
            },
          },
          session,
        );
        return { poster: current, transitioned: true };
      });
      if (result.transitioned) {
        await this.cleanupStoredAsset(context, poster.id, poster.storageKey);
      }
      return serializePoster(result.poster);
    } catch (error) {
      throw mapPersistenceError(error);
    }
  }

  async getPoster(
    context: CompanyContext,
    campaignId: string,
    campaignDayId: string,
    posterId: string,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:read");
    const { campaign, day } = await this.loadCampaignDay(
      context,
      asObjectId(campaignId, "Campaign not found."),
      asObjectId(campaignDayId, "Campaign day not found."),
    );
    const poster = await CampaignPosterModel.findOne({
      _id: asObjectId(posterId, "Campaign poster not found."),
      companyId: context.company._id,
      campaignId: campaign._id,
      campaignDayId: day._id,
    });
    if (!poster) throw new AppError(404, "campaign_poster_not_found", "Campaign poster not found.");
    return serializePoster(poster);
  }

  async listVersions(
    context: CompanyContext,
    campaignId: string,
    campaignDayId: string,
  ): Promise<SerializedCampaignPoster[]> {
    assertCompanyPermission(context, "resources:read");
    const { campaign, day } = await this.loadCampaignDay(
      context,
      asObjectId(campaignId, "Campaign not found."),
      asObjectId(campaignDayId, "Campaign day not found."),
    );
    const posters = await CampaignPosterModel.find({
      companyId: context.company._id,
      campaignId: campaign._id,
      campaignDayId: day._id,
    }).sort({ version: -1 });
    return posters.map(serializePoster);
  }

  async readReadyAsset(
    context: CompanyContext,
    campaignId: string,
    campaignDayId: string,
    posterId: string,
  ): Promise<{ bytes: Buffer; mimeType: PosterMimeType }> {
    assertCompanyPermission(context, "resources:read");
    if (!this.storage) {
      throw new AppError(
        503,
        "poster_storage_unavailable",
        "Poster storage is not configured.",
      );
    }
    const { campaign, day } = await this.loadCampaignDay(
      context,
      asObjectId(campaignId, "Campaign not found."),
      asObjectId(campaignDayId, "Campaign day not found."),
    );
    const poster = await CampaignPosterModel.findOne({
      _id: asObjectId(posterId, "Campaign poster not found."),
      companyId: context.company._id,
      campaignId: campaign._id,
      campaignDayId: day._id,
      status: "ready",
    }).select("+storageKey");
    if (!poster?.storageKey || !poster.mimeType) {
      throw new AppError(404, "campaign_poster_not_found", "Campaign poster not found.");
    }
    try {
      return {
        bytes: await this.storage.read(poster.storageKey),
        mimeType: poster.mimeType,
      };
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  async selectReadyPoster(
    context: CompanyContext,
    campaignId: string,
    campaignDayId: string,
    posterId: string,
    userId: string,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const creatorId = asObjectId(userId, "Poster selector was not found.");
    const target = await this.loadCampaignDay(
      context,
      asObjectId(campaignId, "Campaign not found."),
      asObjectId(campaignDayId, "Campaign day not found."),
    );
    const id = asObjectId(posterId, "Campaign poster not found.");
    const operationId = `campaign-poster-select:${target.campaign.id}:${target.day._id.toString()}:${randomUUID()}`;
    try {
      return await runWithTransactionFallback(async (session) => {
        const poster = await CampaignPosterModel.findOne({
          _id: id,
          companyId: context.company._id,
          campaignId: target.campaign._id,
          campaignDayId: target.day._id,
          status: "ready",
        }).session(session ?? null);
        if (!poster) {
          throw new AppError(404, "campaign_poster_not_found", "Ready campaign poster not found.");
        }
        const campaign = await CampaignModel.findOne({
          _id: target.campaign._id,
          companyId: context.company._id,
          generationState: "ready",
          "days._id": target.day._id,
        }).session(session ?? null);
        if (!campaign) throw new AppError(404, "campaign_not_found", "Campaign not found.");
        const day = campaign.days.find((item) => item._id.equals(target.day._id));
        if (!day) throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
        if (!day.currentPosterId?.equals(poster._id)) {
          await this.assertReadyPosterReference(
            context,
            campaign,
            day,
            poster._id,
            session,
          );
          day.currentPosterId = poster._id;
          campaign.updatedBy = creatorId;
          campaign.$session(session ?? null);
          await campaign.save(session ? { session } : undefined);
          await writeAuditEvent(
            {
              companyId: context.company.id,
              userId,
              action: "campaign_poster_selected",
              resourceType: "campaign_poster",
              resourceId: poster.id,
              operationId,
              metadata: {
                campaignId: campaign.id,
                campaignDayId: day._id.toString(),
                version: poster.version,
              },
            },
            session,
          );
        }
        return serializePoster(poster);
      });
    } catch (error) {
      throw mapPersistenceError(error);
    }
  }

  async reconcileInterruptedGeneration(
    context: CompanyContext,
    posterId: string,
    staleBefore: Date,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const id = asObjectId(posterId, "Campaign poster not found.");
    const poster = await this.loadPoster(context, id);
    await this.assertPosterDay(context, poster);
    if (poster.status === "ready" || poster.status === "failed") {
      return serializePoster(poster);
    }
    if (poster.updatedAt > staleBefore) {
      throw new AppError(
        409,
        "poster_generation_active",
        "The poster generation is not old enough to reconcile.",
      );
    }
    return this.markFailed(context, poster.id, "interrupted");
  }

  private async validateAsset(asset: PosterAssetInput): Promise<PosterAssetInput> {
    if (!asset || typeof asset !== "object") {
      throw new AppError(400, "invalid_poster_asset", "The poster image metadata is invalid.");
    }
    if (asset.composition && !compositionMetadataSchema.safeParse(asset.composition).success) {
      throw new AppError(400, "invalid_poster_asset", "The poster composition metadata is invalid.");
    }

    try {
      const raster = await validatePosterRaster(
        asset.bytes,
        asset.mimeType,
        asset.width,
        asset.height,
      );
      return {
        ...asset,
        mimeType: raster.mimeType,
        width: raster.width,
        height: raster.height,
      };
    } catch (error) {
      if (!(error instanceof PosterRasterValidationError)) {
        logger.warn("Campaign poster image validation failed", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
      throw new AppError(400, "invalid_poster_asset", "The poster image is invalid.");
    }
  }

  private async loadCampaignDay(
    context: CompanyContext,
    campaignId: Types.ObjectId,
    campaignDayId: Types.ObjectId,
    session?: import("mongoose").ClientSession,
  ): Promise<{ campaign: CampaignDocument; day: CampaignDayRecord }> {
    const campaign = await CampaignModel.findOne({
      _id: campaignId,
      companyId: context.company._id,
      generationState: "ready",
      "days._id": campaignDayId,
    }).session(session ?? null);
    if (!campaign) throw new AppError(404, "campaign_not_found", "Campaign not found.");
    const day = campaign.days.find((item) => item._id.equals(campaignDayId));
    if (!day) throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
    return { campaign, day };
  }

  private async loadPoster(
    context: CompanyContext,
    posterId: Types.ObjectId,
    session?: import("mongoose").ClientSession,
  ): Promise<CampaignPosterDocument> {
    const poster = await CampaignPosterModel.findOne({
      _id: posterId,
      companyId: context.company._id,
    })
      .select("+storageKey +idempotencyKey +requestHash +activeGeneration +baseCurrentPosterId")
      .session(session ?? null);
    if (!poster) throw new AppError(404, "campaign_poster_not_found", "Campaign poster not found.");
    return poster;
  }

  private async assertPosterDay(
    context: CompanyContext,
    poster: CampaignPosterDocument,
    session?: import("mongoose").ClientSession,
  ): Promise<void> {
    await this.loadCampaignDay(context, poster.campaignId, poster.campaignDayId, session);
  }

  private async assertReadyPosterReference(
    context: CompanyContext,
    campaign: CampaignDocument,
    day: CampaignDayRecord,
    posterId: Types.ObjectId,
    session?: import("mongoose").ClientSession,
  ): Promise<void> {
    const poster = await CampaignPosterModel.findOne({
      _id: posterId,
      companyId: context.company._id,
      campaignId: campaign._id,
      campaignDayId: day._id,
      status: "ready",
    })
      .select("_id")
      .session(session ?? null);
    if (!poster) {
      throw new AppError(
        409,
        "campaign_poster_reference_invalid",
        "Only a ready poster from this campaign day can be selected.",
      );
    }
  }

  private async findPosterForRecovery(
    context: CompanyContext,
    posterId: Types.ObjectId,
  ): Promise<CampaignPosterDocument | null> {
    try {
      return await this.loadPoster(context, posterId);
    } catch {
      logger.warn("Campaign poster recovery could not read persisted status", {
        posterId: posterId.toString(),
        failureCode: "persistence_status_unavailable",
      });
      return null;
    }
  }

  private async cleanupStoredAsset(
    context: CompanyContext,
    posterId: string,
    storageKey: string,
  ): Promise<void> {
    if (!this.storage) return;
    try {
      const poster = await CampaignPosterModel.findOne({
        _id: posterId,
        companyId: context.company._id,
      }).select("+storageKey");
      const current = poster
        ? await CampaignModel.exists({
            _id: poster.campaignId,
            companyId: context.company._id,
            "days._id": poster.campaignDayId,
            "days.currentPosterId": poster._id,
          })
        : null;
      if (
        !poster ||
        poster.status !== "failed" ||
        poster.storageKey !== storageKey ||
        current
      ) {
        return;
      }
      await this.storage.delete(storageKey);
    } catch {
      logger.warn("Campaign poster asset cleanup is pending", {
        posterId,
        failureCode: "storage_cleanup_pending",
      });
    }
  }
}
