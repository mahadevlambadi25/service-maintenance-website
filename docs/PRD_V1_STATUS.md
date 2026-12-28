# PRD v1.0: Audit and Implementation Status

Source: *Commercial Service Maintenance Website PRD (v1.0)*
Branch: `feature/prd-v1-public-site` (not merged, not deployed)
Date: 2026-12-28

## 1. Audit of the live site before this work

Production (https://service-maintenance-website.vercel.app) was audited read-only. The check covered:

- 35 pages at desktop (1440 px) and mobile (390 px) widths
- 60 internal links
- a real mouse-movement test on the dropdown menus

Analytics and consent requests were blocked during the audit, so no visits were recorded.

| PRD item | Status before | Finding |
| --- | --- | --- |
| 4.1 Smart Search in the hero | Missing | No search existed. The hero held a large headline, a service dropdown form and a quick-action strip. |
| 4.1 Decluttered home page | Missing | 10 sections and about 940 words: hero, quick strip, 15 numbered categories, recurring programs, process, properties, projects, why-us, documents, FAQ, closing banner. |
| 4.1 Top-level navigation | Partial | Services, Properties and Projects existed. The Services menu's first item said "All Services". |
| 4.1 View All Services | Partial | A "View All Services" link sat on the home page only. |
| 4.1 Numerical prefixes | Present | "01 Day Porter & Janitorial" and so on in the menu, the home grid, the services cards, the service-page eyebrow ("Service Category 04"), quote dropdowns, the project filter and the capabilities PDF. |
| 4.1 Duplicate listings | Present | The home page listed the services twice: the 15-category grid and the recurring-programs list. |
| 4.1 Dropdown hover bug | **Confirmed** | Services and Careers menus closed as soon as the cursor moved down. Cause: the menu opens 6 px below the link, and that gap belongs to neither element. |
| 4.2 Smart Search behaviour | Missing | — |
| 4.3 AI chatbot | Missing | Conditional item (see section 5). |
| 4.4 Full service catalog | Done earlier | 15 categories copied from management's Master Service Catalog. All 15 pages are live and return 200. Carports, roof cleaning and emergency HVAC are all in the catalog. |
| 4.4 Completed projects | Needs client | 2 live projects. Their photos are licensed stock images ("Representative image"), not real before-and-after photos. Provenance is unconfirmed (see section 6). |
| 4.5 "1989" claim | Present | Shown on every page: footer link, home pill, why-us strip, documents tile, About heading and milestones, Careers hero and stat, capabilities PDF. |
| 4.5 Tagline "Commercial maintenance. Carefully managed." | Present | Home hero headline (stored in the CMS). |
| 4.5 All-caps titles | Present | Footer column headings are displayed in capitals. Small eyebrow labels are a deliberate design style and were kept. |
| 4.5 Official logo | Needs client | The placeholder brand mark is still in use. |
| Broken links, console errors, mobile overflow | None found | 0 broken links, 0 console errors, no mobile overflow. |

## 2. What this branch changes

### Home page (PRD 4.1)

The home page now has three parts, as the PRD asks.

1. **Smart Search hero**
   - Heading: "What can we help you with?"
   - A search box with example searches: AC not working, roof cleaning, carport repair, cleaning services, parking lot sweeping, plumbing leak.
   - An **"Urgent property issue?"** card with a large Call button, for the emergency caller persona.
2. **About Us (concise)**
   - The catalog's company introduction and closing heading ("One Company. Comprehensive Property Solutions.").
   - The five confirmed property types. Management's catalog requires these on the home page.
3. **Featured services**
   - Six cards: cleaning, HVAC, plumbing, roofing, carports/structures, pressure washing.
   - Each card has View service and Request a Quote, plus a **View All Services** button.
   - The six cover the PRD's example needs. The list is one constant (`FEATURED_SERVICE_IDS`) that the client can change.

Process, properties, projects, documents and FAQ content was removed from the home page only. It is still on the Services, Properties, Completed Projects, Credentials and About pages, which are all in the navigation.

The seasonal campaign slot is kept, so campaigns still work.

The old home page remains for the "catalog not launched" mode, which is used for staged rollbacks.

### Navigation (PRD 4.1)

- The first Services menu item is now **View All Services**.
- "Projects" is now **Completed Projects**.
- Menu items have no numbers.
- **Hover bug fixed.** An invisible bridge now covers the gap between the link and the menu. Tested by moving the mouse down 2 px at a time: both menus stay open, and clicking the first item works.
- Spacing is tightened only between 960 and 1099 px, so the longer label keeps the header on one row.

### No numbers in public listings (PRD 4.1)

Numbers were removed from:

- the menu, home grid and services cards
- the service-page eyebrow
- the public quote-form dropdowns
- the public project filter
- the capabilities PDF

Admin screens (CRM, analytics) keep the numbered labels as internal references.

### Smart Search (PRD 4.2)

| Requirement | How it is met |
| --- | --- |
| Context-aware matching, site content only | Searches only the Master Service Catalog: 15 categories and every listed service line. Everyday wording is mapped to catalog terms ("AC", "a/c", "swamp cooler" → HVAC; "carport", "covered parking" → exterior structures; "clogged toilet" → plumbing). No web results and no job postings. |
| Broad query ("cleaning") | Returns every category with cleaning work: day porter first, then pressure washing, parking, roof cleaning, drains, duct cleaning, carpet cleaning. |
| Specific queries ("roof cleaning", "carport", "my AC isn't working") | Returns only the matching service, with the exact catalog line, for example "Recurring and one-time roof cleaning". |
| Conversion routing | Each result says "Yes, we offer …" and has **Request a Quote** (the form opens with that service selected), **Call**, and **View service**. |
| Emergency | Urgent wording ("not working", "leak", "flood", "no power", "emergency") shows "This sounds urgent. Please call our team now" with a Call button, before any form. No response time is promised. |
| Unavailable services | Landscaping and irrigation get "not services we offer" (a catalog rule). Anything unknown gets "We could not find … contact our team", with quote, call and all-services links. |
| Works without JavaScript | The search box submits to `/search/` (not indexed). With JavaScript, results appear instantly via `GET /api/search` (rate-limited, input capped at 120 characters, output escaped). |

**Implementation note:** the search runs on the website's own server. It uses no external AI service, so there is no running cost and no pricing approval is needed. It meets every behaviour the PRD describes.

A model-based search (embeddings or an LLM) would cost money, so it would need the pricing approval in PRD section 6. The current design keeps the same interface, so a model could be added behind it later.

### Content (PRD 4.5)

- **"1989" removed** from the footer, home, About, Careers and the capabilities PDF.
  - The About heading now reads "Commercial property care across Greater Phoenix since 1992". The year comes from management's Master Service Catalog ("…services since 1992").
  - The "1989 Patrick Voita founded…" milestone row was removed.
- **"Carefully managed" tagline:** no longer shown. The home hero now uses the PRD's search prompt.
- **Footer headings:** shown as written ("Services", not "SERVICES").
- **Seed data:** updated so new environments match.

### Files

| File | Change |
| --- | --- |
| `src/services/smart-search.js` | New: search engine. |
| `src/views/search-views.js` | New: search box, results, `/search/` page. |
| `src/routes/public.js` | `/search/` route; project filter labels without numbers. |
| `src/routes/api-public.js` | `GET /api/search`. |
| `src/views/public-pages.js` | New home page; numbers removed; "1989" text fixed. |
| `src/views/layout.js` | Navigation labels; footer link. |
| `src/content/service-catalog.js` | `publicServiceLabel()` and `FEATURED_SERVICE_IDS`. |
| `src/lib/pdf-generator.js` | History text; no numbers. |
| `src/db/seed.js` | "1989" removed from seed content. |
| `public/js/app.js` | Instant search results (falls back to `/search/`). |
| `public/css/main.css` | Dropdown fix, search styles, footer headings, nav spacing at 960–1099 px. Existing colour tokens only. |
| `tests/smart-search.test.js` | New: 12 tests. |
| `tests/*.test.js` | Updated where the old home page or "1989" was asserted. |
| `package.json` | Test script includes the new file. |

## 3. Test results

- **`npm test`:** 130 tests, 129 pass, 0 fail, 1 skipped.
  - The new Smart Search suite covers the PRD examples, broad and specific queries, urgent detection, not-offered and unknown queries, catalog-only results, the home page, navigation, `/search/` without JavaScript, `/api/search`, and HTML escaping.
- **`npm run build`:** passes (44 source files, 6 public assets).
- **Browser check:** 39/39 on a local server with the catalog launched.
  - **Searching:** typing shows instant results; suggestion chips run a search; urgent, broad, not-offered and no-match answers all display correctly; clearing the box clears the results.
  - **Fallbacks and links:** `/search/` works with JavaScript disabled, and a result's quote link preselects that service in the form.
  - **Navigation:** the dropdown mouse test passes for both menus, and the nav stays on one row at 960, 1024, 1180, 1280 and 1440 px.
  - **Pages:** 8 pages at 1440 and 390 px with no overflow, no "1989" and no numbered services.
  - **Errors:** no JavaScript errors.
- **No TypeScript:** the project is plain JavaScript and has no TypeScript step.

## 4. Production content still to change in the CMS

The step-by-step checklist for editors is in [PRD_V1_CMS_CHANGES.md](PRD_V1_CMS_CHANGES.md).

Code cannot change these. They are stored CMS revisions in the production database. A Content Editor edits them and an Approver publishes, as usual.

| Page | Field | Contains | Visible? |
| --- | --- | --- | --- |
| `/` | Meta description | "Roots dating to 1989." | Yes: search-engine snippet and link previews. |
| `/` | Hero headline | "Commercial maintenance. Carefully managed." | No longer shown on the new home page. Still worth updating. |
| `/about/` | Meta description, hero headline | "roots dating to 1989" | Meta description yes; the headline is not displayed. |
| `/services/day-porter/` | Body | "Since 1989" | No: this retired page redirects to the catalog page. |

The internal claims register entry `clm-roots-1989` should also be reviewed. It is not shown publicly.

## 5. AI chatbot (PRD 4.3): Phase 2

No pricing confirmation or client cost approval for the chatbot appears in the project. PRD section 6 says no out-of-scope feature may be built until Dr. Ajay confirms pricing and the client approves any extra cost. The PRD also asks to decouple the chatbot if it puts the launch at risk.

**Decision:** the chatbot is not built in v1.0 and is documented as Phase 2.

**What v1.0 already covers:**

- Answers grounded only in company data: Smart Search uses only the service catalog.
- Emergency detection that sends users to the phone.
- Quote intake through the existing form, preselected from search results.

**Phase 2 would add:**

- a conversational interface
- guided intake questions
- model hosting, at a cost to be approved

## 6. Client information still required

The version to send to the client is in [PRD_V1_CLIENT_CONTENT.md](PRD_V1_CLIENT_CONTENT.md).

1. **Official logo:** replaces the placeholder mark (PRD 4.5).
2. **Real completed projects:** before-and-after photos, scope and client permission for each (PRD 4.4).
   - Both projects live today use licensed stock photos labelled "Representative image".
   - "Tempe Industrial Park Dock Apron & Overhead Door Restoration" is owned by a demo staff account.
   - "Mesa Retail Plaza Exterior & Signage Upgrade" went through the normal contributor and approver workflow on 2026-11-27.
   - Neither can be confirmed as a real job from the records. The client should confirm each one, or an Approver should unpublish it in the CMS. No project data was changed.
3. **Company history:** confirm the founding year and founder details. The site now says "since 1992" (from management's catalog) and keeps the 1992, 2006 and 2020 milestones.
4. **Master services check:** confirm the 15-category catalog against Michael's master services overview and any intake-form additions (PRD 4.4).
5. **Featured services:** confirm or change the six home-page services.
6. **Copy rewrite for conversion:** PRD 4.5 says this happens once real business data is supplied.
7. **Chatbot pricing decision:** Dr. Ajay and the client (section 5).

## Local development: if the new home page does not appear

The new home page, menus and service pages appear only when the Master Service Catalog is launched, meaning all 15 catalog pages are Approved and Live in the database the site is using. A local database created before the catalog launch (2026-12-16) has no catalog pages, so the site correctly falls back to the old pre-catalog pages, even with the new code. A quick sign: `/search/` works but the home page headline is still "Commercial maintenance. Carefully managed."

Fix for a local or dev database only (never production):

1. Check that `.env.local` points to a non-production database (`NEON_BRANCH=dev-local`).
2. Run `npm run db:migrate`. It adds any missing catalog pages as drafts and refuses production targets.
3. Publish the 15 catalog pages: through the CMS as an Approver, or by setting them to Approved and Live on the dev database.
4. Reload http://127.0.0.1:3000/. A running `npm run dev` server does not need a restart.

## 7. Deployment

- **Not deployed:** this branch is not merged and not deployed.
- **Production changes:** none. The audit and the database checks were read-only.
- **Before UAT:** deploy a staging preview, run the same browser checks against it, then request approval to release.

## 8. UI refinements and final PRD review (2026-12-28)

### UI work on this branch

- **Home:** the search box is the focal point, with a search icon and popular searches. The urgent-call card shows office hours. About Us has three facts already stated on the site. Service cards have icons and "View Details". The page ends with a Request a Quote and Call band.
- **Services:** a "Jump to" category bar, category icons, "View Details", and a Call button.
- **Service pages:**
  - A Call button sits under Request a Quote in the sidebar.
  - The 14-link list is replaced by three related services, drawn only from existing catalog categories (`RELATED_SERVICE_IDS`).
- **Completed projects:**
  - **Project cards:** cover image, service tags and "View project".
  - **Before-and-after badge:** shown only when approved before-and-after photo pairs exist.
  - **Detail page:** header facts, a four-step project overview (challenge, scope, work completed, result), a facts sidebar with quote and call actions, before-and-after photos, then the gallery.
  - **Service names:** catalog names without numbers, with duplicate legacy ids merged.
- **Smart Search:** matching words highlighted, result cards with icons, a loading spinner, popular searches when nothing matches, and a prominent urgent notice.
- **Consistency:**
  - Breadcrumbs line up with page content.
  - Card and panel corners match.
  - Panel headings are smaller.
  - Footer type is calmer.
  - Card grids use two columns on tablets (760–979px).
- **Forms:** a spinner on the submit button, three compact step indicators on mobile, and full-width buttons on mobile.

### Form submission check (test-only data)

The quote and existing-client service forms were tested in a real browser at 1440px and 375px. The test used a temporary SQLite database, deleted afterwards. Neon and S3 were switched off and outside delivery was disabled. All submitted data was clearly labelled as a test. The check confirmed:

- the service is preselected from search links
- every field has a label
- empty submissions show the error summary and field messages
- each step advances once valid
- the submit button shows a loading state
- the thank-you page shows a reference number
- each submission is stored once, in the temporary database only
- there are no JavaScript errors

Result: 28 of 28 checks passed.

### PRD v1.0 review

| PRD item | Status |
| --- | --- |
| 4.1 Smart Search hero, concise About, popular services, View All Services, Completed Projects nav, dropdown hover fix, no duplicates, no numbers | Done |
| 4.2 Smart Search: context-aware, PRD examples, catalog only, quote and call, unavailable services, broad and specific, urgent | Done (no paid AI) |
| 4.3 AI chatbot | Phase 2: needs pricing approval |
| 4.4 Full catalog; Completed Projects shows real work only, with before-and-after support | Catalog done; before-and-after supported. Real projects need client content (see [PRD_V1_CLIENT_CONTENT.md](PRD_V1_CLIENT_CONTENT.md)). |
| 4.5 Remove incorrect information, fix capitalization, keep the design | Done in code. Production CMS text still needs editing (see [PRD_V1_CMS_CHANGES.md](PRD_V1_CMS_CHANGES.md)). |
| 4.5 Official logo; conversion-focused copy | Waiting on client content |
| 6 No paid or unapproved features | Followed |
| Release | Not merged or deployed; waiting on approval |

## 9. Premium Corporate + Modern Luxury styling (2026-12-28)

The public site uses a Deep Charcoal Green + Sage + Pure White palette. This replaces
the earlier burgundy/bronze and the interim sky-blue themes. Layout, sections, content,
routes, forms, search and data are unchanged (PRD v1.0 section 2.2: the current layout
is approved; no new design system).

- All theme rules are in `public/css/theme.css`, loaded only by the public layout
  (`src/views/layout.js`) after `tokens.css` and `main.css`. Admin pages do not load
  it, so admin styling is unchanged. Removing that one `<link>` restores the old look.
- Brand colours (and their transparencies) only: Deep Charcoal Green `#182A27`
  (headings, main text, buttons, navigation, home hero, footer, call-to-action band),
  Sage Green `#789486` (accent lines, borders, icons only, because it is too light
  for text), Light Sage `#DCE5E1` (subtle section backgrounds, hover states, tags),
  Pure White `#FFFFFF` (all page backgrounds, cards, fields), Secondary Text `#4F5F58`.
  Error/alert states keep the existing status colours, so the urgent search notice
  still stands out.
- Home hero: the existing licensed building photo under a deep green overlay, with
  white headline and a white search bar. The urgent Call card sits on top as a white card.
- Fixes: Completed Projects "Apply filters" now lines up exactly with the dropdowns
  (54px). Project service tags wrap cleanly. The Properties tablet "empty block" was a
  lazy-loaded photo captured too early by the screenshot tool; the image loads
  correctly (705 x 396 at 768px). Tablet spacing above the portfolio panel was evened out.
- The cookie bar's inline cream text colour now uses the background token (white here).
- Not changed: the logo (waiting on the official logo), heading font, business copy.
  Mixed title-case headings such as "How We Protect Active Commercial Facilities" are
  CMS/business copy and are left for client review.
- Checks: 130 tests pass (1 skipped), build OK, 92/92 browser checks, 27/27 form
  checks on a throwaway SQLite database. 17 public pages at 1440/768/375px: no broken
  images, no horizontal scrolling, no console errors.

### 9.1 UX and responsive refinements (2026-12-28)

Styling only, still in `public/css/theme.css` (public pages only). No content, routes,
APIs, data or form logic changed.

- Header: the logo, menu and phone button stay on one row at every width from 960 to
  1440px (tighter spacing between 960 and 1259px). Mobile menu items are at least 44px tall.
- Smart Search: taller search bar (60px) with larger text and button; popular-search chips
  are 44px tall on touch screens.
- Urgent card: larger Call button; the "Request a quote" and "Existing client service
  request" links are separate tap targets and no longer run together.
- About: the three facts are clean bordered cards; the milestones table caption is left-aligned.
- Featured services: 2 columns between 760 and 1199px so "View Details" and "Request a
  Quote" stay on one row; card title links have a larger tap area.
- Careers: page heading uses the same size as every other page.
- Footer: 2 columns on mobile, 2 on small tablets, 4 on tablet/laptop (brand row on top),
  5 on desktop; link and text rows share one vertical rhythm with larger tap areas.
- Mobile: page-level action buttons stack full width; the existing sticky Call/Quote bar
  is white with a soft shadow.
- Audit of 37 public pages at 1440, 1024, 768 and 375px (148 page loads): no horizontal
  scrolling, nothing past the screen edge, no clipped text, no distorted or broken
  images, no console errors, header aligned on every page. The only remaining flag is an
  inline phone link wrapping inside a sentence on Careers, which is normal text flow.
- Checks: 130 tests pass (1 skipped), build OK, 92/92 browser checks, 27/27 form checks on a
  throwaway SQLite database.

### 9.2 Header-to-content spacing (2026-12-28)

- Visible gap from the bottom of the header to the first letters of page content, measured
  from screenshot pixels on 15 public pages: 48px at 1440 (half an inch), 36px at 768 and
  24px at 375 (within 1-2px everywhere). The section padding is 40/28/16px because the
  first text line has ~8px of built-in space above its letters; pages that open with the
  large heading (Privacy, Accessibility) use 37px on desktop. The thank-you card edge
  starts at the same padding.
- Why the earlier change looked unchanged locally: the dev server stamped CSS links with a
  version computed once at startup, and CSS is cached for an hour, so the browser kept the
  old stylesheet. `src/views/layout.js` now recomputes that version on each page outside
  production (production still computes it once at startup), so CSS edits show up after a
  normal refresh.

### 9.3 Coffee colour theme restored (2026-12-28)

At the client's request the original coffee palette is back on every public page. The colours were
taken from Git (tokens.css, unchanged since main `18715c1`), not re-picked:
Limestone #F4F0E8, Bone #E4DCCE, Carbon #24251F, Oxide #6B3026 (hover #53231B), Bronze #9B815D,
Muted Stone #625F55, Elevated surface #FAF8F3.

- `public/css/theme.css` no longer overrides any brand colour, so tokens.css and main.css colour the
  site exactly as before the green themes. The file keeps only the shape, spacing and responsive
  refinements (9.1) and the header-to-content spacing (9.2).
- The About fact cards keep their 9.1 card layout, using the coffee card surface and Oxide left
  border (the same colours the original design used for them).
- The CTA paragraph inline colour in `src/views/public-pages.js` is back to rgba(244,240,232,0.88),
  identical to main. Other inline colours already use the tokens.
- Layout check: header height, first-section padding and first-text position are identical to the
  previous commit at 1440/768/375 (measured in the browser before and after).
- Admin pages do not load theme.css and are unchanged.
