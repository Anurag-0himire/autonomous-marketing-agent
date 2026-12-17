import { useState, type FormEvent } from "react";
import {
  ApiError,
  updateAgencyIdentity,
  type CompanyContext,
  type CompanySummary,
} from "../../lib/api";
import { DashboardPanel, EmptyState, MetricCard, PageHeading } from "./DashboardPrimitives";
import { UsageReportDetails, formatUsageCosts } from "./UsageReportDetails";
import { useCompanyUsage } from "./useCompanyUsage";
import { ClientManagementPage } from "./ClientManagementPage";
import { BrandProfilePage } from "./BrandProfilePage";
import { CampaignPlannerPage } from "./CampaignPlannerPage";

interface AgencyDashboardProps {
  context: CompanyContext;
  activeSection: string;
  authorizedClients: CompanySummary[];
  onSelectCompany: (companyId: string) => void;
  onCompaniesChanged: () => Promise<void>;
  onNavigateToClients: () => void;
}

const sectionTitles: Record<string, string> = {
  clients: "Clients",
  campaigns: "Campaigns",
  content: "Content",
  approvals: "Approvals",
  "content-calendar": "Content Calendar",
  "api-usage": "API Usage & Costs",
  billing: "Billing",
  "ai-activity": "AI Agent Activity",
  analytics: "Analytics",
  "brand-settings": "Brand Settings",
  settings: "Settings",
};

function AuthorizedClients({
  clients,
  onSelectCompany,
}: {
  clients: CompanySummary[];
  onSelectCompany: (companyId: string) => void;
}) {
  if (clients.length === 0) {
    return (
      <EmptyState
        title="No authorized client workspaces"
        description="Client companies available to your account will appear here. Agency access is limited to clients explicitly authorized for you."
      />
    );
  }

  return (
    <ul className="divide-y divide-slate-100">
      {clients.map((client) => (
        <li className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0" key={client.id}>
          <div>
            <p className="font-medium text-slate-800">{client.name}</p>
            <p className="mt-1 text-sm text-slate-500">{client.slug}</p>
          </div>
          <button
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            onClick={() => onSelectCompany(client.id)}
            type="button"
          >
            Open workspace
          </button>
        </li>
      ))}
    </ul>
  );
}

function ClientUsageBreakdown({
  state,
}: {
  state: ReturnType<typeof useCompanyUsage>;
}) {
  if (state.status === "loading" || state.status === "idle") {
    return <p className="text-sm text-slate-500">Loading authorized client usage…</p>;
  }
  if (state.status === "error") {
    return <p className="text-sm text-rose-700">{state.message}</p>;
  }
  if (state.report.scope !== "agency_and_authorized_clients") {
    return (
      <EmptyState
        title="Client usage is unavailable"
        description="The API did not return an agency-scoped usage report."
      />
    );
  }

  const clients = state.report.authorizedClientUsage;
  if (clients.length === 0) {
    return (
      <EmptyState
        title="No authorized client usage"
        description="Usage is shown only for client companies explicitly authorized for your account."
      />
    );
  }

  if (clients.every((client) => client.summary.metrics.requestCount === 0)) {
    return (
      <EmptyState
        title="No client usage recorded this period"
        description={`No usage records were recorded for your authorized client workspaces in ${state.period}.`}
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="pb-3 pr-4 font-medium">Client</th>
            <th className="pb-3 pr-4 font-medium">Requests</th>
            <th className="pb-3 pr-4 font-medium">Units</th>
            <th className="pb-3 font-medium">Provider costs</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {clients.map(({ company, summary }) => (
            <tr key={company.id}>
              <td className="py-3 pr-4 font-medium text-slate-800">{company.name}</td>
              <td className="py-3 pr-4 text-slate-600">
                {summary.metrics.requestCount || "—"}
              </td>
              <td className="py-3 pr-4 text-slate-600">
                {summary.metrics.requestCount ? summary.metrics.unitsConsumed : "—"}
              </td>
              <td className="py-3 text-slate-600">
                {formatUsageCosts(summary.providerCosts)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgencySettings({
  context,
  onUpdated,
}: {
  context: CompanyContext;
  onUpdated: () => Promise<void>;
}) {
  const [name, setName] = useState(context.company.name);
  const [slug, setSlug] = useState(context.company.slug);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const canRename = context.permissions.includes("agency:owner-only");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFeedback("");
    setError("");
    try {
      await updateAgencyIdentity(context.company.id, { name, slug });
      setFeedback("Agency identity updated. Existing memberships and company relationships are unchanged.");
      await onUpdated();
    } catch (reason) {
      setError(
        reason instanceof ApiError
          ? reason.message
          : "Could not update the agency. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <DashboardPanel
      title="Agency identity"
      description="Update the name and URL slug for this existing agency company."
    >
      {canRename ? (
        <form className="max-w-xl space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <label className="block text-sm font-medium text-slate-700">
            Agency name
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              maxLength={160}
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Agency slug
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              maxLength={180}
              onChange={(event) => setSlug(event.target.value)}
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              required
              value={slug}
            />
            <span className="mt-1 block text-xs font-normal text-slate-500">Use lowercase letters, numbers and single hyphens.</span>
          </label>
          {feedback && <p aria-live="polite" className="text-sm text-emerald-700">{feedback}</p>}
          {error && <p aria-live="polite" className="text-sm text-rose-700">{error}</p>}
          <button
            className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
            disabled={saving}
            type="submit"
          >
            {saving ? "Saving…" : "Save agency identity"}
          </button>
        </form>
      ) : (
        <EmptyState
          title="Owner permission required"
          description="Only an agency owner can rename this agency. Your role can manage other workspace settings."
        />
      )}
    </DashboardPanel>
  );
}

export function AgencyDashboard({
  context,
  activeSection,
  authorizedClients,
  onSelectCompany,
  onCompaniesChanged,
  onNavigateToClients,
}: AgencyDashboardProps) {
  const usageState = useCompanyUsage(context, activeSection);
  const usageReport = usageState.status === "loaded" ? usageState.report : undefined;

  if (activeSection !== "dashboard") {
    const title = sectionTitles[activeSection] ?? "Workspace";
    if (activeSection === "clients") {
      return (
        <ClientManagementPage
          authorizedClients={authorizedClients}
          context={context}
          onCompaniesChanged={onCompaniesChanged}
          onSelectCompany={onSelectCompany}
        />
      );
    }
    if (activeSection === "settings") {
      return (
        <>
          <PageHeading
            eyebrow="Agency workspace"
            title={title}
            description={`Manage settings for ${context.company.name}.`}
          />
          <AgencySettings context={context} onUpdated={onCompaniesChanged} />
        </>
      );
    }
    if (activeSection === "brand-settings") {
      return <BrandProfilePage context={context} />;
    }
    if (activeSection === "campaigns") {
      return <CampaignPlannerPage context={context} />;
    }
    if (activeSection === "api-usage") {
      return (
        <>
          <PageHeading
            eyebrow="Agency usage"
            title={title}
            description={`Recorded provider usage for the authorized scope during ${usageState.status === "loaded" ? usageState.period : "the current billing period"}.`}
          />
          <UsageReportDetails state={usageState} report={usageReport} />
          <DashboardPanel
            className="mt-5"
            title="Authorized client usage"
            description="Client data is limited to companies explicitly authorized for your account."
          >
            <ClientUsageBreakdown state={usageState} />
          </DashboardPanel>
        </>
      );
    }
    return (
      <>
        <PageHeading
          eyebrow="Agency workspace"
          title={title}
          description={`Manage ${title.toLowerCase()} for ${context.company.name}.`}
        />
        <EmptyState
          title={`${title} data is not connected yet`}
          description="This section will show verified workspace data when its API and data model are available. No sample business metrics are shown."
        />
      </>
    );
  }

  return (
    <>
      <PageHeading
        eyebrow="Agency overview"
        title={`Welcome back, ${context.company.name}`}
        description="A clear view of the client workspaces and operational data available to your account."
      />

      {context.permissions.includes("agency:clients:create") && (
        <div className="mb-5">
          <button
            className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
            onClick={onNavigateToClients}
            type="button"
          >
            Create client
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard
          label="Authorized clients"
          value={String(authorizedClients.length)}
          detail="Client workspaces you are authorized to access."
        />
        <MetricCard
          label="Active campaigns"
          value="—"
          detail="Campaign data is not available yet."
        />
        <MetricCard
          label="Content generated"
          value="—"
          detail="Content data is not available yet."
        />
        <MetricCard
          label="Pending approvals"
          value="—"
          detail="Approval data is not available yet."
        />
        <MetricCard
          label="API usage & costs"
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

      <div className="mt-6 grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        <DashboardPanel
          title="Recent agency activity"
          description="Verified activity events will appear here."
        >
          <EmptyState
            title="No activity feed available"
            description="The audit log exists, but an activity feed endpoint has not been added yet."
          />
        </DashboardPanel>

        <DashboardPanel
          title="Client overview"
          description="Only client workspaces authorized for your account are shown."
        >
          <AuthorizedClients
            clients={authorizedClients}
            onSelectCompany={onSelectCompany}
          />
        </DashboardPanel>
        <DashboardPanel
          className="xl:col-span-2"
          title="Client usage breakdown"
          description="Usage is limited to client workspaces explicitly authorized for your account."
        >
          <ClientUsageBreakdown state={usageState} />
        </DashboardPanel>
      </div>
    </>
  );
}
