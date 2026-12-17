import { Router } from "express";
import { loadCompanyContext } from "../middleware/company-context";
import { createAuthenticationMiddleware } from "../middleware/authenticate";
import { AgencyClientAccessModel } from "../models/agency-client-access.model";
import {
  CompanyMembershipModel,
  isRoleCompatibleWithCompany,
} from "../models/company-membership.model";
import { CompanyModel, type CompanyDocument } from "../models/company.model";
import { asyncRoute } from "../shared/async-route";
import type { TokenVerifier } from "../types/auth";
import {
  resolveCompanyContext,
  serializeCompany,
} from "../authorization/company-access";
import { registerUsageRoutes } from "./usage.routes";
import {
  createAgencyClient,
  getAuthorizedAgencyClient,
  listAuthorizedAgencyClients,
  renameAgency,
  updateAuthorizedAgencyClient,
} from "../services/company-management.service";
import { AppError } from "../shared/errors";
import { registerBrandProfileRoutes } from "./brand-profile.routes";
import { registerAiRoutes } from "./ai.routes";
import { aiService, type AiService } from "../services/ai.service";
import { registerCampaignRoutes } from "./campaign.routes";
import { CampaignService } from "../services/campaign.service";
import { createAiGenerationRateLimit } from "../middleware/ai-generation-rate-limit";

export function createCompaniesRouter(
  verifyToken: TokenVerifier,
  options: { aiService?: AiService; enableAiRateLimit?: boolean } = {},
) {
  const router = Router();
  const authenticate = createAuthenticationMiddleware(verifyToken);
  const generationRateLimit = createAiGenerationRateLimit(options.enableAiRateLimit !== false);
  const configuredAiService = options.aiService ?? aiService;

  router.use(authenticate);

  router.get(
    "/",
    asyncRoute(async (request, response) => {
      const userId = request.authContext!.user._id;
      const memberships = await CompanyMembershipModel.find({ userId });
      const companyIds = memberships.map((membership) => membership.companyId);
      const directCompanies = await CompanyModel.find({
        _id: { $in: companyIds },
        setupState: "active",
      }).select("+setupState");
      const directMemberships = new Map(
        memberships.map((membership) => [membership.companyId.toString(), membership]),
      );
      const authorizedCompanies = new Map<string, CompanyDocument>();

      for (const company of directCompanies) {
        const membership = directMemberships.get(company.id);
        if (membership && isRoleCompatibleWithCompany(membership.role, company.type)) {
          authorizedCompanies.set(company.id, company);
        }
      }

      const grants = await AgencyClientAccessModel.find({ userId });
      if (grants.length > 0) {
        const agencyIds = [...new Set(grants.map((grant) => grant.agencyCompanyId.toString()))];
        const agencyMemberships = await CompanyMembershipModel.find({
          userId,
          companyId: { $in: agencyIds },
          role: { $in: ["agency_owner", "agency_admin"] },
        });
        const authorizedAgencyIds = new Set(
          agencyMemberships.map((membership) => membership.companyId.toString()),
        );
        const eligibleGrants = grants.filter((grant) =>
          authorizedAgencyIds.has(grant.agencyCompanyId.toString()),
        );
        const clientCompanies = await CompanyModel.find({
          _id: { $in: eligibleGrants.map((grant) => grant.clientCompanyId) },
          type: "client",
          setupState: "active",
        }).select("+setupState");
        const clientAgencyById = new Map(
          clientCompanies.map((company) => [
            company.id,
            company.agencyCompanyId?.toString(),
          ]),
        );

        for (const grant of eligibleGrants) {
          const clientCompany = clientCompanies.find(
            (company) => company.id === grant.clientCompanyId.toString(),
          );
          if (
            clientCompany &&
            clientAgencyById.get(clientCompany.id) === grant.agencyCompanyId.toString()
          ) {
            authorizedCompanies.set(clientCompany.id, clientCompany);
          }
        }
      }

      response.status(200).json({
        data: [...authorizedCompanies.values()].map(serializeCompany),
      });
    }),
  );

  registerUsageRoutes(router);
  registerBrandProfileRoutes(router);
  registerAiRoutes(router, { aiService: configuredAiService, generationRateLimit });
  registerCampaignRoutes(router, {
    campaignService: new CampaignService(configuredAiService),
    generationRateLimit,
  });

  router.patch(
    "/:companyId",
    loadCompanyContext("company:manage"),
    asyncRoute(async (request, response) => {
      const company = await renameAgency(
        request.companyContext!,
        request.body,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: serializeCompany(company) });
    }),
  );

  router.get(
    "/:companyId/clients",
    loadCompanyContext("agency:clients:view"),
    asyncRoute(async (request, response) => {
      const clients = await listAuthorizedAgencyClients(
        request.companyContext!,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: clients });
    }),
  );

  router.post(
    "/:companyId/clients",
    loadCompanyContext("agency:clients:create"),
    asyncRoute(async (request, response) => {
      const client = await createAgencyClient(
        request.companyContext!,
        request.body,
        request.authContext!.user.id,
      );
      response.status(201).json({ data: client });
    }),
  );

  router.get(
    "/:companyId/clients/:clientId",
    loadCompanyContext("agency:clients:view"),
    asyncRoute(async (request, response) => {
      const clientId = request.params.clientId;
      if (typeof clientId !== "string") {
        throw new AppError(400, "invalid_client_id", "Client company ID is invalid.");
      }
      const clientContext = await resolveCompanyContext(
        request.authContext!,
        clientId,
      );
      const client = getAuthorizedAgencyClient(request.companyContext!, clientContext);
      response.status(200).json({ data: client });
    }),
  );

  router.patch(
    "/:companyId/clients/:clientId",
    loadCompanyContext("agency:clients:view"),
    asyncRoute(async (request, response) => {
      const clientId = request.params.clientId;
      if (typeof clientId !== "string") {
        throw new AppError(400, "invalid_client_id", "Client company ID is invalid.");
      }
      const clientContext = await resolveCompanyContext(
        request.authContext!,
        clientId,
      );
      const client = await updateAuthorizedAgencyClient(
        request.companyContext!,
        clientContext,
        request.body,
        request.authContext!.user.id,
      );
      response.status(200).json({ data: client });
    }),
  );

  router.get(
    "/:companyId/context",
    loadCompanyContext("company:view"),
    asyncRoute(async (request, response) => {
      const context = request.companyContext!;
      response.status(200).json({
        data: {
          company: serializeCompany(context.company),
          membership: {
            userId: request.authContext!.user.id,
            role: context.role,
            accessType: context.accessType,
          },
          permissions: context.permissions,
        },
      });
    }),
  );

  return router;
}
