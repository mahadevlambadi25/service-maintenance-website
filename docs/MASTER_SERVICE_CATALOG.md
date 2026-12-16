# Master Service Catalog — Implementation & Rollout Guide

Status: **implemented, awaiting management approval to publish.** The 15 catalog service pages
exist as CMS **drafts**. The public website keeps its current (pre-catalog) service structure until
an Approver & Publisher publishes all 15 drafts.

## 1. What the catalog is

Source: management's *Master Service Catalog — website content and implementation guide*.

- 15 numbered service categories, each with subheadings and individual services.
- A prominent **Recurring Service Programs** section linking to the category pages.
- **Request a Quote** on every service page.
- **Properties We Serve**: retail; office; warehouses and distribution; industrial,
  manufacturing and flex; HOAs and community common areas. (The catalog's "additional property
  types to consider" are **not** published until management confirms them.)
- Company introduction and closing statement ("One Company. Comprehensive Property Solutions.").
- Content rules: no pricing, warranties, guaranteed response times, trade-specific licensing claims
  or new service areas without management approval; **no landscaping or irrigation services**
  (landscape-area litter pickup belongs to day porter only).

All catalog content lives in one file: [`src/content/service-catalog.js`](../src/content/service-catalog.js).
Service lists are code-managed (copied verbatim from the catalog). Hero, summary, intro body and SEO
fields of each catalog page are editable in the CMS (Admin → Pages).

## 2. The 15 categories and URLs

| # | Category | Service id | URL |
|---|---|---|---|
| 01 | Day Porter, Janitorial & Commercial Cleaning | `cleaning-day-porter` | `/services/day-porter-janitorial-cleaning/` |
| 02 | Pressure Washing & Exterior Cleaning | `pressure-washing` | `/services/pressure-washing-exterior-cleaning/` |
| 03 | Parking Lot & Parking Garage Services | `parking-lot-garage` | `/services/parking-lot-garage-services/` |
| 04 | General Property Maintenance & Building Engineer Services | `property-maintenance-engineering` | `/services/property-maintenance-building-engineer/` |
| 05 | Asphalt, Concrete & Masonry | `asphalt-concrete-masonry` | `/services/asphalt-concrete-masonry/` |
| 06 | Electrical & Lighting | `electrical-lighting` | `/services/electrical-lighting/` |
| 07 | Plumbing, Sewer & Drainage | `plumbing-sewer-drainage` | `/services/plumbing-sewer-drainage/` |
| 08 | HVAC & Mechanical | `hvac-mechanical` | `/services/hvac-mechanical/` |
| 09 | Roofing, Waterproofing & Caulking | `roofing-waterproofing` | `/services/roofing-waterproofing-caulking/` |
| 10 | Painting, Drywall, Stucco & Flooring | `painting-drywall-flooring` | `/services/painting-drywall-stucco-flooring/` |
| 11 | Doors, Windows, Glass, Security & IT | `doors-windows-security-it` | `/services/doors-windows-glass-security-it/` |
| 12 | Welding, Fencing, Gates & Exterior Structures | `welding-fencing-structures` | `/services/welding-fencing-gates-structures/` |
| 13 | Commercial Construction & Tenant Improvements | `construction-tenant-improvements` | `/services/construction-tenant-improvements/` |
| 14 | Fire & Life Safety, Pest & Specialty Services | `fire-safety-pest-specialty` | `/services/fire-life-safety-pest-control/` |
| 15 | Bulk Trash, Restoration, Monsoon & Emergency Services | `bulk-trash-restoration-emergency` | `/services/bulk-trash-restoration-emergency/` |

CMS page ids are `pg-svc-<service id>` (e.g. `pg-svc-electrical-lighting`).

## 3. Old-to-new mapping (backward compatibility)

| Pre-catalog id / URL | Catalog category | After launch, old URL 301s to |
|---|---|---|
| `day-porter` | 01 | `/services/day-porter-janitorial-cleaning/` |
| `recurring-property-care` | 01 (lead grouping) | `/services/#recurring-programs` |
| `building-engineer` | 04 | `/services/property-maintenance-building-engineer/` |
| `commercial-maintenance` | 04 | `/services/property-maintenance-building-engineer/` |
| `warehouse-repairs` | 04 — **provisional** | `/services/property-maintenance-building-engineer/` |
| `exterior-site-maintenance` | 02 — **provisional** | `/services/pressure-washing-exterior-cleaning/` |
| `tenant-improvements` | 13 | `/services/construction-tenant-improvements/` |
| `tenant-move-outs` | 13 | `/services/construction-tenant-improvements/` |
| `procurement`, `not-sure` | unchanged | — |

"Provisional" mappings await management confirmation (their content spans several categories). To
change a mapping, edit `LEGACY_SERVICE_MAP` in `src/content/service-catalog.js`; no data migration is
needed because the mapping is applied at read time.

**Stored data is never rewritten.** Inquiries, projects, campaigns, articles and analytics events
keep the ids they were saved with. Compatibility is applied when data is read:

- **Quote form**: all 25 ids (15 catalog + 8 pre-catalog + 2 general) are accepted and stored as
  submitted. Routing queues are unchanged for pre-catalog ids; catalog 01–03 route to
  `day_porter_sales`, 04–15 to `sales_estimating`.
- **Old quote links** (`/request-proposal/?service=warehouse-repairs`) preselect the matching
  catalog category after launch.
- **Projects**: a service page shows approved projects tagged with its id *or* any equivalent id
  (e.g. a project tagged `warehouse-repairs` shows on category 04).
- **Campaigns**: a `service_contextual` campaign targeting an old service URL also appears on its
  catalog page (and vice versa).
- **Analytics**: Admin → Analytics adds *Inquiry Funnel by Master Service Catalog Category*, which
  rolls pre-catalog and catalog ids together.
- **Stored redirects** (e.g. `/day-porter-services`) point straight at the catalog page after launch
  (no redirect chains).

## 4. Launch mechanics (no flag, no data migration)

`src/services/catalog-state.js` derives the state from the CMS: the catalog is **launched** only
when all 15 `pg-svc-*` pages are Approved + Live.

| | Before launch (now) | After launch |
|---|---|---|
| Header nav | Services link (unchanged) | Services menu with all 15 categories + recurring programs; collapsible on mobile |
| Home "Our Services" | Three pillars (unchanged) | 15-category grid + Recurring Service Programs |
| `/services/` | Pillar overview (unchanged) | Catalog overview, recurring programs, closing statement |
| Pre-catalog service pages | Live, with Request a Quote | 301 to catalog pages (CMS records kept) |
| Catalog pages | Drafts (404 publicly; previewable) | Live |
| Quote form service list | Pre-catalog list | Catalog list |
| Sitemap | Pre-catalog pages | Catalog pages (pre-catalog excluded) |
| Capabilities PDF | Pre-catalog wording (+HOA) | Catalog categories + Properties We Serve |

Publishing a single catalog page makes that URL reachable but does not change navigation.
**Rollback:** unpublishing any one catalog page returns the whole public site to the pre-catalog
structure immediately.

### Reviewing before publication

- Admin → Pages → any `pg-svc-*` page → Preview: shows the page in its post-launch form.
- Add `&catalog=launched` to any page preview URL (e.g. `/admin/preview?path=/&catalog=launched`)
  to preview Home, the Services overview and the navigation as they will look after launch.

### Publishing (Approver & Publisher)

1. Review/edit each catalog draft (hero, summary, intro, meta).
2. Submit for review → Approve/Publish each of the 15 pages.
3. When the 15th page is published, the catalog structure goes live automatically.

## 5. Database & deployment notes

- `applyServiceCatalogMigration()` (in `src/db/seed.js`) runs **only** via `npm run db:migrate`
  (never at application startup; production requires `--confirm-production`). It only **inserts missing** catalog draft pages (`INSERT OR IGNORE`). It
  never publishes, unpublishes, deletes or edits existing rows.
- `npm run db:migrate` on an existing database runs **only** the content migrations; the full seed
  (demo content) runs only on an empty database.
- **Security fix:** demo/QA staff accounts (published password `SM-Staff-2026!`, fixed TOTP secrets)
  are created only when the `users` table is completely empty. Re-seeding or migrating can no longer
  resurrect deleted demo accounts or add them next to real staff.
- Demo accounts are also never created in a production runtime (`isProductionEnvironment()`); use
  `npm run admin:create` for the first administrator.
- `applyContentCorrections()` removes landscaping service claims from the pre-catalog day porter and
  recurring-care pages (exact-text, in place, audit-logged, idempotent). Landscape-area litter pickup
  remains under day porter.
- No schema changes. No new environment variables.
- Proposed explicit launch/rollback design (pending approval): [CATALOG_LAUNCH_DESIGN.md](CATALOG_LAUNCH_DESIGN.md).
- Proposed home/property copy (pending approval): [CONTENT_PROPOSAL_HOME_PROPERTIES.md](CONTENT_PROPOSAL_HOME_PROPERTIES.md).

## 6. Freshsales compatibility

The CRM adapter sends the stored service id in the custom field **`cf_sm_service_family`** on
Contacts and Deals, and in the text of Account/Contact notes and the Deal name. Property type
(including the new `hoa`) appears only in note text.

- **Before launch:** values sent are exactly the same as today (pre-catalog ids).
- **After launch:** new leads send catalog ids (longest: `property-maintenance-engineering`,
  32 characters).
- **Action required before launch:** in Freshsales Admin → Contacts and Deals → custom fields,
  check the type of `cf_sm_service_family`.
  - *Text field*: no change needed.
  - *Dropdown*: add these 15 values (and keep the existing ones):
    `cleaning-day-porter`, `pressure-washing`, `parking-lot-garage`,
    `property-maintenance-engineering`, `asphalt-concrete-masonry`, `electrical-lighting`,
    `plumbing-sewer-drainage`, `hvac-mechanical`, `roofing-waterproofing`,
    `painting-drywall-flooring`, `doors-windows-security-it`, `welding-fencing-structures`,
    `construction-tenant-improvements`, `fire-safety-pest-specialty`,
    `bulk-trash-restoration-emergency`.
  Otherwise Freshsales may reject the sync; leads are still saved locally and retried via the
  CRM delivery queue (no data loss), but sync would stall until fixed.

This was verified against the payload the code builds (automated test with a mocked Freshsales
API). It could not be verified against the live Freshsales account from the development machine
(no Freshsales credentials are configured locally).

## 7. Pending management decisions (intentionally not implemented)

1. Founding year: catalog says "since 1992"; site says "roots date to 1989" (catalog copy is shown
   only after launch; existing 1989 wording is unchanged).
2. Service area ("Greater Phoenix" and city list): kept as-is; no new areas added.
3. Approved photography for the 15 categories (generic illustration used meanwhile).
4. Provisional mappings: `warehouse-repairs` → 04 and `exterior-site-maintenance` → 02.
5. Site-wide CTA wording: service pages use "Request a Quote"; hard-coded buttons elsewhere now read
   "Request a Proposal" (release candidate, 2026-12-16); one CMS-editable label still reads
   "Request a proposal". Final wording pending management.

### 7a. Requirement audit (2026-12-16)

A requirement-by-requirement audit against the client's original document is in
[MASTER_SERVICE_CATALOG_FINAL_AUDIT.md](../MASTER_SERVICE_CATALOG_FINAL_AUDIT.md). Changes made during that audit
(visible only after launch, except the form labels):

- Launched home page: the closing statement "One Company. Comprehensive Property Solutions." now forms
  the final banner (it was previously only on `/services/`).
- Launched home page: the "Properties We Serve" section lists the five confirmed property types.
- Quote form: property-type labels and order follow the document's wording; stored values are unchanged.

Pre-launch editorial item: the home page hero summary (CMS page `pg-home`) still describes the
pre-catalog services and should be updated through the normal draft → approval workflow before launch.

## 8. Tests

`npm test` runs unit, integration and catalog suites. `tests/catalog.test.js` covers the draft
state, pre-launch behavior, partial publish, launch, rollback, redirects, sitemap, HOA, admin
pickers and validation, role boundaries, Freshsales payload shape and the demo-account fix. All
suites use isolated temporary databases.
