# Admin Panel Simplification — What Changed

Branch `feature/internal-crm`, commit `88b70b7`. Nothing was deleted from the database. Every function that was moved
or hidden remains available to the people allowed to use it. Before and after screenshots for every role are in
`docs/admin-roles-screenshots/`.

## Removed (UI only, no data or function lost)

| Where | Element | Why / where it went |
|---|---|---|
| Dashboard | "Scheduler & Delivery Health" panel | Technical. Now under Settings & Backups → Advanced → System status (administrators) |
| Dashboard | "Recent Non-Hiring Activity" table with raw object IDs | Technical. The full audit history stays in Reviews & Activity |
| Dashboard | "My Role Scope & Effective Permissions" accordion (all roles, including the Project Contributor workspace) | Duplicated the sidebar role label. Per-user permissions are visible in Users & Roles |
| Dashboard | "Total Inquiries" and "CRM Delivery Failures" KPI cards | Replaced by the personal "My CRM work" panel. Email delivery problems show as an administrator-only alert with a link to Delivery history |
| Dashboard | "Company & Backup Settings" and "Open CRM" quick-action buttons | Duplicated sidebar links |
| Dashboard | "Signed in as …" line under Quick actions | Duplicated the sidebar |
| Settings & Backups | "Staff Access Summary" card | Duplicated Users & Roles |
| Settings & Backups | "Role Access Overview" accordion | Already available in Users & Roles → Roles & Permissions |
| CRM | "Notifications" tab | The top-bar Notifications button opens the same page |
| CRM | "Delivery Queues" tab | Moved to Settings & Backups → Advanced → Delivery history (administrators). Old links redirect there |
| CRM overview | 11-card KPI grid + recent activity feed | Replaced by "My work" (personal lists). A 5-card team summary is shown only with *CRM reports* |

## Consolidated

| Before | After |
|---|---|
| 10 CRM tabs: Overview, Leads, Contacts, Companies, Properties, Opportunities, Follow-ups, Reports, Notifications, Delivery Queues | Up to 7, filtered per user: My work · Leads · Pipeline · Customers · Follow-ups · Reports · Settings |
| Companies, Contacts and Properties as three top-level tabs | One **Customers** tab with a Companies / Contacts / Properties sub-menu |
| Opportunities list as the default view | **Pipeline** opens on the board; the list is one click away |
| Settings & Backups: 5 always-open sections (staff summary, business profile, backup table with SHA-256 actions, retention table, role overview) | Business profile + one **Backups** status card (last backup, last verified backup, count, "Create backup now"). Backup history/SHA-256/restore/JSON export, Data retention, Delivery history and System status sit in collapsed **Advanced** sections. `?section=` opens one directly |

## Hidden unless permitted (enforced on the server as well)

| Element | Shown only to |
|---|---|
| CRM sidebar item | Users with at least one CRM permission |
| Export CSV buttons (Leads, Pipeline, Customers, Follow-ups, Reports) | *Export customer data* (and only for record types the user can see) |
| Owner / assignee pickers (lead, deal, company, follow-up) | Administrators or *Assign leads*. Others get "Assign to me" or have the owner set to themselves |
| Lead status, opportunity and activity forms | People who may edit that record |
| "External CRM history" (Freshsales IDs) on lead pages | Administrators |
| Links to customer records | *Customer records* (otherwise plain text) |
| Team summary on My work | *CRM reports* |
| "Temporary Auth Deviation" MFA configuration banner | Administrators (Users & Roles permission) |

## Added (kept minimal)

- **Users & Roles → Edit user → CRM access:** a preset selector plus nine checkboxes. The staff directory shows each person's CRM permissions under their role.
- **CRM → Settings** (only with *CRM settings*): reminder hours and lost reasons (rename, deactivate, add; never deleted).
- **Dashboard → My CRM work** (CRM users): my open leads, unassigned leads to pick up, my follow-ups, my open deals.
- **Reports-only users:** a "CRM Reports" quick action instead of an empty work panel.

## Not changed

- Public website, Freshsales code (still disabled), Microsoft 365 configuration (still optional), placeholder `fs_sandbox_*` IDs and ROC numbers.
- Neon recovery branches and production data.
- Role permissions (`ROLE_PERMISSION_MAP`), Careers & Applications, Pages & Content, Projects & Media, Seasonal Campaigns and Analytics screens.
