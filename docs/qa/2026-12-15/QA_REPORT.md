# Pre-Staging QA Report — Master Service Catalog Release

Date: 2026-12-15 · Environment: local, isolated temporary SQLite databases · Browser: headless
Microsoft Edge (Chromium) via DevTools Protocol · Nothing committed, pushed or deployed; production
Neon and live Freshsales untouched.

## Verdict

**Ready for staging deployment** with one open verification: PostgreSQL compatibility was not run
locally (see Blockers). Run it on the staging Neon branch as the first staging check.
Not ready for **catalog publication** until the management decisions listed below are made.

## Results

| # | Area | Result | Evidence |
|---|---|---|---|
| 1 | All 15 service pages: every catalog subheading and service item, single H1, title, canonical, Service JSON-LD, Request a Quote link, no landscaping text | PASS | `tests/qa.test.js` LAUNCH; browser 15 pages × 3 widths |
| 2 | Seven admin roles: each role reaches exactly the admin areas its permissions allow; permission matrix unchanged | PASS | QA ROLES (9 areas × 7 roles), QA-ENV |
| 3 | Editor → approver → publisher workflow (draft, submit, return with mandatory comment, resubmit, publish, audit) | PASS | QA CMS WORKFLOW |
| 4 | Project creation wizard (Next, Back, validation, auto-slug, review, submit, related services saved) | PASS | Browser wizard run; admin screenshots held locally |
| 5 | Project editing (5 tabs), service pickers, evidence gate, publish permission, association with service pages | PASS | Browser tab switch; QA PROJECTS |
| 6 | Campaigns: catalog page picker, invalid targets dropped, approval permission, contextual module follows old→new mapping | PASS | QA CAMPAIGNS + LAUNCH |
| 7 | Articles: related-service dropdown validated, publish | PASS | QA ARTICLES |
| 8 | Historical analytics: legacy + catalog ids roll up by category | PASS | QA ANALYTICS |
| 9 | Quote form: all 25 service ids validate and route to the correct queue; HOA; 5 invalid-input cases rejected | PASS | QA QUOTE FORMS |
| 10 | Old URLs, stored redirects (no chains), sitemap (every URL 200), robots | PASS | QA SEO PRE-LAUNCH, LAUNCH; catalog tests |
| 11 | Broken internal links (crawl of all reachable public pages) — pre-launch, post-launch, after rollback | PASS | QA crawl (0 broken) |
| 12 | Catalog launch and rollback (current automatic mechanism) | PASS | QA LAUNCH / ROLLBACK; catalog tests |
| 13 | Desktop (1366), tablet (768), mobile (375) — horizontal overflow | PASS | 66 pre-launch + 90 post-launch page loads, 0 overflow |
| 14 | Browser console errors / failed requests (public pages) | PASS | 0 errors across 156 page loads |
| 15 | Mobile Services menu collapsible; desktop dropdown on hover/focus | PASS | `post-375-mobile-nav-expanded.png`, `post-1366-desktop-services-menu.png` |
| 16 | Admin pages desktop + mobile (dashboard, pages, projects, campaigns) | PASS | 0 errors; analytics/leads correctly 403 for Content Editor |
| 17 | Landscaping/irrigation claims removed (fresh and existing databases); landscape-area litter pickup kept | PASS | QA CONTENT (correction applied 3×, idempotent, audit-logged) |
| 18 | Production never creates demo-credential accounts; `admin:create` bootstrap; demo password refused | PASS | QA-SECURITY |
| 19 | Full automated suite | PASS | `npm test`: **59/59** |
| 20 | PostgreSQL compatibility (isolated database) | **NOT RUN** | See Blockers |

## Defects found and fixed during this cycle

1. **Project create wizard, project edit tabs and project photo dropzones had no JavaScript** — the
   code was dropped by commit `29c6d51`. Restored from `6007ad6`, adapted for the new service
   pickers (all ticked services sent), and de-duplicated with the remaining media-upload handler.
2. **Fresh production database failed to start** once demo accounts were blocked (QA job fixture has
   a foreign key to a demo user). QA fixtures are now seeded only together with demo accounts.
3. **Tablet layout**: recurring-programs lists were cramped at 768px; single column between 760–1079px.

## Remaining blockers / open items

| Item | Owner | Blocks |
|---|---|---|
| PostgreSQL compatibility not verified locally: Neon connector not authorized in this session; Docker not running; starting a local PGlite Postgres server was blocked by the session's permission policy. Run `npm run db:migrate` + smoke test against a **Neon staging branch** first. | Dev / ops | Staging sign-off |
| Freshsales `cf_sm_service_family`: confirm text field, or add 15 values (list in `docs/MASTER_SERVICE_CATALOG.md`) | CRM admin | Catalog publication |
| Explicit launch/rollback design (`docs/CATALOG_LAUNCH_DESIGN.md`) awaiting approval | Management | Recommended before publication |
| Homepage/property copy proposal (`docs/CONTENT_PROPOSAL_HOME_PROPERTIES.md`) awaiting approval | Management | Content update |
| Demo accounts that may already exist in production must be deactivated after real admins exist (startup now warns) | Platform admin | Production hardening |

## Management decisions required

1. Founding year (1989 vs 1992). 2. Service area wording. 3. Approved photographs (none invented).
4. Provisional mappings (warehouse repairs → 04, exterior & site maintenance → 02).
5. Site-wide CTA wording. 6. Approve the 15 catalog drafts. 7. Approve launch design and content proposal.

## Screenshots

`docs/qa/2026-12-15/screenshots/` — `pre-*` = current site (catalog drafts hidden),
`post-*` = after all 15 catalog pages are published. Widths 375 / 768 / 1366.
Raw browser results: `browserqa-pre.json`, `browserqa-post.json`.
