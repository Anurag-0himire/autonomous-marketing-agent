import { signOut } from "@firebase/auth";
import { env } from "../config/env";
import { firebaseAuth } from "./firebase";

export interface HealthResponse {
  status: "ok";
  service: string;
  timestamp: string;
  database: { status: "connected" | "connecting" | "disconnected" | "unconfigured" };
  ready: boolean;
  environment: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  displayName?: string;
  createdAt: string;
}

export interface CompanySummary {
  id: string;
  name: string;
  slug: string;
  type: "agency" | "client";
  agencyCompanyId?: string;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}

export interface ClientCompanyProfile extends CompanySummary {
  industry: string;
  description: string;
  contactEmail: string;
  contactPhone: string;
  website: string;
  country: string;
  timeZone: string;
}

export interface ClientCompanyInput {
  name: string;
  industry: string;
  description: string;
  contactEmail: string;
  contactPhone: string;
  website?: string;
  country: string;
  timeZone: string;
}

export interface BrandProfile {
  id: string;
  companyId: string;
  businessName: string;
  industry: string;
  businessDescription: string;
  targetAudience: string;
  targetLocations: string[];
  brandVoice: string;
  preferredLanguages: string[];
  brandColors: string[];
  logoUrl: string;
  visualStyle: string;
  productsAndServices: string[];
  marketingGoals: string[];
  preferredPlatforms: string[];
  websiteUrl: string;
  contactEmail: string;
  contactPhone: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiGenerationResult {
  text: string;
  usage: {
    requestCount: number;
    model: string;
    inputTokens?: number;
    outputTokens?: number;
  };
}

export type CampaignDayStatus = "draft" | "ready";

export interface CampaignDay {
  id: string;
  dayNumber: number;
  date: string;
  objective: string;
  topic: string;
  creativeBrief: string;
  posterPrompt: string;
  caption: string;
  hashtags: string[];
  platform: string;
  suggestedPublishingTime: string;
  status: CampaignDayStatus;
}

export interface Campaign {
  id: string;
  companyId: string;
  title: string;
  objective: string;
  brief: string;
  startDate: string;
  endDate: string;
  timeZone: string;
  generationState: "ready";
  days: CampaignDay[];
  createdAt: string;
  updatedAt: string;
}

export interface CampaignListResult {
  items: Campaign[];
  nextCursor?: string;
}

export interface CampaignCreateInput {
  title: string;
  objective: string;
  brief: string;
  startDate: string;
}

export interface CampaignUpdateInput {
  title?: string;
  objective?: string;
  brief?: string;
}

export interface CampaignDayUpdateInput {
  objective?: string;
  topic?: string;
  creativeBrief?: string;
  posterPrompt?: string;
  caption?: string;
  hashtags?: string[];
  platform?: string;
  suggestedPublishingTime?: string;
  status?: CampaignDayStatus;
}

export type BrandProfileInput = Omit<
  BrandProfile,
  "id" | "companyId" | "createdAt" | "updatedAt"
>;

export type MembershipRole =
  | "agency_owner"
  | "agency_admin"
  | "editor"
  | "analyst"
  | "support"
  | "client_admin"
  | "client_viewer";

export type CompanyPermission =
  | "company:view"
  | "company:manage"
  | "membership:manage"
  | "audit:view"
  | "resources:read"
  | "resources:write"
  | "agency:clients:create"
  | "agency:clients:view"
  | "agency:client-access:manage"
  | "usage:view"
  | "agency:usage:clients:view"
  | "agency:usage:aggregate"
  | "agency:owner-only";

export interface CompanyContext {
  company: CompanySummary;
  membership: {
    userId: string;
    role: MembershipRole;
    accessType: "direct_membership" | "agency_client_grant";
  };
  permissions: CompanyPermission[];
}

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

export interface UsageSummary {
  metrics: UsageMetrics;
  providerCosts: UsageCostByCurrency[];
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

interface UsageReportBase {
  period: { start: string; end: string };
  company: CompanySummary;
  summary: UsageSummary;
  byProvider: UsageDimensionSummary[];
  byService: UsageDimensionSummary[];
  byStatus: UsageDimensionSummary[];
  overTime: UsageTimeSummary[];
}

export interface CompanyUsageReport extends UsageReportBase {
  scope: "company";
}

export interface AgencyUsageReport extends UsageReportBase {
  scope: "agency_and_authorized_clients";
  agencyUsage: UsageSummary | null;
  authorizedClientUsage: Array<{
    company: CompanySummary;
    summary: UsageSummary;
  }>;
}

export type UsageReport = CompanyUsageReport | AgencyUsageReport;

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDatabaseStatus(
  value: unknown,
): value is HealthResponse["database"]["status"] {
  return (
    typeof value === "string" &&
    ["connected", "connecting", "disconnected", "unconfigured"].includes(value)
  );
}

const membershipRoles: MembershipRole[] = [
  "agency_owner",
  "agency_admin",
  "editor",
  "analyst",
  "support",
  "client_admin",
  "client_viewer",
];

const companyPermissions: CompanyPermission[] = [
  "company:view",
  "company:manage",
  "membership:manage",
  "audit:view",
  "resources:read",
  "resources:write",
  "agency:clients:create",
  "agency:clients:view",
  "agency:client-access:manage",
  "usage:view",
  "agency:usage:clients:view",
  "agency:usage:aggregate",
  "agency:owner-only",
];

function parseCompanySummary(value: unknown): CompanySummary | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.slug !== "string" ||
    (value.type !== "agency" && value.type !== "client") ||
    (value.status !== "active" && value.status !== "inactive") ||
    (value.agencyCompanyId !== undefined && typeof value.agencyCompanyId !== "string") ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }

  return {
    id: value.id,
    name: value.name,
    slug: value.slug,
    type: value.type,
    status: value.status,
    ...(typeof value.agencyCompanyId === "string"
      ? { agencyCompanyId: value.agencyCompanyId }
      : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parseClientCompanyProfile(value: unknown): ClientCompanyProfile | null {
  if (!isRecord(value)) return null;
  const company = parseCompanySummary(value);
  if (
    !company ||
    company.type !== "client" ||
    typeof value.industry !== "string" ||
    typeof value.description !== "string" ||
    typeof value.contactEmail !== "string" ||
    typeof value.contactPhone !== "string" ||
    typeof value.website !== "string" ||
    typeof value.country !== "string" ||
    typeof value.timeZone !== "string"
  ) {
    return null;
  }
  return {
    ...company,
    industry: value.industry,
    description: value.description,
    contactEmail: value.contactEmail,
    contactPhone: value.contactPhone,
    website: value.website,
    country: value.country,
    timeZone: value.timeZone,
  };
}

function parseBrandProfile(value: unknown): BrandProfile | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.companyId !== "string" ||
    typeof value.businessName !== "string" ||
    typeof value.industry !== "string" ||
    typeof value.businessDescription !== "string" ||
    typeof value.targetAudience !== "string" ||
    !Array.isArray(value.targetLocations) ||
    !value.targetLocations.every((item) => typeof item === "string") ||
    typeof value.brandVoice !== "string" ||
    !Array.isArray(value.preferredLanguages) ||
    !value.preferredLanguages.every((item) => typeof item === "string") ||
    !Array.isArray(value.brandColors) ||
    !value.brandColors.every((item) => typeof item === "string") ||
    typeof value.logoUrl !== "string" ||
    typeof value.visualStyle !== "string" ||
    !Array.isArray(value.productsAndServices) ||
    !value.productsAndServices.every((item) => typeof item === "string") ||
    !Array.isArray(value.marketingGoals) ||
    !value.marketingGoals.every((item) => typeof item === "string") ||
    !Array.isArray(value.preferredPlatforms) ||
    !value.preferredPlatforms.every((item) => typeof item === "string") ||
    typeof value.websiteUrl !== "string" ||
    typeof value.contactEmail !== "string" ||
    typeof value.contactPhone !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }
  return {
    id: value.id,
    companyId: value.companyId,
    businessName: value.businessName,
    industry: value.industry,
    businessDescription: value.businessDescription,
    targetAudience: value.targetAudience,
    targetLocations: value.targetLocations,
    brandVoice: value.brandVoice,
    preferredLanguages: value.preferredLanguages,
    brandColors: value.brandColors,
    logoUrl: value.logoUrl,
    visualStyle: value.visualStyle,
    productsAndServices: value.productsAndServices,
    marketingGoals: value.marketingGoals,
    preferredPlatforms: value.preferredPlatforms,
    websiteUrl: value.websiteUrl,
    contactEmail: value.contactEmail,
    contactPhone: value.contactPhone,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parseCampaignDay(value: unknown): CampaignDay | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.dayNumber !== "number" ||
    !Number.isInteger(value.dayNumber) ||
    value.dayNumber < 1 ||
    value.dayNumber > 7 ||
    typeof value.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    typeof value.objective !== "string" ||
    typeof value.topic !== "string" ||
    typeof value.creativeBrief !== "string" ||
    typeof value.posterPrompt !== "string" ||
    typeof value.caption !== "string" ||
    !Array.isArray(value.hashtags) ||
    !value.hashtags.every((tag) => typeof tag === "string") ||
    typeof value.platform !== "string" ||
    typeof value.suggestedPublishingTime !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.suggestedPublishingTime) ||
    (value.status !== "draft" && value.status !== "ready")
  ) {
    return null;
  }
  return {
    id: value.id,
    dayNumber: value.dayNumber,
    date: value.date,
    objective: value.objective,
    topic: value.topic,
    creativeBrief: value.creativeBrief,
    posterPrompt: value.posterPrompt,
    caption: value.caption,
    hashtags: value.hashtags,
    platform: value.platform,
    suggestedPublishingTime: value.suggestedPublishingTime,
    status: value.status,
  };
}

function parseCampaign(value: unknown): Campaign | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.companyId !== "string" ||
    typeof value.title !== "string" ||
    typeof value.objective !== "string" ||
    typeof value.brief !== "string" ||
    typeof value.startDate !== "string" ||
    typeof value.endDate !== "string" ||
    typeof value.timeZone !== "string" ||
    value.generationState !== "ready" ||
    !Array.isArray(value.days) ||
    value.days.length !== 7 ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }
  const days = value.days.map(parseCampaignDay);
  if (days.some((day) => day === null)) return null;
  const dayNumbers = days.map((day) => day!.dayNumber);
  if (new Set(dayNumbers).size !== 7 || ![1, 2, 3, 4, 5, 6, 7].every((n) => dayNumbers.includes(n))) {
    return null;
  }
  return {
    id: value.id,
    companyId: value.companyId,
    title: value.title,
    objective: value.objective,
    brief: value.brief,
    startDate: value.startDate,
    endDate: value.endDate,
    timeZone: value.timeZone,
    generationState: "ready",
    days: days as CampaignDay[],
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parseUsageMetrics(value: unknown): UsageMetrics | null {
  if (
    !isRecord(value) ||
    typeof value.requestCount !== "number" ||
    !Number.isFinite(value.requestCount) ||
    typeof value.inputTokens !== "number" ||
    !Number.isFinite(value.inputTokens) ||
    typeof value.outputTokens !== "number" ||
    !Number.isFinite(value.outputTokens) ||
    typeof value.unitsConsumed !== "number" ||
    !Number.isFinite(value.unitsConsumed)
  ) {
    return null;
  }
  return {
    requestCount: value.requestCount,
    inputTokens: value.inputTokens,
    outputTokens: value.outputTokens,
    unitsConsumed: value.unitsConsumed,
  };
}

function parseUsageCosts(value: unknown): UsageCostByCurrency[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: UsageCostByCurrency[] = [];
  for (const cost of value) {
    if (
      !isRecord(cost) ||
      typeof cost.currency !== "string" ||
      !/^[A-Z]{3}$/.test(cost.currency) ||
      typeof cost.amount !== "string" ||
      !/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(cost.amount)
    ) {
      return null;
    }
    parsed.push({ currency: cost.currency, amount: cost.amount });
  }
  return parsed;
}

function parseUsageSummary(value: unknown): UsageSummary | null {
  if (!isRecord(value)) return null;
  const metrics = parseUsageMetrics(value.metrics);
  const providerCosts = parseUsageCosts(value.providerCosts);
  return metrics && providerCosts ? { metrics, providerCosts } : null;
}

function parseUsageDimensions(value: unknown): UsageDimensionSummary[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: UsageDimensionSummary[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.key !== "string") return null;
    const metrics = parseUsageMetrics(item.metrics);
    const providerCosts = parseUsageCosts(item.providerCosts);
    if (!metrics || !providerCosts) return null;
    parsed.push({ key: item.key, metrics, providerCosts });
  }
  return parsed;
}

function parseUsageTime(value: unknown): UsageTimeSummary[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: UsageTimeSummary[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.date !== "string") return null;
    const metrics = parseUsageMetrics(item.metrics);
    const providerCosts = parseUsageCosts(item.providerCosts);
    if (!metrics || !providerCosts) return null;
    parsed.push({ date: item.date, metrics, providerCosts });
  }
  return parsed;
}

function parseUsageBase(value: Record<string, unknown>) {
  if (
    !isRecord(value.period) ||
    typeof value.period.start !== "string" ||
    typeof value.period.end !== "string"
  ) {
    return null;
  }
  const company = parseCompanySummary(value.company);
  const summary = parseUsageSummary(value.summary);
  const byProvider = parseUsageDimensions(value.byProvider);
  const byService = parseUsageDimensions(value.byService);
  const byStatus = parseUsageDimensions(value.byStatus);
  const overTime = parseUsageTime(value.overTime);
  if (!company || !summary || !byProvider || !byService || !byStatus || !overTime) {
    return null;
  }
  return {
    period: { start: value.period.start, end: value.period.end },
    company,
    summary,
    byProvider,
    byService,
    byStatus,
    overTime,
  };
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");

  const currentUser = firebaseAuth?.currentUser;
  if (currentUser) {
    headers.set("Authorization", `Bearer ${await currentUser.getIdToken()}`);
  }

  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${env.VITE_API_BASE_URL}/${path.replace(/^\/+/, "")}`, {
    ...init,
    headers,
    signal: signal ?? init.signal,
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The API returned an invalid response.");
  }

  if (!response.ok) {
    if (response.status === 401 && firebaseAuth?.currentUser) {
      await signOut(firebaseAuth).catch(() => undefined);
    }

    const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
    throw new ApiError(
      typeof error.message === "string" ? error.message : "The request could not be completed.",
      response.status,
      typeof error.code === "string" ? error.code : "request_failed",
    );
  }

  if (!isRecord(payload) || !("data" in payload)) {
    throw new Error("The API returned an invalid response.");
  }

  return payload.data as T;
}

export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${env.VITE_API_BASE_URL}/health`, { signal });
  if (!response.ok) throw new Error(`Backend health check failed (${response.status}).`);

  const payload: unknown = await response.json();
  if (
    !isRecord(payload) ||
    payload.status !== "ok" ||
    typeof payload.service !== "string" ||
    typeof payload.timestamp !== "string" ||
    typeof payload.ready !== "boolean" ||
    typeof payload.environment !== "string" ||
    !isRecord(payload.database) ||
    !isDatabaseStatus(payload.database.status)
  ) {
    throw new Error("Backend returned an invalid health response.");
  }

  return {
    status: "ok",
    service: payload.service,
    timestamp: payload.timestamp,
    database: { status: payload.database.status },
    ready: payload.ready,
    environment: payload.environment,
  };
}

export async function getCurrentUser(signal?: AbortSignal): Promise<CurrentUser> {
  const value: unknown = await apiRequest("auth/me", {}, signal);
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.email !== "string" ||
    (value.displayName !== undefined && typeof value.displayName !== "string") ||
    typeof value.createdAt !== "string"
  ) {
    throw new Error("The API returned an invalid user profile.");
  }

  return {
    id: value.id,
    email: value.email,
    ...(typeof value.displayName === "string" ? { displayName: value.displayName } : {}),
    createdAt: value.createdAt,
  };
}

export async function getCompanies(signal?: AbortSignal): Promise<CompanySummary[]> {
  const value: unknown = await apiRequest("companies", {}, signal);
  if (!Array.isArray(value)) throw new Error("The API returned an invalid company list.");

  return value.map((company) => {
    const parsedCompany = parseCompanySummary(company);
    if (!parsedCompany) throw new Error("The API returned an invalid company record.");
    return parsedCompany;
  });
}

export async function updateAgencyIdentity(
  companyId: string,
  identity: { name: string; slug: string },
): Promise<CompanySummary> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}`,
    { method: "PATCH", body: JSON.stringify(identity) },
  );
  const company = parseCompanySummary(value);
  if (!company || company.type !== "agency") {
    throw new Error("The API returned an invalid agency record.");
  }
  return company;
}

export async function listAgencyClients(
  agencyId: string,
  signal?: AbortSignal,
): Promise<ClientCompanyProfile[]> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(agencyId)}/clients`,
    {},
    signal,
  );
  if (!Array.isArray(value)) throw new Error("The API returned an invalid client list.");
  return value.map((client) => {
    const profile = parseClientCompanyProfile(client);
    if (!profile) throw new Error("The API returned an invalid client record.");
    return profile;
  });
}

export async function getAgencyClient(
  agencyId: string,
  clientId: string,
  signal?: AbortSignal,
): Promise<ClientCompanyProfile> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(agencyId)}/clients/${encodeURIComponent(clientId)}`,
    {},
    signal,
  );
  const profile = parseClientCompanyProfile(value);
  if (!profile) throw new Error("The API returned an invalid client record.");
  return profile;
}

export async function createAgencyClient(
  agencyId: string,
  input: ClientCompanyInput,
): Promise<ClientCompanyProfile> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(agencyId)}/clients`,
    { method: "POST", body: JSON.stringify(input) },
  );
  const profile = parseClientCompanyProfile(value);
  if (!profile) throw new Error("The API returned an invalid client record.");
  return profile;
}

export async function updateAgencyClient(
  agencyId: string,
  clientId: string,
  input: Partial<ClientCompanyInput>,
): Promise<ClientCompanyProfile> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(agencyId)}/clients/${encodeURIComponent(clientId)}`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
  const profile = parseClientCompanyProfile(value);
  if (!profile) throw new Error("The API returned an invalid client record.");
  return profile;
}

export async function getCompanyBrandProfile(
  companyId: string,
  signal?: AbortSignal,
): Promise<BrandProfile | null> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/brand-profile`,
    {},
    signal,
  );
  if (value === null) return null;
  const profile = parseBrandProfile(value);
  if (!profile || profile.companyId !== companyId) {
    throw new Error("The API returned an invalid brand profile.");
  }
  return profile;
}

export async function createCompanyBrandProfile(
  companyId: string,
  input: BrandProfileInput,
): Promise<BrandProfile> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/brand-profile`,
    { method: "POST", body: JSON.stringify(input) },
  );
  const profile = parseBrandProfile(value);
  if (!profile || profile.companyId !== companyId) {
    throw new Error("The API returned an invalid brand profile.");
  }
  return profile;
}

export async function updateCompanyBrandProfile(
  companyId: string,
  input: BrandProfileInput,
): Promise<BrandProfile> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/brand-profile`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
  const profile = parseBrandProfile(value);
  if (!profile || profile.companyId !== companyId) {
    throw new Error("The API returned an invalid brand profile.");
  }
  return profile;
}

export async function generateCompanyAiTest(
  companyId: string,
  prompt: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<AiGenerationResult> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/ai/generate-test`,
    {
      method: "POST",
      headers: { "Idempotency-Key": operationId },
      body: JSON.stringify({ prompt }),
    },
    signal,
  );
  if (
    !isRecord(value) ||
    typeof value.text !== "string" ||
    !isRecord(value.usage) ||
    typeof value.usage.requestCount !== "number" ||
    !Number.isInteger(value.usage.requestCount) ||
    typeof value.usage.model !== "string"
  ) {
    throw new Error("The API returned an invalid AI generation response.");
  }
  const inputTokens = value.usage.inputTokens;
  const outputTokens = value.usage.outputTokens;
  if (
    (inputTokens !== undefined &&
      (typeof inputTokens !== "number" || !Number.isSafeInteger(inputTokens) || inputTokens < 0)) ||
    (outputTokens !== undefined &&
      (typeof outputTokens !== "number" || !Number.isSafeInteger(outputTokens) || outputTokens < 0))
  ) {
    throw new Error("The API returned invalid AI usage metadata.");
  }
  return {
    text: value.text,
    usage: {
      requestCount: value.usage.requestCount,
      model: value.usage.model,
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
    },
  };
}

function campaignPath(companyId: string, suffix = ""): string {
  return `companies/${encodeURIComponent(companyId)}/campaigns${suffix}`;
}

export async function listCompanyCampaigns(
  companyId: string,
  options: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<CampaignListResult> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  const query = params.size > 0 ? `?${params.toString()}` : "";
  const value: unknown = await apiRequest(`${campaignPath(companyId)}${query}`, {}, signal);
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("The API returned an invalid campaign list.");
  }
  const items = value.items.map(parseCampaign);
  if (items.some((campaign) => campaign === null || campaign.companyId !== companyId)) {
    throw new Error("The API returned an invalid campaign record.");
  }
  if (value.nextCursor !== undefined && typeof value.nextCursor !== "string") {
    throw new Error("The API returned an invalid campaign cursor.");
  }
  return {
    items: items as Campaign[],
    ...(typeof value.nextCursor === "string" ? { nextCursor: value.nextCursor } : {}),
  };
}

export async function createCompanyCampaign(
  companyId: string,
  input: CampaignCreateInput,
  operationId: string,
): Promise<Campaign> {
  const value: unknown = await apiRequest(campaignPath(companyId), {
    method: "POST",
    headers: { "Idempotency-Key": operationId },
    body: JSON.stringify(input),
  });
  const campaign = parseCampaign(value);
  if (!campaign || campaign.companyId !== companyId) {
    throw new Error("The API returned an invalid campaign.");
  }
  return campaign;
}

export async function getCompanyCampaign(
  companyId: string,
  campaignId: string,
  signal?: AbortSignal,
): Promise<Campaign> {
  const value: unknown = await apiRequest(
    campaignPath(companyId, `/${encodeURIComponent(campaignId)}`),
    {},
    signal,
  );
  const campaign = parseCampaign(value);
  if (!campaign || campaign.companyId !== companyId) {
    throw new Error("The API returned an invalid campaign.");
  }
  return campaign;
}

export async function updateCompanyCampaign(
  companyId: string,
  campaignId: string,
  input: CampaignUpdateInput,
): Promise<Campaign> {
  const value: unknown = await apiRequest(
    campaignPath(companyId, `/${encodeURIComponent(campaignId)}`),
    { method: "PATCH", body: JSON.stringify(input) },
  );
  const campaign = parseCampaign(value);
  if (!campaign || campaign.companyId !== companyId) {
    throw new Error("The API returned an invalid campaign.");
  }
  return campaign;
}

export async function updateCompanyCampaignDay(
  companyId: string,
  campaignId: string,
  dayId: string,
  input: CampaignDayUpdateInput,
): Promise<Campaign> {
  const value: unknown = await apiRequest(
    campaignPath(companyId, `/${encodeURIComponent(campaignId)}/days/${encodeURIComponent(dayId)}`),
    { method: "PATCH", body: JSON.stringify(input) },
  );
  const campaign = parseCampaign(value);
  if (!campaign || campaign.companyId !== companyId) {
    throw new Error("The API returned an invalid campaign.");
  }
  return campaign;
}

export async function regenerateCompanyCampaignDay(
  companyId: string,
  campaignId: string,
  dayId: string,
  operationId: string,
): Promise<Campaign> {
  const value: unknown = await apiRequest(
    campaignPath(
      companyId,
      `/${encodeURIComponent(campaignId)}/days/${encodeURIComponent(dayId)}/regenerate`,
    ),
    {
      method: "POST",
      headers: { "Idempotency-Key": operationId },
      body: JSON.stringify({}),
    },
  );
  const campaign = parseCampaign(value);
  if (!campaign || campaign.companyId !== companyId) {
    throw new Error("The API returned an invalid campaign.");
  }
  return campaign;
}

export async function getCompanyContext(
  companyId: string,
  signal?: AbortSignal,
): Promise<CompanyContext> {
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/context`,
    {},
    signal,
  );
  if (
    !isRecord(value) ||
    !isRecord(value.membership) ||
    !Array.isArray(value.permissions)
  ) {
    throw new Error("The API returned an invalid company context.");
  }

  const company = parseCompanySummary(value.company);
  const role = value.membership.role;
  const accessType = value.membership.accessType;
  if (
    !company ||
    typeof value.membership.userId !== "string" ||
    typeof role !== "string" ||
    !membershipRoles.includes(role as MembershipRole) ||
    (accessType !== "direct_membership" && accessType !== "agency_client_grant") ||
    !value.permissions.every(
      (permission): permission is CompanyPermission =>
        typeof permission === "string" && companyPermissions.includes(permission as CompanyPermission),
    )
  ) {
    throw new Error("The API returned an invalid company context.");
  }

  return {
    company,
    membership: {
      userId: value.membership.userId,
      role: role as MembershipRole,
      accessType,
    },
    permissions: value.permissions,
  };
}

export async function getCompanyUsage(
  companyId: string,
  period: string,
  signal?: AbortSignal,
): Promise<UsageReport> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new Error("The requested usage period is invalid.");
  }
  const value: unknown = await apiRequest(
    `companies/${encodeURIComponent(companyId)}/usage?period=${encodeURIComponent(period)}`,
    {},
    signal,
  );
  if (!isRecord(value)) throw new Error("The API returned an invalid usage report.");
  const base = parseUsageBase(value);
  if (!base) throw new Error("The API returned an invalid usage report.");

  if (value.scope === "company") {
    return { scope: "company", ...base };
  }
  if (
    value.scope === "agency_and_authorized_clients" &&
    (value.agencyUsage === null || parseUsageSummary(value.agencyUsage)) &&
    Array.isArray(value.authorizedClientUsage)
  ) {
    const authorizedClientUsage: AgencyUsageReport["authorizedClientUsage"] = [];
    for (const entry of value.authorizedClientUsage) {
      if (!isRecord(entry)) throw new Error("The API returned an invalid usage report.");
      const company = parseCompanySummary(entry.company);
      const summary = parseUsageSummary(entry.summary);
      if (!company || !summary || company.type !== "client") {
        throw new Error("The API returned an invalid usage report.");
      }
      authorizedClientUsage.push({ company, summary });
    }
    return {
      scope: "agency_and_authorized_clients",
      ...base,
      agencyUsage:
        value.agencyUsage === null ? null : parseUsageSummary(value.agencyUsage)!,
      authorizedClientUsage,
    };
  }

  throw new Error("The API returned an invalid usage report.");
}

export function currentBillingPeriod(now = new Date()): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${now.getUTCFullYear()}-${month}`;
}
