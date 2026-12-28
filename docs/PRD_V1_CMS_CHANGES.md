# PRD v1.0: CMS changes for production

**Who does this:** a Content Editor drafts each change in the admin CMS, and an Approver publishes it through the normal content workflow.

**When:** after the PRD v1.0 code release is live.

**Why the CMS:** this text is stored in the production database, so the code release does not change it. Do not edit the database directly.

Production was checked read-only on 2026-12-28. Each item below is still the published revision 1.

## Before you start

The new wording says "since 1992", the year in management's Master Service Catalog. If the client confirms a different founding year (see [PRD_V1_CLIENT_CONTENT.md](PRD_V1_CLIENT_CONTENT.md), item 3), use the confirmed year in every row and tell the developers, so the code wording can be updated to match.

## Page text to change

| # | Page | CMS field | Current published text (summary) | Replace with | Where it shows today |
| - | --- | --- | --- | --- | --- |
| 1 | Home `/` | Meta description | "…tenant improvements for commercial properties across Greater Phoenix. Roots dating to 1989." | "Day porter services, commercial building repairs, and tenant improvements for commercial properties across Greater Phoenix since 1992." | Google results and link previews |
| 2 | Home `/` | Hero headline | "Commercial maintenance. Carefully managed." | "What can we help you with?" | The new home page shows a fixed search heading instead. Update this so the CMS matches the site. |
| 3 | About `/about/` | Meta description | "Learn about Service Maintenance's roots dating to 1989, leadership transition…" | "Learn about Service Maintenance's history since 1992, leadership transition to Promptitude Inc. in 2020, and our five core operating values." | Google results and link previews |
| 4 | About `/about/` | Hero headline | "Our roots date to 1989 across Greater Phoenix" | "Commercial property care across Greater Phoenix since 1992" | Not shown, because the About heading comes from the code. Update this for consistency. |
| 5 | Day porter (old page) `/services/day-porter/` | Body | Heading "Accountable Daytime Presence Since 1989" and the sentence "Our roots date to 1989…" | Heading "Accountable Daytime Presence"; the first sentence becomes "Service Maintenance has provided day porter services in Greater Phoenix for decades." | Not shown. The page redirects to the catalog page. Update it so the claim is not stored as live copy. |

Rows 1 and 3 are the only text visitors can see today, so do them first.

## Other records to review (not public)

| # | Area | Record | Action |
| - | --- | --- | --- |
| 6 | Claims register | `clm-roots-1989` ("roots to 1989") | Once the client confirms the founding year, mark it retired or correct it. Do not delete it: claim history is kept. |
| 7 | Projects | "Tempe Industrial Park Dock Apron & Overhead Door Restoration" | Uses stock photos, and its owner is a demo staff account. If the client does not confirm it as a real job, an Approver should unpublish it. Do not delete it. |
| 8 | Projects | "Mesa Retail Plaza Exterior & Signage Upgrade" | Uses stock photos and was approved 2026-11-27. Keep it only if the client confirms it, otherwise unpublish. |

## Check after each change

- After publishing, open the page and view the page source. The new meta description should appear within about 60 seconds (CDN cache).
- After rows 1–5, searching the public site for "1989" should return nothing.
