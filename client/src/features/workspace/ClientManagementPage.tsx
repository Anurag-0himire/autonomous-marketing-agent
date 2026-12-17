import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import {
  ApiError,
  createAgencyClient,
  getAgencyClient,
  listAgencyClients,
  updateAgencyClient,
  type ClientCompanyInput,
  type ClientCompanyProfile,
  type CompanyContext,
  type CompanySummary,
} from "../../lib/api";
import { DashboardPanel, EmptyState, PageHeading } from "./DashboardPrimitives";

interface ClientManagementPageProps {
  context: CompanyContext;
  authorizedClients: CompanySummary[];
  onSelectCompany: (companyId: string) => void;
  onCompaniesChanged: () => Promise<void>;
}

const emptyForm: ClientCompanyInput = {
  name: "",
  industry: "",
  description: "",
  contactEmail: "",
  contactPhone: "",
  website: "",
  country: "",
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
};

function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "The request could not be completed. Please try again.";
}

function ProfileFields({
  values,
  onChange,
}: {
  values: ClientCompanyInput;
  onChange: (field: keyof ClientCompanyInput, value: string) => void;
}) {
  const fieldClass =
    "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium text-slate-700">
        Business name
        <input className={fieldClass} maxLength={160} onChange={(event) => onChange("name", event.target.value)} required value={values.name} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Industry
        <input className={fieldClass} maxLength={100} onChange={(event) => onChange("industry", event.target.value)} required value={values.industry} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Contact email
        <input className={fieldClass} maxLength={254} onChange={(event) => onChange("contactEmail", event.target.value)} required type="email" value={values.contactEmail} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Contact phone
        <input className={fieldClass} maxLength={40} onChange={(event) => onChange("contactPhone", event.target.value)} required type="tel" value={values.contactPhone} />
      </label>
      <label className="text-sm font-medium text-slate-700 sm:col-span-2">
        Business description
        <textarea className={fieldClass} maxLength={2000} onChange={(event) => onChange("description", event.target.value)} required rows={3} value={values.description} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Website (optional)
        <input className={fieldClass} maxLength={2048} onChange={(event) => onChange("website", event.target.value)} type="url" value={values.website ?? ""} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Country
        <input className={fieldClass} maxLength={100} onChange={(event) => onChange("country", event.target.value)} required value={values.country} />
      </label>
      <label className="text-sm font-medium text-slate-700 sm:col-span-2">
        Time zone
        <input className={fieldClass} maxLength={100} onChange={(event) => onChange("timeZone", event.target.value)} required value={values.timeZone} />
      </label>
    </div>
  );
}

export function ClientManagementPage({
  context,
  authorizedClients,
  onSelectCompany,
  onCompaniesChanged,
}: ClientManagementPageProps) {
  const [clients, setClients] = useState<ClientCompanyProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createValues, setCreateValues] = useState<ClientCompanyInput>(emptyForm);
  const [creating, setCreating] = useState(false);
  const [details, setDetails] = useState<ClientCompanyProfile | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [editing, setEditing] = useState(false);
  const [editValues, setEditValues] = useState<ClientCompanyInput>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [actionError, setActionError] = useState("");

  const loadClients = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await listAgencyClients(context.company.id, signal);
      if (!signal?.aborted) setClients(result);
    } catch (error) {
      if (!signal?.aborted) setLoadError(messageFor(error));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [context.company.id]);

  useEffect(() => {
    const controller = new AbortController();
    void loadClients(controller.signal);
    return () => controller.abort();
  }, [loadClients]);

  const visibleClients = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return clients;
    return clients.filter((client) =>
      [client.name, client.industry, client.contactEmail, client.contactPhone]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [clients, search]);

  const canCreate = context.permissions.includes("agency:clients:create");
  const canManage = context.permissions.includes("company:manage");

  function updateForm(
    setter: Dispatch<SetStateAction<ClientCompanyInput>>,
    field: keyof ClientCompanyInput,
    value: string,
  ) {
    setter((current) => ({ ...current, [field]: value }));
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setActionError("");
    setFeedback("");
    try {
      await createAgencyClient(context.company.id, createValues);
      setCreateValues(emptyForm);
      setShowCreateForm(false);
      setFeedback("Client company created and access granted to your account.");
      await loadClients();
      await onCompaniesChanged();
    } catch (error) {
      setActionError(messageFor(error));
    } finally {
      setCreating(false);
    }
  }

  async function openDetails(clientId: string) {
    setDetails(null);
    setDetailsError("");
    setDetailsLoading(true);
    setEditing(false);
    try {
      const result = await getAgencyClient(context.company.id, clientId);
      setDetails(result);
      setEditValues({
        name: result.name,
        industry: result.industry,
        description: result.description,
        contactEmail: result.contactEmail,
        contactPhone: result.contactPhone,
        website: result.website,
        country: result.country,
        timeZone: result.timeZone,
      });
    } catch (error) {
      setDetailsError(messageFor(error));
    } finally {
      setDetailsLoading(false);
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details) return;
    setSaving(true);
    setActionError("");
    setFeedback("");
    try {
      const result = await updateAgencyClient(
        context.company.id,
        details.id,
        editValues,
      );
      setDetails(result);
      setClients((current) =>
        current.map((client) => (client.id === result.id ? result : client)),
      );
      setEditing(false);
      setFeedback("Client business information updated.");
      await onCompaniesChanged();
    } catch (error) {
      setActionError(messageFor(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="Agency workspace"
        title="Clients"
        description={`Manage client companies and their authorized workspaces for ${context.company.name}.`}
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {authorizedClients.length} authorized client {authorizedClients.length === 1 ? "workspace" : "workspaces"}
        </p>
        {canCreate && (
          <button
            className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
            onClick={() => {
              setShowCreateForm((shown) => !shown);
              setActionError("");
              setFeedback("");
            }}
            type="button"
          >
            {showCreateForm ? "Cancel" : "Create client"}
          </button>
        )}
      </div>

      {feedback && (
        <p aria-live="polite" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {feedback}
        </p>
      )}
      {actionError && (
        <p aria-live="polite" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {actionError}
        </p>
      )}

      {showCreateForm && canCreate && (
        <DashboardPanel className="mb-5" title="Create client company" description="A unique workspace is created under this agency. No client user account or invitation is created.">
          <form className="space-y-5" onSubmit={(event) => void handleCreate(event)}>
            <ProfileFields
              onChange={(field, value) => updateForm(setCreateValues, field, value)}
              values={createValues}
            />
            <button
              className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              disabled={creating}
              type="submit"
            >
              {creating ? "Creating client…" : "Create client"}
            </button>
          </form>
        </DashboardPanel>
      )}

      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <DashboardPanel title="Authorized client workspaces" description="Only clients explicitly authorized for your agency account are listed.">
          <label className="mb-4 block text-sm font-medium text-slate-700">
            Search clients
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, industry or contact"
              type="search"
              value={search}
            />
          </label>
          {loading ? (
            <p aria-live="polite" className="py-6 text-sm text-slate-500">Loading authorized clients…</p>
          ) : loadError ? (
            <div className="py-4">
              <p className="text-sm text-rose-700">{loadError}</p>
              <button className="mt-3 text-sm font-medium text-indigo-700 hover:text-indigo-900" onClick={() => void loadClients()} type="button">Retry</button>
            </div>
          ) : visibleClients.length === 0 ? (
            <EmptyState
              title={clients.length === 0 ? "No clients yet" : "No matching clients"}
              description={clients.length === 0 ? "Create a client company to establish its workspace under this agency." : "Try another search term."}
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {visibleClients.map((client) => (
                <li className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0" key={client.id}>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800">{client.name}</p>
                    <p className="mt-1 text-sm text-slate-500">
                      {client.industry} · {client.contactEmail}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {client.status} · Created {new Date(client.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    onClick={() => void openDetails(client.id)}
                    type="button"
                  >
                    View details
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DashboardPanel>

        <DashboardPanel title={details?.name ?? "Client details"} description="Business details and workspace access.">
          {detailsLoading ? (
            <p aria-live="polite" className="text-sm text-slate-500">Loading client details…</p>
          ) : detailsError ? (
            <p className="text-sm text-rose-700">{detailsError}</p>
          ) : !details ? (
            <EmptyState title="Select a client" description="Choose an authorized client to view its business details." />
          ) : editing && canManage ? (
            <form className="space-y-5" onSubmit={(event) => void handleUpdate(event)}>
              <ProfileFields
                onChange={(field, value) => updateForm(setEditValues, field, value)}
                values={editValues}
              />
              <div className="flex flex-wrap gap-2">
                <button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60" disabled={saving} type="submit">
                  {saving ? "Saving…" : "Save changes"}
                </button>
                <button className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => setEditing(false)} type="button">
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-slate-500">Industry</dt><dd className="mt-1 font-medium text-slate-800">{details.industry || "—"}</dd></div>
                <div><dt className="text-slate-500">Status</dt><dd className="mt-1 font-medium capitalize text-slate-800">{details.status}</dd></div>
                <div><dt className="text-slate-500">Contact email</dt><dd className="mt-1 break-all font-medium text-slate-800">{details.contactEmail || "—"}</dd></div>
                <div><dt className="text-slate-500">Contact phone</dt><dd className="mt-1 font-medium text-slate-800">{details.contactPhone || "—"}</dd></div>
                <div><dt className="text-slate-500">Website</dt><dd className="mt-1 break-all font-medium text-slate-800">{details.website || "—"}</dd></div>
                <div><dt className="text-slate-500">Country / time zone</dt><dd className="mt-1 font-medium text-slate-800">{details.country || "—"} · {details.timeZone || "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-slate-500">Business description</dt><dd className="mt-1 whitespace-pre-wrap text-slate-700">{details.description || "—"}</dd></div>
              </dl>
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                <button className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700" onClick={() => onSelectCompany(details.id)} type="button">
                  View client workspace
                </button>
                {canManage && (
                  <button className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => setEditing(true)} type="button">
                    Edit details
                  </button>
                )}
              </div>
            </div>
          )}
        </DashboardPanel>
      </div>
    </>
  );
}
