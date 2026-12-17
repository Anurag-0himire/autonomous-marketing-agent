import { useEffect, useState } from "react";
import {
  ApiError,
  currentBillingPeriod,
  getCompanyUsage,
  type CompanyContext,
  type UsageReport,
} from "../../lib/api";

export type CompanyUsageState =
  | { status: "idle" }
  | { status: "loading"; companyId: string; period: string }
  | { status: "loaded"; companyId: string; period: string; report: UsageReport }
  | { status: "error"; companyId: string; period: string; message: string };

export function useCompanyUsage(
  context: CompanyContext,
  activeSection: string,
): CompanyUsageState {
  const period = currentBillingPeriod();
  const shouldLoad =
    activeSection === "dashboard" ||
    (context.company.type === "agency" && activeSection === "api-usage") ||
    (context.company.type === "client" && activeSection === "usage-plan");
  const [state, setState] = useState<CompanyUsageState>({ status: "idle" });

  useEffect(() => {
    if (!shouldLoad) {
      setState({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    const companyId = context.company.id;
    setState({ status: "loading", companyId, period });
    void getCompanyUsage(context.company.id, period, controller.signal)
      .then((report) => setState({ status: "loaded", companyId, period, report }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          companyId,
          period,
          message:
            error instanceof ApiError
              ? error.message
              : error instanceof Error
                ? error.message
                : "Could not load usage for this billing period.",
        });
      });

    return () => controller.abort();
  }, [context.company.id, period, shouldLoad]);

  if (!shouldLoad) return { status: "idle" };
  if (
    state.status !== "idle" &&
    state.companyId === context.company.id &&
    state.period === period
  ) {
    return state;
  }
  return { status: "loading", companyId: context.company.id, period };
}
