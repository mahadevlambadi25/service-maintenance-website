# Hiring Module: Workflow Audit, Changes and Staging Report

Status: **Live in production** since 2026-12-19 (merge commit `9742ede`, production deployment `ktrh2zf6n`). See section 11.
Branch: `feature/hiring-workflow` (merged into `main`)
Staging preview: deployment `lymp7tzep` (Neon branch `staging-preview`)
Date: 2026-12-19

## 1. Audit summary

| Area | What exists | Finding |
| --- | --- | --- |
| Tables | `jobs`, `applications`, `application_notes`, `application_attachments`, `audit_log`, `crm_notifications` | Enough for the whole workflow. No new table needed. |
| Roles | Hiring Owner (`MANAGE_VACANCIES`, `REVIEW_APPLICATIONS`, `EXPORT_APPLICATIONS`); Hiring Reviewer (`REVIEW_APPLICATIONS`) | Kept as they are. No new roles or permissions. |
| Job reviewers | `jobs.assigned_reviewers_json` (list of user IDs) | No form field to set it. Every new job silently received the demo reviewer `usr-hiring-reviewer-01`. |
| Application reviewer | `applications.assigned_reviewer_id` | The picker listed owners too. Nothing assigned new applications automatically. |
| Status endpoint | `/admin/api/applications/:id/review` | Accepted any status text and any reviewer ID. A reviewer could set final decisions such as "Hired". |
| Job states | Draft, Scheduled, Open, Paused, Closed | No Archive action in the admin, although the public site and retention already handle `Archived`. |
| Reviewer access | `canAccessApplicationRecord` | A reviewer on a job could see every application for that job, not only the ones assigned to them. |
| Feedback | Free-text notes only | No structured recommendation, no "review complete" state, no notifications. |

## 2. Root cause: owner-created jobs were not visible to the reviewer

The problem was in the assignment logic, not in frontend filtering or backend authorization.

1. `POST /admin/api/jobs` set `assigned_reviewers_json` to the hard-coded `['usr-hiring-reviewer-01']` when no reviewer was sent. The create and edit forms had no reviewer field, so the value was always this default.
2. `usr-hiring-reviewer-01` is a demo account and is **inactive** in production and staging.
3. The backend correctly shows reviewers only the jobs listing them. Real reviewers were never listed, so they saw nothing.

Production evidence before the release (read-only query):

- Job `REQ-471154` (Open) is assigned only to the inactive demo reviewer.
- The active Hiring Reviewer account is assigned to no job.
- The job's one application is assigned to the Hiring Owner.

**Completed after release (2026-12-19, 07:15 UTC, approved by the site owner):** `REQ-471154` was reassigned from the inactive demo reviewer to the active Hiring Reviewer `usr-c3860fc1-950`. This used the app's own reviewer-assignment code, the same code as *Save reviewers* in the UI. Its open application moved to that reviewer.

- The activity history shows it as "System (release: reviewer reassignment approved by site owner)".
- The reviewer received two in-app notifications (job assigned, application assigned). No email was sent.
- No other production data was changed.

## 3. Hiring Owner workflow

**Careers & Applications → Job Openings**

- KPIs: Total Jobs, Draft Jobs, Published Jobs, Closed Jobs, Total Applications, Pending Reviews, Completed Reviews.
- Search by title, location or requisition ID, and filter by status. Archived jobs are hidden unless chosen.
- Lifecycle: **Draft → Published → Closed → Archived**. Paused and Scheduled remain available. "Open" is shown as "Published".
  - Publish: from Draft, Scheduled or Paused.
  - Close: from Published, Paused or Scheduled.
  - Reopen: from Closed.
  - Archive: from Closed or Draft.
  - Restore: from Archived, back to Closed or Draft.
  - Each action has a confirmation dialog and a success message.
- **Create new job:** saves as Draft and lets the owner pick one or more reviewers. All required fields are validated, and the slug must be unique.
- **Preview:** shows the job exactly as the public page, marked "not public until published".
- **Job detail (Manage):**
  - Reviewers panel lists the assigned reviewers with assigned, pending and completed counts for each.
  - Reviewers can be added, removed or reassigned (with a confirmation step).
  - Warning banner when no reviewer is assigned, and when an assigned reviewer is inactive.
  - Application progress, edit and schedule form, and activity history.
- **Applicant Inbox:**
  - Filter by search, job, status, review state, reviewer and attachment.
  - The application view shows the resume, submitted reviews, notes and activity.
  - *Decision & assignment* lets the owner set the status, including final decisions, and reassign to one of the job's reviewers.
- **Notifications:** new application, review submitted, and reviewer changes.

## 4. Hiring Reviewer workflow

**Careers & Applications → My Assigned Jobs**

- KPIs: Assigned Jobs, Assigned Applications, Pending Reviews, In Progress, Completed Reviews.
- Job cards show title, department, location, status, and assigned/pending/reviewed counts.
- The Applicant Inbox shows only applications assigned to this reviewer, on jobs they are assigned to.
- Application view:
  - Profile and resume download.
  - **Submit your review**: Recommend shortlist / Further evaluation / Recommend reject, plus evaluation notes of at least 10 characters. Submitting marks the review Completed and notifies the owner.
  - Progress notes, which put the review In Progress.
- Reviewers cannot:
  - create, edit, publish, pause, close or archive jobs
  - assign reviewers
  - change an application status
  - export CSVs
  - preview drafts
- Empty states use the exact texts requested:
  - "No applications assigned to you yet. Contact the Hiring Owner if you need access."
  - "No reviewer assigned. Assign a reviewer to begin application reviews." (owner side)
  - "All assigned applications have been reviewed."

## 5. Visibility and assignment rules (enforced in the backend)

- The owner sees jobs where they are the hiring owner or backup owner, and those jobs' applications.
- A reviewer sees a job only if assigned to it, and an application only if they are its assigned reviewer on that job. Archived jobs are hidden from reviewers.
- Publishing does not grant access to any reviewer.
- Assignment takes effect immediately.
- Removing a reviewer revokes access immediately. Their open applications move to the job's remaining reviewers (least-loaded first). Final-decision applications are left as they are.
- New applications are auto-assigned to the least-loaded active reviewer on the job.
- Direct URLs and API calls are checked on the server. This was tested on staging (section 8) and on a copy of production (section 11).
  - `?app=` for an application outside the user's scope returns 403.
  - `/admin/preview?job=` is for the Hiring Owner only; anyone else gets 403.
  - Resume downloads and every hiring API endpoint run the same access checks and return 403 or 404.
  - `?job=` (the owner's job-management panel) is ignored for reviewers. A reviewer who opens `/admin/jobs?job=<id>` gets their normal page (status 200) with only their own assigned jobs and applications. No reviewer list, edit form, activity history or publish/close/archive controls are shown, so nothing is exposed. Every job-management action is also refused by the API with 403.

## 6. Notifications and activity history

- **Notifications:**
  - Stored in the existing `crm_notifications` table with type `hiring_*`. The CRM bell excludes them, and the hiring bell shows only them.
  - Events: job assigned, application assigned, application received, reassignment, review submitted, status changed.
  - No email or external delivery is added.
- **Activity history:**
  - Uses the existing `audit_log`.
  - Entries: `assign_job_reviewers`, `assign_application_reviewer`, `submit_review`, `review_application` (status change or note), `vacancy_open`, `vacancy_close`, `vacancy_archive`, and the other lifecycle actions.
  - Each entry shows who, what and when on the job and application pages, for the owner only.

## 7. Database migration

One additive change, with no new tables and no data rewrites:

```sql
ALTER TABLE application_notes ADD COLUMN note_kind TEXT NOT NULL DEFAULT 'note';
ALTER TABLE application_notes ADD COLUMN recommendation TEXT;
```

- Existing notes keep working: they all become `note_kind = 'note'`.
- The migration runs automatically on first start. The Postgres start-up check now detects these columns. Staging caught that they were missing from that check, and it was fixed in commit `837ff98`.
- No candidates, applications, notes or jobs are deleted or rewritten.

## 8. Test results

### Automated tests

- `npm test`: 103 tests, 102 pass, 0 fail, 1 skipped.
  - New test `HIRE-WORKFLOW-01` covers the whole workflow.
  - A regression test covers migration detection.
- Same suites on a temporary Postgres database: 39/39 pass.

### Local browser check (51/51)

- Ran through the real UI forms, including confirmation dialogs and flash messages.
- Owner: 6 pages; reviewer: 4 pages. Each was checked at 1440, 820 and 390 px.
- No horizontal overflow and no JavaScript errors.

### Staging, real role accounts (43/44)

| # | Check | Result |
| --- | --- | --- |
| 1 | Owner creates a draft with a reviewer; draft not public; owner preview works; reviewer cannot preview; owner publishes | Pass |
| 2 | Assigned reviewer sees the job on their dashboard | Pass |
| 3 | Reviewer job cards and counts | Pass |
| 4 | Unassigned reviewer does not see the job | Pass |
| 5 | Application is auto-assigned and visible only to its reviewer | Pass |
| 6 | Reviewer submits feedback with a recommendation; the other reviewer cannot | Pass |
| 7 | Owner sees the review, records the decision, and the reviewer is notified | Pass |
| 8 | Reviewer blocked from publish, pause, close, archive, reviewer changes, edit, and status changes | Pass |
| 9 | Direct URL, API and CSV export blocked for the wrong roles | Pass |
| 10 | Reassignment: old reviewer loses access at once, the open application moves, a new application goes to the new reviewer, and history is kept | Pass |
| 11 | Desktop and mobile layouts | Pass (local browser check above) |
| 12 | No regressions: owner CSV export, analytics, Platform Administrator still without hiring access, Internal CRM staging suite 59/59 | Pass |
| — | Job page loads right after publishing | See note |

**Note on the one failed check.** The test opened the job's public URL while it was still a draft (404), then again right after publishing. The CDN serves cached 404 pages for up to 60 seconds (`Cache-Control: public, max-age=60` in the public site code), so the second request got the cached 404.

The job was published: the candidate application to it was accepted, and the apply endpoint only accepts published jobs. This caching behaviour already existed and is outside the hiring module, so it was not changed. In practice, a job URL that someone opened before publishing can show "not found" for up to one minute afterwards.

**Staging data created by the tests:**

- One additional reviewer account, `qa-hiring-reviewer-2@staging.invalid`.
- Test job `REQ-980626`, now archived, with its test applications, reviews and notifications.

Nothing was deleted.

## 9. Screenshots

All screenshots are in `docs/hiring-screenshots/`. They were taken from a local build with sample data.

- Owner: `owner-dashboard`, `owner-jobs`, `owner-job-detail`, `owner-inbox` (1440 and 390 px).
- Reviewer: `reviewer-dashboard`, `reviewer-assigned`, `reviewer-inbox` (1440 and 390 px), and `reviewer-empty-1440`.

The existing colours, typography and components are reused. No new CSS was added.

## 10. Known limitations and follow-ups

- Done: `REQ-471154` now has its real reviewer (section 2).
- The production Hiring Owner account's display name is "hiring reviewer", which is easy to confuse with the real reviewer. It can be renamed under Users. This was not changed.
- The public 404 caching described in section 8 is unchanged.
- The trailing-slash routing issue is still tracked separately.

## 11. Production release

- **Status:** Live in production.
- **Merge commit:** `9742ede` on `main`.
- **Deployment:** `ktrh2zf6n`, serving https://service-maintenance-website.vercel.app.
- **Recovery point before deploying:**
  - Point-in-time restore is available for 6 hours. The pre-release marker is 2026-12-19 07:13:17 UTC.
  - Recovery branch `prod-pre-internal-crm-20261219` is kept.
  - The two rows changed by the reassignment were saved before the change.
- **Migration:** `application_notes.note_kind` and `application_notes.recommendation` were added on first start. Row counts were unchanged.
- **Health:** Postgres, production branch, internal CRM, Freshsales disabled, Microsoft 365 mail unconfigured.

**Post-deployment checks**

| Check | Result |
| --- | --- |
| Hiring workflow signed in as the real production Hiring Owner and Hiring Reviewer accounts, on a temporary copy of production (sign-in passwords were set on the copy only; the copy was deleted afterwards) | 60/60 |
| Full release regression on the same copy: 7 roles, session masking, CRM, password-only sign-in, no MFA text on 320 pages | 101/101 |
| Live production catalog and public pages (read-only) | 128/128 |

The 60 hiring checks covered:

- the owner and reviewer dashboards and their KPIs
- REQ-471154 with its reviewer, and the reviewer seeing it
- review, then the owner's decision, with notifications both ways
- creating and publishing a job, then removing a reviewer (access cut off immediately)
- every reviewer-blocked action
- desktop (1440 px) and mobile (390 px) layouts, with no JavaScript errors

The review and decision ran only on the copy. In production, the REQ-471154 application is still "Received", waiting for the reviewer.
