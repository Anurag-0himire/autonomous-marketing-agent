import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../src/app";
import { ROLE_PERMISSIONS } from "../src/authorization/permissions";
import {
  closeDatabase,
  connectDatabase,
  getDatabaseStatus,
  isDatabaseReady,
} from "../src/database/connection";
import { AgencyClientAccessModel } from "../src/models/agency-client-access.model";
import { AuditLogModel } from "../src/models/audit-log.model";
import { BrandProfileModel } from "../src/models/brand-profile.model";
import { CampaignModel } from "../src/models/campaign.model";
import { CampaignOperationModel } from "../src/models/campaign-operation.model";
import { CompanyMembershipModel } from "../src/models/company-membership.model";
import { CompanyModel } from "../src/models/company.model";
import { UsageEventModel } from "../src/models/usage-event.model";
import { UserModel } from "../src/models/user.model";
import { resolveCompanyContext } from "../src/authorization/company-access";
import {
  GeminiProviderAdapter,
  GeminiProviderError,
  type GeminiExecutor,
  type GeminiTextRequest,
} from "../src/integrations/gemini-provider";
import { AiService } from "../src/services/ai.service";
import { writeAuditEvent } from "../src/services/audit.service";
import { ensureCompanyMembership } from "../src/services/membership.service";
import { recordUsageEvent } from "../src/services/usage-recording.service";
import { InvalidFirebaseTokenError } from "../src/shared/errors";
import type { TokenVerifier } from "../src/types/auth";

const identities = new Map([
  ["owner-token", { uid: "agency-owner-uid", email: "OWNER@EXAMPLE.COM", name: "Agency Owner" }],
  ["admin-token", { uid: "agency-admin-uid", email: "admin@example.com", name: "Agency Admin" }],
  ["client-a-token", { uid: "client-a-uid", email: "a@example.com", name: "Client A User" }],
  ["client-b-token", { uid: "client-b-uid", email: "b@example.com", name: "Client B User" }],
  ["new-user-token", { uid: "new-user-uid", email: "NEW@EXAMPLE.COM", name: "New User" }],
]);

const verifyToken: TokenVerifier = async (token) => {
  const identity = identities.get(token);
  if (!identity) throw new InvalidFirebaseTokenError();
  return identity;
};

const app = createApp({
  verifyToken,
  bootstrapConfig: {
    enabled: true,
    agencyName: "Example Agency",
    agencySlug: "example-agency",
    ownerFirebaseUid: "agency-owner-uid",
  },
  enableRateLimits: false,
});

function createAiTestApp(executor: GeminiExecutor) {
  return createApp({
    verifyToken,
    bootstrapConfig: {
      enabled: true,
      agencyName: "Example Agency",
      agencySlug: "example-agency",
      ownerFirebaseUid: "agency-owner-uid",
    },
    enableRateLimits: false,
    aiService: new AiService(
      new GeminiProviderAdapter(
        { apiKey: "test-only-key", model: "test-gemini-model" },
        executor,
      ),
    ),
  });
}

function validCampaignOutput() {
  return JSON.stringify({
    days: Array.from({ length: 7 }, (_, index) => ({
      dayNumber: index + 1,
      objective: `Objective ${index + 1}`,
      topic: `Topic ${index + 1}`,
      creativeBrief: `A concise creative brief for day ${index + 1}.`,
      posterPrompt: `A brand-aware visual prompt for day ${index + 1}.`,
      caption: `A short caption for day ${index + 1}.`,
      hashtags: [`#AgentX${index + 1}`],
      platform: "Instagram",
      suggestedPublishingTime: "09:30",
    })),
  });
}

function validGeneratedDayOutput() {
  return JSON.stringify({
    objective: "Refresh the launch message.",
    topic: "A new product feature",
    creativeBrief: "Highlight one verified product benefit with a clear visual hierarchy.",
    posterPrompt: "Create a clean branded product poster with readable negative space.",
    caption: "Discover a helpful feature designed for your daily workflow.",
    hashtags: ["#ProductUpdate", "#Brand"],
    platform: "Instagram",
    suggestedPublishingTime: "10:15",
  });
}

let mongoServer: MongoMemoryServer;

async function clearDatabase() {
  await Promise.all([
    AgencyClientAccessModel.deleteMany({}),
    AuditLogModel.deleteMany({}),
    BrandProfileModel.deleteMany({}),
    CampaignOperationModel.deleteMany({}),
    CampaignModel.deleteMany({}),
    CompanyMembershipModel.deleteMany({}),
    CompanyModel.deleteMany({}),
    UserModel.deleteMany({}),
    UsageEventModel.collection.deleteMany({}),
  ]);
}

async function seedTenants() {
  const [owner, admin, clientAUser, clientBUser] = await UserModel.create([
    { firebaseUid: "agency-owner-uid", email: "owner@example.com" },
    { firebaseUid: "agency-admin-uid", email: "admin@example.com" },
    { firebaseUid: "client-a-uid", email: "a@example.com" },
    { firebaseUid: "client-b-uid", email: "b@example.com" },
  ]);
  const agency = await CompanyModel.create({
    name: "Example Agency",
    slug: "example-agency",
    type: "agency",
  });
  const clientA = await CompanyModel.create({
    name: "Client A",
    slug: "client-a",
    type: "client",
    agencyCompanyId: agency._id,
    industry: "Retail",
    description: "Client A business profile.",
    contactEmail: "a@example.com",
    contactPhone: "+1-555-0100",
    country: "United States",
    timeZone: "America/Los_Angeles",
  });
  const clientB = await CompanyModel.create({
    name: "Client B",
    slug: "client-b",
    type: "client",
    agencyCompanyId: agency._id,
  });

  await CompanyMembershipModel.create([
    { userId: owner._id, companyId: agency._id, role: "agency_owner" },
    { userId: admin._id, companyId: agency._id, role: "agency_admin" },
    { userId: clientAUser._id, companyId: clientA._id, role: "client_admin" },
    { userId: clientBUser._id, companyId: clientB._id, role: "client_viewer" },
  ]);
  await AgencyClientAccessModel.create({
    agencyCompanyId: agency._id,
    clientCompanyId: clientA._id,
    userId: admin._id,
    grantedByUserId: owner._id,
  });

  return { owner, admin, clientAUser, clientBUser, agency, clientA, clientB };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());
});

beforeEach(async () => {
  await clearDatabase();
});

after(async () => {
  await closeDatabase();
  await mongoServer.stop();
});

test("health reports application status separately from database readiness", async () => {
  const response = await request(app).get("/api/health").expect(200);
  assert.equal(response.body.status, "ok");
  assert.equal(response.body.database.status, "connected");
  assert.equal(response.body.ready, true);
});

test("authentication rejects missing and invalid tokens and synchronizes a verified user", async () => {
  await request(app).get("/api/auth/me").expect(401);
  await request(app).get("/api/auth/me").set("Authorization", "Bearer invalid-token").expect(401);
  await request(app).get("/api/auth/me").set("Authorization", "Bearer expired-token").expect(401);

  const response = await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer new-user-token")
    .expect(200);

  assert.equal(response.body.data.email, "new@example.com");
  assert.equal(response.body.data.displayName, "New User");
  assert.equal(await UserModel.countDocuments({ firebaseUid: "new-user-uid" }), 1);
  const companies = await request(app)
    .get("/api/companies")
    .set("Authorization", "Bearer new-user-token")
    .expect(200);
  assert.deepEqual(companies.body.data, []);
  assert.equal(await CompanyMembershipModel.countDocuments({}), 0);
});

test("company access is explicit and client tenants cannot cross into each other or the agency", async () => {
  const { agency, clientA, clientB } = await seedTenants();

  const agencyAdminContext = await request(app)
    .get(`/api/companies/${clientA.id}/context`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.equal(agencyAdminContext.body.data.membership.role, "agency_admin");
  assert.equal(agencyAdminContext.body.data.membership.accessType, "agency_client_grant");

  await request(app)
    .get(`/api/companies/${clientB.id}/context`)
    .set("Authorization", "Bearer admin-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${clientB.id}/context`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${agency.id}/context`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);

  const viewerContext = await request(app)
    .get(`/api/companies/${clientB.id}/context`)
    .set("Authorization", "Bearer client-b-token")
    .expect(200);
  assert.ok(viewerContext.body.data.permissions.includes("resources:read"));
  assert.ok(!viewerContext.body.data.permissions.includes("resources:write"));
});

test("company listing includes only direct memberships and explicitly granted agency clients", async () => {
  const { agency, clientA, clientB } = await seedTenants();
  const agencyResponse = await request(app)
    .get("/api/companies")
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.deepEqual(
    agencyResponse.body.data.map((company: { id: string }) => company.id).sort(),
    [agency.id, clientA.id].sort(),
  );

  const clientResponse = await request(app)
    .get("/api/companies")
    .set("Authorization", "Bearer client-a-token")
    .expect(200);
  assert.deepEqual(clientResponse.body.data.map((company: { id: string }) => company.id), [
    clientA.id,
  ]);
  assert.equal(clientResponse.body.data.some((company: { id: string }) => company.id === clientB.id), false);
});

test("brand profiles are tenant-scoped, validated, auditable, and unique per company", async () => {
  const { admin, clientAUser, clientBUser, agency, clientA, clientB } = await seedTenants();
  const input = {
    businessName: "Client A Brand",
    industry: "Retail",
    businessDescription: "A local retail company.",
    targetAudience: "Local families",
    targetLocations: ["Toronto", "Ontario"],
    brandVoice: "Friendly and practical",
    preferredLanguages: ["English", "French"],
    brandColors: ["#123abc", "#fff"],
    logoUrl: "https://assets.example.test/client-a/logo.png",
    visualStyle: "Clean and bright",
    productsAndServices: ["Home goods"],
    marketingGoals: ["Increase local awareness"],
    preferredPlatforms: ["Instagram", "Facebook"],
    websiteUrl: "https://client-a.example.test",
    contactEmail: "private-contact@example.test",
    contactPhone: "+1 (555) 010-2000",
  };

  await request(app)
    .post(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .send({ ...input, companyId: clientB.id })
    .expect(400);
  assert.equal(await BrandProfileModel.countDocuments({}), 0);

  const created = await request(app)
    .post(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .send(input)
    .expect(201);
  assert.equal(created.body.data.companyId, clientA.id);
  assert.deepEqual(created.body.data.targetLocations, input.targetLocations);
  assert.deepEqual(created.body.data.brandColors, input.brandColors);
  assert.equal(created.body.data.contactEmail, input.contactEmail);

  const retrieved = await request(app)
    .get(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .expect(200);
  assert.equal(retrieved.body.data.id, created.body.data.id);

  await request(app)
    .post(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .send(input)
    .expect(409);
  assert.equal(await BrandProfileModel.countDocuments({ companyId: clientA._id }), 1);

  const agencyUpdate = await request(app)
    .patch(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer admin-token")
    .send({ businessDescription: "Updated by an agency member explicitly authorized for this client." })
    .expect(200);
  assert.equal(
    agencyUpdate.body.data.businessDescription,
    "Updated by an agency member explicitly authorized for this client.",
  );
  assert.equal(agencyUpdate.body.data.industry, input.industry);
  assert.deepEqual(agencyUpdate.body.data.brandColors, input.brandColors);
  assert.equal(agencyUpdate.body.data.contactEmail, input.contactEmail);
  assert.equal(
    await BrandProfileModel.countDocuments({ companyId: clientA._id }),
    1,
  );
  const updateAudit = await AuditLogModel.findOne({
    companyId: clientA._id,
    action: "brand_profile_updated",
  });
  assert.equal(updateAudit?.metadata.changedFields, "businessDescription");
  assert.equal(JSON.stringify(updateAudit?.metadata).includes(input.contactEmail), false);
  const createAudit = await AuditLogModel.findOne({
    companyId: clientA._id,
    action: "brand_profile_created",
  });
  assert.ok(createAudit);
  assert.equal(JSON.stringify(createAudit?.metadata).includes(input.contactEmail), false);

  await request(app)
    .get(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-b-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer owner-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${clientB.id}/brand-profile`)
    .set("Authorization", "Bearer admin-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${agency.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(app)
    .post(`/api/companies/${agency.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .send({ businessName: "Spoofed Agency" })
    .expect(404);

  const viewerRead = await request(app)
    .get(`/api/companies/${clientB.id}/brand-profile`)
    .set("Authorization", "Bearer client-b-token")
    .expect(200);
  assert.equal(viewerRead.body.data, null);
  await request(app)
    .post(`/api/companies/${clientB.id}/brand-profile`)
    .set("Authorization", "Bearer client-b-token")
    .send({ businessName: "Viewer Cannot Create" })
    .expect(403);
  await request(app)
    .patch(`/api/companies/${clientB.id}/brand-profile`)
    .set("Authorization", "Bearer client-b-token")
    .send({ businessName: "Viewer Cannot Update" })
    .expect(403);

  await request(app)
    .post(`/api/companies/${agency.id}/brand-profile`)
    .set("Authorization", "Bearer owner-token")
    .send({ ...input, businessName: "Agency Brand" })
    .expect(201);
  const agencyRead = await request(app)
    .get(`/api/companies/${agency.id}/brand-profile`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.equal(agencyRead.body.data.businessName, "Agency Brand");

  await request(app)
    .post(`/api/companies/${clientA.id}/brand-profile`)
    .set("Authorization", "Bearer client-a-token")
    .send({ ...input, brandColors: ["blue"] })
    .expect(400);
});

test("agency renaming is owner-only and preserves the existing company and relationships", async () => {
  const { owner, admin, agency, clientA } = await seedTenants();
  const adminClientContext = await resolveCompanyContext(
    { user: admin },
    clientA.id,
  );
  await recordUsageEvent(adminClientContext, {
    provider: "meta",
    service: "publishing",
    operation: "publish",
    status: "succeeded",
    operationId: "rename-preservation-usage",
  });
  const membershipIdsBefore = (
    await CompanyMembershipModel.find({ companyId: agency._id }).select("_id").lean()
  ).map((membership) => membership._id.toString()).sort();
  const accessGrantIdsBefore = (
    await AgencyClientAccessModel.find({ agencyCompanyId: agency._id }).select("_id").lean()
  ).map((grant) => grant._id.toString()).sort();

  await request(app)
    .patch(`/api/companies/${agency.id}`)
    .set("Authorization", "Bearer admin-token")
    .send({ name: "Renamed Agency", slug: "renamed-agency" })
    .expect(403);

  const response = await request(app)
    .patch(`/api/companies/${agency.id}`)
    .set("Authorization", "Bearer owner-token")
    .send({ name: "AgentX", slug: "agentx" })
    .expect(200);
  assert.equal(response.body.data.id, agency.id);
  assert.equal(response.body.data.name, "AgentX");
  assert.equal(response.body.data.slug, "agentx");

  const updatedAgency = await CompanyModel.findById(agency._id);
  assert.equal(updatedAgency?.name, "AgentX");
  assert.equal(updatedAgency?.slug, "agentx");
  assert.deepEqual(
    (await CompanyMembershipModel.find({ companyId: agency._id }).select("_id").lean())
      .map((membership) => membership._id.toString())
      .sort(),
    membershipIdsBefore,
  );
  assert.deepEqual(
    (await AgencyClientAccessModel.find({ agencyCompanyId: agency._id }).select("_id").lean())
      .map((grant) => grant._id.toString())
      .sort(),
    accessGrantIdsBefore,
  );
  assert.equal(
    await UsageEventModel.countDocuments({ operationId: "rename-preservation-usage" }),
    1,
  );
  const audit = await AuditLogModel.findOne({
    companyId: agency._id,
    action: "agency_identity_updated",
  });
  assert.equal(audit?.metadata.slug, "agentx");
  assert.equal(audit?.resourceId, agency.id);

  const duplicateSlug = await CompanyModel.create({
    name: "Occupied",
    slug: "occupied",
    type: "client",
    agencyCompanyId: agency._id,
  });
  await request(app)
    .patch(`/api/companies/${agency.id}`)
    .set("Authorization", "Bearer owner-token")
    .send({ name: "AgentX", slug: duplicateSlug.slug })
    .expect(409);
  assert.equal((await CompanyModel.findById(agency._id))?.slug, "agentx");
});

test("client creation validates input, creates an explicit grant, and does not create fake memberships", async () => {
  const { owner, admin, agency, clientA } = await seedTenants();
  const clientInput = {
    name: "North Star Cafe",
    industry: "Hospitality",
    description: "Independent neighborhood cafe.",
    contactEmail: "TEAM@NORTHSTAR.EXAMPLE",
    contactPhone: "+1-555-0101",
    website: "https://northstar.example",
    country: "United States",
    timeZone: "America/Los_Angeles",
  };

  await request(app)
    .post(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer client-a-token")
    .send(clientInput)
    .expect(404);
  await request(app)
    .post(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer owner-token")
    .send({ ...clientInput, agencyCompanyId: clientA.id })
    .expect(400);

  const membershipsBefore = await CompanyMembershipModel.countDocuments({});
  const response = await request(app)
    .post(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer owner-token")
    .send(clientInput)
    .expect(201);
  const created = await CompanyModel.findById(response.body.data.id);
  assert.ok(created);
  assert.equal(created?.type, "client");
  assert.equal(created?.name, clientInput.name);
  assert.equal(created?.slug, "north-star-cafe");
  assert.equal(created?.agencyCompanyId?.toString(), agency.id);
  assert.equal(created?.contactEmail, "team@northstar.example");
  assert.equal(await CompanyMembershipModel.countDocuments({}), membershipsBefore);
  assert.equal(
    await AgencyClientAccessModel.countDocuments({
      agencyCompanyId: agency._id,
      clientCompanyId: created?._id,
      userId: owner._id,
      grantedByUserId: owner._id,
    }),
    1,
  );

  const audit = await AuditLogModel.findOne({
    action: "client_company_created",
    resourceId: response.body.data.id,
  });
  assert.ok(audit);
  assert.equal(JSON.stringify(audit?.metadata).includes(clientInput.contactEmail), false);

  const adminCreated = await request(app)
    .post(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer admin-token")
    .send(clientInput)
    .expect(201);
  assert.equal(adminCreated.body.data.slug, "north-star-cafe-2");
  assert.equal(
    await AgencyClientAccessModel.countDocuments({
      agencyCompanyId: agency._id,
      clientCompanyId: adminCreated.body.data.id,
      userId: admin._id,
    }),
    1,
  );

  const list = await request(app)
    .get(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer owner-token")
    .expect(200);
  assert.deepEqual(list.body.data.map((client: { id: string }) => client.id), [
    response.body.data.id,
  ]);
  const adminList = await request(app)
    .get(`/api/companies/${agency.id}/clients`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.deepEqual(
    adminList.body.data.map((client: { id: string }) => client.id).sort(),
    [clientA.id, adminCreated.body.data.id].sort(),
  );
});

test("client details and edits require explicit agency-client access", async () => {
  const { agency, clientA, clientB } = await seedTenants();
  const clientUpdate = {
    name: "Client A Updated",
    industry: "Retail",
    description: "Updated business profile.",
    contactEmail: "updated@example.com",
    contactPhone: "+1-555-0102",
    website: "",
    country: "Canada",
    timeZone: "America/Toronto",
  };

  await request(app)
    .get(`/api/companies/${agency.id}/clients/${clientA.id}`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${agency.id}/clients/${clientB.id}`)
    .set("Authorization", "Bearer admin-token")
    .expect(404);
  await request(app)
    .patch(`/api/companies/${agency.id}/clients/${clientB.id}`)
    .set("Authorization", "Bearer admin-token")
    .send({ name: "Unauthorized edit" })
    .expect(404);
  await request(app)
    .patch(`/api/companies/${agency.id}/clients/${clientA.id}`)
    .set("Authorization", "Bearer client-a-token")
    .send({ name: "Client user edit" })
    .expect(404);

  const details = await request(app)
    .get(`/api/companies/${agency.id}/clients/${clientA.id}`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.equal(details.body.data.id, clientA.id);
  assert.equal(details.body.data.contactEmail, "a@example.com");

  const response = await request(app)
    .patch(`/api/companies/${agency.id}/clients/${clientA.id}`)
    .set("Authorization", "Bearer admin-token")
    .send(clientUpdate)
    .expect(200);
  assert.equal(response.body.data.name, clientUpdate.name);
  assert.equal(response.body.data.website, "");
  const updatedClient = await CompanyModel.findById(clientA._id);
  assert.equal(updatedClient?.agencyCompanyId?.toString(), agency.id);
  assert.equal(updatedClient?.type, "client");

  const audit = await AuditLogModel.findOne({
    companyId: clientA._id,
    action: "client_company_updated",
  });
  assert.equal(audit?.metadata.changedFields, "name,industry,description,contactEmail,contactPhone,website,country,timeZone");
  assert.equal(JSON.stringify(audit?.metadata).includes(clientUpdate.contactEmail), false);
});

test("usage access is restricted to direct memberships and explicitly granted agency clients", async () => {
  const { owner, admin, clientAUser, agency, clientA, clientB } = await seedTenants();
  await AgencyClientAccessModel.create({
    agencyCompanyId: agency._id,
    clientCompanyId: clientA._id,
    userId: owner._id,
    grantedByUserId: owner._id,
  });
  const clientAContext = await resolveCompanyContext({ user: clientAUser }, clientA.id);
  const adminClientContext = await resolveCompanyContext({ user: admin }, clientA.id);
  const ownerAgencyContext = await resolveCompanyContext({ user: owner }, agency.id);

  await recordUsageEvent(clientAContext, {
    provider: "gemini",
    service: "text-generation",
    operation: "generate",
    status: "succeeded",
    operationId: "client-a-usage-1",
    inputTokens: 120,
    outputTokens: 40,
    unitsConsumed: 1,
  }, {
    actualProviderCost: { amount: 0.0001, currency: "USD" },
  });
  await recordUsageEvent(adminClientContext, {
    provider: "meta",
    service: "publishing",
    operation: "publish",
    status: "failed",
    operationId: "client-a-usage-2",
    unitsConsumed: 1,
  });
  await recordUsageEvent(ownerAgencyContext, {
    provider: "whatsapp",
    service: "messaging",
    operation: "send",
    status: "succeeded",
    operationId: "agency-usage-1",
    unitsConsumed: 2,
  });

  const clientUsage = await request(app)
    .get(`/api/companies/${clientA.id}/usage?period=${new Date().toISOString().slice(0, 7)}`)
    .set("Authorization", "Bearer client-a-token")
    .expect(200);
  assert.equal(clientUsage.body.data.scope, "company");
  assert.equal(clientUsage.body.data.summary.metrics.requestCount, 2);
  assert.deepEqual(clientUsage.body.data.summary.providerCosts, [
    { currency: "USD", amount: "0.00010000" },
  ]);
  assert.equal("authorizedClientUsage" in clientUsage.body.data, false);

  await request(app)
    .get(`/api/companies/${clientB.id}/usage`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${agency.id}/usage`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(app)
    .get(`/api/companies/${clientB.id}/usage`)
    .set("Authorization", "Bearer admin-token")
    .expect(404);

  const agencyUsage = await request(app)
    .get(`/api/companies/${agency.id}/usage?period=${new Date().toISOString().slice(0, 7)}`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  assert.equal(agencyUsage.body.data.scope, "agency_and_authorized_clients");
  assert.equal(agencyUsage.body.data.summary.metrics.requestCount, 2);
  assert.equal(agencyUsage.body.data.agencyUsage, null);
  assert.deepEqual(
    agencyUsage.body.data.authorizedClientUsage.map(
      (entry: { company: { id: string } }) => entry.company.id,
    ),
    [clientA.id],
  );

  const ownerUsage = await request(app)
    .get(`/api/companies/${agency.id}/usage?period=${new Date().toISOString().slice(0, 7)}`)
    .set("Authorization", "Bearer owner-token")
    .expect(200);
  assert.equal(ownerUsage.body.data.summary.metrics.requestCount, 3);
  assert.equal(ownerUsage.body.data.agencyUsage.metrics.requestCount, 1);
});

test("usage recording is append-only, idempotent and uses only verified pricing", async () => {
  const { clientAUser, clientA } = await seedTenants();
  const context = await resolveCompanyContext({ user: clientAUser }, clientA.id);
  const input = {
    provider: "gemini",
    service: "text-generation",
    operation: "generate",
    status: "succeeded" as const,
    operationId: "gemini-request-1",
    inputTokens: 1_000,
    outputTokens: 1_000,
    unitsConsumed: 0,
    metadata: { model: "gemini-2.0-flash", region: "us-central1" },
  };
  const pricingRules = [
    {
      provider: "gemini",
      service: "text-generation",
      version: "verified-2026-01",
      source: "provider-pricing-documentation",
      verified: true as const,
      currency: "USD",
      inputTokenCostPerMillion: 1.25,
      outputTokenCostPerMillion: 2.5,
    },
  ];

  const first = await recordUsageEvent(context, input, { pricingRules });
  const retry = await recordUsageEvent(context, input, { pricingRules });
  assert.equal(first.created, true);
  assert.equal(retry.created, false);
  assert.equal(first.event.providerCost?.toString(), "0.00375000");
  assert.equal(first.event.costSource, "configured_pricing");
  assert.equal(first.event.pricingVersion, "verified-2026-01");
  assert.equal(await UsageEventModel.countDocuments({ companyId: clientA._id }), 1);

  await assert.rejects(
    recordUsageEvent(context, { ...input, outputTokens: 1_001 }, { pricingRules }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "usage_idempotency_conflict",
  );
  await assert.rejects(
    recordUsageEvent(context, {
      ...input,
      operationId: "unsafe-metadata",
      metadata: { messageBody: "private content" },
    }),
    /Unrecognized key/,
  );
  await assert.rejects(
    UsageEventModel.updateOne({ _id: first.event._id }, { $set: { status: "failed" } }),
    /append-only/,
  );

  const noCost = await recordUsageEvent(context, {
    ...input,
    operationId: "no-verified-price",
    provider: "unconfigured-provider",
  });
  assert.equal(noCost.event.providerCost, undefined);
  assert.equal(noCost.event.currency, undefined);

  await assert.rejects(
    recordUsageEvent(
      context,
      Object.assign({}, input, {
        operationId: "browser-company-id",
        companyId: "507f1f77bcf86cd799439099",
      }) as Parameters<typeof recordUsageEvent>[1],
    ),
    /Unrecognized key/,
  );
  await request(app)
    .post(`/api/companies/${clientA.id}/usage`)
    .set("Authorization", "Bearer client-a-token")
    .send({
      provider: "gemini",
      operationId: "browser-cost",
      providerCost: 999,
      currency: "USD",
    })
    .expect(404);
});

test("membership role compatibility and duplicate constraints are enforced", async () => {
  const { owner, agency, clientA } = await seedTenants();
  await assert.rejects(
    ensureCompanyMembership(owner._id, agency._id, "editor"),
    /Membership role is not compatible/,
  );

  await assert.rejects(
    CompanyMembershipModel.create({
      userId: owner._id,
      companyId: agency._id,
      role: "agency_owner",
    }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000,
  );

  await assert.rejects(
    CompanyModel.create({
      name: "Missing Agency",
      slug: "missing-agency",
      type: "client",
    }),
    /Client companies must reference their agency company/,
  );
  assert.equal(clientA.type, "client");
});

test("role permissions are centralized and deny administrative actions by default", () => {
  assert.ok(ROLE_PERMISSIONS.agency_owner.includes("agency:owner-only"));
  assert.ok(!ROLE_PERMISSIONS.agency_admin.includes("agency:owner-only"));
  assert.ok(ROLE_PERMISSIONS.editor.includes("resources:write"));
  assert.ok(!ROLE_PERMISSIONS.editor.includes("membership:manage"));
  assert.ok(ROLE_PERMISSIONS.analyst.includes("resources:read"));
  assert.ok(!ROLE_PERMISSIONS.analyst.includes("resources:write"));
  assert.ok(ROLE_PERMISSIONS.support.includes("resources:read"));
  assert.ok(!ROLE_PERMISSIONS.support.includes("resources:write"));
  assert.ok(ROLE_PERMISSIONS.client_admin.includes("membership:manage"));
  assert.ok(!ROLE_PERMISSIONS.client_viewer.includes("resources:write"));
  assert.ok(ROLE_PERMISSIONS.client_viewer.includes("usage:view"));
  assert.ok(ROLE_PERMISSIONS.agency_admin.includes("agency:usage:clients:view"));
  assert.ok(!ROLE_PERMISSIONS.agency_admin.includes("agency:usage:aggregate"));
  assert.ok(ROLE_PERMISSIONS.agency_admin.includes("agency:clients:create"));
  assert.ok(ROLE_PERMISSIONS.agency_admin.includes("agency:clients:view"));
});

test("Gemini adapter requires server configuration and normalizes provider responses", async () => {
  let invoked = false;
  const missingKeyAdapter = new GeminiProviderAdapter(
    { model: "test-gemini-model" },
    async () => {
      invoked = true;
      return { text: "unused", model: "unused" };
    },
  );
  await assert.rejects(
    missingKeyAdapter.generateText({
      systemInstruction: "Write clearly.",
      userPrompt: "Create a headline.",
      generationConfig: { maxOutputTokens: 100 },
    }),
    (error: unknown) =>
      error instanceof GeminiProviderError && error.kind === "not_configured",
  );
  assert.equal(invoked, false);

  let receivedModel = "";
  const configuredAdapter = new GeminiProviderAdapter(
    { apiKey: "test-only-key", model: "configured-test-model" },
    async (config, request) => {
      receivedModel = config.model;
      assert.equal(request.generationConfig.maxOutputTokens, 100);
      return {
        text: "A tested response",
        model: "ignored-response-model",
        inputTokens: 12,
        outputTokens: 7,
        completionStatus: "completed",
      };
    },
  );
  const result = await configuredAdapter.generateText({
    systemInstruction: "Write clearly.",
    userPrompt: "Create a headline.",
    generationConfig: { maxOutputTokens: 100 },
  });
  assert.equal(receivedModel, "configured-test-model");
  assert.equal(result.model, "configured-test-model");
  assert.equal(result.inputTokens, 12);
  assert.equal(result.outputTokens, 7);
  assert.equal(result.completionStatus, "completed");

  const invalidResponseAdapter = new GeminiProviderAdapter(
    { apiKey: "test-only-key", model: "configured-test-model" },
    async () => ({ text: "  ", model: "configured-test-model", inputTokens: 2 }),
  );
  await assert.rejects(
    invalidResponseAdapter.generateText({
      systemInstruction: "Write clearly.",
      userPrompt: "Create a headline.",
      generationConfig: { maxOutputTokens: 100 },
    }),
    (error: unknown) =>
      error instanceof GeminiProviderError && error.kind === "invalid_response",
  );

  const networkFailureAdapter = new GeminiProviderAdapter(
    { apiKey: "test-only-key", model: "configured-test-model" },
    async () => {
      throw new Error("network failure");
    },
  );
  await assert.rejects(
    networkFailureAdapter.generateText({
      systemInstruction: "Write clearly.",
      userPrompt: "Create a headline.",
      generationConfig: { maxOutputTokens: 100 },
    }),
    (error: unknown) =>
      error instanceof GeminiProviderError && error.kind === "network_failure",
  );
});

test("brand-aware Gemini endpoint scopes context, meters success, and enforces idempotency", async () => {
  const { admin, clientAUser, clientBUser, agency, clientA, clientB } = await seedTenants();
  await BrandProfileModel.create([
    {
      companyId: clientA._id,
      businessName: "A Brand Reference",
      industry: "Retail",
      businessDescription: "A products for local families.",
    },
    {
      companyId: clientB._id,
      businessName: "B PRIVATE BRAND REFERENCE",
      industry: "Finance",
    },
  ]);
  const providerRequests: Array<{ systemInstruction: string; userPrompt: string }> = [];
  const testApp = createAiTestApp(async (_config, providerRequest) => {
    providerRequests.push(providerRequest);
    return {
      text: "A generated marketing message.",
      model: "ignored-model",
      inputTokens: 18,
      outputTokens: 11,
    };
  });

  const response = await request(testApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000001")
    .send({ prompt: "Write a short product introduction." })
    .expect(200);
  assert.equal(response.body.data.text, "A generated marketing message.");
  assert.equal(response.body.data.usage.inputTokens, 18);
  assert.equal(response.body.data.usage.outputTokens, 11);
  assert.equal(providerRequests.length, 1);
  assert.doesNotMatch(providerRequests[0]!.systemInstruction, /Brand Reference/);
  assert.match(providerRequests[0]!.userPrompt, /A Brand Reference/);
  assert.doesNotMatch(providerRequests[0]!.userPrompt, /B PRIVATE BRAND REFERENCE/);
  assert.match(providerRequests[0]!.userPrompt, /Write a short product introduction/);

  const recorded = await UsageEventModel.findOne({
    companyId: clientA._id,
    operationId: "brand-aware-test:00000000-0000-4000-8000-000000000001",
  });
  assert.ok(recorded);
  assert.equal(recorded.provider, "gemini");
  assert.equal(recorded.status, "succeeded");
  assert.equal(recorded.requestCount, 1);
  assert.equal(recorded.inputTokens, 18);
  assert.equal(recorded.outputTokens, 11);
  assert.equal(recorded.providerCost, undefined);
  assert.equal(JSON.stringify(recorded.metadata).includes("product introduction"), false);
  assert.equal(JSON.stringify(recorded.metadata).includes("A generated marketing message"), false);

  await request(testApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000001")
    .send({ prompt: "Write a short product introduction." })
    .expect(409);
  assert.equal(providerRequests.length, 1);
  assert.equal(await UsageEventModel.countDocuments({ companyId: clientA._id }), 1);

  await request(testApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000002")
    .send({ prompt: "Write a post.", companyId: clientB.id, brandProfile: { businessName: "Spoof" } })
    .expect(400);
  await request(testApp)
    .post(`/api/companies/${clientB.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000003")
    .send({ prompt: "Write a post." })
    .expect(404);
  await request(testApp)
    .post(`/api/companies/${agency.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000004")
    .send({ prompt: "Write a post." })
    .expect(404);
  await request(testApp)
    .post(`/api/companies/${clientB.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-b-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000005")
    .send({ prompt: "Write a post." })
    .expect(403);

  await request(testApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer admin-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000006")
    .send({ prompt: "Write for an authorized client." })
    .expect(200);
  await request(testApp)
    .post(`/api/companies/${clientB.id}/ai/generate-test`)
    .set("Authorization", "Bearer admin-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000007")
    .send({ prompt: "Write for an unauthorized client." })
    .expect(404);
  assert.ok(admin);
  assert.ok(clientAUser);
  assert.ok(clientBUser);
});

test("AI request validation, missing brand profiles, and failed provider calls are handled safely", async () => {
  const { clientA } = await seedTenants();
  const successfulTestApp = createAiTestApp(async () => ({
    text: "A generated response.",
    model: "ignored-model",
    inputTokens: 4,
    outputTokens: 3,
  }));
  await request(successfulTestApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000008")
    .send({ prompt: "Write a post." })
    .expect(409);

  await BrandProfileModel.create({
    companyId: clientA._id,
    businessName: "Client A Brand",
  });
  const unconfiguredApp = createApp({
    verifyToken,
    bootstrapConfig: {
      enabled: true,
      agencyName: "Example Agency",
      agencySlug: "example-agency",
      ownerFirebaseUid: "agency-owner-uid",
    },
    enableRateLimits: false,
    aiService: new AiService(
      new GeminiProviderAdapter({ model: "test-gemini-model" }),
    ),
  });
  const unconfigured = await request(unconfiguredApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000011")
    .send({ prompt: "Write a post." })
    .expect(503);
  assert.equal(unconfigured.body.error.code, "ai_provider_not_configured");
  assert.equal(await UsageEventModel.countDocuments({}), 0);

  await request(successfulTestApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000009")
    .send({ prompt: "   " })
    .expect(400);
  await request(successfulTestApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .send({ prompt: "Write a post." })
    .expect(400);
  assert.equal(await UsageEventModel.countDocuments({}), 0);

  const failedTestApp = createAiTestApp(async () => {
    throw Object.assign(new Error("provider rejected test-only-key"), { status: 429 });
  });
  const failure = await request(failedTestApp)
    .post(`/api/companies/${clientA.id}/ai/generate-test`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000010")
    .send({ prompt: "Write a post." })
    .expect(429);
  assert.doesNotMatch(JSON.stringify(failure.body), /test-only-key|provider rejected/);
  const failedUsage = await UsageEventModel.findOne({
    companyId: clientA._id,
    operationId: "brand-aware-test:00000000-0000-4000-8000-000000000010",
  });
  assert.ok(failedUsage);
  assert.equal(failedUsage.status, "failed");
  assert.equal(failedUsage.requestCount, 1);
  assert.equal(failedUsage.providerCost, undefined);
});

test("campaigns generate seven validated days, persist per tenant, and support CRUD", async () => {
  const { admin, clientAUser, clientBUser, agency, clientA, clientB } = await seedTenants();
  await BrandProfileModel.create({
    companyId: clientA._id,
    businessName: "Client A Campaign Brand",
    industry: "Retail",
    preferredPlatforms: ["Instagram"],
  });
  await BrandProfileModel.create({
    companyId: clientB._id,
    businessName: "Client B Private Campaign Brand",
    industry: "Finance",
  });
  let providerCalls = 0;
  const providerPrompts: string[] = [];
  const providerRequests: GeminiTextRequest[] = [];
  const testApp = createAiTestApp(async (_config, providerRequest) => {
    providerCalls += 1;
    providerPrompts.push(providerRequest.userPrompt);
    providerRequests.push(providerRequest);
    return {
      text: validCampaignOutput(),
      model: "test-campaign-model",
      inputTokens: 120,
      outputTokens: 500,
    };
  });
  const input = {
    title: "Spring launch",
    objective: "Introduce the new product line to local customers.",
    brief: "Keep copy concise and use the saved brand voice.",
    startDate: "2026-03-04",
  };
  const created = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000101")
    .send(input)
    .expect(201);

  const campaign = created.body.data;
  assert.equal(campaign.companyId, clientA.id);
  assert.equal(campaign.generationState, "ready");
  assert.equal(campaign.days.length, 7);
  assert.equal(campaign.startDate, "2026-03-04");
  assert.equal(campaign.endDate, "2026-03-10");
  assert.equal(campaign.timeZone, "America/Los_Angeles");
  assert.deepEqual(campaign.days.map((day: { dayNumber: number }) => day.dayNumber), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(campaign.days.map((day: { date: string }) => day.date), [
    "2026-03-04",
    "2026-03-05",
    "2026-03-06",
    "2026-03-07",
    "2026-03-08",
    "2026-03-09",
    "2026-03-10",
  ]);
  assert.ok(campaign.days.every((day: { status: string }) => day.status === "draft"));
  assert.equal(providerCalls, 1);
  assert.match(providerPrompts[0]!, /Client A Campaign Brand/);
  assert.doesNotMatch(providerPrompts[0]!, /Client B Private Campaign Brand/);
  assert.match(providerPrompts[0]!, /exactly 7 entries/);
  assert.match(providerPrompts[0]!, /dayNumber.*1 through 7.*exactly once/);
  assert.match(providerPrompts[0]!, /#hashtag/);
  assert.match(providerPrompts[0]!, /HH:mm/);
  const structuredSchema = providerRequests[0]!.responseFormat!.schema;
  const rootProperties = structuredSchema.properties as Record<string, unknown>;
  const daysSchema = rootProperties.days as Record<string, unknown>;
  const daySchema = daysSchema.items as Record<string, unknown>;
  const dayProperties = daySchema.properties as Record<string, Record<string, unknown>>;
  const hashtagsSchema = dayProperties.hashtags!;
  const hashtagSchema = dayProperties.hashtags!.items as Record<string, unknown>;
  assert.equal(daysSchema.minItems, 7);
  assert.equal(daysSchema.maxItems, 7);
  assert.equal(structuredSchema.additionalProperties, false);
  assert.equal(daySchema.additionalProperties, false);
  assert.deepEqual(daySchema.required, [
    "dayNumber",
    "objective",
    "topic",
    "creativeBrief",
    "posterPrompt",
    "caption",
    "hashtags",
    "platform",
    "suggestedPublishingTime",
  ]);
  assert.equal(dayProperties.dayNumber!.minimum, 1);
  assert.equal(dayProperties.dayNumber!.maximum, 7);
  assert.equal(dayProperties.objective!.minLength, 1);
  assert.equal(dayProperties.objective!.maxLength, 240);
  assert.equal(dayProperties.topic!.maxLength, 240);
  assert.equal(dayProperties.creativeBrief!.maxLength, 1200);
  assert.equal(dayProperties.posterPrompt!.maxLength, 1200);
  assert.equal(dayProperties.caption!.maxLength, 3000);
  assert.equal(dayProperties.platform!.minLength, 1);
  assert.equal(dayProperties.platform!.maxLength, 80);
  assert.equal(hashtagsSchema.maxItems, 15);
  assert.equal(hashtagSchema.minLength, 2);
  assert.equal(hashtagSchema.maxLength, 60);
  assert.equal(
    hashtagSchema.pattern,
    /^#[\p{L}\p{N}_]+$/u.source,
  );
  assert.equal(
    (dayProperties.suggestedPublishingTime as Record<string, unknown>).pattern,
    /^(?:[01]\d|2[0-3]):[0-5]\d$/u.source,
  );
  assert.equal(
    await UsageEventModel.countDocuments({
      companyId: clientA._id,
      operationId: "campaign-plan:00000000-0000-4000-8000-000000000101",
      status: "succeeded",
    }),
    1,
  );
  assert.equal(
    await AuditLogModel.countDocuments({
      companyId: clientA._id,
      action: "campaign_created",
      resourceId: campaign.id,
    }),
    1,
  );

  const duplicate = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000101")
    .send(input)
    .expect(200);
  assert.equal(duplicate.body.data.id, campaign.id);
  assert.equal(providerCalls, 1);

  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000101")
    .send({ ...input, title: "Different input" })
    .expect(409);

  const list = await request(testApp)
    .get(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .expect(200);
  assert.equal(list.body.data.items.length, 1);
  assert.equal(list.body.data.items[0].id, campaign.id);

  const detail = await request(testApp)
    .get(`/api/companies/${clientA.id}/campaigns/${campaign.id}`)
    .set("Authorization", "Bearer client-a-token")
    .expect(200);
  assert.equal(detail.body.data.days.length, 7);

  const updatedCampaign = await request(testApp)
    .patch(`/api/companies/${clientA.id}/campaigns/${campaign.id}`)
    .set("Authorization", "Bearer client-a-token")
    .send({ title: "Spring launch updated" })
    .expect(200);
  assert.equal(updatedCampaign.body.data.title, "Spring launch updated");
  assert.equal(
    await AuditLogModel.countDocuments({
      companyId: clientA._id,
      action: "campaign_updated",
      resourceId: campaign.id,
    }),
    1,
  );

  const dayId = campaign.days[0].id;
  const updatedDay = await request(testApp)
    .patch(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${dayId}`)
    .set("Authorization", "Bearer client-a-token")
    .send({ caption: "Manually edited caption.", status: "ready" })
    .expect(200);
  assert.equal(updatedDay.body.data.days[0].caption, "Manually edited caption.");
  assert.equal(updatedDay.body.data.days[0].status, "ready");

  await request(testApp)
    .get(`/api/companies/${clientB.id}/campaigns/${campaign.id}`)
    .set("Authorization", "Bearer client-b-token")
    .expect(404);
  await request(testApp)
    .get(`/api/companies/${clientB.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(testApp)
    .get(`/api/companies/${agency.id}/campaigns/${campaign.id}`)
    .set("Authorization", "Bearer client-a-token")
    .expect(404);
  await request(testApp)
    .get(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer admin-token")
    .expect(200);
  await request(testApp)
    .get(`/api/companies/${clientB.id}/campaigns`)
    .set("Authorization", "Bearer admin-token")
    .expect(404);
  assert.ok(admin);
  assert.ok(clientAUser);
  assert.ok(clientBUser);
});

test("campaign generation rejects spoofed input and never persists invalid AI output", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  let providerCalls = 0;
  const testApp = createAiTestApp(async () => {
    providerCalls += 1;
    return {
      text: JSON.stringify({ days: JSON.parse(validCampaignOutput()).days.slice(0, 6) }),
      model: "test-campaign-model",
      inputTokens: 80,
      outputTokens: 350,
    };
  });
  const input = {
    title: "Invalid output test",
    objective: "Test server-side response validation.",
    startDate: "2026-03-04",
  };
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000102")
    .send({ ...input, companyId: clientA.id })
    .expect(400);
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000110")
    .send({ ...input, startDate: "2026-02-30" })
    .expect(400);
  assert.equal(providerCalls, 0);
  assert.equal(await CampaignModel.countDocuments({}), 0);

  const invalid = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000102")
    .send(input);
  assert.equal(invalid.status, 502, JSON.stringify(invalid.body));
  assert.equal(invalid.body.error.code, "invalid_campaign_ai_output");
  assert.equal(providerCalls, 1);
  const failedCampaign = await CampaignModel.findOne({
    companyId: clientA._id,
    createOperationId: "00000000-0000-4000-8000-000000000102",
  });
  assert.ok(failedCampaign);
  assert.equal(failedCampaign.generationState, "failed");
  assert.equal(failedCampaign.days.length, 0);
  assert.equal(
    await CampaignModel.countDocuments({ companyId: clientA._id, generationState: "ready" }),
    0,
  );
  assert.equal(
    await UsageEventModel.countDocuments({
      companyId: clientA._id,
      operationId: "campaign-plan:00000000-0000-4000-8000-000000000102",
    }),
    1,
  );
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000102")
    .send(input)
    .expect(409);
  assert.equal(providerCalls, 1);
});

test("campaign generation reports sanitized schema diagnostics and rejects invalid output", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });

  const invalidCases = [
    {
      expectedDiagnostic: "days.0.suggestedPublishingTime (invalid_format)",
      mutate: (days: Array<Record<string, unknown>>) => {
        days[0]!.suggestedPublishingTime = "9:30 AM";
      },
    },
    {
      expectedDiagnostic: "days.0.hashtags.0 (invalid_format)",
      mutate: (days: Array<Record<string, unknown>>) => {
        days[0]!.hashtags = ["not-a-hashtag"];
      },
    },
    {
      expectedDiagnostic: "days.0.caption (invalid_type)",
      mutate: (days: Array<Record<string, unknown>>) => {
        delete days[0]!.caption;
      },
    },
    {
      expectedDiagnostic: "days.0.dayNumber (too_big)",
      mutate: (days: Array<Record<string, unknown>>) => {
        days[0]!.dayNumber = 8;
      },
    },
    {
      expectedDiagnostic: "days (custom)",
      mutate: (days: Array<Record<string, unknown>>) => {
        days[1]!.dayNumber = 1;
      },
    },
  ];

  let providerCalls = 0;
  const testApp = createAiTestApp(async () => {
    const { days } = JSON.parse(validCampaignOutput()) as {
      days: Array<Record<string, unknown>>;
    };
    invalidCases[providerCalls]!.mutate(days);
    providerCalls += 1;
    return {
      text: JSON.stringify({ days }),
      model: "test-campaign-model",
      inputTokens: 80,
      outputTokens: 350,
    };
  });

  for (const [index, invalidCase] of invalidCases.entries()) {
    const key = `00000000-0000-4000-8000-${String(120 + index).padStart(12, "0")}`;
    const response = await request(testApp)
      .post(`/api/companies/${clientA.id}/campaigns`)
      .set("Authorization", "Bearer client-a-token")
      .set("Idempotency-Key", key)
      .send({
        title: `Invalid response ${index}`,
        objective: "Verify strict AI output validation.",
        startDate: "2026-03-04",
      })
      .expect(502);

    assert.equal(response.body.error.code, "invalid_campaign_ai_output");
    assert.ok(
      response.body.error.message.includes(invalidCase.expectedDiagnostic),
      response.body.error.message,
    );
    assert.doesNotMatch(response.body.error.message, /A short caption|not-a-hashtag/);

    const failedCampaign = await CampaignModel.findOne({
      companyId: clientA._id,
      createOperationId: key,
    });
    assert.equal(failedCampaign?.generationState, "failed");
    assert.equal(failedCampaign?.days.length, 0);
  }
  assert.equal(providerCalls, invalidCases.length);
});

test("campaign generation rejects incomplete Gemini responses without saving days", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  const key = "00000000-0000-4000-8000-000000000125";
  const testApp = createAiTestApp(async () => ({
    text: validCampaignOutput(),
    model: "test-campaign-model",
    inputTokens: 80,
    outputTokens: 350,
    completionStatus: "incomplete",
  }));

  const response = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({
      title: "Incomplete provider response",
      objective: "Verify incomplete provider handling.",
      startDate: "2026-03-04",
    });

  assert.equal(response.status, 502, JSON.stringify(response.body));
  assert.equal(response.body.error.code, "ai_incomplete_response");
  assert.equal(
    response.body.error.message,
    "The AI provider stopped before completing the response. Please retry generation.",
  );
  const usage = await UsageEventModel.findOne({
    companyId: clientA._id,
    operationId: `campaign-plan:${key}`,
  });
  assert.equal(usage?.status, "failed");
  assert.equal(usage?.metadata.completionStatus, "incomplete");
  const failedCampaign = await CampaignModel.findOne({
    companyId: clientA._id,
    createOperationId: key,
  });
  assert.equal(failedCampaign?.generationState, "failed");
  assert.equal(failedCampaign?.days.length, 0);
});

test("campaign create idempotency serializes concurrent duplicate requests", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  let providerCalls = 0;
  let notifyProviderStarted!: () => void;
  let releaseProvider!: () => void;
  const providerStarted = new Promise<void>((resolve) => {
    notifyProviderStarted = resolve;
  });
  const providerGate = new Promise<void>((resolve) => {
    releaseProvider = resolve;
  });
  const testApp = createAiTestApp(async () => {
    providerCalls += 1;
    notifyProviderStarted();
    await providerGate;
    return { text: validCampaignOutput(), model: "test-campaign-model" };
  });
  const input = {
    title: "Concurrent campaign",
    objective: "Ensure duplicate requests do not duplicate generation.",
    startDate: "2026-03-04",
  };
  const firstRequest = request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000103")
    .send(input)
    .then((response) => response);
  await providerStarted;
  const duplicate = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000103")
    .send(input)
    .expect(409);
  assert.equal(duplicate.body.error.code, "campaign_generation_in_progress");
  assert.equal(providerCalls, 1);
  releaseProvider();
  const first = await firstRequest;
  assert.equal(first.status, 201);
  assert.equal(first.body.data.days.length, 7);
  assert.equal(providerCalls, 1);
});

test("campaign day regeneration is isolated, validated, and idempotent", async () => {
  const { admin, clientA, clientB } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  let providerCalls = 0;
  const testApp = createAiTestApp(async () => {
    providerCalls += 1;
    return {
      text: providerCalls === 1
        ? validCampaignOutput()
        : providerCalls === 4
          ? JSON.stringify({ caption: "Incomplete regeneration response." })
          : validGeneratedDayOutput(),
      model: "test-campaign-model",
      inputTokens: 90,
      outputTokens: 200,
    };
  });
  const created = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000104")
    .send({
      title: "Regeneration test",
      objective: "Regenerate one day without changing its date.",
      startDate: "2026-03-04",
    })
    .expect(201);
  const campaign = created.body.data;
  const targetDay = campaign.days[2];
  const key = "00000000-0000-4000-8000-000000000105";
  const regenerated = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({})
    .expect(200);
  const updatedDay = regenerated.body.data.days[2];
  assert.equal(updatedDay.date, targetDay.date);
  assert.equal(updatedDay.dayNumber, targetDay.dayNumber);
  assert.equal(updatedDay.caption, "Discover a helpful feature designed for your daily workflow.");
  assert.equal(updatedDay.status, "draft");
  assert.equal(providerCalls, 2);
  assert.equal(
    await UsageEventModel.countDocuments({
      companyId: clientA._id,
      operationId: `campaign-day-regeneration:${key}`,
      status: "succeeded",
    }),
    1,
  );

  const duplicate = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({})
    .expect(200);
  assert.equal(duplicate.body.data.days[2].caption, updatedDay.caption);
  assert.equal(providerCalls, 2);

  await request(testApp)
    .post(`/api/companies/${clientB.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer client-b-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000106")
    .send({})
    .expect(403);
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer admin-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000107")
    .send({})
    .expect(200);
  await request(testApp)
    .post(`/api/companies/${clientB.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer admin-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000108")
    .send({})
    .expect(404);

  const beforeInvalidRegeneration = await CampaignModel.findById(campaign.id);
  const existingCaption = beforeInvalidRegeneration?.days[2]?.caption;
  const invalidRegeneration = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000109")
    .send({});
  assert.equal(invalidRegeneration.status, 502);
  assert.equal(invalidRegeneration.body.error.code, "invalid_campaign_ai_output");
  const afterInvalidRegeneration = await CampaignModel.findById(campaign.id);
  assert.equal(afterInvalidRegeneration?.days[2]?.caption, existingCaption);
  assert.equal(
    (await CampaignOperationModel.findOne({
      companyId: clientA._id,
      operationId: "00000000-0000-4000-8000-000000000109",
    }))?.status,
    "failed",
  );
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${targetDay.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000109")
    .send({})
    .expect(409);
  assert.ok(admin);
});

test("campaign day regeneration serializes duplicate in-flight requests", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  let providerCalls = 0;
  let notifyRegenerationStarted!: () => void;
  let releaseRegeneration!: () => void;
  const regenerationStarted = new Promise<void>((resolve) => {
    notifyRegenerationStarted = resolve;
  });
  const regenerationGate = new Promise<void>((resolve) => {
    releaseRegeneration = resolve;
  });
  const testApp = createAiTestApp(async () => {
    providerCalls += 1;
    if (providerCalls === 1) {
      return { text: validCampaignOutput(), model: "test-campaign-model" };
    }
    notifyRegenerationStarted();
    await regenerationGate;
    return { text: validGeneratedDayOutput(), model: "test-campaign-model" };
  });
  const created = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000111")
    .send({
      title: "Concurrent day regeneration",
      objective: "Ensure one provider request updates a day at a time.",
      startDate: "2026-03-04",
    })
    .expect(201);
  const campaign = created.body.data;
  const day = campaign.days[0];
  const key = "00000000-0000-4000-8000-000000000112";
  const firstRequest = request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${day.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({})
    .then((response) => response);
  await regenerationStarted;

  const sameKeyDuplicate = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${day.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({})
    .expect(409);
  assert.equal(sameKeyDuplicate.body.error.code, "campaign_day_regeneration_in_progress");
  const differentKeyDuplicate = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${day.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000113")
    .send({})
    .expect(409);
  assert.equal(differentKeyDuplicate.body.error.code, "campaign_day_regeneration_in_progress");
  assert.equal(providerCalls, 2);

  releaseRegeneration();
  assert.equal((await firstRequest).status, 200);
  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${day.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", key)
    .send({})
    .expect(200);
  assert.equal(providerCalls, 2);
});

test("expired campaign day generation reservations release their lock", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  let providerCalls = 0;
  const testApp = createAiTestApp(async () => {
    providerCalls += 1;
    return {
      text: providerCalls === 1 ? validCampaignOutput() : validGeneratedDayOutput(),
      model: "test-campaign-model",
    };
  });
  const created = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000114")
    .send({
      title: "Expired reservation recovery",
      objective: "Allow a new day generation after a crashed request.",
      startDate: "2026-03-04",
    })
    .expect(201);
  const campaign = created.body.data;
  const day = campaign.days[0];
  const staleOperationId = "00000000-0000-4000-8000-000000000115";
  await CampaignOperationModel.create({
    companyId: clientA._id,
    campaignId: campaign.id,
    dayId: day.id,
    operationId: staleOperationId,
    requestHash: "stale-test-request-hash",
    status: "in_progress",
    expiresAt: new Date(Date.now() - 1_000),
  });

  await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns/${campaign.id}/days/${day.id}/regenerate`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000116")
    .send({})
    .expect(200);
  const staleOperation = await CampaignOperationModel.findOne({
    companyId: clientA._id,
    operationId: staleOperationId,
  });
  assert.equal(staleOperation?.status, "failed");
  assert.equal(providerCalls, 2);
});

test("campaign permissions allow read-only listing but deny campaign writes", async () => {
  const { clientB } = await seedTenants();
  const testApp = createAiTestApp(async () => {
    throw new Error("The AI provider must not run for denied campaign writes.");
  });
  await request(testApp)
    .get(`/api/companies/${clientB.id}/campaigns`)
    .set("Authorization", "Bearer client-b-token")
    .expect(200);
  const denied = await request(testApp)
    .post(`/api/companies/${clientB.id}/campaigns`)
    .set("Authorization", "Bearer client-b-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000109")
    .send({
      title: "Viewer attempt",
      objective: "This must be denied.",
      startDate: "2026-03-04",
    })
    .expect(403);
  assert.equal(denied.body.error.code, "permission_denied");
  assert.equal(await CampaignModel.countDocuments({}), 0);
  assert.equal(await UsageEventModel.countDocuments({}), 0);
});

test("campaign generation and day regeneration share the AI request rate limit", async () => {
  const { clientA } = await seedTenants();
  await BrandProfileModel.create({ companyId: clientA._id, businessName: "Client A Brand" });
  const testApp = createApp({
    verifyToken,
    bootstrapConfig: {
      enabled: true,
      agencyName: "Example Agency",
      agencySlug: "example-agency",
      ownerFirebaseUid: "agency-owner-uid",
    },
    aiService: new AiService(
      new GeminiProviderAdapter(
        { apiKey: "test-only-key", model: "test-gemini-model" },
        async () => ({ text: validCampaignOutput(), model: "test-gemini-model" }),
      ),
    ),
  });
  for (let index = 0; index < 10; index += 1) {
    await request(testApp)
      .post(`/api/companies/${clientA.id}/campaigns`)
      .set("Authorization", "Bearer client-a-token")
      .set(
        "Idempotency-Key",
        `00000000-0000-4000-8000-${String(200 + index).padStart(12, "0")}`,
      )
      .send({
        title: `Rate limit ${index}`,
        objective: "Use a bounded number of generation requests.",
        startDate: "2026-03-04",
      })
      .expect(201);
  }
  const limited = await request(testApp)
    .post(`/api/companies/${clientA.id}/campaigns`)
    .set("Authorization", "Bearer client-a-token")
    .set("Idempotency-Key", "00000000-0000-4000-8000-000000000210")
    .send({
      title: "Rate limit exceeded",
      objective: "This request should be throttled.",
      startDate: "2026-03-04",
    })
    .expect(429);
  assert.equal(limited.body.error.code, "ai_rate_limited");
});

test("agency bootstrap checks the verified UID and rejects additional request fields", async () => {
  await request(app)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer client-a-token")
    .send({})
    .expect(403);
  await request(app)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer owner-token")
    .send({ ownerFirebaseUid: "attacker-controlled" })
    .expect(400);

  const response = await request(app)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer owner-token")
    .send({})
    .expect(201);
  assert.equal(response.body.data.company.type, "agency");
  assert.equal(response.body.data.ownerRole, "agency_owner");
  assert.equal(await CompanyModel.countDocuments({ type: "agency" }), 1);
  assert.equal(await CompanyMembershipModel.countDocuments({ role: "agency_owner" }), 1);
  assert.equal(await AuditLogModel.countDocuments({ action: "agency_bootstrap_completed" }), 1);

  await request(app)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer owner-token")
    .send({})
    .expect(409);
  assert.equal(await CompanyModel.countDocuments({ type: "agency" }), 1);

  const disabledBootstrapApp = createApp({
    verifyToken,
    bootstrapConfig: {
      enabled: false,
      agencyName: "Example Agency",
      agencySlug: "example-agency",
      ownerFirebaseUid: "agency-owner-uid",
    },
    enableRateLimits: false,
  });
  await request(disabledBootstrapApp)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer owner-token")
    .send({})
    .expect(409);
});

test("concurrent agency bootstrap requests create one agency, owner membership, and audit event", async () => {
  const responses = await Promise.all([
    request(app).post("/api/bootstrap/agency").set("Authorization", "Bearer owner-token").send({}),
    request(app).post("/api/bootstrap/agency").set("Authorization", "Bearer owner-token").send({}),
  ]);

  assert.ok(responses.every((response) => response.status === 201 || response.status === 409));
  assert.equal(await CompanyModel.countDocuments({ type: "agency" }), 1);
  assert.equal(await CompanyMembershipModel.countDocuments({ role: "agency_owner" }), 1);
  assert.equal(await AuditLogModel.countDocuments({ action: "agency_bootstrap_completed" }), 1);
});

test("configured owner can safely resume an incomplete bootstrap", async () => {
  await CompanyModel.create({
    name: "Example Agency",
    slug: "example-agency",
    type: "agency",
    setupState: "initializing",
  });

  const response = await request(app)
    .post("/api/bootstrap/agency")
    .set("Authorization", "Bearer owner-token")
    .send({})
    .expect(201);

  assert.equal(response.body.data.company.type, "agency");
  assert.equal(await CompanyModel.countDocuments({ type: "agency" }), 1);
  assert.equal(await CompanyMembershipModel.countDocuments({ role: "agency_owner" }), 1);
  assert.equal(await AuditLogModel.countDocuments({ action: "agency_bootstrap_completed" }), 1);
});

test("audit metadata rejects credential-like fields", async () => {
  await assert.rejects(
    writeAuditEvent({
      companyId: "507f1f77bcf86cd799439011",
      action: "test",
      metadata: { accessToken: "must-not-be-recorded" },
    }),
    /Sensitive values are not allowed/,
  );
});

test("database connection failures do not report readiness", async () => {
  await closeDatabase();
  await assert.rejects(
    connectDatabase("mongodb://127.0.0.1:1/unreachable?serverSelectionTimeoutMS=500"),
    /MongoDB connection failed/,
  );
  assert.equal(isDatabaseReady(), false);
  assert.equal(getDatabaseStatus(), "disconnected");
  const response = await request(app).get("/api/health").expect(200);
  assert.equal(response.body.ready, false);
  assert.equal(response.body.database.status, "disconnected");
  await request(app).get("/api/auth/me").expect(401);
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer new-user-token")
    .expect(503);

  await closeDatabase();
  await connectDatabase(mongoServer.getUri());
});
