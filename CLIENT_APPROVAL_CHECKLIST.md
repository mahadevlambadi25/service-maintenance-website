# Client Approval Checklist — Service Maintenance Website

**Prepared:** December 16, 2026 · **For:** Service Maintenance management (Promptitude Inc.)
**Purpose:** Each item below needs a decision, information, or sign-off from the client. Nothing in
this list has been changed on the live website without approval.

Please tick each box, add a decision where asked, and return the signed copy to the project team.
Background for every item is in [FINAL_PROJECT_HANDOVER.md](FINAL_PROJECT_HANDOVER.md).

**Review site:** the staging preview (Vercel login or a shared preview link from the project team).

---

## A. Business information (required before catalog launch)

| # | Item | Currently shown | Decision / correct value | Approved |
|---|---|---|---|---|
| A1 | Founding year | Site: "Founded 1989 / roots to 1989". Catalog copy (not yet live): "since 1992" | | ☐ |
| A2 | Contractor licence wording | Catalog copy: "As a licensed general contractor…" | Keep / change to: | ☐ |
| A3 | Arizona ROC licence numbers | Site: ROC 334827, ROC 328349, ROC 328350. An earlier content report listed ROC 334982, 340441, 349261 | Confirm against the Arizona ROC register: | ☐ |
| A4 | Office address | 2105 S Hardy Dr., Suite 17, Tempe, AZ (ZIP not shown) | Full ZIP / walk-in status: | ☐ |
| A5 | Service area wording | "Greater Phoenix" and city list (unchanged) | Keep / change to: | ☐ |
| A6 | Phone, hours, monitored inbox | (480) 423-9196 · Mon–Fri 7:00 AM–5:00 PM · service@smiaz.com | | ☐ |

## B. Services and catalog

| # | Item | Decision | Approved |
|---|---|---|---|
| B1 | Content of the 15 catalog pages (review each on staging) | | ☐ |
| B2 | Mapping: old "Warehouse Repairs" page → 04 General Property Maintenance & Building Engineer | Confirm / change: | ☐ |
| B3 | Mapping: old "Exterior & Site Maintenance" page → 02 Pressure Washing & Exterior Cleaning | Confirm / change: | ☐ |
| B4 | Launch the Master Service Catalog (replaces the current 7 service pages, with automatic redirects) | Launch date: | ☐ |
| B5 | Button wording: service pages say "Request a Quote"; the rest of the site says "Request a Proposal". One editable home-page label still reads "Request a proposal" (lowercase) | Keep both / use one wording: | ☐ |
| B6 | Home page hero text (editable in Admin → Pages → Home) still reads "Day porter services, building repairs, and tenant improvements…". Suggested wording, taken from the catalog: "Recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects for commercial properties across Greater Phoenix." | Approve suggestion / supply wording: | ☐ |

## C. Photography and projects

| # | Item | Decision | Approved |
|---|---|---|---|
| C1 | Property-type and hero photos are generic stock images. Approve them for continued use, or supply real photos. Includes the two licensed Pexels photos on the Industrial & Manufacturing and HOA cards (sources in docs/IMAGE_CREDITS.md) | | ☐ |
| C2 | Service pages all use the same illustration. Supply approved photos per service category (optional) | | ☐ |
| C3 | Project case studies currently use stock photos labelled "Representative image". Supply real project photos with client permission to publish | | ☐ |

## D. Search engine text (optional improvements)

| # | Item | Decision | Approved |
|---|---|---|---|
| D1 | About 14 page titles exceed the recommended 60 characters (for example the Warehouse Repairs page) | Shorten / keep | ☐ |
| D2 | The Credentials and Service Area page descriptions exceed about 160 characters | Shorten / keep | ☐ |
| D3 | Image used when pages are shared on social media (none set today) | Supply an approved image | ☐ |

## E. CRM and email

| # | Item | Owner | Done |
|---|---|---|---|
| E1 | Freshsales account details (domain, API key, three deal stage IDs) provided privately to the project team | Client IT | ☐ |
| E2 | Freshsales custom field `cf_sm_service_family`: confirm whether it is text or a dropdown. If a dropdown, add the 15 catalog values | Client / Freshsales admin | ☐ |
| E3 | Microsoft 365: Azure app registration with Mail.Send permission limited to the sender mailbox; tenant ID, client ID and secret provided privately | Client IT | ☐ |
| E4 | Confirm these mailboxes exist and are monitored: `notifications@` (sender), `sales@`, `operations@`, `hiring@`, `ops-alerts@` (all @smiaz.com) | Client | ☐ |

## F. Staff access and security

| # | Item | Decision | Approved |
|---|---|---|---|
| F1 | Admin role setup. Recommended: three profiles (Administrator, Website Manager, Hiring Manager); see handover Section 5 | Option A (recommended) / keep as is | ☐ |
| F2 | Confirm the list of staff who need admin access, and their roles | | ☐ |
| F3 | Approve email + password sign-in without two-step verification (see `AUTHENTICATION.md` and `AUTH_SECURITY_RISK_ASSESSMENT.md`) | Approved by: | ☐ |

## G. Release approvals

| # | Item | Approved by | Date |
|---|---|---|---|
| G1 | Staging preview reviewed and accepted (public site polish) | | |
| G2 | Approval to merge `feature/public-site-polish` into production | | |
| G3 | Approval to launch the catalog (after sections A and B) | | |
| G4 | Approval to switch on CRM and email delivery (after section E) | | |

---

**Client sign-off**

Name: ______________________  Title: ______________________  Signature: ______________________  Date: ____________
