# Service Maintenance Website & Operations Platform (PRD v2.0)

Full-stack commercial property services website, authenticated staff CMS dashboard, protected recruiting/applicant workspace, seasonal campaign scheduler, completed-project before/after media pipeline, and durable Freshsales CRM integration built to the November 24, 2026 PRD v2.0 specification.

**Handover documents (December 16, 2026):** [FINAL_PROJECT_HANDOVER.md](FINAL_PROJECT_HANDOVER.md) (authoritative
overview and status) · [CLIENT_APPROVAL_CHECKLIST.md](CLIENT_APPROVAL_CHECKLIST.md) ·
[PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md).

**Deployment:** merging into `main` deploys production automatically on Vercel. Review changes first on an
isolated Vercel preview that uses the `staging-preview` database; see the release checklist.

## Quick Start (Node.js >= 24.0.0)

```bash
npm start
# Public website: http://127.0.0.1:3000/
# Staff dashboard: http://127.0.0.1:3000/admin/login
```

Run the full unit and PRD P0 acceptance test suite:

```bash
npm test
```

Run only the Master Service Catalog suite: `npm run test:catalog`; pre-staging QA suite: `npm run test:qa`.

PostgreSQL mode (optional): set `TEST_USE_PG=1` and point `DATABASE_URL` at a **freshly created, empty,
non-production** database (e.g. a new database on a Neon staging branch) — one database per suite run.
The production-database guard refuses production targets. All suites use isolated temporary databases.

## Master Service Catalog (15 service categories)

The catalog is implemented as 15 CMS **draft** pages that go live through the normal Approver &
Publisher workflow; the public site keeps the current service structure until all 15 are published.
See [docs/MASTER_SERVICE_CATALOG.md](docs/MASTER_SERVICE_CATALOG.md) for the mapping, launch and
rollback mechanics, Freshsales notes and pending management decisions.

## Database Migrations & Demo Accounts

- **Application startup never runs content migrations.** Content changes run only through
  `npm run db:migrate` (schema + catalog drafts + content corrections on an existing database; full seed only on
  an empty one). It prints its target; production targets require `npm run db:migrate -- --confirm-production`
  (take a Neon recovery-point branch first).
- **Production database guard:** a non-production runtime (local `npm start`, `npm run dev`, `npm run seed`)
  refuses to use a production database — branch `production`/`main` or an endpoint listed in
  `PRODUCTION_DATABASE_HOSTS` — unless `ALLOW_PRODUCTION_DATABASE=true` is set for a deliberate one-off.
  Local development uses the Neon branch `dev-local` (`neon checkout dev-local`).
- Demo/QA staff accounts (`*@smiaz.local`, password `SM-Staff-2026!`) and their QA fixture records are
  created **only** when the `users` table is empty **and** the runtime is not production
  (`NODE_ENV`, `VERCEL_ENV` or `APP_ENV` = `production`; every Vercel deployment counts as production).
  They can never be re-created after deletion. Production startup logs a warning if active demo accounts exist.
- First Platform Administrator on a new production database:
  `NEW_ADMIN_PASSWORD=... npm run admin:create -- --email you@company.com --name "Full Name" --password-env NEW_ADMIN_PASSWORD --confirm-create`
  (password never printed). Without `--password-env` it prints a single-use password reset link instead. Staff sign in with email and password; see [AUTHENTICATION.md](AUTHENTICATION.md).
- `db:migrate` also applies idempotent content corrections (removal of landscaping service claims), logged in `audit_log`.

## Architecture & Module Map

- **Database (`src/db/database.js`, `src/db/seed.js`)**: Neon PostgreSQL in staging/production (`DATABASE_URL`); native `node:sqlite` (WAL mode) for local development and tests. Schema groups:
  1. CMS & Content (`business_settings`, `pages`, `page_revisions`, `testimonials_claims`, `articles`, `redirects`, `audit_log`)
  2. Commercial Leads & Operations (`accounts`, `contacts`, `properties`, `inquiries`, `inquiry_attachments`, `crm_delivery_queue`, `notification_queue`)
  3. Protected Recruiting (`jobs`, `applicants`, `applications`, `application_attachments`, `application_notes`)
  4. Seasonal Campaigns (`campaigns`, `scheduler_health`)
  5. Projects & Media (`media_assets`, `projects`, `project_before_after_pairs`, `project_gallery_items`)
  6. PII-Scrubbed Analytics (`analytics_events`)
- **Master Service Catalog (`src/content/service-catalog.js`, `src/services/catalog-state.js`)**: single source for the 15 categories, recurring programs, legacy-id mapping and launch state.
- **Security & RBAC (`src/services/auth.js`, `src/lib/crypto.js`, `src/server.js`)**:
  - Per-request CSP nonces, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP, Fetch Metadata filtering, CSRF tokens, scrypt password hashing, per-IP sign-in rate limiting and per-account lockout (email and password only; no two-step verification, by client decision; see [AUTHENTICATION.md](AUTHENTICATION.md)).
  - 7 server-enforced RBAC roles (`Platform Administrator`, `Content Editor`, `Approver and Publisher`, `Hiring Owner`, `Hiring Reviewer`, `Project Contributor`, `Analyst`).
- **Media & Document Pipeline (`src/lib/media-processor.js`)**:
  - Magic-byte file signature verification (never trusts browser MIME types).
  - Strips JPEG EXIF/GPS/XMP/IPTC/COM, PNG `eXIf`/`tEXt`/`iTXt`, and WebP `EXIF`/`XMP` metadata.
  - Enforces 20 files/batch, 20 MB/image, 64 MP limits, and separates private originals (`storage/private/originals`) from approved public derivatives (`storage/public/media`).
  - Rejects macro-enabled Word documents (`.docm`) and active PDF scripts on resume uploads (`storage/private/resumes`).
- **Environment Variables (Production)**:
  - `NODE_ENV=production`
  - `PORT`, `HOST`, `BASE_URL`
  - `SESSION_SECRET` (strong random 32+ char secret)
  - `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_BRANCH`, `CRON_SECRET` (`MFA_ENCRYPTION_KEY` and `ADMIN_MFA_REQUIRED` are no longer read and can be removed from Vercel after release)
  - Object storage: `S3_BUCKET`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
  - CRM (pending): `FRESHSALES_DOMAIN`, `FRESHSALES_API_KEY`, `FRESHSALES_DEAL_STAGE_QUALIFIED` / `_PROPOSAL` / `_WON` — when omitted, production stores leads and marks CRM delivery "not configured" for admin review; local development uses a sandbox adapter that makes no network calls
  - Email (pending): `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`, `M365_SENDER`
  - Staging/preview only: `DISABLE_EXTERNAL_DELIVERY=true` (kill switch for CRM and email), `PRODUCTION_DATABASE_HOSTS` (production-database tripwire)
  - `APP_ENV=staging` (enforces `noindex, nofollow` & `Disallow: /` in `robots.txt`)
