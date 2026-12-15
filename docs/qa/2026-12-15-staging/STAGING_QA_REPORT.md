# Staging QA Report — Master Service Catalog Release (PostgreSQL / Neon)

Date: 2026-12-15 · Database: Neon Lakebase Postgres 18.7 on isolated branches only
(`staging-pre-catalog` = production as of 05:58Z before the incident; `staging-catalog-qa` = production
after recovery, plus fresh empty databases created on it). Production data was not used for testing.
Nothing committed, pushed or deployed. No catalog pages published in production. Freshsales untouched.

## Verdict

**Ready for staging deployment.** All functional, migration, safety and browser checks pass on PostgreSQL.
Open items before **production catalog publication**: Freshsales field check (credentials needed),
management content decisions, staff MFA enrollment.

## Results

| # | Area | Result | Evidence |
|---|---|---|---|
| 1 | Existing-database migration (pre-incident production copy): +15 catalog drafts (Draft/Unpublished), pre-catalog pages/redirects/users untouched, landscaping correction applied, no demo accounts | PASS | `db:migrate` on `staging-pre-catalog` |
| 2 | Migration idempotency (second run changes nothing) | PASS | snapshots run 1 = run 2 |
| 3 | Production deploy procedure rehearsal (production-labelled copy): refuses without `--confirm-production`; succeeds with it | PASS | `staging-catalog-qa` |
| 4 | Production-mode startup writes no content (pages, revisions, redirects, users, leads, projects, campaigns, articles, audit, sessions unchanged) | PASS | before/after snapshot |
| 5 | Fresh production-mode initialization: schema + settings + 36 pages (15 drafts); **0 users, no QA fixtures** | PASS | `qa_fresh_prod` |
| 6 | `admin:create` bootstrap on Postgres; new admin signs in (302); demo admin credentials rejected (401) | PASS | production-mode server |
| 7 | Database safety guards (local runtime refuses production DB; `seed` refuses; migrate needs confirmation; startup never migrates) | PASS | `QA-GUARDS` test (SQLite + Postgres runs) |
| 8 | Automated suites on **PostgreSQL** (fresh DB per suite): integration 24/24, catalog 9/9, QA 15/15 | PASS | `TEST_USE_PG=1` |
| 9 | Automated suites on SQLite: 61/61 | PASS | `npm test` |
| 10 | All 15 service categories: every subheading + service item, single H1, title, canonical, Service JSON-LD, Request a Quote | PASS | QA LAUNCH (Postgres) |
| 11 | Seven admin roles × nine admin areas; catalog publish permission (editor 403, publisher 200) | PASS | QA ROLES (Postgres) + staging API |
| 12 | Editor → approver → publisher workflow incl. mandatory return comment, audit | PASS | QA CMS WORKFLOW (Postgres) |
| 13 | Project creation wizard in browser (validation, Next/Back, review, submit) **with real Before/After photo upload to branch-scoped Neon Object Storage**: 2 assets, WebP/JPEG derivatives, 1 pair, services saved, HOA property type | PASS | browser + DB check on `staging-pre-catalog` |
| 14 | Campaigns (catalog picker, invalid targets dropped, approval permission, mapping), articles | PASS | QA (Postgres) |
| 15 | Quote forms: 25 service ids → correct queue; HOA; 5 validation errors | PASS | QA (Postgres) |
| 16 | Historical analytics roll-up (legacy + catalog ids) | PASS | QA (Postgres) |
| 17 | Backward compatibility: old URLs 200 pre-launch, 301 post-launch; stored redirects without chains; old `?service=` links; legacy-tagged projects/campaigns on catalog pages | PASS | QA + staging copy |
| 18 | Sitemap / robots / broken-link crawl (pre-launch, post-launch, after rollback) | PASS | QA crawl |
| 19 | Launch and rollback on the production copy (publish 15 → catalog; unpublish 1 → pre-catalog; republish → catalog) | PASS | `staging-pre-catalog` |
| 20 | Browser: 66 pre-launch + 90 post-launch page loads at 375/768/1366 px on Postgres: 0 console errors, 0 failed requests, 0 horizontal overflow; mobile Services menu collapsible; desktop dropdown | PASS | `browserqa-pre.json`, `browserqa-post.json`, screenshots |
| 21 | Admin pages desktop + mobile (dashboard, pages, projects, campaigns): no errors; analytics/leads correctly 403 for Content Editor | PASS | browser |
| 22 | Freshsales `cf_sm_service_family` field type | **PENDING** | needs read-only credentials |

## Bugs found during staging QA and fixed

| Bug | Impact | Fix | Proof |
|---|---|---|---|
| **CRM/notification queue race**: overlapping worker passes (submission-triggered pass + scheduled pass) processed the same job | Duplicate Freshsales accounts/notes and potentially duplicate emails in production (Postgres) | Atomic job claim with a 5-minute lease before delivery (`src/services/delivery-worker.js`); crashed passes retry after lease | New test fails without fix (3 account upserts), passes with it (1); integration CRM-03 now passes on Postgres |
| Startup security warning counted the real administrator (demo user id with replaced email/password) as a demo account | False alarm forever in production | Count only accounts still on the demo email domain (`src/server.js`) | Verified against production-copy data |
| Tests assumed SQLite (backup file name, health dialect) and could hang on Postgres (keep-alive sockets; in-flight background work) | Test-only | Dialect-aware assertions, `waitForBackgroundWork()`, `closeAllConnections()` | Postgres suites pass and exit cleanly |

## Remaining blockers

1. **Freshsales** — provide `FRESHSALES_DOMAIN` + a **read-only** API key in the environment to verify the
   `cf_sm_service_family` field type (text, or dropdown needing the 15 new values) before catalog publication.
2. **MFA** — complete staff MFA enrollment before enabling enforcement (rollout plan held privately by the owner).
3. **Management decisions** — founding year, service area wording, photographs, provisional mappings,
   site-wide CTA wording, explicit launch design, content proposal.

## Deployment procedure (when approved)

1. Neon recovery-point branch of production.
2. Deploy code (Vercel). Startup performs **no** content changes.
3. `npm run db:migrate -- --confirm-production` against production (adds 15 drafts, applies content
   corrections — the landscaping correction is already present in production, so it is a no-op).
4. Read-only verification: catalog URLs 404, pre-catalog pages 200, sitemap unchanged.
