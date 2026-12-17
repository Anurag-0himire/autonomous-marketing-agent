import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CompanyContext, CompanyPermission, CompanySummary } from "../../lib/api";

interface NavigationItem {
  id: string;
  label: string;
  permission: CompanyPermission;
}

interface WorkspaceLayoutProps {
  context: CompanyContext;
  companies: CompanySummary[];
  activeSection: string;
  userName: string;
  loggingOut: boolean;
  logoutError: string;
  onSelectCompany: (companyId: string) => void;
  onLogout: () => void;
  children: ReactNode;
}

const agencyNavigation: NavigationItem[] = [
  { id: "dashboard", label: "Dashboard", permission: "company:view" },
  { id: "clients", label: "Clients", permission: "agency:clients:view" },
  { id: "campaigns", label: "Campaigns", permission: "resources:read" },
  { id: "content", label: "Content", permission: "resources:read" },
  { id: "approvals", label: "Approvals", permission: "resources:read" },
  { id: "content-calendar", label: "Content Calendar", permission: "resources:read" },
  { id: "api-usage", label: "API Usage & Costs", permission: "agency:usage:clients:view" },
  { id: "billing", label: "Billing", permission: "company:manage" },
  { id: "ai-activity", label: "AI Agent Activity", permission: "audit:view" },
  { id: "analytics", label: "Analytics", permission: "resources:read" },
  { id: "brand-settings", label: "Brand Settings", permission: "company:view" },
  { id: "settings", label: "Settings", permission: "company:manage" },
];

const clientNavigation: NavigationItem[] = [
  { id: "dashboard", label: "Dashboard", permission: "company:view" },
  { id: "campaigns", label: "Campaign Planner", permission: "resources:read" },
  { id: "ai-content-studio", label: "AI Content Studio", permission: "resources:read" },
  { id: "approvals", label: "Approval Centre", permission: "resources:read" },
  { id: "content-calendar", label: "Content Calendar", permission: "resources:read" },
  { id: "leads", label: "Leads", permission: "resources:read" },
  { id: "whatsapp-chatbot", label: "WhatsApp AI Chatbot", permission: "resources:read" },
  { id: "analytics", label: "Analytics", permission: "resources:read" },
  { id: "brand-settings", label: "Brand Settings", permission: "company:view" },
  { id: "usage-plan", label: "Usage & Plan", permission: "usage:view" },
];

export function getWorkspaceNavigation(context: CompanyContext): NavigationItem[] {
  const navigation =
    context.company.type === "agency" ? agencyNavigation : clientNavigation;
  return navigation.filter((item) => context.permissions.includes(item.permission));
}

export function WorkspaceLayout({
  context,
  companies,
  activeSection,
  userName,
  loggingOut,
  logoutError,
  onSelectCompany,
  onLogout,
  children,
}: WorkspaceLayoutProps) {
  const visibleNavigation = getWorkspaceNavigation(context);
  const dashboardPath = `/dashboard/${context.company.id}`;

  function pathFor(sectionId: string): string {
    return sectionId === "dashboard" ? dashboardPath : `${dashboardPath}/${sectionId}`;
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 lg:flex">
      <aside className="bg-slate-950 text-slate-100 lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        <div className="flex items-center gap-3 px-5 py-5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-500 text-sm font-bold text-white">
            {context.company.name.trim().slice(0, 2).toUpperCase()}
          </span>
          <div>
            <p className="max-w-40 truncate font-semibold tracking-tight">{context.company.name}</p>
            <p className="text-xs capitalize text-slate-400">{context.company.type} workspace</p>
          </div>
        </div>

        <div className="px-4 pb-4">
          <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-slate-400" htmlFor="workspace-select">
            Workspace
          </label>
          <select
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/30"
            id="workspace-select"
            onChange={(event) => onSelectCompany(event.target.value)}
            value={context.company.id}
          >
            {companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name} · {company.type}
              </option>
            ))}
          </select>
        </div>

        <nav aria-label="Workspace navigation" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:flex-1 lg:overflow-y-auto">
          {visibleNavigation.map((item) => {
            const active = activeSection === item.id;
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors lg:mb-1 ${
                  active
                    ? "bg-indigo-500/15 font-medium text-indigo-200"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
                key={item.id}
                to={pathFor(item.id)}
              >
                <span
                  aria-hidden="true"
                  className={`grid h-7 w-7 place-items-center rounded-md text-[10px] font-semibold ${
                    active ? "bg-indigo-500 text-white" : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {item.label.slice(0, 1)}
                </span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="hidden border-t border-slate-800 p-4 lg:block">
          <p className="truncate text-sm font-medium">{userName}</p>
          <p className="mt-1 text-xs capitalize text-slate-400">
            {context.membership.role.replaceAll("_", " ")}
          </p>
          <button
            className="mt-4 w-full rounded-lg border border-slate-700 px-3 py-2 text-left text-sm text-slate-300 hover:bg-slate-900 hover:text-white disabled:opacity-60"
            disabled={loggingOut}
            onClick={onLogout}
            type="button"
          >
            {loggingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1 lg:ml-64">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-8">
          <div className="min-w-0">
            <p className="truncate text-sm text-slate-500">{context.company.name}</p>
            <p className="mt-0.5 truncate text-xs capitalize text-slate-400">
              {context.membership.role.replaceAll("_", " ")}
              {context.membership.accessType === "agency_client_grant" &&
                " · agency client access"}
            </p>
          </div>
          <button
            className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 lg:hidden"
            disabled={loggingOut}
            onClick={onLogout}
            type="button"
          >
            {loggingOut ? "Signing out…" : "Sign out"}
          </button>
          <span className="hidden max-w-48 truncate text-sm font-medium text-slate-600 sm:block">
            {userName}
          </span>
        </header>

        <main className="mx-auto max-w-7xl px-5 py-7 sm:px-8 sm:py-9">
          {logoutError && (
            <p aria-live="polite" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {logoutError}
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
