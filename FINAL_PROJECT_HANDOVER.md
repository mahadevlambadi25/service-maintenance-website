# Service Maintenance Website — Final Project Handover

| | |
|---|---|
| **Client** | Promptitude Inc. dba Service Maintenance (Tempe, Arizona) |
| **Document date** | December 16, 2026 |
| **Production site** | https://service-maintenance-website.vercel.app (running `main`, commit `45256fe`) |
| **Release candidate** | Branch `feature/public-site-polish`, commit `92888b7` (not yet merged) |
| **Repository** | `mahadevlambadi25/service-maintenance-website` on GitHub |
| **Related documents** | [CLIENT_APPROVAL_CHECKLIST.md](CLIENT_APPROVAL_CHECKLIST.md) · [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md) |

### How to read this document

Every status statement uses one of three labels:

- **VERIFIED** — tested or observed by the project team; the evidence and date are given.
- **PENDING** — waiting for a client decision, approval, or information. Nothing has been changed.
- **RECOMMENDATION** — advice from the project team. Not implemented; needs approval before any work.

No passwords, API keys, tokens, or database connection details appear in this document. They are held
in Vercel's encrypted environment settings and are handed over separately through a private channel.

---

## 1. Project overview and business objectives

Service Maintenance provides commercial property services (day porter and cleaning, repairs and
building maintenance, tenant improvements, and specialty trades) across Greater Phoenix. The website
is the company's main lead-generation and recruiting channel.

**Business objectives**

1. Present the company's services clearly to property managers and commercial owners.
2. Turn visitors into qualified quote requests, with the requested service already identified.
3. Give existing clients a direct route for service requests.
4. Recruit field staff through a private, secure application process.
5. Let staff update content, projects and job openings without a developer, with an approval step
   before anything is published.
6. Pass every lead to Freshsales CRM and notify the right team by Microsoft 365 email
   (integration ready, credentials pending — see Section 12).

**Content principle.** The site publishes only verified business information. It contains no
invented testimonials, prices, response-time guarantees, or project claims. Unconfirmed items are
held back until the client approves them.

---

## 2. Public website features

| Page | Address | Purpose |
|---|---|---|
| Home | `/` | Company overview, service summary, "Start a Scope Review" service picker, properties served, process, FAQ |
| Services | `/services/` + one page per service | Service descriptions, each with a **Request a Quote** button that preselects that service |
| Properties we serve | `/properties/` + Industrial & Warehouses, Retail Centers, Commercial Offices | Property-type pages with photos and considerations |
| Property managers | `/property-managers/` | Portfolio and multi-site information |
| Projects | `/projects/` and project detail pages | Completed projects; shown only when published with documented rights. Stock photos carry a "Representative image" label |
| About | `/about/` | Company history and approach |
| Credentials | `/credentials/` + Capabilities Statement PDF | Arizona ROC licences and a downloadable capabilities statement |
| Service area | `/service-area/` | Greater Phoenix coverage |
| Contact | `/contact/` | Phone, hours, address, and links to the quote, service request and careers routes |
| Request a Proposal | `/request-proposal/` | Multi-step quote form with optional file uploads |
| Existing client service | `/request-service/` | Service request form for current clients |
| Careers | `/careers/`, job pages, application form | Open positions and secure applications with résumé upload |
| Legal | `/privacy/`, `/accessibility/`, cookie consent | Privacy, accessibility statement, consent choices |
| Search engines | `/sitemap.xml`, `/robots.txt` | Automatically generated |

**Quality features (VERIFIED, December 16, 2026):** responsive at phone, tablet and desktop widths;
optimized WebP/JPEG photos loaded at the right size for each screen (home page image weight reduced
from about 4.4 MB to about 0.45 MB); one main heading, page title, description and canonical address on
every page; keyboard skip link, labelled form fields and image descriptions; security headers and
spam protection on every form.

---

## 3. Service catalog and customer inquiry workflow

### 3.1 Current service structure (live in production)

Production shows the original service structure: Day Porter, Recurring Property Care, Commercial
Maintenance, Warehouse Repairs, Exterior & Site Maintenance, Tenant Improvements and Tenant Move-Outs.

### 3.2 Master Service Catalog (built, waiting for approval)

The full catalog from the client's service document is built as **15 draft pages** (33 subcategory
groups, plus a recurring programs list). The catalog goes live only when all 15 pages are approved and
published by an Approver & Publisher. It can be rolled back by unpublishing any one of them.

| # | Category | # | Category |
|---|---|---|---|
| 01 | Day Porter, Janitorial & Commercial Cleaning | 09 | Roofing, Waterproofing & Caulking |
| 02 | Pressure Washing & Exterior Cleaning | 10 | Painting, Drywall, Stucco & Flooring |
| 03 | Parking Lot & Parking Garage Services | 11 | Doors, Windows, Glass, Security & IT |
| 04 | General Property Maintenance & Building Engineer Services | 12 | Welding, Fencing, Gates & Exterior Structures |
| 05 | Asphalt, Concrete & Masonry | 13 | Commercial Construction & Tenant Improvements |
| 06 | Electrical & Lighting | 14 | Fire & Life Safety, Pest & Specialty Services |
| 07 | Plumbing, Sewer & Drainage | 15 | Bulk Trash, Restoration, Monsoon & Emergency Services |
| 08 | HVAC & Mechanical | | |

When the catalog launches, the old service addresses redirect permanently (301) to the new pages, so
existing links and search rankings carry over. Two mappings are **PENDING** confirmation:
Warehouse Repairs → 04 and Exterior & Site Maintenance → 02. Full details are in
[docs/MASTER_SERVICE_CATALOG.md](docs/MASTER_SERVICE_CATALOG.md).

### 3.3 Inquiry workflow

```
Visitor clicks "Request a Quote" on a service page
   → Proposal form opens with that service preselected
   → Form checks required fields; server re-validates (spam and file checks)
   → Inquiry saved in the database FIRST (nothing is lost if an outside system is down)
   → Routed to a team queue by service (sales & estimating, day porter sales, operations)
   → Queued for Freshsales CRM and an internal email notification
   → Visitor sees a confirmation page with a reference number
   → Delivery worker sends to Freshsales / Microsoft 365 with automatic retries;
     failures go to an admin review list and are never discarded
```

Existing client service requests follow the same pattern (routed to the operations queue).
Job applications are stored separately with résumé files kept private, and are visible only to the
hiring roles.

---

## 4. Admin Dashboard and the seven roles

Staff sign in at `/admin/login`. Each person has one primary role and can hold additional roles;
their permissions are combined. Every sensitive action is recorded in an audit log.

| Role | Responsibilities | Main admin areas |
|---|---|---|
| **Platform Administrator** | Staff accounts and sign-in security, business settings, leads and CRM delivery review, analytics, audit log, backups. Deliberately has **no** access to applicant data and cannot publish content alone. | Users, Settings, Leads, Analytics, Reviews |
| **Content Editor** | Drafts page content, campaigns and projects; uploads project media; submits work for review. Cannot publish. | Pages, Campaigns, Projects |
| **Approver and Publisher** | Reviews and approves or returns drafts with comments; publishes pages, campaigns and projects; views the audit log. | Pages, Campaigns, Projects, Reviews |
| **Hiring Owner** | Creates and manages job openings; reviews all applications; exports applicant data; makes final hiring decisions. | Jobs |
| **Hiring Reviewer** | Reviews and comments on applications assigned to them only. | Jobs (assigned applications only) |
| **Project Contributor** | Creates and edits project case studies and uploads project photos. Cannot publish. | Projects |
| **Analyst** | Read-only access to website and lead analytics. | Analytics |

**VERIFIED (December 16, 2026):** all seven roles signed in on the staging preview and on an isolated
local copy. Each reached exactly its permitted areas and was refused the others (105/105 local checks,
107/107 staging checks).

**Production accounts (as recorded on December 15, 2026):** five active staff accounts — Platform
Administrator, Content Editor, Approver and Publisher, Hiring Owner, Project Contributor. Hiring
Reviewer and Analyst are not currently assigned to anyone. Demo accounts have been deactivated.
Staff sign in with email and password only. Two-factor sign-in was removed at the client's request;
see [AUTHENTICATION.md](AUTHENTICATION.md) and [AUTH_SECURITY_RISK_ASSESSMENT.md](AUTH_SECURITY_RISK_ASSESSMENT.md).

---

## 5. Are all seven roles necessary? (analysis and recommendation)

### 5.1 Analysis

The seven roles come from the original requirements, which covered a larger organization with
separate marketing, recruiting and operations staff. For a service-focused informational website
whose sales activity will live in Freshsales:

| Role | Needed? | Reasoning |
|---|---|---|
| Platform Administrator | **Yes** | Someone must manage accounts, security, and lead/CRM delivery review. |
| Approver and Publisher | **Yes** | Required for anything to go live; it is the core website-management role. |
| Hiring Owner | **Yes, while the site recruits** | Applicant data is sensitive and must stay separate from website and sales staff. |
| Content Editor | Optional | Useful only if someone drafts content that another person approves. In a small team the Approver and Publisher can do both. |
| Project Contributor | Optional | Overlaps with Content Editor; useful only for field supervisors who should upload project photos and nothing else. |
| Hiring Reviewer | Optional | Useful only if interviewers outside the Hiring Owner review candidates. |
| Analyst | Rarely needed | The Platform Administrator already sees analytics. Mainly useful for an outside marketing agency needing read-only access. |

Once Freshsales is connected, the sales team works leads in Freshsales, not in the website admin.
No additional "sales" role is needed in the website.

### 5.2 RECOMMENDATION — simplified admin setup (not implemented)

**Option A — simplify how roles are assigned (recommended; no code change).**
Keep the seven roles in the software, which are tested and secure, but assign staff using three
standard profiles:

| Profile | Roles to assign | Typical person |
|---|---|---|
| Administrator | Platform Administrator (+ Approver and Publisher if this person also manages content) | Owner or office manager |
| Website Manager | Approver and Publisher | Marketing or office staff |
| Hiring Manager | Hiring Owner | Person responsible for recruiting |

Use Content Editor, Project Contributor, Hiring Reviewer and Analyst only when there is a specific
person who needs that narrower access. This keeps the user list simple without any development
risk. It is supported today because one account can hold several roles.

**Option B — reduce the software to four roles (future; requires approval and development).**
Merge Content Editor and Project Contributor into "Website Editor", and fold Hiring Reviewer into
Hiring Owner as an "assigned reviewer" setting. Remove Analyst. This would need code changes, data
migration of existing accounts, and a full permissions re-test. It is not recommended now: Option A
gives the same day-to-day simplicity with no risk.

**Also recommended (security):** every staff member uses a long, unique password (a password
manager makes this easy). See the risk assessment for the controls that remain in place.

---

## 6. Technical architecture and technology stack

| Layer | Technology |
|---|---|
| Application | Node.js (version 24 or later), plain server-rendered HTML; no front-end framework |
| Hosting | Vercel serverless functions (all requests served by one function: `api/index.js`) |
| Database | Neon PostgreSQL in staging and production; built-in SQLite for local development and tests |
| File storage | Neon S3-compatible object storage (private originals, résumés, and approved public images) |
| CRM | Freshsales REST API (adapter ready; not yet configured) |
| Email | Microsoft 365 via Microsoft Graph (adapter ready; not yet configured) |
| Images | `sharp` (upload processing, metadata removal, optimized derivatives) |
| Scheduled work | Vercel Cron, daily at 06:00 UTC (`/api/cron/worker`, protected by a secret), plus an immediate background pass after each form submission |

**Security (VERIFIED by automated tests):** Content Security Policy with per-request nonces; anti-framing
and other security headers; CSRF tokens; scrypt password hashing; sign-in rate limiting and per-account lockout;
single-use account setup and password reset links; file-type checks based on file content; removal of photo GPS and other metadata;
blocking of macro documents and active PDFs; CSV export protected against spreadsheet formula
injection; rate limiting and hidden spam fields on public forms; database errors logged without
credentials.

**Safety guards (added after the December 15 incident; VERIFIED by tests):**

- Local or test copies refuse to start against the production database.
- Content migrations run only when explicitly requested, and require `--confirm-production` for production.
- Demo accounts can never be created in production.

The incident report is in [docs/incidents/](docs/incidents/).

---

## 7. Database and API overview

### 7.1 Database (33 tables, grouped)

| Group | Main tables |
|---|---|
| Website content | `pages`, `page_revisions`, `articles`, `redirects`, `business_settings`, `testimonials_claims` |
| Leads and CRM | `inquiries`, `inquiry_attachments`, `accounts`, `contacts`, `properties`, `crm_delivery_queue`, `notification_queue` |
| Recruiting (restricted) | `jobs`, `applicants`, `applications`, `application_attachments`, `application_notes` |
| Projects and media | `projects`, `project_gallery_items`, `project_before_after_pairs`, `media_assets` |
| Campaigns | `campaigns`, `scheduler_health` |
| Staff and security | `users`, `sessions`, `auth_policy_state`, `mfa_recovery_tokens`, `audit_log` |
| Operations and privacy | `analytics_events` (no personal data), `backup_runs`, `retention_policies`, `deletion_ledger` |

### 7.2 Public API

| Endpoint | Purpose |
|---|---|
| `POST /api/inquiries` | Quote / proposal requests |
| `POST /api/service-requests` | Existing client service requests |
| `POST /api/jobs/{job}/apply` | Job applications |
| `POST /api/uploads/presign` | Secure direct file upload preparation |
| `POST /api/consent`, `POST /api/analytics/event` | Cookie consent and privacy-safe analytics |
| `GET /api/health` | Health check: database type, storage, environment branch, integration status (no secrets) |
| `/api/cron/worker` | Scheduled worker; requires the cron secret |

### 7.3 Admin API

All endpoints live under `/admin/api/`. They require a signed-in session and a CSRF token, and each
checks the user's role. Endpoint groups: users, settings, pages (draft, submit, approve, return,
publish), campaigns, projects (including cover image), media, jobs and applications, inquiries, CRM
and notification replay, redirects, backups, retention policies and claims.

---

## 8. Deployment architecture

| Environment | Where | Database | Purpose |
|---|---|---|---|
| Local development | Developer machine | Neon branch `dev-local` or temporary SQLite | Development and automated tests |
| Staging preview | Vercel preview deployment (login-protected) | Neon branch `staging-preview` (scrubbed copy of production) | Client review and release testing |
| Production | Vercel production (`service-maintenance-website.vercel.app`) | Neon branch `production` | Live website |

- **Pushing to `main` deploys production automatically.** Merges to `main` therefore require approval.
- Staging previews get branch-specific settings that point them at the staging database. In those
  settings, external delivery is switched off (`DISABLE_EXTERNAL_DELIVERY=true`) and a guard rejects
  the production database.
- Before any production database change, a Neon recovery-point branch is created. Current recovery
  points expire on January 14, 2027.

---

## 9. Completed features

**VERIFIED (deployed to production):**

- Public website: all pages listed in Section 2, responsive design, SEO metadata, sitemap, accessibility basics.
- Quote, service request and careers forms with save-first storage, routing and file uploads.
- Admin Dashboard with seven roles, draft, review and publish workflow, audit log, backups and retention policies.
- Projects with publication safeguards (completion, client permission, approved media), a dedicated cover
  image, consistent 4:3 cards, and "Representative image" labelling for stock photos.
- Database connection resilience: the site survives dropped database connections.
- Safety guards against accidental production changes.

**VERIFIED (built; draft content waiting for approval):** Master Service Catalog — 15 categories,
recurring programs, HOA property type, legacy redirects, and quote preselection for every category.

**VERIFIED (release candidate; on staging, not yet in production):** Public site polish —
optimized responsive images, consistent "Request a Proposal" button text, tidier recurring-programs
list, heading spacing on editable content, and larger tap targets on service cards.

---

## 10. QA testing results (December 16, 2026)

| Test | Result |
|---|---|
| Automated test suite (`npm test`) | 77 tests: 76 passed, 0 failed, 1 skipped by design |
| Skipped database-resilience test, run separately against a temporary PostgreSQL database | 9/9 passed |
| Production build (`npm run build`) | Passed |
| Browser test, every public page at 375 / 768 / 1366 px, before and after catalog launch | No console errors, failed requests, broken images or horizontal scrolling; accessibility checks passed |
| Forms (quote, quote with preselected service, service request, job application) | All submitted and stored; empty submissions rejected |
| Service categories, subcategories, quote preselection and legacy redirects | 136/137 passed; the remaining item is expected behaviour (Building Engineer appears only after its page is published) |
| Admin regression, all seven roles | 105/105 passed |
| Staging preview smoke test (pages, legacy URLs, catalog, role access) | 107/107 passed |
| Staging preview browser test | 22 pages × 3 widths, 0 problems |
| Staging quote submission | Stored in staging; CRM and email correctly reported "not configured"; nothing sent externally |

**Why one test is skipped:** the database-resilience test deliberately disconnects live database
sessions, so it runs only against a fresh, non-production PostgreSQL database (`TEST_USE_PG=1`). It is
skipped in the normal suite to protect real databases, and was run separately with a pass.

Earlier QA reports are in [docs/qa/](docs/qa/).

---

## 11. Staging and production status

| Item | Status |
|---|---|
| Production | **VERIFIED** live on `main` (`45256fe`): original service structure, project cover feature, demo accounts deactivated |
| Release candidate | **VERIFIED** on staging: `feature/public-site-polish` (`92888b7`); all checks passed |
| Staging preview | https://service-maintenance-website-fbzzs3x3h-mahadev13.vercel.app (Vercel login required) |
| Merge to production | **PENDING** client approval |
| Catalog launch | **PENDING** client approval of content (see checklist) |
| CRM and email delivery | **PENDING** credentials (Section 12) |
| Two-factor enforcement | **PENDING** staff enrollment |

---

## 12. Pending CRM and email integrations (documented, not configured)

Both integrations are fully built and tested against simulated services. Until credentials are added,
every lead is safely stored in the database and listed for review in the Admin Dashboard. Nothing is lost.

### 12.1 Freshsales CRM

| | |
|---|---|
| What it does | For each valid inquiry it creates or updates the Freshsales Account, Contact, a note with the request details, and a Deal |
| Settings required (Vercel, Production) | `FRESHSALES_DOMAIN`, `FRESHSALES_API_KEY`, `FRESHSALES_DEAL_STAGE_QUALIFIED`, `FRESHSALES_DEAL_STAGE_PROPOSAL`, `FRESHSALES_DEAL_STAGE_WON` |
| Client action before launch | In Freshsales, check the custom field `cf_sm_service_family`. If it is a dropdown, add the 15 catalog values listed in [docs/MASTER_SERVICE_CATALOG.md](docs/MASTER_SERVICE_CATALOG.md) |
| Retry behaviour | Up to 3 attempts with increasing delays; then moved to the admin review list and an alert is queued |
| Current behaviour without credentials | Production records "not configured" and keeps the lead for review |

### 12.2 Microsoft 365 email

| | |
|---|---|
| What it does | Sends internal notifications by email: new quotes → `sales@smiaz.com`; existing client service requests → `operations@smiaz.com`; job applications → the job's Hiring Owner (fallback `hiring@smiaz.com`); CRM failures → `ops-alerts@smiaz.com` |
| Settings required (Vercel, Production) | `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`, `M365_SENDER` (default `notifications@smiaz.com`) |
| Client actions | Register an Azure application with the Mail.Send application permission, limited to the sender mailbox. Confirm that the five mailboxes above exist and are monitored |
| Customer emails | None. Customers see an on-screen confirmation with a reference number |

### 12.3 Safe activation order (RECOMMENDATION)

1. Add the credentials to the **Production** scope only. Never add them to Preview.
2. Submit one test inquiry on production, marked as a test.
3. Confirm the record appears in Freshsales and the email arrives.
4. Delete or close the test record.

---

## 13. Cleanup register (for future maintenance)

None of these items affects the live site or customer data. All are listed so nothing is forgotten.

| Item | Detail | Action |
|---|---|---|
| Staging test inquiry | Reference `27a71ea1-9a40-4f73-8fbe-f3e205be400d`, email `release-qa@staging.invalid`, in the **staging** database only. Its CRM and email queue rows are marked "not configured" and include one CRM-failure alert row | Remove during the next staging reset, or leave; it never reaches production |
| Earlier staging test data | QA accounts (`*@staging.invalid`) and test records from previous staging rounds, in the staging database only | Keep while staging is in use |
| Redundant preview deployment | `service-maintenance-website-rib4xs6fb-mahadev13.vercel.app`, created automatically when the branch was first pushed. It uses the generic preview settings (non-production branch `phase5-migration-verify`) and is login-protected. It was never used | Delete in Vercel → Deployments (requires manual confirmation) |
| Generic Preview settings | Point at Neon branch `phase5-migration-verify` and lack the external-delivery switch-off | RECOMMENDATION: add `DISABLE_EXTERNAL_DELIVERY=true` and `PRODUCTION_DATABASE_HOSTS` to the generic Preview scope |
| Old branch-scoped preview settings | Settings scoped to `feature/master-service-catalog` remain in Vercel | Remove after that branch is retired |
| Neon recovery-point branches | Six `prod-*` branches expire automatically on January 14, 2027. The project is at its 10-branch limit | Delete unneeded ones earlier if a new branch is required |

---

## 14. Remaining client dependencies

The full list, with approval boxes, is in [CLIENT_APPROVAL_CHECKLIST.md](CLIENT_APPROVAL_CHECKLIST.md). In summary:

1. Founding year: catalog says "since 1992"; site says 1989.
2. "Licensed general contractor" wording in the catalog.
3. ROC licence numbers: the site shows ROC 334827, 328349, 328350, but an earlier content report listed
   different numbers. Confirm against the Arizona ROC register.
4. Full office ZIP code.
5. Approved service and project photographs.
6. Provisional service mappings (Warehouse Repairs, Exterior & Site Maintenance).
7. Wording of editable button labels, and over-long page titles and descriptions.
8. Notification mailboxes and Freshsales and Microsoft 365 credentials.
9. Approval to merge the release candidate and to launch the catalog.
10. Staff enrollment in two-factor sign-in.
