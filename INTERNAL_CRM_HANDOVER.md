# Internal CRM — Handover, Release Plan and Rollback

Branch: `feature/internal-crm` · Status: **on staging, NOT merged, NOT in production**

## 1. Where it is

| Item | Value |
|---|---|
| Code | GitHub branch `feature/internal-crm` |
| Staging | Vercel preview `service-maintenance-website-9v42zf956-mahadev13.vercel.app` (commit `85380eb`; Vercel login or bypass required) |
| Staging database | Neon branch `staging-preview` (isolated copy; `DISABLE_EXTERNAL_DELIVERY=true`) |
| Production | Unchanged. Still `main` at `1b55d42`, deployment `3xel0q7pw` |

Related documents:
- `INTERNAL_CRM_REQUIREMENTS.md`
- `INTERNAL_CRM_ARCHITECTURE.md`
- `INTERNAL_CRM_WORKFLOW.md` (staff guide)
- `INTERNAL_CRM_PERMISSION_MATRIX.md`
- `INTERNAL_CRM_TEST_REPORT.md`

## 2. Configuration

| Variable | Value | Effect |
|---|---|---|
| `CRM_PROVIDER` | unset (= `internal`) | Internal CRM; Freshsales disabled. Set to `freshsales` only to re-enable the old integration |
| `DISABLE_EXTERNAL_DELIVERY` | `true` on previews | Kill switch for all external delivery (unchanged) |
| M365 variables | not set | Email stays queued, nothing is sent (unchanged) |

No new secrets are required.

## 3. Existing records found in production (inspected read-only; nothing deleted or replayed)

Source: read-only audit of 2026-12-17 (`INTEGRATION_READINESS_AUDIT.md`).

| Record | Count | What happens with the internal CRM |
|---|---|---|
| Placeholder Freshsales IDs `fs_sandbox_*` | 1 account, 1 contact, 1 inquiry note, 1 property note | Kept and unused. The lead page labels them as placeholders, and they are never sent anywhere |
| `crm_delivery_queue`: delivered (sandbox) | 1 | Kept; visible to administrators under Settings & Backups → Advanced → Delivery history |
| `crm_delivery_queue`: failed_review ("credentials not configured") | 1 | Kept. Never retried: the worker skips the CRM queue and replay is blocked |
| `notification_queue`: failed_review | 3 | Unchanged. They do not raise CRM alerts, because "not configured" failures are excluded |

Existing production inquiries appear in the CRM automatically after the migration.
Their source is derived from the form type, and their priority defaults to Normal.

## 4. Production release plan (only after written approval)

1. **Recovery point:** create a Neon branch `prod-pre-internal-crm-<date>` from production.
   The project is at its 10-branch limit, so one old recovery branch must be removed first, **with your approval**.
2. Merge `feature/internal-crm` into `main`. Vercel deploys production automatically.
3. On the first request, the startup migration adds the 6 CRM tables (including `crm_settings`) and 19 columns (including `users.crm_permissions_json`). The change is additive only: nothing is rewritten or deleted. Nobody except Platform Administrators gets CRM access until an administrator grants it in Users & Roles.
4. Smoke test, without submitting real inquiries:
   - `/api/health` shows `crm: internal`;
   - CRM pages return 200 for an administrator and 403 for other roles without CRM permissions;
   - the `crm_delivery_queue` count is unchanged.
5. Brief staff with `INTERNAL_CRM_WORKFLOW.md`.

Estimated downtime: none.

## 5. Rollback

| Situation | Action | Data impact |
|---|---|---|
| UI or code problem | In Vercel, promote the previous production deployment (`3xel0q7pw`), or revert the merge commit on `main` | None. The old code ignores the new tables and columns |
| Need the old leads page back temporarily | Same as above | CRM data stays in the database and reappears when the CRM is redeployed |
| Database problem (unlikely; additive migration) | Restore production from the `prod-pre-internal-crm-<date>` recovery branch | Loses CRM entries made after the release. Inquiries submitted after the release must be re-exported first |
| Re-enable Freshsales instead | Set `CRM_PROVIDER=freshsales` plus the Freshsales credentials, then redeploy | Resumes external delivery. Clear the `fs_sandbox_*` IDs first |

The new tables are deliberately **not** dropped on rollback, so no CRM history is lost.

## 6. Decisions

Decided on 2026-12-18 and implemented (see `INTERNAL_CRM_PERMISSION_MATRIX.md`):
- **D1–D7:** per-user CRM permissions within the seven existing roles; no hiring-role grants; own + unassigned leads by default; no automatic CRM reports for Analysts; Analyst as the base role for CRM-only staff; responsibility-based notification routing; configurable lost reasons and reminder (defaults kept).
- Freshsales stays disabled (code kept), Microsoft 365 stays optional, placeholder IDs are kept, and ROC numbers are unchanged.

Still open:
1. **Placeholder `fs_sandbox_*` IDs:** keep (current) or clear them in an audited transaction later?
2. **ROC licence numbers:** the Properties page shows 334982 / 340441 / 349261; the rest of the site shows 334827 / 328349 / 328350. Which is correct? (Not changed.)
3. **Who gets CRM access at launch:** which staff accounts, and which preset each one gets.
4. **Production release approval** (§4), including which old recovery branch may be deleted to make room.

## 7. Maintenance notes

- CRM logic lives in `src/services/crm.js`; pages and API in `src/routes/admin-crm.js`; screens in `src/views/admin-crm-views.js`.
- Run `npm run test:crm` for the CRM suite; `npm test` runs everything.
- Authorization rules live in `src/services/crm-access.js`; per-user grants are defined in `src/services/auth.js` (`CRM_GRANTABLE_PERMISSIONS`, `CRM_GRANT_PRESETS`).
- Backups and restores include the CRM tables, including `crm_settings`. Retention purges also remove a purged lead's CRM history and notifications.
