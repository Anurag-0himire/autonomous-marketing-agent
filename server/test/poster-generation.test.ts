import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import type { CompanyContext } from "../src/authorization/company-context";
import { ImageGenerationError, type ImageGenerationProvider } from "../src/integrations/image-generation-provider";
import type { PosterCompositionEngine, PosterCompositionInput } from "../src/integrations/poster-composition";
import { CampaignPosterService, type PosterAssetInput, type SerializedCampaignPoster } from "../src/services/campaign-poster.service";
import type { SerializedCampaign } from "../src/services/campaign.service";
import { PosterGenerationService } from "../src/services/poster-generation.service";
import { CompanyModel } from "../src/models/company.model";

const campaignId = "507f1f77bcf86cd799439011";
const campaignDayId = "507f1f77bcf86cd799439012";
const userId = "507f1f77bcf86cd799439013";

const campaignFixture: SerializedCampaign = {
  id: campaignId,
  companyId: "507f1f77bcf86cd799439014",
  title: "Test campaign",
  objective: "Introduce the new product",
  brief: "",
  startDate: "2026-03-01",
  endDate: "2026-03-07",
  timeZone: "UTC",
  generationState: "ready",
  days: [
    {
      id: campaignDayId,
      dayNumber: 1,
      date: "2026-03-01",
      objective: "Introduce the new product",
      topic: "A useful new product",
      creativeBrief: "Private brief, not used as poster copy.",
      posterPrompt: "A clean product background with negative space.",
      caption: "Caption is not poster copy.",
      hashtags: ["#Product"],
      platform: "Instagram",
      suggestedPublishingTime: "09:30",
      status: "draft",
      posterCopy: {
        headline: "Exact approved headline",
        supportingText: "Exact supporting text.",
        ctaText: "Learn more",
      },
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function createContext(companyIdValue = campaignFixture.companyId): CompanyContext {
  const company = new CompanyModel({
    _id: companyIdValue,
    name: "Test Company",
    slug: "test-company",
    type: "client",
  });
  return {
    company,
    role: "client_admin",
    membershipId: "507f1f77bcf86cd799439015",
    accessType: "direct_membership",
    permissions: ["company:view", "resources:read", "resources:write"],
  };
}

function posterRecord(
  status: SerializedCampaignPoster["status"],
  companyIdValue: string,
): SerializedCampaignPoster {
  return {
    id: "507f1f77bcf86cd799439016",
    companyId: companyIdValue,
    campaignId,
    campaignDayId,
    version: 1,
    status,
    provider: "test-provider",
    model: "test-model",
    createdBy: userId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function brandProfile(companyIdValue: string) {
  return {
    id: "507f1f77bcf86cd799439017",
    companyId: companyIdValue,
    businessName: "Test Company",
    industry: "",
    businessDescription: "",
    targetAudience: "",
    targetLocations: [],
    brandVoice: "",
    preferredLanguages: [],
    brandColors: ["#1b2a41", "#fbbf24"],
    logoUrl: "",
    visualStyle: "clean editorial",
    productsAndServices: [],
    marketingGoals: [],
    preferredPlatforms: [],
    websiteUrl: "",
    contactEmail: "",
    contactPhone: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
  };
}

async function solidPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 80, g: 100, b: 120 },
    },
  })
    .png()
    .toBuffer();
}

function mockPosterLifecycle(companyIdValue: string) {
  let current = posterRecord("queued", companyIdValue);
  let completedAsset: PosterAssetInput | undefined;
  const service: Pick<
    CampaignPosterService,
    "reserveGeneration" | "markGenerating" | "markFailed" | "getPoster" | "completeGeneration"
  > = {
    reserveGeneration: async () => current,
    markGenerating: async () => {
      current = { ...current, status: "generating" };
      return current;
    },
    markFailed: async (_context, _posterId, failureCode) => {
      if (
        failureCode !== "generation_failed" &&
        failureCode !== "generation_timeout" &&
        failureCode !== "composition_failed" &&
        failureCode !== "invalid_output" &&
        failureCode !== "storage_failed" &&
        failureCode !== "interrupted" &&
        failureCode !== "persistence_failed"
      ) {
        throw new Error("unexpected failure code");
      }
      current = {
        ...current,
        status: "failed",
        failureCode,
      };
      return current;
    },
    getPoster: async () => current,
    completeGeneration: async (_context, _posterId, asset) => {
      completedAsset = asset;
      current = {
        ...current,
        status: "ready",
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        layoutId: asset.composition?.layoutId,
        compositionVersion: asset.composition?.compositionVersion,
        outputAspectRatio: asset.composition?.outputAspectRatio,
      };
      return current;
    },
  };
  return { service, getCompletedAsset: () => completedAsset, getCurrent: () => current };
}

test("orchestrates exact campaign copy with a provider-independent composer", async () => {
  const context = createContext();
  const backgroundBytes = await solidPng(1024, 1024);
  const outputBytes = await solidPng(1080, 1080);
  let generationRequest: { width: number; height: number } | undefined;
  let compositionInput: PosterCompositionInput | undefined;
  const provider: ImageGenerationProvider = {
    name: "test-provider",
    model: "test-model",
    generateImage: async (request) => {
      generationRequest = { width: request.width, height: request.height };
      return {
        bytes: backgroundBytes,
        mimeType: "image/png",
        width: request.width,
        height: request.height,
        provider: "test-provider",
        model: "test-model",
      };
    },
  };
  const composer: PosterCompositionEngine = {
    version: "1.0.0",
    compose: async (input) => {
      compositionInput = input;
      return {
        bytes: outputBytes,
        mimeType: "image/png",
        width: 1080,
        height: 1080,
        layoutId: "square-editorial-v1",
        compositionVersion: "1.0.0",
      };
    },
  };
  const posters = mockPosterLifecycle(context.company.id);
  const service = new PosterGenerationService(
    provider,
    composer,
    { get: async () => ({ ...campaignFixture, companyId: context.company.id }) },
    posters.service,
    async () => brandProfile(context.company.id),
  );

  const result = await service.generate(
    context,
    {
      campaignId,
      campaignDayId,
      idempotencyKey: randomUUID(),
      format: "square",
    },
    userId,
  );

  assert.equal(result.status, "ready");
  assert.deepEqual(generationRequest, { width: 1024, height: 1024 });
  assert.deepEqual(compositionInput?.copy, {
    headline: "Exact approved headline",
    supportingText: "Exact supporting text.",
    ctaText: "Learn more",
  });
  assert.deepEqual(compositionInput?.brandColors, ["#1b2a41", "#fbbf24"]);
  assert.equal(compositionInput?.logo, undefined);
  assert.equal(compositionInput?.copy.contactLine, undefined);
  assert.equal(posters.getCompletedAsset()?.composition?.outputAspectRatio, "1:1");
  assert.equal(result.width, 1080);
  assert.equal(result.height, 1080);
});

test("legacy campaign days use a suitable topic only and never repurpose caption or brief", async () => {
  const context = createContext();
  const outputBytes = await solidPng(1080, 1350);
  let compositionInput: PosterCompositionInput | undefined;
  const provider: ImageGenerationProvider = {
    name: "test-provider",
    model: "test-model",
    generateImage: async (request) => ({
      bytes: await solidPng(request.width, request.height),
      mimeType: "image/png",
      width: request.width,
      height: request.height,
      provider: "test-provider",
      model: "test-model",
    }),
  };
  const composer: PosterCompositionEngine = {
    version: "1.0.0",
    compose: async (input) => {
      compositionInput = input;
      return {
        bytes: outputBytes,
        mimeType: "image/png",
        width: 1080,
        height: 1350,
        layoutId: "portrait-editorial-v1",
        compositionVersion: "1.0.0",
      };
    },
  };
  const posters = mockPosterLifecycle(context.company.id);
  const legacyCampaign: SerializedCampaign = {
    ...campaignFixture,
    companyId: context.company.id,
    days: [{ ...campaignFixture.days[0]!, posterCopy: undefined }],
  };
  const service = new PosterGenerationService(
    provider,
    composer,
    { get: async () => legacyCampaign },
    posters.service,
    async () => brandProfile(context.company.id),
  );
  await service.generate(
    context,
    { campaignId, campaignDayId, idempotencyKey: randomUUID(), format: "portrait" },
    userId,
  );

  assert.deepEqual(compositionInput?.copy, { headline: "A useful new product" });
  assert.deepEqual(posters.getCompletedAsset()?.composition?.outputAspectRatio, "4:5");
});

test("tenant-mismatched campaign data is rejected before poster reservation or provider use", async () => {
  const context = createContext("507f1f77bcf86cd799439018");
  let providerCalls = 0;
  const provider: ImageGenerationProvider = {
    name: "test-provider",
    model: "test-model",
    generateImage: async () => {
      providerCalls += 1;
      throw new ImageGenerationError("provider_failed");
    },
  };
  const posters = mockPosterLifecycle(context.company.id);
  const service = new PosterGenerationService(
    provider,
    { version: "1.0.0", compose: async () => { throw new Error("not called"); } },
    { get: async () => campaignFixture },
    posters.service,
    async () => brandProfile(context.company.id),
  );

  await assert.rejects(
    service.generate(
      context,
      { campaignId, campaignDayId, idempotencyKey: randomUUID(), format: "square" },
      userId,
    ),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "campaign_not_found",
  );
  assert.equal(providerCalls, 0);
  assert.equal(posters.getCurrent().status, "queued");
});
