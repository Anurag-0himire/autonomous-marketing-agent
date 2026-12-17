import type { Router } from "express";
import { loadCompanyContext } from "../middleware/company-context";
import {
  createCompanyBrandProfile,
  getCompanyBrandProfile,
  updateCompanyBrandProfile,
} from "../services/brand-profile.service";
import { asyncRoute } from "../shared/async-route";

export function registerBrandProfileRoutes(router: Router): void {
  router.get(
    "/:companyId/brand-profile",
    loadCompanyContext("company:view"),
    asyncRoute(async (request, response) => {
      const profile = await getCompanyBrandProfile(request.companyContext!);
      response.status(200).json({ data: profile });
    }),
  );

  router.post(
    "/:companyId/brand-profile",
    loadCompanyContext("company:manage"),
    asyncRoute(async (request, response) => {
      const profile = await createCompanyBrandProfile(
        request.companyContext!,
        request.body,
        request.authContext!.user.id,
      );
      response.status(201).json({ data: profile });
    }),
  );

  router.patch(
    "/:companyId/brand-profile",
    loadCompanyContext("company:manage"),
    asyncRoute(async (request, response) => {
      const profile = await updateCompanyBrandProfile(
        request.companyContext!,
        request.body,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: profile });
    }),
  );
}
