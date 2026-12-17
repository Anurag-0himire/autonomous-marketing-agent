import type {
  UsageMetrics,
  UsageReport,
  UsageTimeSummary,
} from "../../lib/api";
import { DashboardPanel, EmptyState, MetricCard } from "./DashboardPrimitives";
import type { CompanyUsageState } from "./useCompanyUsage";

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

export function formatUsageCosts(
  costs: { currency: string; amount: string }[],
): string {
  if (costs.length === 0) return "No provider cost recorded";
  return costs
    .map(({ currency, amount }) =>
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
        maximumFractionDigits: 8,
      }).format(Number(amount)),
    )
    .join(" · ");
}

function MetricRows({
  rows,
}: {
  rows: Array<{ key: string; metrics: UsageMetrics; providerCosts: { currency: string; amount: string }[] }>;
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-slate-500">No usage records in this category.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="pb-3 pr-4 font-medium">Name</th>
            <th className="pb-3 pr-4 font-medium">Requests</th>
            <th className="pb-3 pr-4 font-medium">Tokens in / out</th>
            <th className="pb-3 pr-4 font-medium">Units</th>
            <th className="pb-3 font-medium">Provider cost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.key}>
              <td className="py-3 pr-4 font-medium text-slate-800">{row.key}</td>
              <td className="py-3 pr-4 text-slate-600">{formatNumber(row.metrics.requestCount)}</td>
              <td className="py-3 pr-4 text-slate-600">
                {formatNumber(row.metrics.inputTokens)} / {formatNumber(row.metrics.outputTokens)}
              </td>
              <td className="py-3 pr-4 text-slate-600">{formatNumber(row.metrics.unitsConsumed)}</td>
              <td className="py-3 text-slate-600">{formatUsageCosts(row.providerCosts)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function timeRows(rows: UsageTimeSummary[]) {
  return rows.map(({ date, ...row }) => ({ key: date, ...row }));
}

export function UsageReportDetails({
  state,
  report,
}: {
  state: CompanyUsageState;
  report?: UsageReport;
}) {
  if (state.status === "loading" || (!report && state.status === "idle")) {
    return (
      <p aria-live="polite" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        Loading usage for the current billing period…
      </p>
    );
  }

  if (state.status === "error") {
    return (
      <EmptyState
        title="Usage could not be loaded"
        description={state.message}
      />
    );
  }

  if (!report) {
    return (
      <EmptyState
        title="Usage is not available"
        description="No usage report is available for this workspace."
      />
    );
  }

  const { metrics } = report.summary;
  const hasUsage = metrics.requestCount > 0;
  const period =
    state.status === "loaded" ? state.period : report.period.start.slice(0, 7);
  const noUsageMessage = `No usage records were recorded for billing period ${period}.`;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Requests"
          value={hasUsage ? formatNumber(metrics.requestCount) : "—"}
          detail={hasUsage ? "Recorded operations in this period." : "No recorded usage."}
        />
        <MetricCard
          label="Input tokens"
          value={hasUsage ? formatNumber(metrics.inputTokens) : "—"}
          detail="Provider-reported input token usage."
        />
        <MetricCard
          label="Output tokens"
          value={hasUsage ? formatNumber(metrics.outputTokens) : "—"}
          detail="Provider-reported output token usage."
        />
        <MetricCard
          label="Units consumed"
          value={hasUsage ? formatNumber(metrics.unitsConsumed) : "—"}
          detail="Recorded provider units; unit types vary by service."
        />
      </div>

      <DashboardPanel
        title="Provider costs"
        description="Provider expenses only; this is not a client charge or invoice."
      >
        {report.summary.providerCosts.length > 0 ? (
          <ul className="flex flex-wrap gap-3">
            {report.summary.providerCosts.map((cost) => (
              <li
                className="rounded-lg bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800"
                key={cost.currency}
              >
                {formatUsageCosts([cost])}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">
            No provider cost was supplied or calculated from configured pricing.
          </p>
        )}
      </DashboardPanel>

      {!hasUsage ? (
        <EmptyState
          title="No usage records for this period"
          description={noUsageMessage}
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <DashboardPanel title="Usage by provider">
            <MetricRows rows={report.byProvider} />
          </DashboardPanel>
          <DashboardPanel title="Usage by service">
            <MetricRows rows={report.byService} />
          </DashboardPanel>
          <DashboardPanel className="xl:col-span-2" title="Usage over time (UTC)">
            <MetricRows rows={timeRows(report.overTime)} />
          </DashboardPanel>
        </div>
      )}
    </div>
  );
}
