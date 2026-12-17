import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import {
  ApiError,
  apiRequest,
  getCompanies,
  getCompanyContext,
  type CompanyContext,
  type CompanySummary,
  type MembershipRole,
} from "../../lib/api";
import { AgencyDashboard } from "../workspace/AgencyDashboard";
import { ClientDashboard } from "../workspace/ClientDashboard";
import { EmptyState, PageHeading } from "../workspace/DashboardPrimitives";
import {
  getWorkspaceNavigation,
  WorkspaceLayout,
} from "../workspace/WorkspaceLayout";

type CompanyListState =
  | { status: "loading" }
  | { status: "loaded"; companies: CompanySummary[] }
  | { status: "error"; message: string };

type ContextState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; context: CompanyContext }
  | { status: "error"; message: string; denied: boolean };

const agencyRoles: MembershipRole[] = ["agency_owner", "agency_admin"];

function isRoleCompatibleWithWorkspace(context: CompanyContext): boolean {
  if (context.company.type === "agency") {
    return (
      context.membership.accessType === "direct_membership" &&
      agencyRoles.includes(context.membership.role)
    );
  }

  if (context.membership.accessType === "agency_client_grant") {
    return agencyRoles.includes(context.membership.role);
  }

  return !agencyRoles.includes(context.membership.role);
}

function isAuthorizedContext(
  context: CompanyContext,
  requestedCompanyId: string,
  companies: CompanySummary[],
): boolean {
  if (
    context.company.id !== requestedCompanyId ||
    !context.permissions.includes("company:view") ||
    !isRoleCompatibleWithWorkspace(context)
  ) {
    return false;
  }

  if (context.membership.accessType === "agency_client_grant") {
    return (
      context.company.type === "client" &&
      companies.some(
        (company) =>
          company.id === context.company.agencyCompanyId && company.type === "agency",
      )
    );
  }

  return true;
}

function LoadingWorkspace({ message }: { message: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-100 px-5">
      <p aria-live="polite" className="text-sm font-medium text-slate-600">
        {message}
      </p>
    </main>
  );
}

export function DashboardPage() {
  const { user, loading: authLoading, logout } = useAuth();
  const navigate = useNavigate();
  const { companyId, section } = useParams();
  const [companyList, setCompanyList] = useState<CompanyListState>({ status: "loading" });
  const [contextState, setContextState] = useState<ContextState>({ status: "idle" });
  const [contextRetry, setContextRetry] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [bootstrapLoading, setBootstrapLoading] = useState(false);
  const [bootstrapFeedback, setBootstrapFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const loadCompanies = useCallback(async (signal?: AbortSignal) => {
    setCompanyList({ status: "loading" });
    try {
      const companies = await getCompanies(signal);
      if (!signal?.aborted) setCompanyList({ status: "loaded", companies });
    } catch (error) {
      if (signal?.aborted) return;
      setCompanyList({
        status: "error",
        message:
          error instanceof ApiError
            ? error.message
            : "Could not load your authorized workspaces. Please try again.",
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCompanies(controller.signal);
    return () => controller.abort();
  }, [loadCompanies]);

  useEffect(() => {
    if (companyList.status !== "loaded") return;

    if (!companyId) {
      setContextState({ status: "idle" });
      if (companyList.companies.length > 0) {
        navigate(`/dashboard/${companyList.companies[0].id}`, { replace: true });
      }
      return;
    }

    const selectedCompany = companyList.companies.find(
      (company) => company.id === companyId,
    );
    if (!selectedCompany) {
      setContextState({
        status: "error",
        message: "This workspace is not available to your account.",
        denied: true,
      });
      return;
    }

    const controller = new AbortController();
    setContextState({ status: "loading" });
    void getCompanyContext(companyId, controller.signal)
      .then((context) => {
        if (!isAuthorizedContext(context, companyId, companyList.companies)) {
          setContextState({
            status: "error",
            message: "This workspace is not available to your account.",
            denied: true,
          });
          return;
        }
        setContextState({ status: "loaded", context });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const denied =
          error instanceof ApiError && (error.status === 403 || error.status === 404);
        setContextState({
          status: "error",
          message: denied
            ? "This workspace is not available to your account."
            : error instanceof ApiError
              ? error.message
              : "Could not load this workspace. Please try again.",
          denied,
        });
      });

    return () => controller.abort();
  }, [companyId, companyList, contextRetry, navigate]);

  async function handleAgencyInitialization() {
    if (authLoading || !user) return;

    setBootstrapLoading(true);
    setBootstrapFeedback(null);
    try {
      await apiRequest<{ company: CompanySummary; ownerRole: string }>(
        "bootstrap/agency",
        { method: "POST", body: JSON.stringify({}) },
      );
      setBootstrapFeedback({
        kind: "success",
        message: "Agency initialized. Loading your authorized workspace…",
      });
      await loadCompanies();
    } catch (error) {
      setBootstrapFeedback({
        kind: "error",
        message:
          error instanceof ApiError && error.status === 409
            ? `Agency already initialized: ${error.message}`
            : error instanceof ApiError
              ? error.message
              : "Could not initialize the agency. Please try again.",
      });
    } finally {
      setBootstrapLoading(false);
    }
  }

  async function handleLogout() {
    setLogoutError("");
    setLoggingOut(true);
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch {
      setLogoutError("Could not sign out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  if (authLoading) return <LoadingWorkspace message="Checking your session…" />;

  if (companyList.status === "loading") {
    return <LoadingWorkspace message="Loading your authorized workspaces…" />;
  }

  if (companyList.status === "error") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 px-5">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <PageHeading
            eyebrow="Workspace"
            title="Workspaces could not be loaded"
            description={companyList.message}
          />
          <div className="flex flex-wrap gap-3">
            <button
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              onClick={() => void loadCompanies()}
              type="button"
            >
              Retry
            </button>
            <button
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              type="button"
            >
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
          {logoutError && <p aria-live="polite" className="mt-4 text-sm text-rose-700">{logoutError}</p>}
        </div>
      </main>
    );
  }

  const companies = companyList.companies;

  if (companies.length === 0) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 px-5 py-10">
        <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
          <PageHeading
            eyebrow="Marketing Workspace"
            title="No company memberships yet"
            description="Only workspaces authorized for your account will appear here. Ask an agency administrator for access, or initialize the agency with its configured owner account."
          />
          {bootstrapFeedback && (
            <p
              aria-live="polite"
              className={`mb-5 rounded-lg border p-3 text-sm ${
                bootstrapFeedback.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {bootstrapFeedback.message}
            </p>
          )}
          <EmptyState
            title="No authorized workspaces"
            description="When your account has an active company membership or an explicit agency-client access grant, you will be able to select that workspace here."
            action={
              !authLoading && user ? (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={bootstrapLoading}
                  onClick={() => void handleAgencyInitialization()}
                  type="button"
                >
                  {bootstrapLoading ? "Initializing agency…" : "Initialize agency"}
                </button>
              ) : null
            }
          />
          <div className="mt-5 flex justify-end">
            <button
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              type="button"
            >
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
          {logoutError && <p aria-live="polite" className="mt-3 text-right text-sm text-rose-700">{logoutError}</p>}
        </div>
      </main>
    );
  }

  if (!companyId) {
    return <LoadingWorkspace message="Opening your default workspace…" />;
  }

  const selectedCompany = companies.find((company) => company.id === companyId);
  if (!selectedCompany) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 px-5">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <PageHeading
            eyebrow="Workspace access"
            title="Workspace unavailable"
            description="This workspace is not present in the list of companies authorized for your account."
          />
          <div className="flex flex-wrap gap-3">
            {companies.map((company) => (
              <button
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                key={company.id}
                onClick={() => navigate(`/dashboard/${company.id}`, { replace: true })}
                type="button"
              >
                Open {company.name}
              </button>
            ))}
            <button
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              type="button"
            >
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (
    contextState.status === "idle" ||
    contextState.status === "loading" ||
    (contextState.status === "loaded" && contextState.context.company.id !== companyId)
  ) {
    return <LoadingWorkspace message="Verifying workspace access…" />;
  }

  if (contextState.status === "error") {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 px-5">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <PageHeading
            eyebrow="Workspace access"
            title={contextState.denied ? "Workspace unavailable" : "Workspace could not be loaded"}
            description={contextState.message}
          />
          <div className="flex flex-wrap gap-3">
            {!contextState.denied && (
              <button
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                onClick={() => setContextRetry((retry) => retry + 1)}
                type="button"
              >
                Retry
              </button>
            )}
            {companies.map((company) => (
              <button
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                key={company.id}
                onClick={() => navigate(`/dashboard/${company.id}`, { replace: true })}
                type="button"
              >
                Open {company.name}
              </button>
            ))}
            <button
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              type="button"
            >
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  const context = contextState.context;
  const activeSection = section || "dashboard";
  const permittedSections = getWorkspaceNavigation(context).map((item) => item.id);
  const sectionAllowed = permittedSections.includes(activeSection);
  const userName = user?.displayName || user?.email || "Your account";
  const authorizedClients =
    context.company.type === "agency"
      ? companies.filter(
          (company) =>
            company.type === "client" &&
            company.agencyCompanyId === context.company.id,
        )
      : [];

  return (
    <WorkspaceLayout
      activeSection={activeSection}
      companies={companies}
      context={context}
      loggingOut={loggingOut}
      logoutError={logoutError}
      onLogout={() => void handleLogout()}
      onSelectCompany={(id) => navigate(`/dashboard/${id}`)}
      userName={userName}
    >
      {!sectionAllowed ? (
        <EmptyState
          title="This section is not available to your role"
          description="The permissions returned for this workspace do not allow access to this section."
          action={
            <Link
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              to={`/dashboard/${context.company.id}`}
            >
              Return to dashboard
            </Link>
          }
        />
      ) : context.company.type === "agency" ? (
        <AgencyDashboard
          activeSection={activeSection}
          authorizedClients={authorizedClients}
          context={context}
          onCompaniesChanged={() => loadCompanies()}
          onNavigateToClients={() => navigate(`/dashboard/${context.company.id}/clients`)}
          onSelectCompany={(id) => navigate(`/dashboard/${id}`)}
        />
      ) : (
        <ClientDashboard
          activeSection={activeSection}
          context={context}
          userName={userName}
        />
      )}
    </WorkspaceLayout>
  );
}
