# Internal CRM — Test Report

Branch: `feature/internal-crm` · Run date: 2026-12-18 · **No test used the production database.**

## 0. Round 2: per-user CRM permissions and Admin Panel simplification (commit `88b70b7`)

| Suite | Environment | Result |
|---|---|---|
| Full automated suite (`npm test`) | Isolated SQLite | **100 tests: 99 passed, 0 failed, 1 skipped** (the pre-existing Postgres connection-kill test) |
| New permission suite (`tests/crm-permissions.test.js`, 11 groups) | Isolated SQLite | 11/11 groups passed |
| CRM + permission suites | Throwaway Postgres database `crm_pgtest` on dev-local (recreated for each file, dropped afterwards) | 11/11 + 12/12 passed |
| Role sweep (headless Edge) | Isolated SQLite | 7 roles + 4 CRM grant combinations, 83 screenshots, **0 overflow, 0 JS errors** |
| Staging smoke | Preview `service-maintenance-website-6n4j14hsv-mahadev13.vercel.app` on **staging-preview**, external delivery disabled | **58/58 passed**. QA records removed and the QA Analyst's CRM grant revoked afterwards |
| Production build | — | Passed |
| Production database | Read-only check after all runs | Untouched: 0 CRM tables, no `crm_permissions_json` column, no `crm_settings` table |

**Permission suite: what it proves**

| Group | Checks |
|---|---|
| Access gate | No grant → 403 on every CRM page and API. Hiring Owner grants are ignored. Reports-only users see only My work and Reports, and reports never include exports. Each tab and page is checked per permission. Existing role access is unchanged (Analyst keeps Analytics, Content Editor keeps Pages; CRM grants never open Users or Settings) |
| Routing | An unassigned sales inquiry notifies sales-area users only. An unassigned service request notifies service-area users only. An assigned lead notifies its owner only. Reports-only and hiring users are never notified |
| Visibility / IDOR | Default users see their own and unassigned leads in their area. A team lead sees all. Out-of-scope leads return 404 on the detail page, update, assign, activity and follow-up APIs, and the record is left unchanged |
| Assignment | Taking an unassigned lead works. Reassigning without *Assign leads* → 403. A taken lead leaves the pool. The team lead can reassign. A service-only owner for a sales lead → 400. A new lead is forced to its creator. Sales staff cannot add service requests |
| Opportunities | The owner is forced to the creator. Other reps and sales-only users get 404. Owner change without *Assign* → 403. The owner can move stages. Another rep's deals are not listed |
| Follow-ups | *Follow-ups* is required, and assigning to others needs *Assign*. Completing someone else's follow-up → 404. The assignee filter is ignored without team view |
| Customers | *Customer records* is required. The account owner is kept or forced without *Assign*, and the owner picker is hidden |
| Exports | *Export* is required separately. Exports are scoped and audited, and the buttons are hidden without the permission |
| CRM settings | Defaults are 4 hours and 7 active reasons. Settings require the *Settings* permission. Saving hours, deactivating a reason and adding a reason all work, and reasons are never deleted. A 0-hour reminder → 422. An inactive reason cannot close a deal. The reminder uses the configured hours and goes to area assigners |
| Grant API | Administrator-only. Hiring roles and administrators → 422. A grant and a revocation each take effect on the next request. Unknown keys are dropped. Every change is audited. Granting *Export* revokes the user's sessions. The directory shows the grants. Only the seven existing roles exist |
| Dashboards | My CRM work appears for CRM users. Team summary needs *Reports*. The scheduler panel and role accordion are removed. Settings shows Backups plus the Advanced sections, and Role Access Overview has moved |

Updated assertions in existing tests (intentional UI changes):
- `/admin/crm/queues` and `/admin/leads?tab=queues` now redirect to Settings & Backups → Delivery history.
- The CRM overview checks "My open leads" and "Team summary"; the won-value check moved to Reports.
- The dashboard no longer shows "My Role Scope" or the raw audit table.
- (Superseded December 18, 2026) The sign-in configuration warning was removed together with two-step sign-in.

Screenshots: `docs/admin-roles-screenshots/after/` (re-captured December 18, 2026 with the current sign-in; the
pre-change `before/` set was retired and remains in git history at commit 83505aa). It has a subfolder per role (and per grant
combination in `after/`), plus `roles.json` with the navigation and the backend status for 22 routes for each user.

## 1. Summary (round 1)

| Suite | Environment | Result |
|---|---|---|
| Full automated suite (`npm test`) | Isolated SQLite | **88 tests: 87 passed, 0 failed, 1 skipped** |
| CRM suite (`tests/crm.test.js`, 10 groups) | Isolated SQLite | 10/10 passed |
| CRM suite | Throwaway Postgres database `crm_pgtest` on the dev-local Neon branch (dropped afterwards) | 10/10 passed |
| Integration suite | Same throwaway Postgres database | 24/24 passed (an earlier ECONNRESET network flake passed on rerun) |
| Browser QA (headless Edge) | Isolated SQLite, seeded sample data | 17 pages × 3 widths = 51 renders, no problems. 62 internal links, none broken. 8/8 UI flows passed |
| Staging smoke | Vercel preview on the **staging-preview** Neon branch, external delivery disabled | **45/45 passed**. QA records removed afterwards |
| Production build (`npm run build`) | — | Passed |

The one skipped test is a pre-existing Postgres connection-kill test. It runs only when `TEST_USE_PG=1` is set against
a fresh database. It was skipped before this work too (baseline: 77 tests, 76 passed, 1 skipped).

## 2. CRM test groups (`tests/crm.test.js`)

| # | Group | What it proves |
|---|---|---|
| 1 | Steps 1–4 | A website inquiry is validated and stored, notifies CRM staff, and creates no Freshsales job |
| 2 | Steps 5–7 | Assignment with concurrency protection (stale write → 409), company, contact and property links, Contacted and Qualified |
| 3 | Step 8 | Qualifying creates exactly one opportunity, even with repeat and concurrent requests |
| 4 | Steps 9–11 | Pipeline progression, follow-up scheduling and completion, lost-reason rule, Closed Won |
| 5 | Steps 12–13 | Dashboard, reports, CSV export, audit log and activity history all reflect the workflow |
| 6 | Routing | Service requests go to Operations, reuse the existing contact and property, and never become opportunities |
| 7 | Duplicates | Existing customer with a new property; company, contact and property duplicate rules; manual-lead idempotency |
| 8 | Security | Role isolation (all 6 non-admin roles get 403), IDOR on notifications and records, CSRF, unauthenticated access, legacy routes |
| 9 | Resilience | Storage failure, external delivery disabled, worker never touches preserved CRM queue rows |
| 10 | Search | Search, filters and pagination |

Regression coverage comes from the rest of the suite: catalog, integration, QA, project-cover and unit tests.
The QA suite confirms that the 7-role permission matrix is unchanged and that previews can never use the production database.

## 3. Browser QA

Widths tested: 1440 (desktop), 820 (tablet) and 390 (phone).

**Pages checked:** Overview, Leads, New lead, Lead detail, Opportunities list and board, Opportunity detail, Contacts and contact detail,
Companies and company detail, Properties and property detail, Follow-ups, Reports, Notifications, Delivery Queues.

**Checks:** horizontal page overflow, controls without an accessible name, JavaScript errors and broken admin links. Result: none found.

**Fixed during QA:**
- the follow-up table was cramped in the narrow side column, so it became a compact list;
- tables now stack into labelled cards on phones;
- a raw `false` in "Multiple properties" now reads Yes/No.

**UI flows (all passed):**
1. Lead form validation: browser checks plus server field errors.
2. Creating a manual lead redirects to its detail page with a success message.
3. The "Assign to me" button works.
4. The follow-up form stores the time correctly in America/Phoenix.
5. Completing a follow-up works.
6. Moving a deal on the board works, and Closed Won asks for confirmation first.
7. Closed Lost without a reason shows the server error.
8. Notifications can all be marked read.

Screenshots are in `docs/internal-crm-screenshots/`. They show sample data only, not real customers.

## 4. Staging smoke (45 checks)

Preview: `service-maintenance-website-kep4k261i-mahadev13.vercel.app` (Vercel-protected).
Its `/api/health` reports branch `staging-preview`, `crm: internal`, `freshsales: disabled` and `m365_mail: unconfigured`.

| Area | Checks |
|---|---|
| Migration | All 5 CRM tables and the 7 new lead columns were created on staging by the normal startup migration |
| Pages | 13 CRM pages return 200; the legacy `/admin/leads` redirects to the CRM |
| Workflow | Manual lead → replay returns the same lead → same key with different details is refused (409) → assign → Contacted → stale write refused (409) → call logged → follow-up stored as UTC (Phoenix 09:30 = 16:30Z) → opportunity (a second request returns the same one) → Proposal Sent → Negotiation → Closed Won → lead status follows → stage history and timeline |
| Exports | CSV download works and is audit-logged |
| Security | Missing CSRF → 403. All 6 other roles get 403 on CRM pages and exports |
| External delivery | `crm_delivery_queue` row count unchanged (no Freshsales jobs) |
| Cleanup | Staging QA company, contact, property, lead, opportunity, tasks and notifications deleted |

## 5. Known limitations

- Microsoft 365 email is not configured, so notifications are in-app only. Email stays queued; this is intended.
- The board scrolls sideways inside its panel on phones, which is the usual pattern for a pipeline board.
- Superseded in round 2: other staff can now be given per-user CRM permissions (see the permission matrix).
