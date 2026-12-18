import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import type { CompanyContext } from "../authorization/company-context";
import {
  ImageGenerationError,
  type ImageGenerationProvider,
} from "../integrations/image-generation-provider";
import {
  PosterCompositionError,
  type PosterCompositionEngine,
  type PosterFormat,
  type PosterLayoutSelection,
} from "../integrations/poster-composition";
import { CampaignPosterService, type SerializedCampaignPoster } from "./campaign-poster.service";
import { CampaignService, type SerializedCampaign } from "./campaign.service";
import { getCompanyBrandProfile } from "./brand-profile.service";
import { assertCompanyPermission } from "../authorization/company-access";
import { AppError } from "../shared/errors";
import { logger } from "../shared/logger";

const requestSchema = z.object({
  campaignId: z.string().regex(/^[0-9a-f]{24}$/i),
  campaignDayId: z.string().regex(/^[0-9a-f]{24}$/i),
  idempotencyKey: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  format: z.enum(["square", "portrait"]),
  layoutSelection: z.enum(["auto", "editorial", "bold"]).optional(),
}).strict();

const BRAND_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const MAX_COMPOSED_BYTES = 18 * 1024 * 1024;
const MAX_OUTPUT_PIXELS = 1080 * 1350;
const posterMimeTypeSchema = z.enum(["image/png", "image/jpeg", "image/webp"]);

type BrandProfile = NonNullable<Awaited<ReturnType<typeof getCompanyBrandProfile>>>;
type BrandProfileReader = (context: CompanyContext) => ReturnType<typeof getCompanyBrandProfile>;

type CampaignReader = Pick<CampaignService, "get">;
type PosterLifecycle = Pick<
  CampaignPosterService,
  "reserveGeneration" | "markGenerating" | "markFailed" | "getPoster" | "completeGeneration"
>;

interface GenerationRequest {
  campaignId: string;
  campaignDayId: string;
  idempotencyKey: string;
  format: PosterFormat;
  layoutSelection?: PosterLayoutSelection;
}

function requestFailure(): AppError {
  return new AppError(400, "invalid_poster_request", "Poster generation details are invalid.");
}

function appropriateHeadline(topic: string): string | undefined {
  const value = topic.trim();
  if (!value || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value)) return undefined;
  const length = Array.from(new Intl.Segmenter("ne", { granularity: "grapheme" }).segment(value)).length;
  return length <= 64 ? value : undefined;
}

function requestFingerprint(
  campaign: SerializedCampaign,
  day: SerializedCampaign["days"][number],
  brandProfile: BrandProfile,
  provider: ImageGenerationProvider,
  request: GenerationRequest,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        campaignId: campaign.id,
        campaignDayId: day.id,
        posterPrompt: day.posterPrompt,
        copy: day.posterCopy ?? {},
        topic: day.topic,
        brandProfileRevision: brandProfile.updatedAt,
        brandColors: brandProfile.brandColors,
        visualStyle: brandProfile.visualStyle,
        provider: provider.name,
        model: provider.model,
        format: request.format,
        layoutSelection: request.layoutSelection ?? "auto",
      }),
    )
    .digest("hex");
}

function outputDimensions(format: PosterFormat): { width: number; height: number } {
  return format === "square"
    ? { width: 1080, height: 1080 }
    : { width: 1080, height: 1350 };
}

function backgroundDimensions(format: PosterFormat): { width: number; height: number } {
  return format === "square"
    ? { width: 1024, height: 1024 }
    : { width: 800, height: 1000 };
}

function failureCode(error: unknown): "generation_failed" | "generation_timeout" | "composition_failed" | "invalid_output" {
  if (error instanceof ImageGenerationError) {
    if (error.kind === "provider_timeout") return "generation_timeout";
    if (error.kind === "invalid_output" || error.kind === "output_too_large") return "invalid_output";
    return "generation_failed";
  }
  if (error instanceof PosterCompositionError) {
    if (error.kind === "invalid_background" || error.kind === "output_invalid") return "invalid_output";
    return "composition_failed";
  }
  return "composition_failed";
}

function safeGenerationError(error: unknown): AppError {
  if (error instanceof ImageGenerationError) {
    const status = error.kind === "provider_timeout" ? 504 : 503;
    return new AppError(status, "poster_generation_failed", "The poster background could not be generated.");
  }
  if (error instanceof PosterCompositionError) {
    const status = error.kind === "composer_busy" ? 503 : 422;
    return new AppError(status, "poster_composition_failed", error.message);
  }
  return new AppError(503, "poster_generation_failed", "The poster could not be generated.");
}

async function validateComposedOutput(
  output: Awaited<ReturnType<PosterCompositionEngine["compose"]>>,
  format: PosterFormat,
): Promise<void> {
  const expected = outputDimensions(format);
  const layoutIdPattern = new RegExp(`^${format}-(?:editorial|bold)-v\\d+$`);
  if (
    !Buffer.isBuffer(output.bytes) ||
    output.bytes.length === 0 ||
    output.bytes.length > MAX_COMPOSED_BYTES ||
    output.mimeType !== "image/png" ||
    output.width !== expected.width ||
    output.height !== expected.height ||
    !layoutIdPattern.test(output.layoutId) ||
    !/^\d+\.\d+\.\d+$/u.test(output.compositionVersion) ||
    output.width * output.height > MAX_OUTPUT_PIXELS
  ) {
    throw new PosterCompositionError("output_invalid");
  }
  if (
    output.bytes[0] !== 0x89 ||
    output.bytes.subarray(1, 4).toString("ascii") !== "PNG" ||
    output.bytes[4] !== 0x0d ||
    output.bytes[5] !== 0x0a ||
    output.bytes[6] !== 0x1a ||
    output.bytes[7] !== 0x0a
  ) {
    throw new PosterCompositionError("output_invalid");
  }
  try {
    const metadata = await sharp(output.bytes, {
      failOn: "error",
      limitInputPixels: MAX_OUTPUT_PIXELS,
      sequentialRead: true,
    }).metadata();
    if (
      metadata.format !== "png" ||
      metadata.width !== expected.width ||
      metadata.height !== expected.height ||
      (metadata.pages ?? 1) !== 1
    ) {
      throw new PosterCompositionError("output_invalid");
    }
  } catch (error) {
    if (error instanceof PosterCompositionError) throw error;
    throw new PosterCompositionError("output_invalid");
  }
}

export class PosterGenerationService {
  constructor(
    private readonly provider: ImageGenerationProvider,
    private readonly composer: PosterCompositionEngine,
    private readonly campaigns: CampaignReader = new CampaignService(),
    private readonly posters: PosterLifecycle = new CampaignPosterService(),
    private readonly brandProfileReader: BrandProfileReader = getCompanyBrandProfile,
  ) {}

  async generate(
    context: CompanyContext,
    rawRequest: unknown,
    userId: string,
  ): Promise<SerializedCampaignPoster> {
    assertCompanyPermission(context, "resources:write");
    const parsed = requestSchema.safeParse(rawRequest);
    if (!parsed.success) throw requestFailure();
    const request = parsed.data;

    const [campaign, brandProfile] = await Promise.all([
      this.campaigns.get(context, request.campaignId),
      this.brandProfileReader(context),
    ]);
    if (campaign.companyId !== context.company.id) {
      throw new AppError(404, "campaign_not_found", "Campaign not found.");
    }
    if (!brandProfile) {
      throw new AppError(409, "brand_profile_required", "Create this company's brand profile first.");
    }
    if (brandProfile.companyId !== context.company.id) {
      throw new AppError(404, "brand_profile_not_found", "Company brand profile not found.");
    }
    const day = campaign.days.find((item) => item.id === request.campaignDayId);
    if (!day) throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");

    const colors = brandProfile.brandColors.every((color) => BRAND_COLOR.test(color))
      ? brandProfile.brandColors
      : [];
    const copy = {
      headline: day.posterCopy?.headline ?? appropriateHeadline(day.topic),
      ...(day.posterCopy?.supportingText ? { supportingText: day.posterCopy.supportingText } : {}),
      ...(day.posterCopy?.ctaText ? { ctaText: day.posterCopy.ctaText } : {}),
    };
    const fingerprint = requestFingerprint(campaign, day, brandProfile, this.provider, request);
    const reservation = await this.posters.reserveGeneration(
      context,
      {
        campaignId: campaign.id,
        campaignDayId: day.id,
        idempotencyKey: request.idempotencyKey,
        requestFingerprint: fingerprint,
        provider: this.provider.name,
        model: this.provider.model,
      },
      userId,
    );
    if (reservation.status === "ready" || reservation.status === "failed") return reservation;

    let generating: SerializedCampaignPoster;
    try {
      generating = await this.posters.markGenerating(context, reservation.id);
    } catch (error) {
      const current = await this.posters
        .getPoster(context, campaign.id, day.id, reservation.id)
        .catch(() => undefined);
      if (current?.status === "ready" || current?.status === "failed") return current;
      throw error;
    }
    if (generating.status !== "generating") return generating;

    let output: Awaited<ReturnType<PosterCompositionEngine["compose"]>>;
    try {
      const requestedSize = backgroundDimensions(request.format);
      const background = await this.provider.generateImage({
        prompt: [
          day.posterPrompt,
          `Create a clean marketing background in ${brandProfile.visualStyle || "a polished professional style"}.`,
          "Background image only: do not render text, letters, logos, watermarks, signs, or interface elements.",
          "Keep the primary subject clear and away from the lower text-safe area.",
        ].join(" "),
        ...requestedSize,
      });
      const mimeType = posterMimeTypeSchema.safeParse(background.mimeType);
      if (
        background.provider !== this.provider.name ||
        background.model !== this.provider.model ||
        !mimeType.success ||
        !Number.isInteger(background.width) ||
        !Number.isInteger(background.height) ||
        background.width < 1 ||
        background.height < 1 ||
        background.width * background.height > 1_048_576
      ) {
        throw new ImageGenerationError("invalid_output");
      }
      output = await this.composer.compose({
        background: {
          bytes: background.bytes,
          mimeType: mimeType.data,
          width: background.width,
          height: background.height,
        },
        format: request.format,
        copy,
        brandColors: colors,
        visualStyle: brandProfile.visualStyle,
        layoutSelection: request.layoutSelection ?? "auto",
      });
      await validateComposedOutput(output, request.format);
    } catch (error) {
      logger.warn("Campaign poster generation failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
        failureCode: failureCode(error),
      });
      if (error instanceof PosterCompositionError && error.kind === "composer_busy") {
        throw safeGenerationError(error);
      }
      try {
        await this.posters.markFailed(context, reservation.id, failureCode(error));
      } catch (failureTransitionError) {
        const latest = await this.posters
          .getPoster(context, campaign.id, day.id, reservation.id)
          .catch(() => undefined);
        if (latest?.status === "ready") return latest;
        if (latest?.status !== "failed") throw failureTransitionError;
      }
      throw safeGenerationError(error);
    }

    const dimensions = outputDimensions(request.format);
    return this.posters.completeGeneration(context, reservation.id, {
      bytes: output.bytes,
      mimeType: output.mimeType,
      width: dimensions.width,
      height: dimensions.height,
      composition: {
        layoutId: output.layoutId,
        compositionVersion: output.compositionVersion,
        outputAspectRatio: request.format === "square" ? "1:1" : "4:5",
        brandProfileUpdatedAt: new Date(brandProfile.updatedAt),
      },
    });
  }
}
