# Proposal: Explicit Catalog Launch & Rollback

Status: **design for approval — not implemented.** Today's behavior (implemented): the catalog is
"launched" automatically when all 15 catalog pages are published, and unpublishing any one of them
reverts the whole public site to the pre-catalog structure.

## Problem

Coupling the site-wide structure to the publish state of 15 individual pages means a routine edit
(e.g. unpublishing one page to fix a typo) silently swaps the navigation, home page, services
overview, quote form, sitemap and redirects for every visitor, and back again on republish. Search
engines would see old URLs flip between 200 and 301.

## Proposed design

### 1. Explicit launch state (one stored setting)

Add to `business_settings` (additive columns via the existing `ensureColumn` migration, SQLite and
Postgres):

| Column | Type | Meaning |
|---|---|---|
| `catalog_state` | TEXT, default `'pre_launch'` | `pre_launch` or `launched` |
| `catalog_state_changed_at` | TEXT | ISO timestamp |
| `catalog_state_changed_by` | TEXT | user id of the person who launched / rolled back |
| `catalog_state_reason` | TEXT | required note for a rollback |

`getCatalogState()` reads this column instead of counting published pages. Page publish state no
longer affects site structure.

### 2. Launch action (Admin → Pages → "Master Service Catalog" panel)

- Visible to users with `publish_content` (Approver & Publisher). No new role or permission; the
  seven-role matrix is unchanged.
- Shows a readiness checklist computed live:
  1. All 15 catalog pages Approved + Live (hard requirement — button disabled otherwise).
  2. Freshsales `cf_sm_service_family` confirmed as text field or new values added (checkbox the
     publisher must tick; informational, not verifiable from the app).
  3. Management decisions recorded (founding year, mappings) — checkbox.
- Native confirmation dialog listing what will change; the publisher types `LAUNCH` to confirm.
- On launch: set `catalog_state = 'launched'`, bump the public cache version, write `audit_log`
  (`catalog_launch`).

### 3. After launch: one page unpublished ≠ site rollback

If a catalog page is unpublished while the catalog is launched:

- Site structure stays launched.
- That category is hidden from the Services menu, home grid, overview, footer and quote-form list.
- Its URL and any old URLs mapped to it return **302 → `/services/`** (temporary, so search engines
  keep the canonical page) until it is republished.
- Admin dashboard shows a warning banner: "Catalog launched — N category page(s) unpublished".

### 4. Explicit rollback action

- Same panel, same permission. Requires a written reason; type `ROLLBACK` to confirm.
- Sets `catalog_state = 'pre_launch'`; pre-catalog pages (kept Live in the CMS throughout) are
  served again immediately; audit entry `catalog_rollback` with the reason.
- No content or records are deleted in either direction.

### 5. Optional (decide at approval)

- **Two-person rule:** launch requires a second Approver & Publisher to confirm within 24 hours.
- **Scheduled launch:** set a Phoenix date/time; the existing scheduler flips the state.

## Findings from the deployed staging preview (2026-12-15)

- **No unpublish action exists in the CMS today.** With the current automatic mechanism, rolling the
  catalog back requires a database change. The explicit **Rollback** action above removes that need.
- **Up to 60 seconds of propagation on Vercel.** Public pages are served with
  `Cache-Control: public, max-age=60`; after a launch, rollback or publish, visitors can see the previous
  version for up to a minute (verified: `X-Vercel-Cache: HIT`, then fresh content after expiry). The launch
  panel should state this; an optional improvement is to purge the Vercel edge cache on launch/rollback.
- Verified on staging: draft preview, editor → approver → publisher workflow, single-page publish (site
  stays pre-catalog), full launch, rollback by unpublishing one page, relaunch.

## Implementation estimate

| Area | Change |
|---|---|
| `src/db/database.js` | 4 additive `ensureColumn` entries |
| `src/services/catalog-state.js` | read state column; expose per-category live set |
| `src/routes/public.js`, views | hide unpublished categories; 302 for unpublished category URLs |
| `src/routes/api-admin.js` | `POST /admin/api/catalog/launch`, `/rollback` (permission + CSRF + audit) |
| `src/views/admin-views.js`, `public/js/admin.js` | readiness panel + confirmation dialogs |
| `tests/catalog.test.js` | launch/rollback permissions, partial-unpublish behavior, audit entries |

Roughly one working day including tests. Existing drafts, mappings and data need no changes; the
current automatic behavior can be kept until this is approved.

## Questions for approval

1. Approve the explicit launch/rollback design?
2. Two-person rule — yes/no?
3. Scheduled launch — needed?
