# Plan: Retiring Obsolete Two-Step Sign-in Data

Status: **plan only.** Nothing in this document has been run against production. Phases 1 and 2 each need
**separate written approval** before they run. Audit logs are never changed by any phase.

## Inventory

Counts were taken read-only from production on December 18, 2026 (aggregate counts only, no values read).

| Object | Purpose before | Used by new code? | Production |
|---|---|---|---|
| `users.totp_secret` (TEXT NOT NULL) | Encrypted authenticator secret | No; new accounts store `''` | 11 of 11 accounts have a value |
| `users.mfa_enabled`, `users.mfa_enrolled`, `users.mfa_enrolled_at` | Enrolment status | No; new accounts store `0` | 2 accounts enrolled |
| `users.mfa_pending_secret` | Half-finished authenticator setup | No | 1 account |
| `users.recovery_codes_json` | Hashed recovery codes | No | 2 accounts |
| `sessions.mfa_verified` | Two-step flag per session | No; column default `0` | 6 rows, none live |
| `auth_policy_state` table | On/off switch for two-step sign-in | No | 1 row, `mfa_required = 0` |
| `mfa_recovery_tokens` table | Single-use setup and recovery links | **Yes**: now stores account setup and password reset links (hashed) | 6 rows, none open |
| `audit_log` entries about MFA | History | Kept as is | 95 entries. **Never deleted.** |

## Phase 0: this release (no database change)

- The code stops reading and writing every MFA column. New rows fill the NOT NULL legacy columns with `''` / `0`.
- No column, table or row is dropped, cleared or rewritten. The start-up migration check still lists the legacy
  columns, so it does not try to re-create anything.
- **Rollback:** redeploy the previous production deployment. It finds every column it expects, and because two-step
  sign-in was switched off in production, sign-in behaves exactly as before. Recommended: create a Neon recovery
  branch of production just before release, as for earlier releases.

## Phase 1: clear unused secrets (needs separate approval; earliest 2 weeks after a stable release)

Removes the stored secrets so they cannot be misused if the database is ever exposed. The column structure stays.

```sql
-- Run in one transaction on production, after a fresh recovery branch exists.
BEGIN;
UPDATE users SET totp_secret = '', mfa_pending_secret = NULL, recovery_codes_json = '[]',
                 mfa_enabled = 0, mfa_enrolled = 0
 WHERE totp_secret <> '' OR mfa_pending_secret IS NOT NULL OR recovery_codes_json <> '[]'
    OR mfa_enabled <> 0 OR mfa_enrolled <> 0;
-- Expected: 11 rows on production as of December 18, 2026.
INSERT INTO audit_log (audit_id, actor_id, actor_name, actor_role, domain, action, object_type, object_id, details_json, created_at)
VALUES (gen_random_uuid()::text, NULL, 'operator', 'system', 'security', 'mfa_data_cleared', 'users', 'all',
        '{"phase":1,"columns":["totp_secret","mfa_pending_secret","recovery_codes_json","mfa_enabled","mfa_enrolled"]}', now()::text);
COMMIT;
```

`mfa_enrolled_at` is kept as a historical date.

- **Verify:** `SELECT COUNT(*) FROM users WHERE totp_secret <> '' OR recovery_codes_json <> '[]'` returns 0, and
  all 7 roles can still sign in on staging after the same statement runs there first.
- **Rollback:** the values can only come back from the recovery branch taken just before. The app does not need
  them, so rollback is needed only to undo a mistake. Restore with Neon's branch restore, or copy the five columns
  back from the recovery branch for the affected `user_id`s.

## Phase 2: remove the structure (needs separate approval and a code release first)

1. **Code release first:**
   - Rename `mfa_recovery_tokens` to `account_links` in the code, with a migration that renames the table.
   - Remove the legacy columns from the CREATE TABLE statements, the start-up migration probes
     (`detectPgNeedsMigration`) and the legacy-column inserts in user creation, `seed.js` and `admin-recovery.mjs`.
   - Run the full test suite and staging.
2. **Then the schema change**, run on staging first, then on production after a recovery branch:

```sql
BEGIN;
ALTER TABLE mfa_recovery_tokens RENAME TO account_links;
ALTER TABLE users DROP COLUMN totp_secret, DROP COLUMN mfa_enabled, DROP COLUMN mfa_enrolled,
                  DROP COLUMN mfa_enrolled_at, DROP COLUMN mfa_pending_secret, DROP COLUMN recovery_codes_json;
ALTER TABLE sessions DROP COLUMN mfa_verified;
DROP TABLE auth_policy_state;
COMMIT;
```

- **Rollback (structure):**

```sql
BEGIN;
ALTER TABLE account_links RENAME TO mfa_recovery_tokens;
ALTER TABLE users ADD COLUMN totp_secret TEXT NOT NULL DEFAULT '', ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN mfa_enrolled INTEGER NOT NULL DEFAULT 0, ADD COLUMN mfa_enrolled_at TEXT,
  ADD COLUMN mfa_pending_secret TEXT, ADD COLUMN recovery_codes_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE sessions ADD COLUMN mfa_verified INTEGER NOT NULL DEFAULT 0;
CREATE TABLE auth_policy_state (id INTEGER PRIMARY KEY CHECK (id = 1), mfa_required INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
INSERT INTO auth_policy_state (id, mfa_required, updated_at) VALUES (1, 0, now()::text);
COMMIT;
```

  Then redeploy the previous code. Data values come back only from the recovery branch.
- Phase 2 is optional. The unused columns cost nothing. Its benefit is a cleaner schema.

## Neon branch note

The Neon project is at its limit of 10 branches. Creating a recovery branch before the release, or before
Phase 1 or 2, needs one existing branch removed first. This plan does not delete any branch; that needs the
client's separate approval. The earlier recommendation was the archived `phase5-migration-verify`.
