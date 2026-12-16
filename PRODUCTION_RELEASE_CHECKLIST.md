# Production Release and Rollback Checklist

**Prepared:** December 16, 2026 · **Applies to:** Service Maintenance Website (Vercel + Neon)

This checklist covers three separate releases. Each must be approved and carried out on its own.
**Do not combine them.**

| Release | What changes | Database change? | Approval needed |
|---|---|---|---|
| R1 — Public site polish | Images, styling, button text (branch `feature/public-site-polish`, commit `92888b7`) | No | Checklist item G2 |
| R2 — Master Service Catalog launch | Publishes the 15 catalog pages; old service URLs redirect | Yes (content only, through the Admin Dashboard) | Items A, B, G3 |
| R3 — CRM and email delivery | Adds Freshsales and Microsoft 365 credentials | No (settings only) | Items E, G4 |

**Important:** pushing or merging to `main` deploys production automatically through Vercel.
Never store credentials in the repository, this document, chat, or email. Enter them only in Vercel → Settings → Environment Variables.

---

## Before any release

- [ ] Written client approval recorded for this release (see [CLIENT_APPROVAL_CHECKLIST.md](CLIENT_APPROVAL_CHECKLIST.md)).
- [ ] Release scheduled for a low-traffic time, with the release owner and a second person available.
- [ ] Note the current production deployment in Vercel → Deployments (this is the rollback target).
- [ ] `npm test` passes (76 passed, 1 skipped by design, 0 failed as of December 16, 2026).
- [ ] `npm run build` passes.
- [ ] The staging preview has been reviewed and accepted.

---

## R1 — Public site polish

**Release**

- [ ] Open a pull request `feature/public-site-polish` → `main`; confirm it contains only commit `92888b7` and the documentation commit(s).
- [ ] Merge after approval; Vercel starts the production deployment automatically.
- [ ] Wait for the Vercel deployment status **Ready**.

**Verify (within 15 minutes)**

- [ ] `/api/health` reports `"ok": true`, `"dialect": "postgres"`, `"branch": "production"`.
- [ ] Home, Services, Properties, Request a Proposal, Careers and Contact load on phone and desktop.
- [ ] Property photos and the hero image appear (new `-480` / `-960` / `-1600` image files).
- [ ] Buttons read "Request a Proposal"; the recurring programs list (if shown) is evenly spaced.
- [ ] Submit one test quote with "TEST — release check" in the description and record its reference number for the release log.
- [ ] Admin sign-in works for the administrator.

**Rollback (if anything is wrong)**

- [ ] Vercel → Deployments → the previous production deployment → **Instant Rollback**. The site is restored within about a minute.
- [ ] Afterwards, run `git revert` on the merge in `main` so the code matches what is live.
- No database restore is needed, because R1 makes no database changes.

---

## R2 — Master Service Catalog launch

**Prerequisites**

- [ ] Client items A1–A6 and B1–B4 approved; any content corrections made as drafts and re-approved.
- [ ] Freshsales field `cf_sm_service_family` checked and updated if it is a dropdown (item E2). If Freshsales is not yet connected, note this; leads are still stored safely.
- [ ] Create a Neon recovery-point branch from `production` named `prod-pre-catalog-launch-YYYYMMDD`. If the 10-branch limit is reached, delete an expired or unneeded `prod-*` recovery branch first, with approval.
- [ ] Record the current state: the list of live pages and redirects (Admin → Pages).

**Release (in the Admin Dashboard; no code deployment)**

- [ ] An Approver and Publisher reviews each of the 15 catalog drafts (Admin → Pages → preview).
- [ ] Publish all 15 pages. The site switches to the catalog only when the 15th page is published.
- [ ] Public pages refresh within about 60 seconds (page cache).

**Verify**

- [ ] All 15 catalog pages load; the Services menu shows the catalog.
- [ ] Old addresses (for example `/services/day-porter/`) redirect permanently to the matching catalog page.
- [ ] Each catalog page's "Request a Quote" opens the form with that service preselected.
- [ ] `/sitemap.xml` lists the catalog pages.
- [ ] Submit one test quote with "TEST" in the description and record its reference number.

**Rollback**

- [ ] Quick rollback: unpublish any one catalog page (Admin → Pages). The site immediately returns to the original 7-page service structure and redirects stop.
- [ ] Full rollback (only if data was damaged): restore from the recovery-point branch with the project team; take no other action on production meanwhile.

---

## R3 — CRM and email delivery

**Prerequisites**

- [ ] Client items E1–E4 complete; credentials received through a private channel.
- [ ] Mailboxes confirmed as monitored.

**Release**

- [ ] Vercel → Settings → Environment Variables → **Production scope only**: add `FRESHSALES_DOMAIN`, `FRESHSALES_API_KEY`, `FRESHSALES_DEAL_STAGE_QUALIFIED`, `FRESHSALES_DEAL_STAGE_PROPOSAL`, `FRESHSALES_DEAL_STAGE_WON`, `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`, `M365_SENDER`. Mark the secrets as Sensitive.
- [ ] **Do not** add these to the Preview or Development scopes.
- [ ] Redeploy the current production deployment so the settings take effect.

**Verify**

- [ ] `/api/health` reports `"freshsales": "live"` and `"m365_mail": "configured"`.
- [ ] Submit one test quote. Confirm the Account, Contact, note and Deal appear in Freshsales, and that the `sales@` email arrives.
- [ ] Admin → Leads shows the delivery as delivered. Then delete or close the test records in Freshsales.
- [ ] Optional: replay earlier leads held for review (Admin → Leads → replay), only after the client confirms they want them sent.

**Rollback**

- [ ] Remove or blank the integration settings in Vercel (Production) and redeploy. Leads continue to be stored and wait for review; nothing is lost.

---

## After every release

- [ ] Record the release in the handover log: date, deployment, approver, result.
- [ ] Keep the recovery-point branch until at least 7 days of normal operation, or its expiry date.
- [ ] Update [FINAL_PROJECT_HANDOVER.md](FINAL_PROJECT_HANDOVER.md) Section 11 (status).
- [ ] Work through the cleanup register (handover Section 13) when convenient.

## Emergency contacts and access (fill in)

| Role | Name | Contact |
|---|---|---|
| Release owner | | |
| Client approver | | |
| Vercel account owner | | |
| Neon account owner | | |
