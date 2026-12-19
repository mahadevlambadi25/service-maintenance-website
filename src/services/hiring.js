// Hiring workflow rules shared by the admin pages, the admin API and the public application form.
// Hiring Owner: manages jobs, assigns reviewers, makes the final decision.
// Hiring Reviewer: sees only jobs they are assigned to and only the applications assigned to them.
import { ROLES } from '../config.js';
import { generateUuid } from '../lib/crypto.js';
import { getUserRoles, recordAudit } from './auth.js';

/** Job statuses in lifecycle order. "Open" is shown to staff as "Published". */
export const JOB_STATUSES = ['Draft', 'Scheduled', 'Open', 'Paused', 'Closed', 'Archived'];
export const JOB_STATUS_LABELS = {
  Draft: 'Draft',
  Scheduled: 'Scheduled',
  Open: 'Published',
  Paused: 'Paused',
  Closed: 'Closed',
  Archived: 'Archived',
};
export const jobStatusLabel = (status) => JOB_STATUS_LABELS[status] || status;
export const jobStatusBadgeClass = (status) =>
  status === 'Open' ? 'badge--live' : status === 'Paused' || status === 'Scheduled' ? 'badge--warn' : status === 'Draft' ? 'badge--info' : '';

/** Application stages (unchanged list). Only the Hiring Owner sets them. */
export const APPLICATION_STAGES = ['Received', 'Under review', 'Contacting', 'Interview', 'Offer', 'Hired', 'Not selected', 'Withdrawn', 'Duplicate', 'Unable to contact'];
/** Stages that end the review: no reviewer work is pending for these. */
export const FINAL_STAGES = new Set(['Hired', 'Not selected', 'Withdrawn', 'Duplicate']);

/** Reviewer recommendations. */
export const RECOMMENDATIONS = [
  { key: 'shortlist', label: 'Recommend shortlist' },
  { key: 'further_evaluation', label: 'Further evaluation' },
  { key: 'reject', label: 'Recommend reject' },
];
export const recommendationLabel = (key) => RECOMMENDATIONS.find((r) => r.key === key)?.label || '';

export const REVIEW_STATUS_LABELS = { pending: 'Pending review', in_progress: 'In progress', completed: 'Review completed', unassigned: 'No reviewer' };

export function parseReviewerIds(job) {
  try {
    const list = JSON.parse(job?.assigned_reviewers_json || '[]');
    return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export const isHiringReviewerUser = (u) => Boolean(u) && getUserRoles(u).includes(ROLES.HIRING_REVIEWER);

/** Active accounts holding the Hiring Reviewer role (main or additional role). */
export async function listActiveReviewers(db) {
  const rows = await db.prepare('SELECT user_id, full_name, role, extra_roles_json, active FROM users WHERE active = 1 ORDER BY full_name ASC').all();
  return rows.filter(isHiringReviewerUser);
}

/** Normalises a submitted reviewer list (array or comma string). */
export function normalizeIdList(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(',');
  return Array.from(new Set(raw.map((s) => String(s).trim()).filter(Boolean)));
}

/** Every id must be an active Hiring Reviewer. Returns { ok, ids } or { ok:false, message }. */
export async function validateReviewerIds(db, input) {
  const ids = normalizeIdList(input);
  if (ids.length > 20) return { ok: false, message: 'Assign at most 20 reviewers to one job.' };
  const active = new Map((await listActiveReviewers(db)).map((u) => [u.user_id, u]));
  const bad = ids.filter((id) => !active.has(id));
  if (bad.length) return { ok: false, message: 'Only active Hiring Reviewer accounts can be assigned to a job.' };
  return { ok: true, ids };
}

/**
 * Review status of one application, from the notes of its assigned reviewer:
 * completed = a final review was submitted; in_progress = notes saved; pending = nothing yet.
 */
export function reviewStatusOf(app, notes = []) {
  if (!app.assigned_reviewer_id) return 'unassigned';
  const mine = notes.filter((n) => n.application_id === app.application_id && n.author_id === app.assigned_reviewer_id);
  if (mine.some((n) => n.note_kind === 'review')) return 'completed';
  if (mine.length) return 'in_progress';
  return 'pending';
}

/** Latest submitted review (recommendation) per application. */
export function latestReviewOf(app, notes = []) {
  return (
    notes
      .filter((n) => n.application_id === app.application_id && n.note_kind === 'review')
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null
  );
}

/** Picks the active job reviewer with the fewest open (non-final) applications on this job. */
async function pickLeastLoaded(db, job, reviewerIds) {
  if (!reviewerIds.length) return null;
  const loads = new Map(reviewerIds.map((id) => [id, 0]));
  const rows = await db.prepare('SELECT assigned_reviewer_id, stage FROM applications WHERE requisition_id = ?').all(job.requisition_id);
  for (const r of rows) if (loads.has(r.assigned_reviewer_id) && !FINAL_STAGES.has(r.stage)) loads.set(r.assigned_reviewer_id, loads.get(r.assigned_reviewer_id) + 1);
  return [...loads.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0][0];
}

async function activeJobReviewers(db, job) {
  const active = new Set((await listActiveReviewers(db)).map((u) => u.user_id));
  return parseReviewerIds(job).filter((id) => active.has(id));
}

/** Assigns a newly received application to a reviewer on its job (inside the submit transaction). */
export async function autoAssignNewApplication(tx, job, applicationId) {
  const reviewerId = await pickLeastLoaded(tx, job, await activeJobReviewers(tx, job));
  if (reviewerId) {
    await tx.prepare('UPDATE applications SET assigned_reviewer_id = ? WHERE application_id = ?').run(reviewerId, applicationId);
  }
  return reviewerId;
}

/** In-app notifications for hiring users (stored with the existing in-app notifications, type prefix "hiring_"). */
export async function notifyHiring(db, userIds, { type, title, body = null, link = null, dedupeKey = null }) {
  const nowIso = new Date().toISOString();
  const unique = Array.from(new Set((userIds || []).filter(Boolean)));
  for (const uid of unique) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO crm_notifications (notification_id, user_id, notification_type, title, body, link, dedupe_key, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(generateUuid(), uid, `hiring_${type}`, String(title).slice(0, 200), body ? String(body).slice(0, 500) : null, link, dedupeKey || `hiring:${type}:${generateUuid()}`, nowIso);
  }
}

export const jobOwnerIds = (job) => Array.from(new Set([job.hiring_owner_id, job.backup_owner_id].filter(Boolean)));

/**
 * Sets a job's reviewers. Open applications held by anyone who is no longer a reviewer on the job
 * (or held by nobody) are shared out to the remaining reviewers; removed reviewers lose access at once.
 */
export async function setJobReviewers(db, actor, job, reviewerIds) {
  const before = parseReviewerIds(job);
  const added = reviewerIds.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !reviewerIds.includes(id));
  const nowIso = new Date().toISOString();
  await db.prepare('UPDATE jobs SET assigned_reviewers_json = ?, updated_at = ? WHERE requisition_id = ?').run(JSON.stringify(reviewerIds), nowIso, job.requisition_id);
  const updatedJob = { ...job, assigned_reviewers_json: JSON.stringify(reviewerIds) };

  const active = await activeJobReviewers(db, updatedJob);
  const apps = await db.prepare('SELECT application_id, assigned_reviewer_id, stage FROM applications WHERE requisition_id = ? ORDER BY received_at ASC').all(job.requisition_id);
  const movedTo = new Map();
  let unassigned = 0;
  for (const a of apps) {
    if (FINAL_STAGES.has(a.stage)) continue;
    if (a.assigned_reviewer_id && active.includes(a.assigned_reviewer_id)) continue;
    const next = await pickLeastLoaded(db, updatedJob, active);
    await db.prepare('UPDATE applications SET assigned_reviewer_id = ?, updated_at = ? WHERE application_id = ?').run(next, nowIso, a.application_id);
    if (next) movedTo.set(next, (movedTo.get(next) || 0) + 1);
    else unassigned += 1;
  }

  const link = `/admin/jobs?tab=applications&req=${encodeURIComponent(job.requisition_id)}`;
  if (added.length) {
    await notifyHiring(db, added, { type: 'job_assigned', title: `You were assigned to review "${job.title}"`, body: 'Applications assigned to you for this job appear in your Applicant Inbox.', link });
  }
  for (const [uid, n] of movedTo) {
    await notifyHiring(db, [uid], { type: 'application_assigned', title: `${n} application${n === 1 ? '' : 's'} assigned to you for "${job.title}"`, link });
  }
  if (removed.length) {
    await notifyHiring(db, removed, { type: 'reassigned', title: `You are no longer a reviewer for "${job.title}"`, body: 'Its applications were reassigned by the Hiring Owner.', link: '/admin/jobs' });
  }
  await recordAudit(db, actor, 'hiring', 'assign_job_reviewers', 'job', job.requisition_id, {
    reviewers: reviewerIds,
    added,
    removed,
    applications_reassigned: [...movedTo.values()].reduce((s, n) => s + n, 0),
    applications_without_reviewer: unassigned,
  });
  return { added, removed, reassigned: [...movedTo.values()].reduce((s, n) => s + n, 0), unassigned };
}

// ---------------------------------------------------------------- hiring notifications (in-app)
export async function countUnreadHiringNotifications(db, userId) {
  return Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = ? AND read_at IS NULL AND notification_type LIKE 'hiring_%'`).get(userId))?.c || 0);
}

export async function listHiringNotifications(db, userId, limit = 50) {
  return db.prepare(`SELECT * FROM crm_notifications WHERE user_id = ? AND notification_type LIKE 'hiring_%' ORDER BY created_at DESC LIMIT ?`).all(userId, limit);
}

export async function markHiringNotificationsRead(db, userId, notificationId = null) {
  const nowIso = new Date().toISOString();
  if (notificationId) {
    return db
      .prepare(`UPDATE crm_notifications SET read_at = COALESCE(read_at, ?) WHERE notification_id = ? AND user_id = ? AND notification_type LIKE 'hiring_%'`)
      .run(nowIso, notificationId, userId);
  }
  return db.prepare(`UPDATE crm_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND notification_type LIKE 'hiring_%'`).run(nowIso, userId);
}

/** Readable labels for the hiring activity history. */
export const HIRING_ACTION_LABELS = {
  create_vacancy_draft: 'Created the job as a draft',
  edit_vacancy: 'Edited the job details',
  schedule_vacancy: 'Scheduled publishing',
  vacancy_open: 'Published the job',
  vacancy_pause: 'Paused the job',
  vacancy_close: 'Closed the job',
  vacancy_reopen: 'Reopened the job',
  vacancy_archive: 'Archived the job',
  vacancy_unarchive: 'Restored the job from the archive',
  assign_job_reviewers: 'Changed the job reviewers',
  assign_application_reviewer: 'Assigned an application to a reviewer',
  review_application: 'Updated an application',
  application_stage_change: 'Changed an application status',
  reviewer_note: 'Added a review note',
  submit_review: 'Submitted a review',
  download_resume: 'Downloaded a resume',
  replace_resume: 'Replaced a resume',
  delete_resume: 'Deleted a resume',
};
