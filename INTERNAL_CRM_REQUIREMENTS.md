# Internal CRM — Requirements and Gap Analysis

Branch: `feature/internal-crm` · Prepared 2026-12-18 · Status: **staging, awaiting client approval**

## 1. Goal

The client does not use an external CRM. The Admin Panel must provide a complete internal CRM on the
existing website database (Neon Postgres). It must not depend on Freshsales, and no real emails are sent
unless Microsoft 365 is configured later.

## 2. Gap analysis (state before this branch → state now)

Legend: **Complete** = already met before this branch · **Partial** = parts existed and were extended ·
**Missing** = built new on this branch · **Requires modification** = existing behaviour that had to change.

| # | Requirement | Before | What was done | Now |
|---|---|---|---|---|
| A | Dashboard (KPIs, period filter, recent activity) | Partial: a leads tab with counts | New `/admin/crm` overview: 11 KPIs, period presets (7/30/90 days, year to date, all time, custom dates), Phoenix-time day boundaries, recent activity | Done |
| B | Leads and inquiries list, search, filters, detail | Partial: `/admin/leads` list with a status dropdown | New list with search plus 7 filters, pagination and a detail page (owner, status, priority, classification, timeline, follow-ups). Manual lead entry for phone, email, referral or walk-in leads | Done |
| B | Website forms create leads automatically | Complete | Kept. They now also record source, priority, a "received" activity and staff notifications | Done |
| B | Routing: new business → Sales, service → Operations, general → review | Partial: a routing queue existed | Team derived from the routing queue. Service requests always go to Operations and are never turned into opportunities automatically | Done |
| B | Careers kept separate | Complete | Unchanged. Recruitment data never enters the CRM, its exports or its notifications | Done |
| C | Contacts with duplicate prevention | Partial: contacts were created per submission | Contact list, detail and edit pages. A duplicate email (anywhere) or a duplicate phone (same company) is refused. Service requests now reuse the existing contact instead of creating a new one each time. Records are never merged on a shared email domain | Done |
| D | Companies | Partial: `accounts` table, no UI | Company list, detail and edit pages; duplicate names (case-insensitive) are refused | Done |
| E | Properties | Partial: `properties` table, no UI | Property list, detail and edit pages. Duplicates (same company, name and city) are refused. A new submission never overwrites an existing property | Done |
| F | Pipeline New → Contacted → Qualified → Proposal Sent → Negotiation → Closed Won / Lost | Missing (deal sync only into Freshsales) | `crm_opportunities` table, list and board views, stage history, lost reason required, owner required for Closed Won, at most one opportunity per lead, confirmation before closing | Done |
| F | No estimates, invoices or accounting | n/a | Values are labelled "estimated, not revenue". No financial documents are produced | Done |
| G | Follow-ups and activities in America/Phoenix time | Missing | `crm_tasks` and `crm_activities`: schedule, complete, cancel, reopen; overdue and due-soon flags; calls, meetings, emails and notes logged on a timeline | Done |
| H | Internal notifications (unread count, mark read, no duplicates) | Missing | `crm_notifications` with a unique `(user, dedupe key)`, an unread badge in the top bar and CRM tabs, and mark-one / mark-all read. Reminders cover new leads, overdue or due-soon follow-ups, leads unassigned for 4 hours and real email failures | Done |
| H | Microsoft 365 email stays optional | Complete | Unchanged. Without credentials, email stays queued and nothing is sent | Done |
| I | Reports and CSV exports with PII and formula protection | Partial: CSV helper existed | Reports page (sources, teams, stages, owners, conversion, lost reasons, follow-up workload) and 7 CSV exports. Every export uses the formula-injection-safe CSV writer and is audit-logged | Done |
| — | Disable Freshsales safely and keep its history | Requires modification | `CRM_PROVIDER` defaults to `internal`. In internal mode no external jobs are queued, the worker skips the CRM queue, replay is blocked (409) and deal sync is skipped. All Freshsales code and historic rows are preserved. `CRM_PROVIDER=freshsales` restores the old behaviour | Done |
| — | Reuse the 7 roles and server-side checks | Complete | All CRM pages and APIs require `MANAGE_LEADS_CRM`. No role or permission was changed. See the permission matrix | Done |
| — | Audit logs | Complete | Every CRM write and export writes an audit-log row | Done |
| — | Responsive and accessible UI | Partial | Verified at 1440 / 820 / 390 px: no horizontal overflow, every control has an accessible name, tables stack into labelled cards on phones | Done |
| — | Safe, additive, idempotent migrations | Complete (pattern) | 5 new tables and 18 new columns, all additive, with migration probes. No data is rewritten | Done |

## 3. Explicitly out of scope

- Estimates, invoices, payments and accounting.
- Sending real email or SMS (Microsoft 365 stays optional and unconfigured).
- Merging contacts or companies automatically.
- Permanently removing the Freshsales integration. Its code and history are preserved until the client approves removal.
- Any change to the 7 admin roles or their permissions (proposed only; see the permission matrix).

## 4. Client decisions still needed

See `INTERNAL_CRM_HANDOVER.md` §6 for the full list: CRM access for roles other than Platform Administrator,
the placeholder Freshsales IDs, the ROC licence numbers, removal of Freshsales code, notification recipients,
the lost-reason list and the 4-hour unassigned-lead reminder.
