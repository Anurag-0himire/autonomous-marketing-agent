import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { getDatabaseStatus, isDatabaseReady } from "./database/connection";
import { env } from "./config/env";
import { verifyFirebaseToken } from "./integrations/firebase-admin";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { createAuthRouter } from "./routes/auth.routes";
import {
  createBootstrapRouter,
  environmentBootstrapConfiguration,
} from "./routes/bootstrap.routes";
import { createCompaniesRouter } from "./routes/companies.routes";
import type { BootstrapConfiguration, TokenVerifier } from "./types/auth";
import type { AiService } from "./services/ai.service";

export interface AppDependencies {
  verifyToken?: TokenVerifier;
  bootstrapConfig?: BootstrapConfiguration;
  enableRateLimits?: boolean;
  aiService?: AiService;
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express();
  const verifyToken = dependencies.verifyToken ?? verifyFirebaseToken;
  const bootstrapConfig =
    dependencies.bootstrapConfig ?? environmentBootstrapConfiguration;

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "marketing-agent-api",
      timestamp: new Date().toISOString(),
      database: { status: getDatabaseStatus() },
      ready: isDatabaseReady(),
      environment: env.NODE_ENV,
    });
  });

  if (dependencies.enableRateLimits !== false) {
    app.use(
      "/api",
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 120,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (request) => request.path === "/health",
        handler: (_request, response) => {
          response.status(429).json({
            error: { code: "rate_limited", message: "Too many requests. Please try again later." },
          });
        },
      }),
    );
    app.use(
      "/api/auth",
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 30,
        standardHeaders: true,
        legacyHeaders: false,
        handler: (_request, response) => {
          response.status(429).json({
            error: { code: "rate_limited", message: "Too many authentication attempts. Please try again later." },
          });
        },
      }),
    );
  }

  app.use("/api/auth", createAuthRouter(verifyToken));
  app.use(
    "/api/companies",
    createCompaniesRouter(verifyToken, {
      aiService: dependencies.aiService,
      enableAiRateLimit: dependencies.enableRateLimits !== false,
    }),
  );
  app.use("/api/bootstrap", createBootstrapRouter(verifyToken, bootstrapConfig));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();

