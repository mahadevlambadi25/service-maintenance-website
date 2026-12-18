# Internal CRM — Permission Matrix

**No roles or permissions were changed on this branch.** The CRM reuses the existing `MANAGE_LEADS_CRM`
permission, which only **Platform Administrator** holds today. The automated QA test confirms that the 7-role matrix is
unchanged.

## 1. Current access (as built)

| Role | CRM pages | CRM writes | CRM exports |
|---|---|---|---|
| Platform Administrator | ✅ | ✅ | ✅ |
| Content Editor | ❌ 403 | ❌ 403 | ❌ 403 |
| Approver / Publisher | ❌ 403 | ❌ 403 | ❌ 403 |
| Hiring Owner | ❌ 403 | ❌ 403 | ❌ 403 |
| Hiring Reviewer | ❌ 403 | ❌ 403 | ❌ 403 |
| Project Contributor | ❌ 403 | ❌ 403 | ❌ 403 |
| Analyst | ❌ 403 | ❌ 403 | ❌ 403 |

Roles are defined in `ROLE_PERMISSION_MAP` in `src/services/auth.js`. Careers and hiring access are unchanged, and the CRM never shows recruitment data.

Enforcement, all server-side:

- No session: 401 for the API, redirect to login for pages.
- Session without `MANAGE_LEADS_CRM`: 403.
- Every POST checks the CSRF token.
- Record IDs are looked up server-side, and an unknown ID returns 404.
- Notifications are scoped to their owner (another user's notification returns 404, an IDOR test).
- Owner and assignee choices are limited to active users with CRM access.
- Every write and export is audit-logged.

## 2. Proposed expansion (NOT implemented — needs client approval)

The spec asks for Sales and Operations staff to work leads. Today only a Platform Administrator can. Options:

| Option | Change | Effect |
|---|---|---|
| A. Keep as is | none | Sales staff accounts must be Platform Administrators, which also gives them user, settings and backup control |
| **B. Recommended:** new "Sales / CRM User" role | Add an 8th role holding only `MANAGE_LEADS_CRM`. The existing 7 roles stay unchanged | CRM access without site or user administration |
| C. Analyst read-only reports | New `VIEW_CRM_REPORTS` permission for Analyst: Overview and Reports only, no exports | Management reporting without PII exports |

Any of these changes the role model, so it is listed here and not built. After approval it would take about half a day, including tests.
