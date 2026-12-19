# Final Pre-Release Audit: Admin Panel and Internal CRM

**Date:** 18 December 2026 · **Branch:** `feature/internal-crm` (commit `85380eb`) · **Staging:** `service-maintenance-website-9v42zf956-mahadev13.vercel.app` (preview, isolated `staging-preview` database)

Nothing has been merged to `main` or deployed to production. No production data was changed and no Neon branch was deleted.

## 1. Recommendation: GO, subject to four approvals

The audit found no release-blocking defect. Every defect it did find was fixed on the branch and re-tested (section 4). The code is ready for production once these are settled:

1. **Your explicit approval** to merge `feature/internal-crm` into `main` and deploy.
2. **A free Neon branch slot** for the pre-release recovery point. The project is at its 10-branch limit; section 8 recommends which branch to remove.
3. ~~Two-step sign-in setting~~ **Superseded on December 18, 2026:** staff sign in with email and password only, at the client's request. See [AUTHENTICATION.md](AUTHENTICATION.md). The screenshots were re-captured without the old sign-in banner.
4. **Launch CRM access:** which staff get CRM access, and which preset each gets. This is not a blocker: Platform Administrators have full CRM access from day one.

## 2. Scope and method

| Check | How it was done |
|---|---|
| All 7 roles and 4 grant combinations | Automated browser crawl on a throwaway database: every page each account can reach (navigation, tabs, sub-tabs, in-page links, detail pages). 207 pages. |
| Desktop, tablet and mobile | Every page measured and screenshotted at 1440 px, 820 px and 390 px (621 screenshots). |
| Every button, form, link and filter | Automated checks on each page: links that return an error, forms with no submit, controls with no handler, unlabeled fields, empty buttons, "undefined"/"NaN" text, horizontal overflow, small mobile tap targets and JavaScript errors. Plus a static check that every form and button endpoint maps to a real route. |
| Inquiry-to-deal workflow | Automated end-to-end tests (13-step CRM workflow) on SQLite and on a throwaway Postgres database; 58-check smoke test on staging. |
| Backend authorization | Independent code review of every admin page and API route, with proof-of-concept tests for each suspected defect. |
| Business-user review | Manual review of dashboards, lead and deal pages, settings, user management and analytics for clutter, duplicate controls and confusing wording. |

The four grant combinations tested were Analyst + Sales staff; Content Editor + Service coordinator; Analyst + Team lead; and Analyst + Sales with Reports and Export.

## 3. Module-by-module results

| Module | Who sees it | Result | Notes |
|---|---|---|---|
| Sign-in and sessions | All staff | Pass | Sessions are revoked on role, password or sensitive-grant changes. |
| Dashboard | All roles, content varies by role | Pass, improved | Alerts are now in plain language and at the top; the CRM work panel is shown only to CRM users. |
| Pages & Content (pages, articles, claims, redirects) | Admin, Content Editor, Approver | Pass | No functional changes. |
| Projects & Media | Content Editor, Approver, Project Contributor | Pass, improved | The photo upload field now has an accessible label. |
| Seasonal Campaigns | Content Editor, Approver | Pass | No changes. |
| Careers & Applications | Hiring Owner, Hiring Reviewer | Pass | No changes. CRM is never available to hiring roles. |
| Analytics & Reports | Admin, Analyst, hiring roles | Pass, label fixed | Service requests now show a readable label instead of "existing-service". See open item O2. |
| Reviews & Activity | Admin, Approver | Pass | No changes. |
| Users & Roles, including CRM access | Admin only | Pass, hardened | Grants are cleared when a role change makes a user ineligible. The last-admin rule now counts additional admin roles. The area rule is enforced. |
| Settings & Backups | Admin only | Pass, hardened | A partial save can no longer blank business fields such as the ROC numbers. Changed fields are now recorded in the audit log. The heading is now "Business details". |
| CRM: My work | Anyone with CRM access | Pass, improved | Duplicate "Open pipeline" button removed. Summary cards only link to pages the user can open. |
| CRM: Leads (list, detail, add, assign) | Sales or Service grant, Admin | Pass, improved | Clearer status chips; full-width activity subject; deal details hidden when the deal is not visible to the user. |
| CRM: Pipeline (board, list, deal page) | Sales grant, Admin | **Defect fixed** | The owner filter on the board returned an error for every non-admin. It now works and keeps record scope. |
| CRM: Customers (companies, contacts, properties) | Customer records grant, Admin | Pass, hardened | Lead and deal counts only include records the user can see. |
| CRM: Follow-ups and activity log | Follow-ups grant, Admin | Pass, hardened | Logging calls, emails and notes now requires the Follow-ups & activity grant, as its label says. |
| CRM: Reports and CSV exports | Reports or Export grant, Admin | Pass, hardened | Exports are scoped and audited. Reports need an area (Sales or Service). |
| CRM: Settings (lost reasons, reminder) | Settings grant, Admin | Pass | Defaults preserved: 7 reasons, 4 hours. |
| Notifications | CRM users | Pass, improved | Notifications for records the user can no longer open lose their link and say so. |
| Delivery history (email / Freshsales) | Admin only (Settings → Advanced) | Pass | Freshsales disabled; Microsoft 365 optional and not configured. |
| Responsiveness | All pages | Pass | No horizontal overflow at 1440, 820 or 390 px on any of the 207 pages. |

**Navigation per account (final sweep)**

| Account | Sidebar | CRM tabs |
|---|---|---|
| Platform Administrator | Dashboard, Pages & Content, CRM, Analytics & Reports, Reviews & Activity, Users & Roles, Settings & Backups | My work, Leads, Pipeline, Customers, Follow-ups, Reports, Settings |
| Content Editor | Dashboard, Pages & Content, Projects & Media, Seasonal Campaigns | none |
| Approver and Publisher | Dashboard, Pages & Content, Projects & Media, Seasonal Campaigns, Reviews & Activity | none |
| Hiring Owner / Hiring Reviewer | Dashboard, Careers & Applications, Analytics & Reports | none (cannot be granted) |
| Project Contributor | Dashboard, Projects & Media | none |
| Analyst | Dashboard, Analytics & Reports | none |
| Analyst + Sales staff | Dashboard, CRM, Analytics & Reports | My work, Leads, Pipeline, Customers, Follow-ups |
| Content Editor + Service coordinator | Content Editor items + CRM | My work, Leads, Customers, Follow-ups |
| Analyst + Team lead | Dashboard, CRM, Analytics & Reports | All except Settings |

The Platform Administrator has no Projects, Campaigns or Careers access. This is by design: the role map says administrators get no hiring data and no content publishing by default.

## 4. Defects found and fixed in this audit

**Security and record-level access** (found by the independent authorization review; each one is covered by a new regression test)

| # | Finding | Severity | Fix |
|---|---|---|---|
| S1 | Pipeline board owner filter returned a server error for every non-admin CRM user. | Medium (failed closed, no leak) | The owner filter is now added to the record scope instead of replacing it. |
| S2 | CRM grants stored on a user came back silently after a hiring role was changed to a non-hiring role, including export and settings rights. | Low–Medium | Grants are cleared and audited whenever the new roles include Platform Administrator, Hiring Owner or Hiring Reviewer. |
| S3 | Logging an activity did not check the Follow-ups & activity grant. | Low | The API and the form now require that grant. |
| S4 | Lead attachments were blocked for granted staff, and the check was not tied to lead visibility. | Low | Attachments now follow lead visibility; out-of-scope leads return 404. |
| S5 | A lead page could show a deal's name, stage and value the user cannot open; customer lists counted leads and deals from other areas. | Low | Hidden when not visible; counts are scoped. |
| S6 | The last-admin protection ignored additional (extra) admin roles. A partial settings request could blank business fields, including the ROC numbers. | Low (admin-only) | Admins are counted across all roles. Omitted settings fields keep their value, and changed fields are audited. |
| S7 | A reports-only grant (no Sales or Service area) produced a CRM where every page was empty. | Low (confusing) | Team-wide view, Assign and Reports are refused without an area. Any existing account in that state sees an explanation instead of empty pages. |

**UI and UX**

| # | Issue | Fix |
|---|---|---|
| U1 | The CRM summary cards linked a reports-only user to pages they cannot open (403). | Card links are shown only when the page is allowed. |
| U2 | Notification links pointed at leads since reassigned (404). | The link is removed, with "This record is now handled by someone else." |
| U3 | The "Open pipeline" button duplicated the Pipeline tab. | Removed. |
| U4 | Lead chips were unclear: a bare "Normal", "Review Queue", and "Valid Lead" always shown. | Now "Normal priority" and "Queue: Review"; the classification chip appears only when it is not "Valid". |
| U5 | The activity Subject field was half-width and cut off its placeholder. | Full width. |
| U6 | The MFA banner used developer language. | Plain-language wording. |
| U7 | The email-delivery alert was at the bottom of the dashboard and always said Microsoft 365 was "not configured". | Moved to the top; wording follows the real configuration. |
| U8 | The "Company Contact & Credential Profile" heading was confusing. | Now "Business details". |
| U9 | Analytics showed the raw id "existing-service". | Now "Service request (existing customer)". |
| U10 | The hidden confirm dialog used a second `<h1>` on every page; the photo upload input had no label. | `<h2>`; label added. |

The final crawl's only remaining warnings are two false positives. The page editor autosaves and its actions are separate buttons; the project Save button sits outside its form and points to it with `form=`.

## 5. Remaining issues and open decisions

| # | Item | Owner | Blocks release? |
|---|---|---|---|
| O1 | ~~Two-step sign-in setting in production.~~ Superseded: password-only sign-in (see AUTHENTICATION.md and AUTH_SECURITY_RISK_ASSESSMENT.md). | Client approval | Yes (approval of the sign-in process) |
| O2 | Hiring Owner and Hiring Reviewer can open Analytics, which shows inquiry, campaign and project totals (counts only, no personal data). Restricting this would change an existing role's responsibilities, so it was left unchanged. | Client decision | No |
| O3 | ROC licence numbers: the Properties page shows 334982 / 340441 / 349261; the rest of the site and Business details show 334827 / 328349 / 328350. Not changed. | Client confirmation | No (content) |
| O4 | Placeholder Freshsales IDs (`fs_sandbox_*`) are preserved in production, as instructed. | Client decision (later) | No |
| O5 | Customer records (companies, contacts, properties) are shared across everyone with the Customer records grant, as approved under D3. Lead and deal counts on those lists are now scoped. | Confirm with client | No |
| O6 | Notification titles keep the company name after a lead is reassigned. The user was entitled to see it when notified; only the link is removed. | Accept | No |
| O7 | Launch CRM grants for named staff (presets). | Client decision | No |

## 6. Test results

| Suite | Environment | Result |
|---|---|---|
| Full automated suite (`npm test`) | Isolated SQLite | **101 tests: 100 passed, 0 failed, 1 skipped** (the pre-existing Postgres connection-kill test) |
| CRM workflow suite (`tests/crm.test.js`) | Throwaway Postgres database `crm_pgtest` on dev-local, dropped afterwards | 11/11 passed |
| Permission suite (`tests/crm-permissions.test.js`, now including the final-audit regressions) | Same throwaway Postgres database (recreated) | 13/13 passed |
| Staging smoke (workflow, role isolation, grant/revoke, CSRF, exports, no external CRM jobs) | Preview `9v42zf956` + `staging-preview` database | **58/58 passed**; QA records cleaned up |
| Browser crawl: 11 accounts × 207 pages × 3 widths | Throwaway SQLite | 0 broken links, 0 overflow, 0 JavaScript errors, 0 unlabeled fields; 2 known false positives |
| Production build check (`npm run build`) | Local | Passed |

## 7. Database isolation (read-only checks, 18 Dec 2026)

| Database | CRM tables | `users.crm_permissions_json` | ROC numbers | Last audit entry |
|---|---|---|---|---|
| **production** | 0 of 6 | absent | ROC 334827, ROC 328349, ROC 328350 (unchanged) | 06:19:39 UTC, the daily backup job |
| staging-preview | 6 of 6 | present | unchanged | 10:46 UTC, the staging smoke test's grant/revoke step |

- **Production has none of the CRM schema.** It is still exactly as it was before the CRM work: 11 users across exactly 7 roles, and the placeholder Freshsales row preserved.
- **The staging preview reports branch `staging-preview`** (Postgres), with CRM internal, Freshsales disabled and Microsoft 365 unconfigured.
- **The Postgres test runs used a throwaway database** on the dev-local branch, created and dropped for each run.

## 8. Neon recovery branches (read-only list)

Project `blue-frog-83831212`, region aws-ap-southeast-1. There are 10 branches, which is the plan limit. Purposes are taken from the branch names and the release history.

| Branch | Created (UTC) | Restore point | Purpose | Auto-expiry |
|---|---|---|---|---|
| production (default) | 2026-11-25 11:32 | — | Live database | — |
| staging-preview | 2026-12-15 09:33 | production @ 12-15 09:32 | Isolated database for branch previews (CRM staging) | — |
| dev-local | 2026-12-15 07:10 | production @ 12-14 23:23 | Local development database | — |
| phase5-migration-verify (**archived**) | 2026-11-26 07:18 | production @ 11-26 07:18 | One-off verification of the Phase 5 migration | — |
| prod-pre-demo-deactivation | 2026-12-15 08:50 | production @ 12-15 07:23 | Recovery point before demo accounts were deactivated | 2027-01-14 |
| prod-pre-release-20261215 | 2026-12-15 10:19 | production @ 12-15 10:15 | Recovery point before the 15 Dec production release | 2027-01-14 |
| prod-pre-cover-images | 2026-12-15 11:08 | production @ 12-15 11:08 | Recovery point before project cover images were set | 2027-01-14 |
| prod-pre-cover-feature | 2026-12-15 11:55 | production @ 12-15 11:40 | Recovery point before the cover-image feature release | 2027-01-14 |
| prod-pre-catalog-launch-20261216 | 2026-12-16 10:32 | production @ 12-16 10:23 | Recovery point before the 15-category catalog went public | 2027-01-15 |
| prod-pre-properties-cards-20261217 | 2026-12-17 08:44 | production @ 12-17 08:44 | Recovery point before the Properties cards and photo releases (most recent) | 2027-01-16 |

**Recommended for removal: `phase5-migration-verify`.**
- It is archived, it is the oldest branch (26 Nov), and it was a one-off migration check rather than a recovery point for any release.
- Six newer production recovery points supersede it.
- Removing it frees the slot needed for a `prod-pre-crm-release` recovery point.

If you would rather keep it, the next candidate is `prod-pre-demo-deactivation`. It is the oldest recovery point, and `prod-pre-release-20261215` covers the same day.

Note that the six recovery branches expire automatically between 14 and 16 January 2027.

Nothing has been deleted. Removing a branch needs your explicit approval.

## 9. Evidence

- Screenshots: `docs/final-audit-screenshots/<account>/`. For each account: the dashboard at 1440 / 820 / 390 px, the main pages at 1440 px, and the main CRM pages at 390 px. Crawl data is in `docs/final-audit-screenshots/audit.json`.
- Earlier role screenshots (current UI): `docs/admin-roles-screenshots/after/`.
- Permission rules: `INTERNAL_CRM_PERMISSION_MATRIX.md`. Earlier UI changes: `ADMIN_UI_SIMPLIFICATION.md`. Rollback plan: `INTERNAL_CRM_HANDOVER.md`.
