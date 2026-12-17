import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { loadCompanyContext } from "../middleware/company-context";
import { AiService, aiService } from "../services/ai.service";
import { AppError } from "../shared/errors";
import { asyncRoute } from "../shared/async-route";

const requestSchema = z.object({ prompt: z.string().trim().min(1).max(2_000) }).strict();
const operationIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

export interface AiRouteOptions {
  aiService?: AiService;
  enableRateLimit?: boolean;
}

export function registerAiRoutes(router: Router, options: AiRouteOptions = {}): void {
  const generationRateLimit = options.enableRateLimit === false
    ? undefined
    : rateLimit({
        windowMs: 60_000,
        limit: 10,
        standardHeaders: true,
        legacyHeaders: false,
        handler: (_request, response) => {
          response.status(429).json({
            error: {
              code: "ai_rate_limited",
              message: "Too many AI generation requests. Please try again later.",
            },
          });
        },
      });

  router.post(
    "/:companyId/ai/generate-test",
    loadCompanyContext("resources:write"),
    ...(generationRateLimit ? [generationRateLimit] : []),
    asyncRoute(async (request, response) => {
      const body = requestSchema.safeParse(request.body);
      if (!body.success) {
        throw new AppError(400, "invalid_ai_request", "The AI generation request is invalid.");
      }

      const operationId = operationIdSchema.safeParse(request.get("Idempotency-Key"));
      if (!operationId.success) {
        throw new AppError(
          400,
          "invalid_idempotency_key",
          "A valid Idempotency-Key header is required.",
        );
      }

      const result = await (options.aiService ?? aiService).generateCompanyTest(
        request.companyContext!,
        { prompt: body.data.prompt, operationId: operationId.data },
      );
      response.status(200).json({ data: result });
    }),
  );
}
