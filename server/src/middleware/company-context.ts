import type { RequestHandler } from "express";
import { assertCompanyPermission, resolveCompanyContext } from "../authorization/company-access";
import type { Permission } from "../authorization/permissions";
import { AppError } from "../shared/errors";

export function loadCompanyContext(permission?: Permission): RequestHandler {
  return async (request, _response, next) => {
    try {
      if (!request.authContext) {
        throw new AppError(401, "unauthorized", "Authentication is required.");
      }
      const companyId = request.params.companyId;
      if (typeof companyId !== "string") {
        throw new AppError(400, "company_context_required", "A company context is required.");
      }

      const context = await resolveCompanyContext(request.authContext, companyId);
      if (permission) assertCompanyPermission(context, permission);
      request.companyContext = context;
      next();
    } catch (error) {
      next(error);
    }
  };
}
