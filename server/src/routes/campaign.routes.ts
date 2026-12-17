import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import { loadCompanyContext } from "../middleware/company-context";
import { CampaignService } from "../services/campaign.service";
import { AppError } from "../shared/errors";
import { asyncRoute } from "../shared/async-route";

const operationIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const emptyBodySchema = z.object({}).strict();

export interface CampaignRouteOptions {
  campaignService?: CampaignService;
  generationRateLimit: RequestHandler;
}

function requireOperationId(value: string | undefined): string {
  const parsed = operationIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError(400, "invalid_idempotency_key", "A valid Idempotency-Key header is required.");
  }
  return parsed.data;
}

export function registerCampaignRoutes(
  router: Router,
  options: CampaignRouteOptions,
): void {
  const campaigns = options.campaignService ?? new CampaignService();

  router.get(
    "/:companyId/campaigns",
    loadCompanyContext("resources:read"),
    asyncRoute(async (request, response) => {
      const result = await campaigns.list(request.companyContext!, request.query);
      response.status(200).json({ data: result });
    }),
  );

  router.post(
    "/:companyId/campaigns",
    loadCompanyContext("resources:write"),
    options.generationRateLimit,
    asyncRoute(async (request, response) => {
      const result = await campaigns.create(
        request.companyContext!,
        request.body,
        requireOperationId(request.get("Idempotency-Key")),
        request.authContext!.user.id,
      );
      response.status(result.created ? 201 : 200).json({ data: result.campaign });
    }),
  );

  router.get(
    "/:companyId/campaigns/:campaignId",
    loadCompanyContext("resources:read"),
    asyncRoute(async (request, response) => {
      const campaignId = request.params.campaignId;
      if (typeof campaignId !== "string") {
        throw new AppError(404, "campaign_not_found", "Campaign not found.");
      }
      const campaign = await campaigns.get(request.companyContext!, campaignId);
      response.status(200).json({ data: campaign });
    }),
  );

  router.patch(
    "/:companyId/campaigns/:campaignId",
    loadCompanyContext("resources:write"),
    asyncRoute(async (request, response) => {
      const campaignId = request.params.campaignId;
      if (typeof campaignId !== "string") {
        throw new AppError(404, "campaign_not_found", "Campaign not found.");
      }
      const campaign = await campaigns.update(
        request.companyContext!,
        campaignId,
        request.body,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: campaign });
    }),
  );

  router.patch(
    "/:companyId/campaigns/:campaignId/days/:dayId",
    loadCompanyContext("resources:write"),
    asyncRoute(async (request, response) => {
      const { campaignId, dayId } = request.params;
      if (typeof campaignId !== "string" || typeof dayId !== "string") {
        throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
      }
      const campaign = await campaigns.updateDay(
        request.companyContext!,
        campaignId,
        dayId,
        request.body,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: campaign });
    }),
  );

  router.post(
    "/:companyId/campaigns/:campaignId/days/:dayId/regenerate",
    loadCompanyContext("resources:write"),
    options.generationRateLimit,
    asyncRoute(async (request, response) => {
      const body = emptyBodySchema.safeParse(request.body ?? {});
      if (!body.success) {
        throw new AppError(400, "invalid_campaign_request", "Regeneration does not accept a request body.");
      }
      const { campaignId, dayId } = request.params;
      if (typeof campaignId !== "string" || typeof dayId !== "string") {
        throw new AppError(404, "campaign_day_not_found", "Campaign day not found.");
      }
      const result = await campaigns.regenerateDay(
        request.companyContext!,
        campaignId,
        dayId,
        requireOperationId(request.get("Idempotency-Key")),
        request.authContext!.user.id,
      );
      response.status(200).json({ data: result.campaign });
    }),
  );
}
