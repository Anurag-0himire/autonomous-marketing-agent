import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { createAuthenticationMiddleware } from "../middleware/authenticate";
import { asyncRoute } from "../shared/async-route";
import { AppError } from "../shared/errors";
import { CompanyModel } from "../models/company.model";
import type { BootstrapConfiguration, TokenVerifier } from "../types/auth";
import { bootstrapAgency } from "../services/bootstrap.service";
import { serializeCompany } from "../authorization/company-access";

const emptyBodySchema = z.object({}).strict();

export function createBootstrapRouter(
  verifyToken: TokenVerifier,
  bootstrapConfig: BootstrapConfiguration,
) {
  const router = Router();
  const authenticate = createAuthenticationMiddleware(verifyToken);

  router.post(
    "/agency",
    authenticate,
    asyncRoute(async (request, response) => {
      emptyBodySchema.parse(request.body ?? {});

      if (request.authContext!.user.firebaseUid !== bootstrapConfig.ownerFirebaseUid) {
        throw new AppError(
          403,
          "bootstrap_forbidden",
          "This account is not authorized to initialize the agency.",
        );
      }
      if (!bootstrapConfig.enabled) {
        const initializedAgency = await CompanyModel.findOne({
          type: "agency",
          setupState: "active",
        });
        if (initializedAgency) {
          throw new AppError(409, "agency_already_initialized", "The agency has already been initialized.");
        }
        throw new AppError(503, "bootstrap_not_configured", "Agency bootstrap is not enabled.");
      }

      const result = await bootstrapAgency(request.authContext!.user, bootstrapConfig);
      response.status(201).json({
        data: {
          company: serializeCompany(result.company),
          ownerRole: "agency_owner",
        },
      });
    }),
  );

  return router;
}

export const environmentBootstrapConfiguration: BootstrapConfiguration = {
  enabled: env.BOOTSTRAP_ENABLED,
  agencyName: env.INITIAL_AGENCY_NAME,
  agencySlug: env.INITIAL_AGENCY_SLUG,
  ownerFirebaseUid: env.INITIAL_AGENCY_OWNER_FIREBASE_UID,
};
