# Internal CRM — Permission Matrix (approved and implemented)

**Status:** decisions D1–D7 approved by the client on 2026-12-18. Implemented on branch `feature/internal-crm`
(commit `88b70b7`) and verified on the isolated staging database. **Not merged to main and not deployed to production.**

**No new roles.** The seven roles and their existing permissions (`ROLE_PERMISSION_MAP` in `src/services/auth.js`) are
unchanged. CRM work is given to individual staff as **per-user CRM permissions** on top of their existing role.

## 1. How it works

- Each user has a list of CRM permissions (`users.crm_permissions_json`, default empty).
- Only Platform Administrators can change it: **Users & Roles → Edit user → CRM access**. Each change is audit-logged
  (`update_crm_permissions`).
- Changes apply on the user's next page load; nobody needs to sign in again. The one exception: gaining *Export* or
  *Settings* signs the user out everywhere, matching the existing rule for privilege grants.
- `hasPermission` adds the grants **only for the nine CRM permissions**, so a grant can never give content, hiring,
  user, settings or backup access.
- **Hiring Owner and Hiring Reviewer cannot receive CRM permissions (D2).** The API refuses with 422, and any grant
  stored before a role change is ignored.
- Platform Administrators keep full CRM access through `MANAGE_LEADS_CRM`, exactly as before.

## 2. The nine CRM permissions

| Permission | Allows | Without it |
|---|---|---|
| **Sales leads & pipeline** | New-business leads and opportunities in the user's scope | No sales leads, no Pipeline tab |
| **Service requests** | Existing-customer service requests in the user's scope | No service requests |
| **Customer records** | Create and edit companies, contacts and properties | No Customers tab; customer names appear as plain text |
| **Follow-ups & activity** | Schedule follow-ups for themselves; log calls, emails and notes; Follow-ups tab | No Follow-ups tab and no "Log an activity" form; can still complete follow-ups assigned to them |
| **Team-wide view** | Every lead, deal and team follow-up in their area | Own + unassigned leads only (D3) |
| **Assign leads** | Assign or reassign leads, deal owners, account owners and follow-ups to others | Can only take an unassigned lead themselves ("Assign to me") |
| **CRM reports** | Reports tab and team figures for their area (D4: never automatic) | No figures |
| **Export customer data** | CSV exports (only for the record types they can already see) | No export buttons; export URLs return 403 |
| **CRM settings** | Lost reasons and the unassigned-lead reminder (D7) | No Settings tab |

Presets in the grant screen; administrators can also tick individual boxes:

| Preset | Permissions |
|---|---|
| Sales staff | Sales + Customer records + Follow-ups |
| Service coordinator | Service requests + Customer records + Follow-ups |
| Team lead | Sales + Service + Customer records + Follow-ups + Team-wide view + Assign + Reports |
| Remove all CRM access | none |

Exports and settings are not part of any preset; they are always granted separately.

**Team-wide view, Assign leads and CRM reports work within an area**, so the grant screen refuses them unless Sales leads & pipeline or Service requests is also ticked (final audit, 18 Dec 2026). Any older account in that state sees an explanation instead of empty pages.

When a user's role changes to Platform Administrator, Hiring Owner or Hiring Reviewer, their stored CRM permissions are cleared (and recorded in the audit log), so they cannot silently return after a later role change.

## 3. Matrix using only the existing seven roles

| Role | CRM by default | May receive CRM permissions? |
|---|---|---|
| Platform Administrator | Full (unchanged) | n/a (already full) |
| Content Editor | None | Yes |
| Approver and Publisher | None | Yes |
| Hiring Owner | None | **No** (D2) |
| Hiring Reviewer | None | **No** (D2) |
| Project Contributor | None | Yes |
| Analyst | None. CRM reports are **not** automatic (D4) | Yes. Recommended base role for CRM-only staff (D5) |

**D5 check, Analyst boundaries (verified):**
- The Analyst role grants only `view_analytics`.
- The Analytics page shows aggregated, anonymous website figures with no customer names.
- An Analyst without CRM permissions gets 403 on every CRM page and export.

## 4. Record-level rules (enforced on the server)

| Question | Admin | With *Team-wide view* | Default (no team view) |
|---|---|---|---|
| Which leads are visible? | All | All leads in the user's area(s) | Leads they own + unassigned leads in their area(s) (D3) |
| Edit a lead (status, classification, priority, notes) | Yes | Any visible lead | Only leads they own; an unassigned lead must be taken first |
| Assign | Anyone | With *Assign leads* | Only "Assign to me" on an unassigned lead |
| See or edit a deal | All | All deals | Deals they own, or deals on a lead they own |
| Follow-ups listed | All | Own + team follow-ups in their area | Assigned to them, or unassigned and created by them |
| Customer records | All | With *Customer records* | With *Customer records*; linked leads and deals are filtered to what they can see |

- A record outside the user's scope returns **404**, on detail pages and on every API call, so a user cannot even
  confirm that it exists.
- Owners and assignees must be able to work in that area; a service-only person cannot own a sales lead.
- Activity on customer records that mentions a lead or deal the viewer cannot see is hidden.

## 5. Notification routing (D6)

| Event | Recipients |
|---|---|
| New unassigned inquiry or service request | Everyone with that area (sales or service). If nobody has it: Platform Administrators |
| Lead created already assigned / lead reassigned | The new owner only |
| Deal stage change or deal owner change | The deal owner only (not when they made the change themselves) |
| Follow-up assigned | The assignee |
| Lead still unassigned after the reminder period (default 4 hours, D7) | People in that area with *Assign leads*. If nobody: Platform Administrators |
| Email or system delivery failure | Platform Administrators only |

Microsoft 365 email remains optional; in-app notifications work without it.

## 6. Navigation is permission-based

- Sidebar **CRM** appears only for users with at least one CRM permission.
- CRM tabs are filtered per user: My work · Leads · Pipeline · Customers · Follow-ups · Reports · Settings.

## 7. Limitations

1. Every account still needs one of the seven roles. CRM-only staff use **Analyst** as their base role (D5).
2. Two people with the same role can have different CRM access. Users & Roles shows each person's CRM permissions in the
   staff directory, and the audit log records every change.
3. Someone given both *Sales* and *Service requests* sees both areas.
4. Customer records (companies, contacts, properties) are shared across areas for anyone with *Customer records*. Only
   the leads, deals and activity linked to them are filtered.
