import { Types, type PipelineStage } from "mongoose";
import { UsageEventModel } from "../models/usage-event.model";

export interface UsageMetrics {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  unitsConsumed: number;
}

export interface UsageCostByCurrency {
  currency: string;
  amount: string;
}

export interface UsageDimensionSummary {
  key: string;
  metrics: UsageMetrics;
  providerCosts: UsageCostByCurrency[];
}

export interface UsageTimeSummary {
  date: string;
  metrics: UsageMetrics;
  providerCosts: UsageCostByCurrency[];
}

export interface CompanyUsageSummary {
  companyId: string;
  metrics: UsageMetrics;
  providerCosts: UsageCostByCurrency[];
}

export interface UsageAggregation {
  metrics: UsageMetrics;
  providerCosts: UsageCostByCurrency[];
  byProvider: UsageDimensionSummary[];
  byService: UsageDimensionSummary[];
  byStatus: UsageDimensionSummary[];
  overTime: UsageTimeSummary[];
  byCompany: CompanyUsageSummary[];
}

interface MetricRow {
  _id: unknown;
  requestCount?: unknown;
  inputTokens?: unknown;
  outputTokens?: unknown;
  unitsConsumed?: unknown;
}

interface CostRow {
  _id: unknown;
  amount?: unknown;
}

interface UsageFacets {
  totals: MetricRow[];
  costsByCurrency: CostRow[];
  providers: MetricRow[];
  providerCosts: CostRow[];
  services: MetricRow[];
  serviceCosts: CostRow[];
  statuses: MetricRow[];
  daily: MetricRow[];
  dailyCosts: CostRow[];
  companies: MetricRow[];
  companyCosts: CostRow[];
}

const emptyMetrics: UsageMetrics = {
  requestCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  unitsConsumed: 0,
};

function metricsFromRow(row?: MetricRow): UsageMetrics {
  if (!row) return { ...emptyMetrics };
  return {
    requestCount: Number(row.requestCount ?? 0),
    inputTokens: Number(row.inputTokens ?? 0),
    outputTokens: Number(row.outputTokens ?? 0),
    unitsConsumed: Number(row.unitsConsumed ?? 0),
  };
}

function idField(row: MetricRow | CostRow, key: string): string {
  if (typeof row._id === "string") return row._id;
  if (row._id && typeof row._id === "object" && key in row._id) {
    const value = (row._id as Record<string, unknown>)[key];
    return value instanceof Types.ObjectId ? value.toString() : String(value);
  }
  return String(row._id);
}

function currencyField(row: CostRow): string {
  if (row._id && typeof row._id === "object" && "currency" in row._id) {
    return String((row._id as Record<string, unknown>).currency);
  }
  return String(row._id);
}

function amountField(row: CostRow): string {
  return String(row.amount ?? "0");
}

function costsByCurrency(rows: CostRow[]): UsageCostByCurrency[] {
  return rows
    .map((row) => ({ currency: currencyField(row), amount: amountField(row) }))
    .sort((left, right) => left.currency.localeCompare(right.currency));
}

function dimensions(
  metricRows: MetricRow[],
  costRows: CostRow[],
  key: string,
): UsageDimensionSummary[] {
  return metricRows
    .map((row) => {
      const dimensionKey = idField(row, key);
      return {
        key: dimensionKey,
        metrics: metricsFromRow(row),
        providerCosts: costsByCurrency(
          costRows.filter((cost) => idField(cost, key) === dimensionKey),
        ),
      };
    })
    .sort((left, right) => left.key.localeCompare(right.key));
}

export async function aggregateUsage(
  companyIds: Types.ObjectId[],
  start: Date,
  end: Date,
): Promise<UsageAggregation> {
  if (companyIds.length === 0) {
    return {
      metrics: { ...emptyMetrics },
      providerCosts: [],
      byProvider: [],
      byService: [],
      byStatus: [],
      overTime: [],
      byCompany: [],
    };
  }

  const metricGroup = (id: unknown): PipelineStage.Group => ({
    $group: {
      _id: id,
      requestCount: { $sum: "$requestCount" },
      inputTokens: { $sum: "$inputTokens" },
      outputTokens: { $sum: "$outputTokens" },
      unitsConsumed: { $sum: "$unitsConsumed" },
    },
  });
  const costMatch: PipelineStage.Match = {
    $match: { providerCost: { $exists: true, $ne: null } },
  };
  const costGroup = (id: unknown): PipelineStage.Group => ({
    $group: { _id: id, amount: { $sum: "$providerCost" } },
  });
  const dayId = {
    $dateToString: {
      format: "%Y-%m-%d",
      date: "$createdAt",
      timezone: "UTC",
    },
  };
  const companyCurrencyId = { companyId: "$companyId", currency: "$currency" };

  const pipeline: PipelineStage[] = [
    { $match: { companyId: { $in: companyIds }, createdAt: { $gte: start, $lt: end } } },
    {
      $facet: {
        totals: [metricGroup(null)],
        costsByCurrency: [costMatch, costGroup("$currency")],
        providers: [metricGroup("$provider")],
        providerCosts: [costMatch, costGroup({ provider: "$provider", currency: "$currency" })],
        services: [metricGroup("$service")],
        serviceCosts: [costMatch, costGroup({ service: "$service", currency: "$currency" })],
        statuses: [metricGroup("$status")],
        daily: [metricGroup(dayId)],
        dailyCosts: [costMatch, costGroup({ date: dayId, currency: "$currency" })],
        companies: [metricGroup("$companyId")],
        companyCosts: [costMatch, costGroup(companyCurrencyId)],
      },
    },
  ];

  const [facets] = await UsageEventModel.aggregate<UsageFacets>(pipeline).exec();
  if (!facets) {
    return {
      metrics: { ...emptyMetrics },
      providerCosts: [],
      byProvider: [],
      byService: [],
      byStatus: [],
      overTime: [],
      byCompany: [],
    };
  }

  const byTime = facets.daily
    .map((row) => {
      const date = idField(row, "date");
      return {
        date,
        metrics: metricsFromRow(row),
        providerCosts: costsByCurrency(
          facets.dailyCosts.filter((cost) => idField(cost, "date") === date),
        ),
      };
    })
    .sort((left, right) => left.date.localeCompare(right.date));

  const companyMetrics = facets.companies.map((row) => {
    const companyId = idField(row, "companyId");
    const companyCosts = facets.companyCosts.filter(
      (cost) => idField(cost, "companyId") === companyId,
    );
    return {
      companyId,
      metrics: metricsFromRow(row),
      providerCosts: costsByCurrency(companyCosts),
    };
  });

  return {
    metrics: metricsFromRow(facets.totals[0]),
    providerCosts: costsByCurrency(facets.costsByCurrency),
    byProvider: dimensions(facets.providers, facets.providerCosts, "provider"),
    byService: dimensions(facets.services, facets.serviceCosts, "service"),
    byStatus: dimensions(facets.statuses, [], "status"),
    overTime: byTime,
    byCompany: companyMetrics,
  };
}
