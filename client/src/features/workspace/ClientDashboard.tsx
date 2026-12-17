import { Link } from "react-router-dom";
import type { CompanyContext } from "../../lib/api";
import { DashboardPanel, EmptyState, MetricCard, PageHeading } from "./DashboardPrimitives";
import { UsageReportDetails, formatUsageCosts } from "./UsageReportDetails";
import { useCompanyUsage } from "./useCompanyUsage";
import { BrandProfilePage } from "./BrandProfilePage";
import { AiContentStudioPage } from "./AiContentStudioPage";
import { CampaignPlannerPage } from "./CampaignPlannerPage";

interface ClientDashboardProps {
  context: CompanyContext;
  activeSection: string;
  userName: string;
}

const sectionTitles: Record<string, string> = {
  campaigns: "Campaign Planner",
  "ai-content-studio": "AI Content Studio",
  approvals: "Approval Centre",
  "content-calendar": "Content Calendar",
  leads: "Leads",
  "whatsapp-chatbot": "WhatsApp AI Chatbot",
  analytics: "Analytics",
  "brand-settings": "Brand Settings",
  "usage-plan": "Usage & Plan",
};

const quickActions = [
  { section: "ai-content-studio", label: "Create content" },
  { section: "approvals", label: "Review approvals" },
  { section: "content-calendar", label: "View content calendar" },
];

export function ClientDashboard({
  context,
  activeSection,
  userName,
}: ClientDashboardProps) {
  const usageState = useCompanyUsage(context, activeSection);
  const usageReport = usageState.status === "loaded" ? usageState.report : undefined;

  if (activeSection !== "dashboard") {
    const title = sectionTitles[activeSection] ?? "Workspace";
    if (activeSection === "usage-plan") {
      return (
        <>
          <PageHeading
            eyebrow="Usage & plan"
            title={title}
            description={`Your company's recorded usage for ${usageState.status === "loaded" ? usageState.period : "the current billing period"}. Provider expenses are not client charges.`}
          />
          <UsageReportDetails state={usageState} report={usageReport} />
        </>
      );
    }
    if (activeSection === "brand-settings") {
      return <BrandProfilePage context={context} />;
    }
    if (activeSection === "ai-content-studio") {
      return <AiContentStudioPage context={context} />;
    }
    if (activeSection === "campaigns") {
      return <CampaignPlannerPage context={context} />;
    }
    return (
      <>
        <PageHeading
          eyebrow="Client workspace"
          title={title}
          description={`${title} for ${context.company.name}.`}
        />
        <EmptyState
          title={`${title} data is not connected yet`}
          description="This section will show your company's data when its API and data model are available. No sample business metrics are shown."
        />
      </>
    );
  }

  const dashboardPath = `/dashboard/${context.company.id}`;

  return (
    <>
      <PageHeading
        eyebrow="Client overview"
        title={`Welcome${userName ? `, ${userName}` : ""}`}
        description={`Here is the current workspace overview for ${context.company.name}.`}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <MetricCard
          label="Content generated"
          value="—"
          detail="Content generation data is not available yet."
        />
        <MetricCard
          label="Pending approvals"
          value="—"
          detail="Approval data is not available yet."
        />
        <MetricCard
          label="Scheduled posts"
          value="—"
          detail="Publishing schedule data is not available yet."
        />
        <MetricCard
          label="Leads generated"
          value="—"
          detail="Lead data is not available yet."
        />
        <MetricCard
          label="Chatbot interactions"
          value="—"
          detail="Chatbot data is not available yet."
        />
        <MetricCard
          label="API usage this period"
          value={
            usageState.status === "loaded" &&
            usageState.report.summary.metrics.requestCount > 0
              ? `${usageState.report.summary.metrics.requestCount} requests`
              : "—"
          }
          detail={
            usageState.status === "loading"
              ? "Loading current billing period…"
              : usageState.status === "error"
                ? "Usage is temporarily unavailable."
                : usageReport && usageReport.summary.metrics.requestCount > 0
                  ? formatUsageCosts(usageReport.summary.providerCosts)
                  : `No usage records for ${usageState.status === "loaded" ? usageState.period : "this period"}.`
          }
        />
      </div>

      <div className="mt-6">
        <UsageReportDetails state={usageState} report={usageReport} />
      </div>

      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <DashboardPanel title="Recent content approvals">
          <EmptyState
            title="No approval data available"
            description="Recent content and approval previews will appear when the content and approvals APIs are available."
          />
        </DashboardPanel>
        <DashboardPanel title="Upcoming posts">
          <EmptyState
            title="No scheduled posts available"
            description="Your upcoming posts will appear here when calendar data is connected."
          />
        </DashboardPanel>
        <DashboardPanel
          className="xl:col-span-2"
          title="Performance analytics"
          description="Performance charts will use verified analytics data from this company only."
        >
          <EmptyState
            title="No performance data available"
            description="Analytics have not been connected for this workspace yet."
          />
        </DashboardPanel>
        <DashboardPanel
          className="xl:col-span-2"
          title="Quick actions"
          description="Shortcuts to your workspace tools."
        >
          <div className="grid gap-3 sm:grid-cols-3">
            {quickActions.map((action) => (
              <Link
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                key={action.section}
                to={`${dashboardPath}/${action.section}`}
              >
                {action.label}
                <span aria-hidden="true" className="ml-2">→</span>
              </Link>
            ))}
          </div>
        </DashboardPanel>
      </div>
    </>
  );
}
