# Internal CRM — Architecture

Branch: `feature/internal-crm` · 2026-12-18

## 1. What was reused

| Existing piece | How the CRM uses it |
|---|---|
| Node HTTP server and string-template views (`src/server.js`, `src/views/*`) | New CRM pages use the same admin shell, CSS tokens and components |
| DB adapter (`src/db/database.js`) on SQLite for tests and Neon Postgres for staging and production | All CRM queries go through `db.prepare()` and `db.transaction()` |
| `inquiries` table | **Leads.** Website forms keep writing here |
| `accounts`, `contacts`, `properties` tables | **Companies, Contacts, Properties** |
| Sessions, CSRF, 7 roles, `MANAGE_LEADS_CRM` permission (`src/lib/permissions.js`) | CRM authentication and authorization; nothing changed |
| `audit_logs` | Every CRM write and export |
| `buildSafeCsv` | All CRM exports (formula-injection safe) |
| `notification_queue` and the M365 adapter | Unchanged; email stays optional |
| Delivery worker and Vercel cron | Also runs the CRM reminder sweep |
| Backup / restore and retention services | Extended to cover the new CRM tables |

## 2. What is new

| File | Purpose |
|---|---|
| `src/services/crm.js` | CRM domain logic: vocabulary, routing, leads, opportunities, activities, tasks, companies, contacts, properties, notifications, dashboard, reports, exports |
| `src/routes/admin-crm.js` | `/admin/crm/*` pages and `/admin/api/crm/*` JSON API |
| `src/views/admin-crm-views.js` | All CRM screens |
| `tests/crm.test.js` | 10 end-to-end and security test groups |
| CSS and JS additions in `public/css/admin.css` and `public/js/admin.js` | Board, timeline, field-level errors, confirmation before closing, "Assign to me" |

## 3. Data model (all additive)

New tables:

| Table | Key columns | Notes |
|---|---|---|
| `crm_opportunities` | `opportunity_id`, `inquiry_id` **UNIQUE**, account, contact and property, `owner_user_id`, `stage`, `estimated_value`, `expected_close_date`, `lost_reason`, `version` | One opportunity per lead. `version` gives optimistic locking |
| `crm_stage_history` | `entity_type` (lead or opportunity), `entity_id`, `from_stage`, `to_stage`, `actor`, `note` | Append-only |
| `crm_activities` | `activity_type` (note, call, meeting, email, system), `subject`, `body`, related links, `occurred_at` | Timeline |
| `crm_tasks` | `title`, `task_type`, `priority`, `status` (open, completed, cancelled), `due_at` (UTC), `assigned_user_id`, related links | Follow-ups |
| `crm_notifications` | `user_id`, `notification_type`, `title`, `link`, `dedupe_key`, `read_at`; **UNIQUE(user_id, dedupe_key)** | In-app notifications |

New columns:

- **inquiries:** `owner_user_id`, `priority`, `source`, `assigned_at`, `contacted_at`, `crm_version`, `created_by`
- **accounts:** `phone`, `email`, `website`, `address`, `owner_user_id`, `notes`, `updated_at`
- **contacts:** `job_title`, `notes`, `updated_at`
- **properties:** `address`, `notes`, `primary_contact_id`, `updated_at`

Existing rows keep working. `source` is derived for older rows, `priority` defaults to `normal` and
`crm_version` defaults to 0. Indexes are created after their columns exist.
`detectPgNeedsMigration` probes the new tables and columns, so the existing startup migration applies them once.

## 4. Provider switch (Freshsales kept, disabled)

`src/config.js`: `getCrmProvider()` returns `internal` (the default) unless `CRM_PROVIDER=freshsales`.

| Behaviour | `internal` (default) | `freshsales` |
|---|---|---|
| New `crm_delivery_queue` rows on submission | none | as before |
| Worker processes CRM queue | skipped, historic rows untouched | as before |
| `/admin/api/crm/replay/` | 409 "External CRM delivery is disabled" | as before |
| Freshsales deal sync on status change | skipped | as before |
| `/api/health` | `crm: internal`, `freshsales: disabled` | as before |

The Freshsales adapter, its tests and every historic queue row are preserved.

## 5. Request flow

1. A public form posts to `/api/inquiries` or `/api/service-requests`, which runs one transaction:
   1. upsert the company, contact and property (matching rules are in §6);
   2. insert the inquiry with its source and priority;
   3. record a "received" activity and notify CRM users;
   4. queue the email notification (sent only if M365 is configured).

   An external CRM job is queued only in freshsales mode.
2. Staff use `/admin/crm/*` pages. Writes go to the `/admin/api/crm/*` POST endpoints. Every write is checked in
   this order: session → `MANAGE_LEADS_CRM` → CSRF → validation → version check → transaction → audit log.
3. The cron (`/api/cron/worker`) runs the delivery worker plus `generateDueNotifications(force)`. Admin page
   loads also run the sweep, throttled to once every 2 minutes.

## 6. Duplicate and integrity rules

- **Company:** exact name, case-insensitive. A duplicate name is refused (409).
- **Contact:**
  - website submissions match within the company by email, then by phone;
  - manual entry refuses a duplicate email anywhere, or a duplicate phone within the same company;
  - records are never matched or merged on an email domain.
- **Property:**
  - quotes match on city and type; service requests match on the label;
  - a manual duplicate (company, name and city) is refused;
  - an existing property is never overwritten.
- **Opportunity:**
  - `UNIQUE(inquiry_id)`; creating it again returns the existing one;
  - a unique violation from a race is caught and treated the same way.
- **Concurrency:** `inquiries.crm_version` and `crm_opportunities.version`. A stale write returns 409 and the form tells the user to reload.
- **Idempotency:** website forms use the existing idempotency key (a race returns the replay); manual leads use `manual:<key>`.

## 7. Time zone

Due dates and activity times are entered and shown in America/Phoenix (no daylight saving) and stored as UTC ISO strings.
Dashboard presets use Phoenix day boundaries.
