import { Router } from "express";
import { z } from "zod";
import { assertCompanyPermission, serializeCompany } from "../authorization/company-access";
import { AgencyClientAccessModel } from "../models/agency-client-access.model";
import { CompanyModel } from "../models/company.model";
import { asyncRoute } from "../shared/async-route";
import { loadCompanyContext } from "../middleware/company-context";
import { aggregateUsage } from "../services/usage-aggregation.service";
import type { UsageAggregation } from "../services/usage-aggregation.service";
import { AppError } from "../shared/errors";

const usageQuerySchema = z
  .object({
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (query.period && (query.from || query.to)) {
      context.addIssue({
        code: "custom",
        message: "Use either a billing period or a from/to date range.",
      });
    }
    if (Boolean(query.from) !== Boolean(query.to)) {
      context.addIssue({
        code: "custom",
        message: "Both from and to dates are required.",
      });
    }
  });

interface UsagePeriod {
  start: Date;
  end: Date;
}

function resolveUsagePeriod(query: z.infer<typeof usageQuerySchema>): UsagePeriod {
  let start: Date;
  let end: Date;

  if (query.period) {
    const [yearText, monthText] = query.period.split("-");
    const year = Number(yearText);
    const month = Number(monthText);
    start = new Date(Date.UTC(year, month - 1, 1));
    end = new Date(Date.UTC(year, month, 1));
  } else if (query.from && query.to) {
    start = new Date(query.from);
    end = new Date(query.to);
  } else {
    const now = new Date();
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  }

  const range = end.getTime() - start.getTime();
  if (
    !Number.isFinite(range) ||
    range <= 0 ||
    range > 366 * 24 * 60 * 60 * 1000
  ) {
    throw new AppError(400, "invalid_usage_period", "The usage period must be positive and no longer than 366 days.");
  }

  return { start, end };
}

function summaryForCompany(aggregate: UsageAggregation, companyId: string) {
  const companyUsage = aggregate.byCompany.find((entry) => entry.companyId === companyId);
  return {
    metrics: companyUsage?.metrics ?? {
      requestCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      unitsConsumed: 0,
    },
    providerCosts: companyUsage?.providerCosts ?? [],
  };
}

function sharedBreakdown(aggregate: UsageAggregation) {
  return {
    byProvider: aggregate.byProvider,
    byService: aggregate.byService,
    byStatus: aggregate.byStatus,
    overTime: aggregate.overTime,
  };
}

export function registerUsageRoutes(router: Router): void {
  router.get(
    "/:companyId/usage",
    loadCompanyContext("usage:view"),
    asyncRoute(async (request, response) => {
      const context = request.companyContext!;
      const query = usageQuerySchema.parse(request.query);
      const period = resolveUsagePeriod(query);

      if (context.company.type === "client") {
        const aggregate = await aggregateUsage([context.company._id], period.start, period.end);
        response.status(200).json({
          data: {
            scope: "company",
            period: { start: period.start.toISOString(), end: period.end.toISOString() },
            company: serializeCompany(context.company),
            summary: summaryForCompany(aggregate, context.company.id),
            ...sharedBreakdown(aggregate),
          },
        });
        return;
      }

      assertCompanyPermission(context, "agency:usage:clients:view");
      const grants = await AgencyClientAccessModel.find({
        agencyCompanyId: context.company._id,
        userId: request.authContext!.user._id,
      }).select("clientCompanyId");
      const grantedClientIds = [...new Set(grants.map((grant) => grant.clientCompanyId.toString()))];
      const clientCompanies =
        grantedClientIds.length > 0
          ? await CompanyModel.find({
              _id: { $in: grantedClientIds },
              agencyCompanyId: context.company._id,
              type: "client",
              setupState: "active",
            }).select("+setupState")
          : [];

      const canAggregateAgencyUsage = context.permissions.includes("agency:usage:aggregate");
      const companyIds = [
        ...(canAggregateAgencyUsage ? [context.company._id] : []),
        ...clientCompanies.map((company) => company._id),
      ];
      const aggregate = await aggregateUsage(companyIds, period.start, period.end);
      const byCompany = new Map(aggregate.byCompany.map((entry) => [entry.companyId, entry]));

      response.status(200).json({
        data: {
          scope: "agency_and_authorized_clients",
          period: { start: period.start.toISOString(), end: period.end.toISOString() },
          company: serializeCompany(context.company),
          summary: {
            metrics: aggregate.metrics,
            providerCosts: aggregate.providerCosts,
          },
          agencyUsage: canAggregateAgencyUsage
            ? summaryForCompany(aggregate, context.company.id)
            : null,
          authorizedClientUsage: clientCompanies.map((company) => ({
            company: serializeCompany(company),
            summary: {
              metrics: byCompany.get(company.id)?.metrics ?? {
                requestCount: 0,
                inputTokens: 0,
                outputTokens: 0,
                unitsConsumed: 0,
              },
              providerCosts: byCompany.get(company.id)?.providerCosts ?? [],
            },
          })),
          ...sharedBreakdown(aggregate),
        },
      });
    }),
  );
}
