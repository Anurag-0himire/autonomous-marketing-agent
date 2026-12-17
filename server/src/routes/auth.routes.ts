import { Router } from "express";
import { asyncRoute } from "../shared/async-route";
import type { TokenVerifier } from "../types/auth";
import { createAuthenticationMiddleware } from "../middleware/authenticate";

export function createAuthRouter(verifyToken: TokenVerifier) {
  const router = Router();
  const authenticate = createAuthenticationMiddleware(verifyToken);

  router.get(
    "/me",
    authenticate,
    asyncRoute(async (request, response) => {
      const user = request.authContext!.user;
      response.status(200).json({
        data: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          createdAt: user.createdAt.toISOString(),
        },
      });
    }),
  );

  return router;
}
