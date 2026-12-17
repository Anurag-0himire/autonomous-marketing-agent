# Marketing Agency Management Platform

Milestone 2 provides the authentication, MongoDB, and company-access foundation for the platform. It does not yet include marketing workflows, AI, publishing, or CRM features.

## Architecture

- `client/`: React, TypeScript, Vite, Tailwind CSS, Firebase Web Authentication, and React Router.
- `server/`: Express API, TypeScript, Firebase Admin token verification, Mongoose models, authorization, and API error handling.
- `server/src/models/`: users, companies, memberships, explicit agency-to-client user grants, and append-only audit events.
- `server/src/authorization/`: the shared permission matrix and company context resolver.
- All protected API routes verify a Firebase ID token, synchronize the verified identity to MongoDB, and authorize access from database membership records.

The agency is a `Company` with `type: "agency"`. A client is a separate `Company` with `type: "client"` and a required `agencyCompanyId`. An agency user must have an explicit `AgencyClientAccess` grant for that client; agency membership alone does not grant access to every client.

## Prerequisites and installation

- Node.js 22 or newer
- npm 10 or newer
- A MongoDB deployment for application data
- A Firebase project with Email/Password authentication enabled for live login

From the project root:

```bash
npm install
cp .env.example .env
```

If `.env` already exists, merge the variables from `.env.example` instead of overwriting local configuration.

## Environment setup

The backend and Vite read the shared root `.env`. See `.env.example` for the full placeholder list. No real credentials belong in that file or in source control.

| Variable | Consumer | Requirement |
|---|---|---|
| `PORT` | Backend | Optional; defaults to `3001` |
| `NODE_ENV` | Backend | Optional; `development`, `test`, or `production` |
| `CORS_ORIGIN` | Backend | Optional; defaults to `http://localhost:5173`; comma-separated origins are supported |
| `MONGODB_URI` | Backend | Optional for shell-only setup; required for database readiness and protected API routes |
| `FIREBASE_PROJECT_ID` | Backend Admin | Required with Admin credentials |
| `FIREBASE_CLIENT_EMAIL` | Backend Admin | Use with `FIREBASE_PRIVATE_KEY` for environment-based credentials |
| `FIREBASE_PRIVATE_KEY` | Backend Admin | Use with `FIREBASE_CLIENT_EMAIL`; keep it secret |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Backend Admin | Alternative to the credential pair; path is resolved from the repository root |
| `INITIAL_AGENCY_NAME` | Backend bootstrap | Required when bootstrap is enabled |
| `INITIAL_AGENCY_SLUG` | Backend bootstrap | Required when bootstrap is enabled; lowercase URL-safe slug |
| `INITIAL_AGENCY_OWNER_FIREBASE_UID` | Backend bootstrap | Required when bootstrap is enabled |
| `BOOTSTRAP_ENABLED` | Backend bootstrap | Optional; defaults to `false` |
| `VITE_API_BASE_URL` | Frontend | Required; browser-visible API URL, never put secrets here |
| `VITE_FIREBASE_API_KEY` | Frontend Firebase | Configure together with the other three `VITE_FIREBASE_*` values |
| `VITE_FIREBASE_AUTH_DOMAIN` | Frontend Firebase | Configure together with the other three `VITE_FIREBASE_*` values |
| `VITE_FIREBASE_PROJECT_ID` | Frontend Firebase | Configure together with the other three `VITE_FIREBASE_*` values |
| `VITE_FIREBASE_APP_ID` | Frontend Firebase | Configure together with the other three `VITE_FIREBASE_*` values |

### MongoDB Atlas

1. Create a database and a database user with only the permissions the app needs.
2. Restrict Atlas network access to the developer/host IPs required by your deployment.
3. Set `MONGODB_URI` to the Atlas connection URI. Percent-encode special characters in its username or password.
4. On startup, the API attempts a connection and creates the declared indexes. If MongoDB is unavailable, the API remains up for health checks but reports `ready: false`; protected routes return `503 database_not_ready`.

The bootstrap first attempts a MongoDB transaction. If transactions are unsupported (for example, on a standalone local MongoDB), it uses an idempotent fallback protected by a unique agency index, unique membership index, and idempotent audit operation ID. A pending bootstrap can be resumed by the configured owner.

### Firebase Web Authentication

In Firebase Console, enable Email/Password sign-in and register a web app. Put its Web app values in:

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`

These are Firebase client configuration values, not Firebase Admin credentials. Set all four or leave all four blank. With no Web configuration, the app displays a setup notice and disables login and registration.

### Firebase Admin

Set `FIREBASE_PROJECT_ID` to the same project as the Web app, then choose one Admin credential method:

- Set `FIREBASE_SERVICE_ACCOUNT_PATH` to a protected service-account JSON file (prefer an absolute path); or
- Set both `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`. Newlines in the private key may be written as `\\n`.

Do not commit service-account files or private keys. Credential paths and common service-account filenames are ignored by Git. The server verifies ID tokens, including revocation, with Firebase Admin; missing or invalid credentials never fall back to accepting an unverified token.

### Initial agency bootstrap

1. Register the intended owner in the configured Firebase project.
2. Set `INITIAL_AGENCY_NAME`, `INITIAL_AGENCY_SLUG`, and `INITIAL_AGENCY_OWNER_FIREBASE_UID` to the intended agency details and that Firebase user's UID.
3. Set `BOOTSTRAP_ENABLED=true`, start the backend, then authenticate through the frontend to obtain a Firebase ID token.
4. Send the one-time request using that token:

```bash
curl -X POST http://localhost:3001/api/bootstrap/agency \
  -H "Authorization: Bearer <Firebase-ID-token>" \
  -H "Content-Type: application/json" \
  --data '{}'
```

Only the verified UID matching the configured owner can initialize the agency. The endpoint accepts no owner identity from the request body. After a successful response, set `BOOTSTRAP_ENABLED=false` and restart the backend. Repeated calls do not create duplicate agencies or owner memberships.

## Run and build

Start each app in a separate terminal:

```bash
npm run dev:server
npm run dev:client
```

The API is at `http://localhost:3001`; the frontend is at `http://localhost:5173`.

Build both packages:

```bash
npm run build
npm run build --workspace client # frontend only
npm run build --workspace server # backend only
```

Run TypeScript checks without producing build output:

```bash
npm run typecheck
```

Run the backend authorization and database integration tests:

```bash
npm test
```

The tests use an isolated in-memory MongoDB instance and a test-only token verifier. They do not connect to Atlas or call Firebase. The first test run may download a MongoDB test binary. Live Firebase verification and Atlas connection checks require developer-provided configuration and are not represented by these automated tests.

## API

Successful API responses use `{ "data": ... }`; errors use `{ "error": { "code": "...", "message": "..." } }`.

| Endpoint | Access |
|---|---|
| `GET /api/health` | Public liveness and database readiness status |
| `GET /api/auth/me` | Authenticated Firebase user profile, synchronized from the verified token |
| `GET /api/companies` | Authenticated user's direct memberships and explicitly granted agency-client scopes |
| `GET /api/companies/:companyId/context` | Company, current role, access type, and effective permissions after authorization |
| `POST /api/bootstrap/agency` | Verified configured bootstrap owner only; one-time setup |

Unauthorized company contexts return `404` to avoid exposing whether another tenant exists. Missing/invalid Firebase credentials return an authentication error; an unavailable database returns `503`.

## Authentication and tenant authorization

The frontend uses a centralized Firebase auth provider for registration, login, persistent auth state, and logout. Protected routes are a user-experience measure only; every protected API request is independently verified by the backend. The API client attaches the current Firebase ID token and signs out after a `401`.

The backend derives the user only from the verified Firebase UID. It normalizes email, updates the user's profile from verified claims, and upserts the database user. User IDs, Firebase UIDs, company IDs, and roles supplied by a browser are never accepted as proof of identity or authorization.

For company context, the server verifies the company and membership. Client access is allowed only through a direct client membership or an explicit agency-client grant plus a valid agency-owner/admin membership in the related agency. It does not infer access from the `agencyCompanyId` relationship alone. Client roles cannot authorize agency access.

### Permission matrix

`✓` means granted in that company context; all other permissions are denied. Agency roles used for a client context additionally require an explicit client grant.

| Role | View company | Manage company | Manage memberships | View audit | Read resources | Write resources | Create clients / manage client grants | Owner-only |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `agency_owner` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `agency_admin` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| `editor` | ✓ | — | — | — | ✓ | ✓ | — | — |
| `analyst` | ✓ | — | — | — | ✓ | — | — | — |
| `support` | ✓ | — | — | — | ✓ | — | — | — |
| `client_admin` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `client_viewer` | ✓ | — | — | — | ✓ | — | — | — |

Membership roles are checked against company type: only `agency_owner` and `agency_admin` belong to an agency company; client roles belong to a client company. Role compatibility and permissions are centralized rather than scattered through route handlers. Audit records have no update/delete API and validate metadata to reject token, secret, credential, and password fields.

## Health and operational behavior

`GET /api/health` reports application status separately from database state:

```json
{
  "status": "ok",
  "database": { "status": "connected" },
  "ready": true
}
```

`ready` is true only after MongoDB is connected and required indexes have initialized. The server logs sanitized lifecycle events, retries failed initial MongoDB connections, and closes HTTP/database resources on `SIGINT` or `SIGTERM`. API and authentication rate limits are currently in-memory and therefore per-process.

## Current scope and limitations

- Firebase and MongoDB integrations are implemented but require project credentials/configuration to run live.
- Automated integration tests exercise real Mongoose models and tenant resolution against an isolated in-memory MongoDB; Firebase token verification is injected only in tests.
- This milestone intentionally does not expose membership invitations, client provisioning, or grant-management endpoints. The role and explicit grant models/resolvers are in place; adding those write operations requires a separately reviewed, audited admin flow.
- Authentication forms, protected dashboard, current-user profile, and authorized-company listing are implemented. An unassigned user sees an empty state and receives no automatic agency privileges.
- Firebase Authentication and database readiness have not been verified against a live Firebase project or Atlas deployment in this environment.
- In-memory rate limiting is suitable for a single-instance hackathon deployment, not a multi-instance production fleet.
