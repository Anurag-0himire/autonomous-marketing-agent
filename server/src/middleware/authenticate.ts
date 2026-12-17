import type { RequestHandler } from "express";
import { isDatabaseReady } from "../database/connection";
import {
  AppError,
  FirebaseAdminNotConfiguredError,
  FirebaseVerificationUnavailableError,
  InvalidFirebaseTokenError,
} from "../shared/errors";
import { logger } from "../shared/logger";
import { synchronizeUser } from "../services/user.service";
import type { TokenVerifier } from "../types/auth";

export function createAuthenticationMiddleware(verifyToken: TokenVerifier): RequestHandler {
  return async (request, _response, next) => {
    try {
      const authorization = request.get("authorization");
      const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
      if (!match) {
        throw new AppError(401, "unauthorized", "A valid bearer token is required.");
      }

      let identity;
      try {
        identity = await verifyToken(match[1]);
      } catch (error) {
        if (error instanceof FirebaseAdminNotConfiguredError) {
          throw new AppError(503, "authentication_not_configured", "Authentication is not configured.");
        }
        if (error instanceof InvalidFirebaseTokenError) {
          throw new AppError(401, "invalid_token", "The authentication token is invalid or expired.");
        }
        logger.error("Firebase token verification failed", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        if (error instanceof FirebaseVerificationUnavailableError) {
          throw new AppError(503, "authentication_unavailable", "Authentication is temporarily unavailable.");
        }
        throw new AppError(503, "authentication_unavailable", "Authentication is temporarily unavailable.");
      }

      if (!identity.uid || !identity.email) {
        throw new AppError(401, "invalid_identity", "The authentication token has no usable account identity.");
      }

      if (!isDatabaseReady()) {
        throw new AppError(503, "database_not_ready", "The database is not currently available.");
      }

      const user = await synchronizeUser(identity);
      request.authContext = { user };
      next();
    } catch (error) {
      next(error);
    }
  };
}
