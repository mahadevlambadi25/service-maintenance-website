# Internal CRM — Permission Matrix

**No roles or permissions have been changed on this branch.** The CRM reuses the existing `MANAGE_LEADS_CRM`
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

## 2. Proposal: granular CRM permissions within the existing 7 roles (NOT implemented — awaiting approval)

**No new roles.** The 7 roles and their current permissions stay exactly as they are. Instead, a Platform
Administrator can grant individual CRM permissions to individual existing users.

### 2.1 Does the current architecture support this safely? Yes

| Fact (verified in code) | Why it matters |
|---|---|
| Every permission check goes through one function, `hasPermission(user, perm)` in `src/services/auth.js` | One place to add per-user CRM grants, so every page and API is covered |
| The session is joined to the `users` row on **every request** (no cached permissions) | A grant or revoke takes effect on the user's next click |
| Users already support several roles (`extra_roles_json`, union of permissions) | Per-user CRM grants follow the same additive pattern |
| The user-edit API is administrator-only, audit-logged, revokes sessions on privilege changes and protects the last administrator | Grants inherit these safeguards |

Proposed implementation:
- One additive column, `users.crm_permissions_json` (default empty).
- `hasPermission` unions it **only for the 8 CRM permissions below**, so a grant can never give content, hiring, user, settings or backup access.
- Grants are edited only by Platform Administrators, in Users & Roles.
- Every change is audit-logged.

### 2.2 Proposed CRM permissions (kept separate, as requested)

| # | Permission | Allows | Does not allow |
|---|---|---|---|
| 1 | **CRM — Sales** | New-business leads and the sales pipeline: view, update status, create opportunities, move stages | Service requests |
| 2 | **CRM — Service requests** | Existing-customer service requests: view, update status, resolve | Leads or the pipeline (service requests never become opportunities) |
| 3 | **CRM — Customer records** | Create and edit companies, contacts and properties | Seeing leads outside the user's area (linked records stay read-only) |
| 4 | **CRM — Follow-ups** | Schedule, complete and cancel follow-ups, and log calls, emails and notes on records the user can see | Anything on records the user cannot see |
| 5 | **CRM — Assign leads** | Assign or reassign leads to other CRM users in the same area (team lead) | Without it, a user can only take unassigned leads themselves ("Assign to me") |
| 6 | **CRM — Reports** | Reports and dashboard figures for the user's own area (sales and/or service) | Customer CSV exports |
| 7 | **CRM — Export customer data** | CSV exports containing personal data (audit-logged) | — |
| 8 | **CRM — Settings** | Lost-reason list, unassigned-lead reminder time | — |

Platform Administrator keeps every CRM permission through the existing `MANAGE_LEADS_CRM`, so nothing changes for administrators.

Suggested presets in the grant screen (administrators can still tick individual boxes):
- **Sales staff:** 1 + 3 + 4 + 6
- **Service coordinator:** 2 + 3 + 4 + 6
- **Team lead:** add 5

### 2.3 Proposed matrix using only the existing 7 roles

"Grantable" means an administrator *may* tick CRM permissions for a person who holds that role. The role itself
gives no CRM access.

| Role | CRM by default | CRM grants allowed? | Proposed note |
|---|---|---|---|
| Platform Administrator | All 8 (unchanged) | n/a | Only role that can grant CRM permissions, export by default and change CRM settings |
| Content Editor | None | Grantable (1–6) | e.g. a marketing person who also handles inbound quotes |
| Approver and Publisher | None | Grantable (1–6) | e.g. office manager |
| Hiring Owner | None | **Client decision** | Allowed technically; recruitment data stays separate. Recommended: allow only if the person really does sales or operations |
| Hiring Reviewer | None | **Client decision** | Same as above |
| Project Contributor | None | Grantable (1–4) | e.g. field supervisor handling service requests |
| Analyst | None | Grantable (6, optionally 1–4) | **Optional default change:** CRM summary figures (counts, conversion, pipeline totals, no customer names, no exports) |

What each area sees:

| Question | Admin | Has *Sales* | Has *Service requests* | Has *Reports* only |
|---|---|---|---|---|
| Which leads can they view? | All | All new-business leads (see decision D3) | All service requests | None (figures only) |
| Create or edit leads | Yes | New business | Service requests | No |
| Who can assign leads? | Anyone to anyone | Self; others only with *Assign leads* | Self; others only with *Assign leads* | No |
| Manage opportunities | Yes | Yes | No | No |
| Manage service requests | Yes | No | Yes | No |
| Reports | All | Sales figures (with *Reports*) | Service figures (with *Reports*) | Their granted area |
| Exports | Yes | Only with *Export* | Only with *Export* | Only with *Export* |
| CRM settings | Yes | Only with *Settings* | Only with *Settings* | No |
| Delivery queues / backups / users | Yes | No | No | No |

### 2.4 Notification routing that follows from this

| Event | Recipients |
|---|---|
| New-business inquiry | Users with *Sales* (and administrators) |
| Service request | Users with *Service requests* (and administrators) |
| Lead assigned | The assigned owner only |
| Follow-up due or overdue | The person the follow-up is assigned to |
| Lead unassigned for the reminder period | Users in that area with *Assign leads*, otherwise administrators |
| Email or system delivery failure | Platform Administrators only |

### 2.5 Limitations

1. **Every account still needs one of the 7 roles as its main role.** The role list has no "sales" role, so someone who *only* does sales or service work needs a low-privilege base role.
   - Recommended base: **Analyst**, which adds website analytics only (aggregated, no personal data).
   - The alternative, "no role", would change the role model, so it is not proposed.
2. With per-user grants, two people with the same role can have different CRM access. To keep this visible:
   - Users & Roles shows each person's CRM permissions next to their role;
   - the audit log records every grant.
3. Record visibility is area-based (sales vs service), not per-person, unless decision D3 chooses "own leads only".
4. Separate areas are only as strict as the grants: anyone given both *Sales* and *Service requests* sees both.

### 2.6 Changes that need client approval

| ID | Decision | Recommendation |
|---|---|---|
| D1 | Introduce per-user CRM permissions (§2.1, §2.2): an authorization change | Approve |
| D2 | Which roles may receive CRM grants (§2.3), especially the two hiring roles | Allow all except the hiring roles unless needed |
| D3 | Sales/service users see **all** leads in their area, or **only their own + unassigned** | All in area (small team, avoids missed leads) |
| D4 | Analyst default: CRM summary figures without personal data | Approve |
| D5 | Base role for sales-only or service-only staff | Analyst |
| D6 | Notification routing (§2.4) | Approve |
| D7 | Lost-reason list and the 4-hour reminder become editable under *CRM — Settings* | Approve (current values kept as defaults) |

Nothing in §2 is implemented. After approval it takes about one working day, including tests for every role and grant combination.
