import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import {
  ApiError,
  createCompanyCampaign,
  getCompanyCampaign,
  listCompanyCampaigns,
  regenerateCompanyCampaignDay,
  updateCompanyCampaign,
  updateCompanyCampaignDay,
  type Campaign,
  type CampaignCreateInput,
  type CampaignDay,
  type CampaignDayUpdateInput,
  type CampaignListResult,
  type CampaignUpdateInput,
  type CompanyContext,
} from "../../lib/api";
import { DashboardPanel, EmptyState, PageHeading } from "./DashboardPrimitives";

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100";

type ListState =
  | { status: "loading" }
  | { status: "loaded"; result: CampaignListResult; loadingMore: boolean }
  | { status: "error"; message: string };

function localDateToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "brand_profile_required") {
      return "Save this workspace's brand profile before generating a campaign.";
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return "The request could not be completed. Please try again.";
}

function dateLabel(date: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00.000Z`));
}

function CampaignFormField({
  id,
  label,
  value,
  onChange,
  maxLength,
  rows,
  required = false,
  disabled = false,
  type = "text",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows?: number;
  required?: boolean;
  disabled?: boolean;
  type?: string;
}) {
  const common = {
    className: inputClass,
    id,
    maxLength,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
    required,
    value,
    disabled,
  };
  return (
    <label className="block text-sm font-medium text-slate-700" htmlFor={id}>
      {label}
      {rows ? (
        <textarea {...common} rows={rows} />
      ) : (
        <input {...common} type={type} />
      )}
    </label>
  );
}

function dayDraftFrom(day: CampaignDay): CampaignDayUpdateInput {
  return {
    objective: day.objective,
    topic: day.topic,
    creativeBrief: day.creativeBrief,
    posterPrompt: day.posterPrompt,
    caption: day.caption,
    hashtags: [...day.hashtags],
    platform: day.platform,
    suggestedPublishingTime: day.suggestedPublishingTime,
    status: day.status,
  };
}

export function CampaignPlannerPage({ context }: { context: CompanyContext }) {
  const [listState, setListState] = useState<ListState>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingCampaign, setSavingCampaign] = useState(false);
  const [editingDayId, setEditingDayId] = useState<string | null>(null);
  const [dayDraft, setDayDraft] = useState<CampaignDayUpdateInput>({});
  const [savingDay, setSavingDay] = useState(false);
  const [regeneratingDayId, setRegeneratingDayId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [campaignTitle, setCampaignTitle] = useState("");
  const [campaignObjective, setCampaignObjective] = useState("");
  const [campaignBrief, setCampaignBrief] = useState("");
  const [startDate, setStartDate] = useState(localDateToday);
  const [campaignEdit, setCampaignEdit] = useState<CampaignUpdateInput>({});
  const createOperationId = useRef<string | null>(null);
  const regenerationOperationIds = useRef(new Map<string, string>());
  const canWrite = context.permissions.includes("resources:write");

  const refreshList = useCallback(async (signal?: AbortSignal) => {
    const result = await listCompanyCampaigns(context.company.id, {}, signal);
    if (signal?.aborted) return;
    setListState({ status: "loaded", result, loadingMore: false });
    if (selectedId && !result.items.some((item) => item.id === selectedId)) {
      setSelectedId(null);
      setCampaign(null);
    }
  }, [context.company.id, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    setListState({ status: "loading" });
    setSelectedId(null);
    setCampaign(null);
    void listCompanyCampaigns(context.company.id, {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setListState({ status: "loaded", result, loadingMore: false });
        }
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setListState({ status: "error", message: messageFor(requestError) });
        }
      });
    return () => controller.abort();
  }, [context.company.id]);

  useEffect(() => {
    if (!selectedId) {
      setCampaign(null);
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setError("");
    void getCompanyCampaign(context.company.id, selectedId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCampaign(value);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) setError(messageFor(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [context.company.id, selectedId]);

  useEffect(() => {
    if (!campaign) return;
    setCampaignEdit({
      title: campaign.title,
      objective: campaign.objective,
      brief: campaign.brief,
    });
  }, [campaign]);

  async function loadMore() {
    if (listState.status !== "loaded" || !listState.result.nextCursor || listState.loadingMore) return;
    setListState({ ...listState, loadingMore: true });
    try {
      const next = await listCompanyCampaigns(
        context.company.id,
        { cursor: listState.result.nextCursor },
      );
      setListState({
        status: "loaded",
        result: {
          items: [...listState.result.items, ...next.items],
          ...(next.nextCursor ? { nextCursor: next.nextCursor } : {}),
        },
        loadingMore: false,
      });
    } catch (requestError) {
      setListState({
        ...listState,
        loadingMore: false,
      });
      setError(messageFor(requestError));
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || creating) return;
    const input: CampaignCreateInput = {
      title: campaignTitle,
      objective: campaignObjective,
      brief: campaignBrief,
      startDate,
    };
    const operationId = createOperationId.current ?? crypto.randomUUID();
    createOperationId.current = operationId;
    setCreating(true);
    setError("");
    setNotice("");
    try {
      const created = await createCompanyCampaign(context.company.id, input, operationId);
      createOperationId.current = null;
      setSelectedId(created.id);
      setCampaign(created);
      setCreateOpen(false);
      setNotice("Your seven-day draft campaign is ready. Suggested times are informational only.");
      await refreshList();
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code !== "campaign_generation_in_progress") {
        createOperationId.current = null;
      }
      setError(messageFor(requestError));
    } finally {
      setCreating(false);
    }
  }

  async function handleCampaignSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!campaign || !canWrite || savingCampaign) return;
    setSavingCampaign(true);
    setError("");
    setNotice("");
    try {
      const updated = await updateCompanyCampaign(context.company.id, campaign.id, campaignEdit);
      setCampaign(updated);
      setNotice("Campaign details saved.");
      await refreshList();
    } catch (requestError) {
      setError(messageFor(requestError));
    } finally {
      setSavingCampaign(false);
    }
  }

  async function handleDaySave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!campaign || !editingDayId || !canWrite || savingDay) return;
    setSavingDay(true);
    setError("");
    setNotice("");
    try {
      const updated = await updateCompanyCampaignDay(
        context.company.id,
        campaign.id,
        editingDayId,
        dayDraft,
      );
      setCampaign(updated);
      setEditingDayId(null);
      setDayDraft({});
      setNotice("Daily content saved.");
      await refreshList();
    } catch (requestError) {
      setError(messageFor(requestError));
    } finally {
      setSavingDay(false);
    }
  }

  async function handleRegenerate(day: CampaignDay) {
    if (!campaign || !canWrite || regeneratingDayId) return;
    const operationId =
      regenerationOperationIds.current.get(day.id) ?? crypto.randomUUID();
    regenerationOperationIds.current.set(day.id, operationId);
    setRegeneratingDayId(day.id);
    setError("");
    setNotice("");
    try {
      const updated = await regenerateCompanyCampaignDay(
        context.company.id,
        campaign.id,
        day.id,
        operationId,
      );
      regenerationOperationIds.current.delete(day.id);
      setCampaign(updated);
      setNotice(`Day ${day.dayNumber} regenerated. Its date was preserved.`);
      await refreshList();
    } catch (requestError) {
      if (
        requestError instanceof ApiError &&
        requestError.code !== "campaign_day_regeneration_in_progress"
      ) {
        regenerationOperationIds.current.delete(day.id);
      }
      setError(messageFor(requestError));
    } finally {
      setRegeneratingDayId(null);
    }
  }

  const selectedTitle = campaign?.title ?? "Campaign details";

  return (
    <>
      <PageHeading
        eyebrow="Campaign planner"
        title="Plan the next seven days"
        description={`Create and refine a brand-aware campaign for ${context.company.name}. Draft content is saved to this workspace; suggested publishing times do not schedule or publish anything.`}
      />

      {error && (
        <p aria-live="polite" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
          {error.includes("brand profile") && (
            <Link
              className="ml-1 font-semibold underline"
              to={`/dashboard/${context.company.id}/brand-settings`}
            >
              Open Brand Settings
            </Link>
          )}
        </p>
      )}
      {notice && (
        <p aria-live="polite" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(17rem,0.8fr)_minmax(0,2fr)]">
        <section className="space-y-5">
          {canWrite && (
            <DashboardPanel
              title={createOpen ? "Create a campaign" : "New campaign"}
              description={createOpen ? "The saved brand profile is used server-side." : undefined}
            >
              {createOpen ? (
                <form className="space-y-4" onSubmit={(event) => void handleCreate(event)}>
                  <CampaignFormField
                    id="campaign-title"
                    label="Campaign name"
                    maxLength={160}
                    onChange={setCampaignTitle}
                    required
                    value={campaignTitle}
                  />
                  <CampaignFormField
                    id="campaign-objective"
                    label="Campaign objective"
                    maxLength={500}
                    onChange={setCampaignObjective}
                    required
                    rows={2}
                    value={campaignObjective}
                  />
                  <CampaignFormField
                    id="campaign-brief"
                    label="Additional brief (optional)"
                    maxLength={2000}
                    onChange={setCampaignBrief}
                    rows={3}
                    value={campaignBrief}
                  />
                  <CampaignFormField
                    id="campaign-start-date"
                    label="First day"
                    maxLength={10}
                    onChange={setStartDate}
                    required
                    type="date"
                    value={startDate}
                  />
                  <p className="text-xs leading-5 text-slate-500">
                    Suggested times use the company's configured time zone, or UTC if none is set. No posts are scheduled.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={creating || !campaignTitle.trim() || !campaignObjective.trim()}
                      type="submit"
                    >
                      {creating ? "Generating seven days…" : "Generate 7-day campaign"}
                    </button>
                    <button
                      className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => setCreateOpen(false)}
                      type="button"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  className="w-full rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100"
                  onClick={() => setCreateOpen(true)}
                  type="button"
                >
                  Create campaign
                </button>
              )}
            </DashboardPanel>
          )}

          <DashboardPanel title="Saved campaigns">
            {listState.status === "loading" ? (
              <p aria-live="polite" className="text-sm text-slate-500">Loading campaigns…</p>
            ) : listState.status === "error" ? (
              <div>
                <p className="text-sm text-rose-700">{listState.message}</p>
                <button
                  className="mt-3 text-sm font-medium text-indigo-700 underline"
                  onClick={() => void refreshList()}
                  type="button"
                >
                  Retry
                </button>
              </div>
            ) : listState.result.items.length === 0 ? (
              <EmptyState
                title="No campaigns yet"
                description={canWrite
                  ? "Create a campaign to generate seven days of brand-aware draft content."
                  : "Campaigns created for this workspace will appear here."}
              />
            ) : (
              <>
                <ul className="space-y-2">
                  {listState.result.items.map((item) => (
                    <li key={item.id}>
                      <button
                        aria-current={selectedId === item.id ? "true" : undefined}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          selectedId === item.id
                            ? "border-indigo-300 bg-indigo-50"
                            : "border-slate-200 hover:border-indigo-200 hover:bg-slate-50"
                        }`}
                        onClick={() => {
                          setSelectedId(item.id);
                          setCreateOpen(false);
                          setNotice("");
                        }}
                        type="button"
                      >
                        <span className="block truncate text-sm font-semibold text-slate-800">{item.title}</span>
                        <span className="mt-1 block text-xs text-slate-500">
                          {item.startDate} – {item.endDate} · 7 days
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {listState.result.nextCursor && (
                  <button
                    className="mt-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    disabled={listState.loadingMore}
                    onClick={() => void loadMore()}
                    type="button"
                  >
                    {listState.loadingMore ? "Loading…" : "Load more"}
                  </button>
                )}
              </>
            )}
          </DashboardPanel>
        </section>

        <section className="min-w-0">
          {detailLoading ? (
            <p aria-live="polite" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading campaign…
            </p>
          ) : !campaign ? (
            <EmptyState
              title={listState.status === "loaded" && listState.result.items.length > 0
                ? "Choose a campaign"
                : "Your campaign will appear here"}
              description="Select a saved campaign to view and edit its seven daily content drafts."
            />
          ) : (
            <div className="space-y-5">
              <DashboardPanel title={selectedTitle} description={`${campaign.startDate} – ${campaign.endDate} · ${campaign.timeZone}`}>
                {canWrite ? (
                  <form className="space-y-4" onSubmit={(event) => void handleCampaignSave(event)}>
                    <CampaignFormField
                      id={`edit-title-${campaign.id}`}
                      label="Campaign name"
                      maxLength={160}
                      onChange={(value) => setCampaignEdit({ ...campaignEdit, title: value })}
                      required
                      value={campaignEdit.title ?? campaign.title}
                      disabled={savingCampaign}
                    />
                    <CampaignFormField
                      id={`edit-objective-${campaign.id}`}
                      label="Objective"
                      maxLength={500}
                      onChange={(value) => setCampaignEdit({ ...campaignEdit, objective: value })}
                      required
                      rows={2}
                      value={campaignEdit.objective ?? campaign.objective}
                      disabled={savingCampaign}
                    />
                    <CampaignFormField
                      id={`edit-brief-${campaign.id}`}
                      label="Additional brief"
                      maxLength={2000}
                      onChange={(value) => setCampaignEdit({ ...campaignEdit, brief: value })}
                      rows={3}
                      value={campaignEdit.brief ?? campaign.brief}
                      disabled={savingCampaign}
                    />
                    <button
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      disabled={savingCampaign}
                      type="submit"
                    >
                      {savingCampaign ? "Saving…" : "Save campaign details"}
                    </button>
                  </form>
                ) : (
                  <div className="space-y-2 text-sm text-slate-700">
                    <p><span className="font-medium">Objective:</span> {campaign.objective}</p>
                    {campaign.brief && <p><span className="font-medium">Brief:</span> {campaign.brief}</p>}
                  </div>
                )}
              </DashboardPanel>

              {campaign.days.map((day) => (
                <DashboardPanel
                  key={day.id}
                  title={`Day ${day.dayNumber} · ${dateLabel(day.date)}`}
                  description={`${day.platform} · Suggested time ${day.suggestedPublishingTime} (${campaign.timeZone}) · ${day.status === "ready" ? "Ready" : "Draft"}`}
                >
                  {editingDayId === day.id && canWrite ? (
                    <form className="space-y-4" onSubmit={(event) => void handleDaySave(event)}>
                      <CampaignFormField
                        id={`day-objective-${day.id}`}
                        label="Objective"
                        maxLength={240}
                        onChange={(value) => setDayDraft({ ...dayDraft, objective: value })}
                        required
                        value={dayDraft.objective ?? ""}
                        disabled={savingDay}
                      />
                      <CampaignFormField
                        id={`day-topic-${day.id}`}
                        label="Topic"
                        maxLength={240}
                        onChange={(value) => setDayDraft({ ...dayDraft, topic: value })}
                        required
                        value={dayDraft.topic ?? ""}
                        disabled={savingDay}
                      />
                      <CampaignFormField
                        id={`day-brief-${day.id}`}
                        label="Creative brief"
                        maxLength={1200}
                        onChange={(value) => setDayDraft({ ...dayDraft, creativeBrief: value })}
                        required
                        rows={3}
                        value={dayDraft.creativeBrief ?? ""}
                        disabled={savingDay}
                      />
                      <CampaignFormField
                        id={`day-poster-${day.id}`}
                        label="Poster prompt"
                        maxLength={1200}
                        onChange={(value) => setDayDraft({ ...dayDraft, posterPrompt: value })}
                        required
                        rows={3}
                        value={dayDraft.posterPrompt ?? ""}
                        disabled={savingDay}
                      />
                      <CampaignFormField
                        id={`day-caption-${day.id}`}
                        label="Caption"
                        maxLength={3000}
                        onChange={(value) => setDayDraft({ ...dayDraft, caption: value })}
                        required
                        rows={4}
                        value={dayDraft.caption ?? ""}
                        disabled={savingDay}
                      />
                      <CampaignFormField
                        id={`day-hashtags-${day.id}`}
                        label="Hashtags (space-separated)"
                        maxLength={900}
                        onChange={(value) => setDayDraft({
                          ...dayDraft,
                          hashtags: value.split(/\s+/).filter(Boolean),
                        })}
                        value={(dayDraft.hashtags ?? []).join(" ")}
                        disabled={savingDay}
                      />
                      <div className="grid gap-4 sm:grid-cols-3">
                        <CampaignFormField
                          id={`day-platform-${day.id}`}
                          label="Platform"
                          maxLength={80}
                          onChange={(value) => setDayDraft({ ...dayDraft, platform: value })}
                          required
                          value={dayDraft.platform ?? ""}
                          disabled={savingDay}
                        />
                        <CampaignFormField
                          id={`day-time-${day.id}`}
                          label="Suggested time"
                          maxLength={5}
                          onChange={(value) => setDayDraft({ ...dayDraft, suggestedPublishingTime: value })}
                          required
                          type="time"
                          value={dayDraft.suggestedPublishingTime ?? ""}
                          disabled={savingDay}
                        />
                        <label className="block text-sm font-medium text-slate-700" htmlFor={`day-status-${day.id}`}>
                          Draft status
                          <select
                            className={inputClass}
                            id={`day-status-${day.id}`}
                            onChange={(event) => setDayDraft({
                              ...dayDraft,
                              status: event.target.value as CampaignDay["status"],
                            })}
                            value={dayDraft.status ?? "draft"}
                            disabled={savingDay}
                          >
                            <option value="draft">Draft</option>
                            <option value="ready">Ready for review</option>
                          </select>
                        </label>
                      </div>
                      <p className="text-xs text-slate-500">Times are suggestions only. Nothing is scheduled or published.</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                          disabled={savingDay}
                          type="submit"
                        >
                          {savingDay ? "Saving…" : "Save day"}
                        </button>
                        <button
                          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                          onClick={() => {
                            setEditingDayId(null);
                            setDayDraft({});
                          }}
                          type="button"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="space-y-4 text-sm">
                        <div>
                          <h3 className="font-semibold text-slate-800">{day.objective}</h3>
                          <p className="mt-1 text-slate-600">{day.topic}</p>
                        </div>
                        <div>
                          <p className="font-medium text-slate-700">Creative brief</p>
                          <p className="mt-1 whitespace-pre-wrap text-slate-600">{day.creativeBrief}</p>
                        </div>
                        <div>
                          <p className="font-medium text-slate-700">Poster prompt</p>
                          <p className="mt-1 whitespace-pre-wrap text-slate-600">{day.posterPrompt}</p>
                        </div>
                        <div>
                          <p className="font-medium text-slate-700">Caption</p>
                          <p className="mt-1 whitespace-pre-wrap text-slate-600">{day.caption}</p>
                        </div>
                        {day.hashtags.length > 0 && (
                          <p className="break-words text-indigo-700">{day.hashtags.join(" ")}</p>
                        )}
                      </div>
                      {canWrite && (
                        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                          <button
                            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                            onClick={() => {
                              setDayDraft(dayDraftFrom(day));
                              setEditingDayId(day.id);
                            }}
                            type="button"
                          >
                            Edit day
                          </button>
                          <button
                            className="rounded-lg border border-indigo-200 px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
                            disabled={regeneratingDayId !== null || editingDayId !== null}
                            onClick={() => void handleRegenerate(day)}
                            type="button"
                          >
                            {regeneratingDayId === day.id ? "Regenerating…" : "Regenerate day"}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </DashboardPanel>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
