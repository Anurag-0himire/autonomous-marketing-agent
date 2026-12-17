import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  createCompanyBrandProfile,
  getCompanyBrandProfile,
  updateCompanyBrandProfile,
  type BrandProfile,
  type BrandProfileInput,
  type CompanyContext,
} from "../../lib/api";
import { DashboardPanel, EmptyState, PageHeading } from "./DashboardPrimitives";

interface BrandFormState {
  businessName: string;
  industry: string;
  businessDescription: string;
  targetAudience: string;
  targetLocations: string;
  brandVoice: string;
  preferredLanguages: string;
  brandColors: string;
  logoUrl: string;
  visualStyle: string;
  productsAndServices: string;
  marketingGoals: string;
  preferredPlatforms: string;
  websiteUrl: string;
  contactEmail: string;
  contactPhone: string;
}

type LoadState =
  | { status: "loading" }
  | { status: "loaded"; profile: BrandProfile | null }
  | { status: "error"; message: string };

const fieldClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100";

function formForCompany(name: string): BrandFormState {
  return {
    businessName: name,
    industry: "",
    businessDescription: "",
    targetAudience: "",
    targetLocations: "",
    brandVoice: "",
    preferredLanguages: "",
    brandColors: "",
    logoUrl: "",
    visualStyle: "",
    productsAndServices: "",
    marketingGoals: "",
    preferredPlatforms: "",
    websiteUrl: "",
    contactEmail: "",
    contactPhone: "",
  };
}

function formForProfile(profile: BrandProfile): BrandFormState {
  return {
    businessName: profile.businessName,
    industry: profile.industry,
    businessDescription: profile.businessDescription,
    targetAudience: profile.targetAudience,
    targetLocations: profile.targetLocations.join("\n"),
    brandVoice: profile.brandVoice,
    preferredLanguages: profile.preferredLanguages.join("\n"),
    brandColors: profile.brandColors.join("\n"),
    logoUrl: profile.logoUrl,
    visualStyle: profile.visualStyle,
    productsAndServices: profile.productsAndServices.join("\n"),
    marketingGoals: profile.marketingGoals.join("\n"),
    preferredPlatforms: profile.preferredPlatforms.join("\n"),
    websiteUrl: profile.websiteUrl,
    contactEmail: profile.contactEmail,
    contactPhone: profile.contactPhone,
  };
}

function listFromLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function inputForForm(form: BrandFormState): BrandProfileInput {
  return {
    businessName: form.businessName,
    industry: form.industry,
    businessDescription: form.businessDescription,
    targetAudience: form.targetAudience,
    targetLocations: listFromLines(form.targetLocations),
    brandVoice: form.brandVoice,
    preferredLanguages: listFromLines(form.preferredLanguages),
    brandColors: listFromLines(form.brandColors),
    logoUrl: form.logoUrl,
    visualStyle: form.visualStyle,
    productsAndServices: listFromLines(form.productsAndServices),
    marketingGoals: listFromLines(form.marketingGoals),
    preferredPlatforms: listFromLines(form.preferredPlatforms),
    websiteUrl: form.websiteUrl,
    contactEmail: form.contactEmail,
    contactPhone: form.contactPhone,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Could not load or save the brand profile. Please try again.";
}

function TextField({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "email" | "tel" | "url";
  required?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className={fieldClass}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        type={type}
        value={value}
      />
    </label>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
  maxLength,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  maxLength?: number;
  hint?: string;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <textarea
        className={fieldClass}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        value={value}
      />
      {hint && <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span>}
    </label>
  );
}

function DisplayValue({
  label,
  value,
}: {
  label: string;
  value: string | string[];
}) {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      {values.length > 0 ? (
        <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">
          {values.join(", ")}
        </dd>
      ) : (
        <dd className="mt-1 text-sm text-slate-400">Not provided</dd>
      )}
    </div>
  );
}

function ProfileDisplay({ profile }: { profile: BrandProfile }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <DashboardPanel title="Business Information">
        <dl className="grid gap-4 sm:grid-cols-2">
          <DisplayValue label="Business name" value={profile.businessName} />
          <DisplayValue label="Industry" value={profile.industry} />
          <DisplayValue label="Business description" value={profile.businessDescription} />
          <DisplayValue label="Website" value={profile.websiteUrl} />
        </dl>
      </DashboardPanel>
      <DashboardPanel title="Target Audience">
        <dl className="grid gap-4">
          <DisplayValue label="Audience" value={profile.targetAudience} />
          <DisplayValue label="Target locations" value={profile.targetLocations} />
        </dl>
      </DashboardPanel>
      <DashboardPanel title="Brand Identity">
        <dl className="grid gap-4">
          <DisplayValue label="Brand voice" value={profile.brandVoice} />
          <DisplayValue label="Visual style" value={profile.visualStyle} />
          <DisplayValue label="Brand colors" value={profile.brandColors} />
          <DisplayValue label="Logo URL" value={profile.logoUrl} />
        </dl>
      </DashboardPanel>
      <DashboardPanel title="Products & Services">
        <dl><DisplayValue label="Products and services" value={profile.productsAndServices} /></dl>
      </DashboardPanel>
      <DashboardPanel title="Marketing Goals">
        <dl><DisplayValue label="Goals" value={profile.marketingGoals} /></dl>
      </DashboardPanel>
      <DashboardPanel title="Social Platforms & Languages">
        <dl className="grid gap-4 sm:grid-cols-2">
          <DisplayValue label="Preferred platforms" value={profile.preferredPlatforms} />
          <DisplayValue label="Preferred languages" value={profile.preferredLanguages} />
        </dl>
      </DashboardPanel>
      <DashboardPanel className="lg:col-span-2" title="Contact Information">
        <dl className="grid gap-4 sm:grid-cols-2">
          <DisplayValue label="Contact email" value={profile.contactEmail} />
          <DisplayValue label="Contact phone" value={profile.contactPhone} />
        </dl>
      </DashboardPanel>
    </div>
  );
}

export function BrandProfilePage({ context }: { context: CompanyContext }) {
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => formForCompany(context.company.name));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [success, setSuccess] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const canManage = context.permissions.includes("company:manage");

  useEffect(() => {
    const controller = new AbortController();
    setLoadState({ status: "loading" });
    setEditing(false);
    setSuccess("");
    void getCompanyBrandProfile(context.company.id, controller.signal)
      .then((profile) => {
        if (!controller.signal.aborted) {
          setLoadState({ status: "loaded", profile });
          setForm(profile ? formForProfile(profile) : formForCompany(context.company.name));
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadState({ status: "error", message: errorMessage(error) });
        }
      });
    return () => controller.abort();
  }, [context.company.id, context.company.name, retryCount]);

  function setField<K extends keyof BrandFormState>(field: K, value: BrandFormState[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function beginEditing() {
    if (loadState.status !== "loaded") return;
    setForm(
      loadState.profile
        ? formForProfile(loadState.profile)
        : formForCompany(context.company.name),
    );
    setSaveError("");
    setSuccess("");
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setSaveError("");
    if (loadState.status === "loaded" && loadState.profile) {
      setForm(formForProfile(loadState.profile));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || loadState.status !== "loaded") return;
    setSaving(true);
    setSaveError("");
    setSuccess("");
    try {
      const input = inputForForm(form);
      const profile = loadState.profile
        ? await updateCompanyBrandProfile(context.company.id, input)
        : await createCompanyBrandProfile(context.company.id, input);
      setLoadState({ status: "loaded", profile });
      setForm(formForProfile(profile));
      setEditing(false);
      setSuccess("Brand profile saved.");
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="Workspace settings"
        title="Brand Settings"
        description={`Brand information for ${context.company.name} is stored in this company's workspace only.`}
      />

      {loadState.status === "loading" && (
        <DashboardPanel title="Brand profile">
          <p aria-live="polite" className="text-sm text-slate-500">Loading this company's brand profile…</p>
        </DashboardPanel>
      )}

      {loadState.status === "error" && (
        <DashboardPanel title="Brand profile">
          <p aria-live="polite" className="text-sm text-rose-700">{loadState.message}</p>
          <button
            className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            onClick={() => setRetryCount((current) => current + 1)}
            type="button"
          >
            Retry
          </button>
        </DashboardPanel>
      )}

      {loadState.status === "loaded" && !editing && !loadState.profile && (
        <EmptyState
          title="No brand profile yet"
          description={
            canManage
              ? "Add this company's brand information to keep its identity and marketing preferences together."
              : "A workspace administrator can create this company's brand profile."
          }
          action={
            canManage ? (
              <button
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
                onClick={beginEditing}
                type="button"
              >
                Create brand profile
              </button>
            ) : null
          }
        />
      )}

      {loadState.status === "loaded" && !editing && loadState.profile && (
        <>
          {success && (
            <p aria-live="polite" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              {success}
            </p>
          )}
          {canManage && (
            <div className="mb-5 flex justify-end">
              <button
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
                onClick={beginEditing}
                type="button"
              >
                Edit brand profile
              </button>
            </div>
          )}
          <ProfileDisplay profile={loadState.profile} />
        </>
      )}

      {loadState.status === "loaded" && editing && (
        <form className="space-y-5" onSubmit={(event) => void handleSubmit(event)}>
          <DashboardPanel title="Business Information">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Business name" maxLength={160} onChange={(value) => setField("businessName", value)} required value={form.businessName} />
              <TextField label="Industry" maxLength={100} onChange={(value) => setField("industry", value)} value={form.industry} />
              <div className="sm:col-span-2">
                <TextAreaField label="Business description" maxLength={2000} onChange={(value) => setField("businessDescription", value)} value={form.businessDescription} />
              </div>
              <TextField label="Website URL" maxLength={2048} onChange={(value) => setField("websiteUrl", value)} type="url" value={form.websiteUrl} />
            </div>
          </DashboardPanel>

          <DashboardPanel title="Target Audience">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextAreaField label="Target audience" maxLength={2000} onChange={(value) => setField("targetAudience", value)} value={form.targetAudience} />
              <TextAreaField hint="One location per line." label="Target locations" maxLength={3000} onChange={(value) => setField("targetLocations", value)} value={form.targetLocations} />
            </div>
          </DashboardPanel>

          <DashboardPanel title="Brand Identity">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextAreaField label="Brand voice" maxLength={1200} onChange={(value) => setField("brandVoice", value)} value={form.brandVoice} />
              <TextAreaField label="Visual style" maxLength={1200} onChange={(value) => setField("visualStyle", value)} value={form.visualStyle} />
              <TextAreaField hint="Use hex colors, one per line (for example #1456c0)." label="Brand colors" maxLength={120} onChange={(value) => setField("brandColors", value)} value={form.brandColors} />
              <TextField label="Logo URL" maxLength={2048} onChange={(value) => setField("logoUrl", value)} type="url" value={form.logoUrl} />
            </div>
          </DashboardPanel>

          <DashboardPanel title="Products & Services">
            <TextAreaField hint="One product or service per line." label="Products and services" maxLength={10000} onChange={(value) => setField("productsAndServices", value)} value={form.productsAndServices} />
          </DashboardPanel>

          <DashboardPanel title="Marketing Goals">
            <TextAreaField hint="One goal per line." label="Marketing goals" maxLength={10000} onChange={(value) => setField("marketingGoals", value)} value={form.marketingGoals} />
          </DashboardPanel>

          <DashboardPanel title="Social Platforms & Languages">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextAreaField hint="One platform per line. These are preferences only; no integrations are configured." label="Preferred platforms" maxLength={2400} onChange={(value) => setField("preferredPlatforms", value)} value={form.preferredPlatforms} />
              <TextAreaField hint="One language per line." label="Preferred languages" maxLength={2400} onChange={(value) => setField("preferredLanguages", value)} value={form.preferredLanguages} />
            </div>
          </DashboardPanel>

          <DashboardPanel title="Contact Information">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Contact email" maxLength={254} onChange={(value) => setField("contactEmail", value)} type="email" value={form.contactEmail} />
              <TextField label="Contact phone" maxLength={40} onChange={(value) => setField("contactPhone", value)} type="tel" value={form.contactPhone} />
            </div>
          </DashboardPanel>

          {saveError && (
            <p aria-live="polite" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {saveError}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              disabled={saving}
              type="submit"
            >
              {saving ? "Saving profile…" : loadState.profile ? "Save changes" : "Create brand profile"}
            </button>
            <button
              className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              disabled={saving}
              onClick={cancelEditing}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </>
  );
}
