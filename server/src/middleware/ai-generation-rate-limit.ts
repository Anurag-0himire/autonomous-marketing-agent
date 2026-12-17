import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";

export function createAiGenerationRateLimit(enabled = true): RequestHandler {
  if (!enabled) return (_request, _response, next) => next();

  return rateLimit({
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
}
