// Careers & Applications workspace: separate views for the Hiring Owner (manages jobs, assigns reviewers, decides)
// and the Hiring Reviewer (evaluates the applications assigned to them). Uses the existing admin components only.
import { escapeHtml } from '../lib/sanitize.js';
import { formatPhoenixDateTime, utcIsoToPhoenixInput } from '../lib/time.js';
import {
  APPLICATION_STAGES,
  FINAL_STAGES,
  HIRING_ACTION_LABELS,
  RECOMMENDATIONS,
  REVIEW_STATUS_LABELS,
  jobStatusBadgeClass,
  jobStatusLabel,
  recommendationLabel,
} from '../services/hiring.js';
import { renderPaginationNav } from './admin-views.js';

const e = escapeHtml;
const when = (iso) => (iso ? e(formatPhoenixDateTime(iso, false)) : '—');
const statusBadge = (status) => `<span class="badge ${jobStatusBadgeClass(status)}">${e(jobStatusLabel(status))}</span>`;
const reviewBadge = (s) =>
  `<span class="badge ${s === 'completed' ? 'badge--live' : s === 'in_progress' ? 'badge--info' : 'badge--warn'}">${e(REVIEW_STATUS_LABELS[s] || s)}</span>`;
const recBadge = (key) => (key ? `<span class="badge ${key === 'shortlist' ? 'badge--live' : key === 'reject' ? 'badge--err' : 'badge--info'}">${e(recommendationLabel(key))}</span>` : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const empty = (text) => `<div class="admin-empty-state">${e(text)}</div>`;

function kpis(cards, gridClass = 'kpi-grid') {
  const icons = {
    jobs: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>',
    draft: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    live: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
    closed: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    apps: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    pending: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    done: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  };
  const iconFor = (label) => {
    const l = String(label || '').toLowerCase();
    if (l.includes('draft')) return icons.draft;
    if (l.includes('published')) return icons.live;
    if (l.includes('closed')) return icons.closed;
    if (l.includes('pending') || l.includes('progress')) return icons.pending;
    if (l.includes('completed')) return icons.done;
    if (l.includes('application')) return icons.apps;
    return icons.jobs;
  };
  return `<div class="${gridClass}">${cards
    .map(
      (c) => `<article class="kpi-card kpi-card--saas${c.accent ? ' kpi-card--accent' : ''}">
        <div class="kpi-card__head">
          <span class="kpi-card__label">${e(c.label)}</span>
          <span class="kpi-card__icon">${iconFor(c.label)}</span>
        </div>
        <span class="kpi-card__num">${e(c.value)}</span>
        ${c.hint ? `<div class="kpi-card__foot"><span class="kpi-card__hint">${e(c.hint)}</span></div>` : ''}
      </article>`
    )
    .join('')}</div>`;
}

function tabs(isOwner, tab, counts) {
  const items = isOwner
    ? [
        ['vacancies', 'Job Openings', counts.jobs],
        ['applications', 'Applicant Inbox', counts.pending],
        ['notifications', 'Notifications', counts.unread],
      ]
    : [
        ['assigned', 'My Assigned Jobs', counts.jobs],
        ['applications', 'Applicant Inbox', counts.pending],
        ['notifications', 'Notifications', counts.unread],
      ];
  return `<nav class="admin-tabs" aria-label="Careers workspace" style="margin-bottom:1.25rem;">
    ${items
      .map(
        ([key, label, n]) =>
          `<a href="/admin/jobs?tab=${key}" class="admin-tab${tab === key ? ' is-active' : ''}"${tab === key ? ' aria-current="page"' : ''}>${e(label)}${
            n ? ` <span class="badge${key === 'vacancies' || key === 'assigned' ? '' : ' badge--warn'}">${e(n)}</span>` : ''
          }</a>`
      )
      .join('')}
  </nav>`;
}

// ------------------------------------------------------------------ Hiring Owner: job actions
function jobActions(j, { compact = true } = {}) {
  const c = compact ? ' btn--compact' : '';
  const url = (a) => `/admin/api/jobs/${e(j.requisition_id)}/${a}`;
  const out = [];
  if (j.status !== 'Archived') out.push(`<a href="/admin/preview?job=${encodeURIComponent(j.requisition_id)}" class="btn btn--secondary${c}" target="_blank" rel="noopener">Preview</a>`);
  if (['Draft', 'Scheduled', 'Paused'].includes(j.status)) {
    const warn = j.reviewers.filter((r) => r.active).length ? '' : ' No reviewer is assigned yet: applications will wait until you assign one.';
    out.push(
      `<button type="button" class="btn btn--primary${c} js-action-btn" data-url="${url('open')}" data-confirm-title="Publish this job?" data-confirm="&quot;${e(j.title)}&quot; will appear on the public Careers page and start accepting applications.${e(warn)}">Publish</button>`
    );
  }
  if (j.status === 'Open') out.push(`<button type="button" class="btn btn--secondary${c} js-action-btn" data-url="${url('pause')}" data-confirm-title="Pause this job?" data-confirm="&quot;${e(j.title)}&quot; stops accepting applications until you publish it again.">Pause</button>`);
  if (['Open', 'Paused', 'Scheduled'].includes(j.status)) out.push(`<button type="button" class="btn btn--secondary${c} js-action-btn" data-url="${url('close')}" data-confirm-title="Close this job?" data-confirm="Closing &quot;${e(j.title)}&quot; immediately stops new applications. Submitted applications and reviews are kept.">Close</button>`);
  if (j.status === 'Closed') out.push(`<button type="button" class="btn btn--secondary${c} js-action-btn" data-url="${url('reopen')}" data-confirm-title="Reopen this job?" data-confirm="&quot;${e(j.title)}&quot; is published again with a new application cycle.">Reopen</button>`);
  if (['Closed', 'Draft'].includes(j.status)) out.push(`<button type="button" class="btn btn--secondary${c} js-action-btn" data-url="${url('archive')}" data-confirm-title="Archive this job?" data-confirm="&quot;${e(j.title)}&quot; is hidden from the Careers page and from reviewers. Applications and history are kept, and you can restore it later.">Archive</button>`);
  if (j.status === 'Archived') out.push(`<button type="button" class="btn btn--secondary${c} js-action-btn" data-url="${url('unarchive')}">Restore</button>`);
  return out.join('\n');
}

function reviewerSummary(j) {
  if (!j.reviewers.length) return '<span class="badge badge--warn">No reviewer</span>';
  return j.reviewers.map((r) => `${e(r.name)}${r.active ? '' : ' <span class="badge badge--err">Inactive</span>'}`).join('<br>');
}

function ownerJobList({ jobs, jobFilters, totalJobs }) {
  const filtersActive = Boolean(jobFilters.jq || jobFilters.jstatus);
  return `
    <form method="GET" action="/admin/jobs" class="admin-filter-bar">
      <input type="hidden" name="tab" value="vacancies">
      <div class="field" style="flex:1;min-width:10rem;"><label for="job-q">Search jobs</label><input id="job-q" name="jq" type="search" value="${e(jobFilters.jq || '')}" placeholder="Title, location or requisition ID"></div>
      <div class="field"><label for="job-status">Status</label>
        <select id="job-status" name="jstatus">
          <option value="">All except archived</option>
          ${['Draft', 'Scheduled', 'Open', 'Paused', 'Closed', 'Archived'].map((s) => `<option value="${s}"${jobFilters.jstatus === s ? ' selected' : ''}>${e(jobStatusLabel(s))}</option>`).join('')}
        </select>
      </div>
      <div class="admin-action-group">
        <button type="submit" class="btn btn--secondary">Filter</button>
        ${filtersActive ? '<a href="/admin/jobs?tab=vacancies" class="btn btn--secondary">Clear</a>' : ''}
      </div>
    </form>
    ${
      !jobs.length
        ? empty(totalJobs ? 'No jobs match these filters.' : 'No jobs yet. Create your first job below; it is saved as a draft until you publish it.')
        : `<div class="admin-desktop-only">
      <div class="table-scroll" tabindex="0" role="region" aria-label="Job openings">
        <table class="data-table">
          <thead><tr><th>Job</th><th>Status</th><th>Reviewers</th><th>Applications</th><th>Actions</th></tr></thead>
          <tbody>
            ${jobs
              .map(
                (j) => `<tr>
              <td><a href="/admin/jobs?job=${encodeURIComponent(j.requisition_id)}#job-detail"><strong>${e(j.title)}</strong></a>${j.is_private_test ? ' <span class="badge badge--warn">PRIVATE TEST</span>' : ''}<br><small class="muted">${e(j.work_area)} &middot; <code>${e(j.requisition_id)}</code></small></td>
              <td>${statusBadge(j.status)}${j.publish_at && j.status === 'Scheduled' ? `<br><small class="muted">Publishes ${when(j.publish_at)}</small>` : ''}${j.close_at && ['Open', 'Scheduled'].includes(j.status) ? `<br><small class="muted">Closes ${when(j.close_at)}</small>` : ''}</td>
              <td>${reviewerSummary(j)}</td>
              <td>${e(j.stats.total)} total<br><small class="muted">${e(j.stats.pending)} pending &middot; ${e(j.stats.completed)} reviewed</small></td>
              <td class="hiring-actions-cell"><div class="admin-action-group"><a href="/admin/jobs?job=${encodeURIComponent(j.requisition_id)}#job-detail" class="btn btn--secondary btn--compact">Manage</a>${jobActions(j)}</div></td>
            </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
    <div class="admin-mobile-cards">
      ${jobs
        .map(
          (j) => `<div class="admin-mobile-card">
        <div class="admin-mobile-card__top"><span class="admin-mobile-card__title">${e(j.title)}</span>${statusBadge(j.status)}</div>
        <div class="admin-mobile-card__meta">${e(j.work_area)} &middot; ${e(j.stats.total)} applications (${e(j.stats.pending)} pending)</div>
        <div class="admin-mobile-card__meta">Reviewers: ${j.reviewers.length ? j.reviewers.map((r) => e(r.name)).join(', ') : '<span class="badge badge--warn">No reviewer</span>'}</div>
        <div class="admin-mobile-card__actions"><a href="/admin/jobs?job=${encodeURIComponent(j.requisition_id)}#job-detail" class="btn btn--secondary btn--compact">Manage</a>${jobActions(j)}</div>
      </div>`
        )
        .join('')}
    </div>`
    }`;
}

function reviewerCheckboxes(activeReviewers, selectedIds, idPrefix) {
  if (!activeReviewers.length) {
    return '<p class="muted" style="margin:0;">There are no active Hiring Reviewer accounts. A Platform Administrator can add one in Users &amp; Roles.</p>';
  }
  return `<div class="crm-grant-grid">${activeReviewers
    .map(
      (r) => `<label for="${idPrefix}-${e(r.user_id)}"><input type="checkbox" id="${idPrefix}-${e(r.user_id)}" name="reviewer_ids" value="${e(r.user_id)}" data-checkbox-array${selectedIds.includes(r.user_id) ? ' checked' : ''}> <span>${e(r.full_name)}</span></label>`
    )
    .join('')}</div>`;
}

function activityList(items) {
  if (!items.length) return empty('No activity recorded yet.');
  return `<ul class="crm-timeline">${items
    .map(
      (a) => `<li class="crm-timeline__item crm-timeline__item--system">
      <div class="crm-timeline__meta"><strong>${e(a.actor_name || 'System')}</strong> <span>&middot; ${when(a.created_at)}</span></div>
      <div class="crm-timeline__subject">${e(a.label)}</div>
      ${a.detail ? `<div class="crm-timeline__body">${e(a.detail)}</div>` : ''}
    </li>`
    )
    .join('')}</ul>`;
}

function ownerJobDetail({ job, activeReviewers, csrfToken }) {
  const activeAssigned = job.reviewers.filter((r) => r.active);
  const inactive = job.reviewers.filter((r) => !r.active);
  const archived = job.status === 'Archived';
  return `<section id="job-detail" class="admin-card" style="margin-top:1.25rem;">
    <div class="admin-card__header">
      <div>
        <h2 style="margin-bottom:0.35rem;">${e(job.title)}</h2>
        <p class="muted" style="margin:0;font-size:0.85rem;">${statusBadge(job.status)} &nbsp;${e(job.role_family)} &middot; ${e(job.work_area)} &middot; <code>${e(job.requisition_id)}</code></p>
      </div>
      <div class="admin-action-group">${jobActions(job, { compact: false })}<a href="/admin/jobs?tab=vacancies" class="btn btn--secondary">Back to jobs</a></div>
    </div>

    <div class="grid-2" style="align-items:start;">
      <div class="panel panel--light">
        <h3 style="margin-top:0;">Reviewers</h3>
        ${
          !activeAssigned.length
            ? `<div class="status-banner status-banner--warning" role="status" style="margin-bottom:0.75rem;">No reviewer assigned. Assign a reviewer to begin application reviews.</div>`
            : ''
        }
        ${
          inactive.length
            ? `<div class="status-banner status-banner--warning" role="status" style="margin-bottom:0.75rem;">${e(inactive.map((r) => r.name).join(', '))} ${inactive.length === 1 ? 'is' : 'are'} assigned but the account is inactive. Replace with an active reviewer.</div>`
            : ''
        }
        ${
          job.reviewers.length
            ? `<ul class="crm-task-list" aria-label="Assigned reviewers">${job.reviewers
              .map(
                (r) => `<li class="crm-task"><div class="crm-task__head"><strong>${e(r.name)}</strong>${r.active ? '' : '<span class="badge badge--err">Inactive</span>'}</div>
                <div class="crm-badges"><span class="badge">${e(r.assigned)} assigned</span><span class="badge${r.pending ? ' badge--warn' : ''}">${e(r.pending)} pending</span><span class="badge${r.completed ? ' badge--live' : ''}">${e(r.completed)} reviewed</span></div></li>`
              )
              .join('')}</ul>`
            : ''
        }
        ${
          archived
            ? '<p class="muted">Restore this job to change its reviewers.</p>'
            : `<form method="POST" action="/admin/api/jobs/${e(job.requisition_id)}/reviewers" class="js-ajax-form" style="margin-top:0.85rem;" data-confirm-title="Save reviewers?" data-confirm="Reviewers you add get access to the applications assigned to them. Reviewers you remove lose access immediately, and their open applications are reassigned." data-confirm-label="Save reviewers">
            <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
            <fieldset class="admin-fieldset" style="border:0;padding:0;margin:0;">
              <legend style="font-weight:600;margin-bottom:0.4rem;">Assign or change reviewers</legend>
              ${reviewerCheckboxes(activeReviewers, job.reviewers.map((r) => r.user_id), 'jr')}
            </fieldset>
            ${activeReviewers.length ? '<button type="submit" class="btn btn--primary" style="margin-top:0.75rem;">Save reviewers</button>' : ''}
          </form>`
        }
      </div>
      <div class="panel panel--light">
        <h3 style="margin-top:0;">Application progress</h3>
        <ul class="crm-task-list" aria-label="Application progress">
          <li class="crm-task"><div class="crm-task__head"><span>Total applications</span><strong>${e(job.stats.total)}</strong></div></li>
          <li class="crm-task"><div class="crm-task__head"><span>Pending review${job.stats.unassigned ? ` <span class="badge badge--warn">${e(job.stats.unassigned)} waiting for a reviewer</span>` : ''}</span><strong>${e(job.stats.pending)}</strong></div></li>
          <li class="crm-task"><div class="crm-task__head"><span>Reviews completed</span><strong>${e(job.stats.completed)}</strong></div></li>
          <li class="crm-task"><div class="crm-task__head"><span>Decision made</span><strong>${e(job.stats.decided)}</strong></div></li>
        </ul>
        ${job.stats.total ? `<p style="margin:0.75rem 0 0;"><a href="/admin/jobs?tab=applications&amp;req=${encodeURIComponent(job.requisition_id)}" class="btn btn--secondary btn--compact">View applications</a></p>` : '<p class="muted" style="margin:0.75rem 0 0;">No applications yet.</p>'}
      </div>
    </div>

    ${
      archived
        ? ''
        : `<details class="admin-accordion" style="margin-top:1.25rem;"${job.status === 'Draft' ? ' open' : ''}>
      <summary>Edit job details</summary>
      <form method="POST" action="/admin/api/jobs/${e(job.requisition_id)}" class="js-ajax-form">
        <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
        <div class="grid-3">
          <div class="field"><label for="ej-title">Job title</label><input id="ej-title" name="title" value="${e(job.title)}" required></div>
          <div class="field"><label for="ej-family">Department / role family</label><input id="ej-family" name="role_family" value="${e(job.role_family)}" required></div>
          <div class="field"><label for="ej-type">Employment type</label>
            <select id="ej-type" name="employment_type">
              ${['Full-time', 'Part-time', 'Seasonal'].map((et) => `<option value="${et}"${job.employment_type === et ? ' selected' : ''}>${et}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-3">
          <div class="field"><label for="ej-area">Location</label><input id="ej-area" name="work_area" value="${e(job.work_area)}" required></div>
          <div class="field"><label for="ej-sched">Schedule</label><input id="ej-sched" name="schedule_text" value="${e(job.schedule_text)}" required></div>
          <div class="field"><label for="ej-pay">Approved pay information</label><input id="ej-pay" name="pay_info" value="${e(job.pay_info)}" required></div>
        </div>
        <div class="field"><label for="ej-res">Resume</label>
          <select id="ej-res" name="resume_policy">
            <option value="optional"${job.resume_policy === 'optional' ? ' selected' : ''}>Optional (experience substitute)</option>
            <option value="required"${job.resume_policy === 'required' ? ' selected' : ''}>Required</option>
          </select>
        </div>
        <div class="grid-2">
          <div class="field"><label for="ej-resp">Responsibilities</label><textarea id="ej-resp" name="responsibilities_html" style="min-height:4rem;" required>${e(job.responsibilities_html)}</textarea></div>
          <div class="field"><label for="ej-qual">Qualifications</label><textarea id="ej-qual" name="qualifications_html" style="min-height:4rem;" required>${e(job.qualifications_html)}</textarea></div>
        </div>
        <button type="submit" class="btn btn--primary">Save job details</button>
      </form>

      <h4 style="margin-top:1.25rem;">Schedule publishing (America/Phoenix)</h4>
      <form method="POST" action="/admin/api/jobs/${e(job.requisition_id)}/schedule" class="js-ajax-form" style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:flex-end;">
        <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
        <div class="field" style="margin:0;"><label for="sj-pub">Publish at</label><input type="datetime-local" id="sj-pub" name="publish_phoenix" value="${job.publish_at ? e(utcIsoToPhoenixInput(job.publish_at)) : ''}" required></div>
        <div class="field" style="margin:0;"><label for="sj-cls">Close at (optional)</label><input type="datetime-local" id="sj-cls" name="close_phoenix" value="${job.close_at ? e(utcIsoToPhoenixInput(job.close_at)) : ''}"></div>
        <button type="submit" class="btn btn--secondary">Save schedule</button>
      </form>
    </details>`
    }

    <h3 style="margin-top:1.5rem;">Activity history</h3>
    ${activityList(job.activity || [])}
  </section>`;
}

function createJobForm({ activeReviewers, csrfToken }) {
  return `<details class="admin-accordion" style="margin-top:1.25rem;">
    <summary>+ Create new job</summary>
    <form method="POST" action="/admin/api/jobs" class="js-ajax-form">
      <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
      <div class="grid-2">
        <div class="field"><label for="jb-title">Job title</label><input id="jb-title" name="title" required></div>
        <div class="field"><label for="jb-slug">Web address (/careers/<em>address</em>/)</label><input id="jb-slug" name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="e.g. maintenance-technician-phoenix" required></div>
      </div>
      <div class="grid-3">
        <div class="field"><label for="jb-family">Department / role family</label><input id="jb-family" name="role_family" value="Maintenance Technician" required></div>
        <div class="field"><label for="jb-type">Employment type</label><select id="jb-type" name="employment_type"><option value="Full-time">Full-time</option><option value="Part-time">Part-time</option><option value="Seasonal">Seasonal</option></select></div>
        <div class="field"><label for="jb-area">Location</label><input id="jb-area" name="work_area" value="Greater Phoenix" required></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="jb-sched">Schedule</label><input id="jb-sched" name="schedule_text" value="Monday - Friday, 7:00 AM - 3:30 PM (America/Phoenix)" required></div>
        <div class="field"><label for="jb-pay">Owner-approved pay information</label><input id="jb-pay" name="pay_info" required></div>
      </div>
      <div class="field"><label for="jb-resp">Responsibilities</label><textarea id="jb-resp" name="responsibilities_html" style="min-height:4rem;" required></textarea></div>
      <div class="field"><label for="jb-qual">Qualifications</label><textarea id="jb-qual" name="qualifications_html" style="min-height:4rem;" required></textarea></div>
      <fieldset class="admin-fieldset" style="border:0;padding:0;margin:0 0 0.9rem;">
        <legend style="font-weight:600;margin-bottom:0.4rem;">Reviewers (optional now, required before reviews can start)</legend>
        ${reviewerCheckboxes(activeReviewers, [], 'cr')}
      </fieldset>
      <button type="submit" class="btn btn--primary">Save as draft</button>
      <p class="muted" style="margin:0.6rem 0 0;font-size:0.85rem;">Drafts are not public. After saving you can preview the job and publish it.</p>
    </form>
  </details>`;
}

// ------------------------------------------------------------------ Hiring Reviewer: assigned jobs
function reviewerJobCards(jobs) {
  if (!jobs.length) return empty('No jobs assigned to you yet. Contact the Hiring Owner if you need access.');
  return `<div class="admin-page-list">${jobs
    .map(
      (j) => `<article class="admin-page-card">
      <div class="admin-page-card__top"><span class="admin-page-card__title" style="margin:0;">${e(j.title)}</span>${statusBadge(j.status)}</div>
      <div class="admin-page-card__meta">Department: ${e(j.role_family)} &middot; Location: ${e(j.work_area)}</div>
      <div class="crm-badges" style="margin-top:0.5rem;">
        <span class="badge">${e(plural(j.mine.assigned, 'application'))} assigned to you</span>
        <span class="badge ${j.mine.pending ? 'badge--warn' : ''}">${e(j.mine.pending)} pending</span>
        <span class="badge ${j.mine.completed ? 'badge--live' : ''}">${e(j.mine.completed)} reviewed</span>
      </div>
      <div class="admin-action-group" style="margin-top:0.65rem;"><a href="/admin/jobs?tab=applications&amp;req=${encodeURIComponent(j.requisition_id)}" class="btn btn--secondary btn--compact">Open applications</a></div>
    </article>`
    )
    .join('')}</div>`;
}

// ------------------------------------------------------------------ Applicant inbox (both roles)
function applicationList({ isOwner, jobs, applications, appsMeta, filters, selectedApp, scopedCount, allReviewed, reviewerOptionsForFilter }) {
  const filterActive = Boolean(filters.q || filters.req || filters.stage || filters.review || filters.reviewer);
  let emptyText;
  if (!scopedCount) emptyText = isOwner ? 'No applications yet. They appear here when candidates apply to your published jobs.' : 'No applications assigned to you yet. Contact the Hiring Owner if you need access.';
  else emptyText = 'No applications match these filters.';
  return `<section class="admin-card">
    <h2>Applicant Inbox</h2>
    ${!isOwner && allReviewed ? '<div class="status-banner status-banner--success" role="status" style="margin-bottom:0.75rem;">All assigned applications have been reviewed.</div>' : ''}
    <form method="GET" action="/admin/jobs" class="admin-filter-bar">
      <input type="hidden" name="tab" value="applications">
      <div class="field" style="flex:1;min-width:10rem;"><label for="app-q">Search applicant</label><input id="app-q" name="q" type="search" value="${e(filters.q || '')}" placeholder="Name, email, phone or ID"></div>
      <div class="field"><label for="app-req">Job</label>
        <select id="app-req" name="req">
          <option value="">All ${isOwner ? 'jobs' : 'assigned jobs'}</option>
          ${jobs.map((j) => `<option value="${e(j.requisition_id)}"${filters.req === j.requisition_id ? ' selected' : ''}>${e(j.title)}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label for="app-review">Review</label>
        <select id="app-review" name="review">
          <option value="">Any</option>
          ${['pending', 'in_progress', 'completed', ...(isOwner ? ['unassigned'] : [])].map((s) => `<option value="${s}"${filters.review === s ? ' selected' : ''}>${e(REVIEW_STATUS_LABELS[s])}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label for="app-stf">Status</label>
        <select id="app-stf" name="stage">
          <option value="">All statuses</option>
          ${APPLICATION_STAGES.map((st) => `<option value="${e(st)}"${filters.stage === st ? ' selected' : ''}>${e(st)}</option>`).join('')}
        </select>
      </div>
      ${
        isOwner
          ? `<div class="field"><label for="app-rv">Reviewer</label>
        <select id="app-rv" name="reviewer">
          <option value="">Any reviewer</option>
          <option value="unassigned"${filters.reviewer === 'unassigned' ? ' selected' : ''}>No reviewer</option>
          ${reviewerOptionsForFilter.map((r) => `<option value="${e(r.user_id)}"${filters.reviewer === r.user_id ? ' selected' : ''}>${e(r.name)}</option>`).join('')}
        </select>
      </div>`
          : ''
      }
      <div class="admin-action-group">
        <button type="submit" class="btn btn--secondary">Filter</button>
        ${filterActive ? '<a href="/admin/jobs?tab=applications" class="btn btn--secondary">Clear</a>' : ''}
      </div>
    </form>
    ${
      !applications.length
        ? empty(emptyText)
        : `<div class="admin-desktop-only">
        <div class="table-scroll" tabindex="0" role="region" aria-label="Applicant inbox">
          <table class="data-table">
            <thead><tr><th>Applicant</th><th>Status &amp; review</th><th>Action</th></tr></thead>
            <tbody>
              ${applications
                .map(
                  (a) => `<tr class="${selectedApp?.application_id === a.application_id ? 'is-selected' : ''}">
                <td><strong>${e(a.applicant_name)}</strong>${a.possible_duplicate_of ? ' <span class="badge badge--warn">Duplicate?</span>' : ''}<br><small class="muted">${e(a.job_title)} &middot; ${when(a.received_at)}</small>${isOwner ? `<br><small class="muted">Reviewer: ${a.reviewer_name ? e(a.reviewer_name) : '<span class="badge badge--warn">None</span>'}</small>` : ''}</td>
                <td><div class="crm-badges" style="margin:0;"><span class="badge">${e(a.stage)}</span>${reviewBadge(a.review_status)}${a.latest_review ? recBadge(a.latest_review.recommendation) : ''}</div></td>
                <td><a href="/admin/jobs?app=${encodeURIComponent(a.application_id)}#app-detail-panel" class="btn btn--secondary btn--compact">${isOwner ? 'Open' : 'Review'}</a></td>
              </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="admin-mobile-cards">
        ${applications
          .map(
            (a) => `<div class="admin-mobile-card${selectedApp?.application_id === a.application_id ? ' is-selected' : ''}">
          <div class="admin-mobile-card__top"><span class="admin-mobile-card__title">${e(a.applicant_name)}</span><span class="badge">${e(a.stage)}</span></div>
          <div class="admin-mobile-card__meta">${e(a.job_title)} &middot; ${when(a.received_at)}</div>
          <div class="admin-mobile-card__meta">${reviewBadge(a.review_status)} ${a.latest_review ? recBadge(a.latest_review.recommendation) : ''}${isOwner ? ` &middot; ${a.reviewer_name ? e(a.reviewer_name) : 'No reviewer'}` : ''}</div>
          <div class="admin-mobile-card__actions"><a href="/admin/jobs?app=${encodeURIComponent(a.application_id)}#app-detail-panel" class="btn btn--secondary btn--compact">${isOwner ? 'Open application' : 'Review application'}</a></div>
        </div>`
          )
          .join('')}
      </div>`
    }
    ${renderPaginationNav('/admin/jobs', appsMeta, { tab: 'applications', q: filters.q, req: filters.req, stage: filters.stage, review: filters.review, reviewer: filters.reviewer })}
  </section>`;
}

function applicationDetail({ app, isOwner, csrfToken }) {
  const reviews = app.notes.filter((n) => n.note_kind === 'review');
  const progressNotes = app.notes.filter((n) => n.note_kind !== 'review');
  const decided = FINAL_STAGES.has(app.stage);
  return `<section id="app-detail-panel" class="admin-card">
    <h2>${e(app.applicant_name)}</h2>
    <div class="crm-badges" style="margin:-0.4rem 0 0.9rem;"><span class="badge">${e(app.stage)}</span>${reviewBadge(app.review_status)}</div>
    <p><strong>Job:</strong> ${e(app.job_title)} (<code>${e(app.requisition_id)}</code>)<br>
    <strong>Received:</strong> ${when(app.received_at)}<br>
    <strong>Contact (${e(app.preferred_method)}):</strong> ${e(app.email_normalized || app.phone_normalized || '—')}<br>
    <strong>City / ZIP:</strong> ${e(app.city_or_zip || '—')}<br>
    <strong>Reviewer:</strong> ${app.reviewer_name ? e(app.reviewer_name) : 'Not assigned'}<br>
    <strong>Application ID:</strong> <code>${e(app.application_id)}</code></p>

    <h3>Experience &amp; qualifications (as submitted)</h3>
    <div class="panel panel--light" style="font-size:0.9rem;">
      <p><strong>Role shown at submission:</strong> ${e(app.snapshot?.job_title)} (${e(app.snapshot?.pay_info)})</p>
      <p><strong>Relevant experience:</strong><br>${e(app.answers?.relevant_experience || '—')}</p>
      <p style="margin-bottom:0;"><strong>Availability:</strong> ${e(app.answers?.availability || '—')}</p>
    </div>

    <h3 style="margin-top:1rem;">Resume</h3>
    ${
      app.attachments.length
        ? `<ul>${app.attachments
            .map(
              (att) => `<li style="margin-bottom:0.75rem;">${e(att.original_display_name)} — ${
                att.scan_state === 'clean'
                  ? `<a href="/admin/api/applications/${e(app.application_id)}/attachments/${e(att.attachment_id)}">Download</a>`
                  : '<span class="badge badge--err">Quarantined / blocked</span>'
              }
              ${
                isOwner
                  ? `<div class="admin-action-group" style="margin-top:0.45rem;">
                  <form method="POST" action="/admin/api/applications/${e(app.application_id)}/attachments/${e(att.attachment_id)}/replace" enctype="multipart/form-data" class="js-multipart-form admin-action-group">
                    <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
                    <input type="file" name="resume" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required aria-label="Replacement resume PDF or DOCX" style="max-width:210px;font-size:0.84rem;">
                    <button type="submit" class="btn btn--secondary btn--compact">Replace resume</button>
                  </form>
                  <button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/applications/${e(app.application_id)}/attachments/${e(att.attachment_id)}/delete" data-confirm-title="Delete this resume?" data-confirm="The file is removed permanently. The application itself is kept.">Delete resume</button>
                </div>`
                  : ''
              }</li>`
            )
            .join('')}</ul>`
        : '<p class="muted">No resume was attached.</p>'
    }

    <h3 style="margin-top:1rem;">Reviews</h3>
    ${
      reviews.length
        ? `<ul class="crm-timeline">${reviews
            .map(
              (n) => `<li class="crm-timeline__item">
            <div class="crm-timeline__meta"><strong>${e(n.author_name)}</strong> <span>&middot; ${when(n.created_at)}</span> ${recBadge(n.recommendation)}</div>
            <div class="crm-timeline__body">${e(n.note_text)}</div>
          </li>`
            )
            .join('')}</ul>`
        : `<p class="muted">${app.assigned_reviewer_id ? 'No review submitted yet.' : 'No reviewer is assigned to this application yet.'}</p>`
    }

    ${
      app.can_submit_review
        ? `<div class="panel panel--light" style="margin-top:1rem;">
        <h3 style="margin-top:0;">Submit your review</h3>
        ${decided ? `<p class="muted">A decision has been made (${e(app.stage)}). No further review is needed.</p>` : `<form method="POST" action="/admin/api/applications/${e(app.application_id)}/feedback" class="js-ajax-form" data-confirm-title="Submit review?" data-confirm="Your evaluation and recommendation are sent to the Hiring Owner, and this application is marked as reviewed." data-confirm-label="Submit review">
          <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
          <fieldset class="admin-fieldset" style="border:0;padding:0;margin:0 0 0.75rem;">
            <legend style="font-weight:600;margin-bottom:0.4rem;">Recommendation</legend>
            <div class="crm-grant-grid">${RECOMMENDATIONS.map((r) => `<label for="rec-${r.key}"><input type="radio" id="rec-${r.key}" name="recommendation" value="${r.key}" required> <span>${e(r.label)}</span></label>`).join('')}</div>
          </fieldset>
          <div class="field"><label for="fb-notes">Evaluation notes</label>
            <textarea id="fb-notes" name="evaluation_notes" style="min-height:5rem;" required minlength="10" placeholder="Job-related observations: experience, qualifications, availability…"></textarea>
          </div>
          <button type="submit" class="btn btn--primary">Submit review</button>
        </form>`}
      </div>`
        : ''
    }

    ${
      isOwner
        ? `<div class="panel panel--light" style="margin-top:1rem;">
        <h3 style="margin-top:0;">Decision &amp; assignment</h3>
        <form method="POST" action="/admin/api/applications/${e(app.application_id)}/review" class="js-ajax-form" data-confirm-title="Update this application?" data-confirm="The change is recorded in the activity history and the assigned reviewer is notified." data-confirm-label="Save">
          <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
          <div class="grid-2">
            <div class="field"><label for="app-stage">Status</label>
              <select id="app-stage" name="stage">
                ${APPLICATION_STAGES.map((st) => `<option value="${e(st)}"${app.stage === st ? ' selected' : ''}>${e(st)}</option>`).join('')}
              </select>
            </div>
            <div class="field"><label for="app-rev">Reviewer</label>
              <select id="app-rev" name="assigned_reviewer_id">
                <option value="">Not assigned</option>
                ${app.reviewer_options.map((r) => `<option value="${e(r.user_id)}"${app.assigned_reviewer_id === r.user_id ? ' selected' : ''}>${e(r.name)}</option>`).join('')}
              </select>
              ${app.reviewer_options.length ? '' : '<span class="crm-hint">Assign reviewers to the job first.</span>'}
            </div>
          </div>
          <div class="field"><label for="app-note">Internal note (optional)</label>
            <textarea id="app-note" name="note_text" style="min-height:3.5rem;" placeholder="Reason for the decision (not sent to the candidate)"></textarea>
          </div>
          <button type="submit" class="btn btn--primary">Save decision</button>
        </form>
      </div>`
        : `<div class="panel panel--light" style="margin-top:1rem;">
        <h3 style="margin-top:0;">Progress note</h3>
        <form method="POST" action="/admin/api/applications/${e(app.application_id)}/review" class="js-ajax-form">
          <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
          <div class="field"><label for="app-note">Note (internal only)</label>
            <textarea id="app-note" name="note_text" style="min-height:3.5rem;" required placeholder="Save notes while you evaluate; submit your review when done."></textarea>
          </div>
          <button type="submit" class="btn btn--secondary">Save note</button>
        </form>
      </div>`
    }

    ${
      progressNotes.length
        ? `<h3 style="margin-top:1.25rem;">Notes</h3><ul class="crm-timeline">${progressNotes
            .map(
              (n) => `<li class="crm-timeline__item">
            <div class="crm-timeline__meta"><strong>${e(n.author_name)}</strong> <span>&middot; ${when(n.created_at)}</span>${n.stage_change_to && n.stage_change_to !== n.stage_change_from ? ` <span class="badge">${e(n.stage_change_from)} → ${e(n.stage_change_to)}</span>` : ''}</div>
            <div class="crm-timeline__body">${e(n.note_text)}</div>
          </li>`
            )
            .join('')}</ul>`
        : ''
    }

    ${isOwner ? `<h3 style="margin-top:1.25rem;">Activity history</h3>${activityList(app.activity || [])}` : ''}
  </section>`;
}

function notificationsList(items) {
  const unread = items.filter((n) => !n.read_at).length;
  return `<section class="admin-card">
    <div class="admin-card__header">
      <h2 style="margin:0;">Notifications</h2>
      ${unread ? '<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/hiring/notifications/read-all">Mark all as read</button>' : ''}
    </div>
    ${
      items.length
        ? `<ul class="crm-notif-list">${items
            .map(
              (n) => `<li class="crm-notif${n.read_at ? '' : ' crm-notif--unread'}">
          <div><a href="/admin/jobs/notifications/${encodeURIComponent(n.notification_id)}"><strong>${e(n.title)}</strong></a>${n.body ? `<br><small class="muted">${e(n.body)}</small>` : ''}</div>
          <small class="muted" style="white-space:nowrap;">${when(n.created_at)}</small>
        </li>`
            )
            .join('')}</ul>`
        : empty('No notifications yet. You will be notified about job assignments, new applications, reviews and status changes.')
    }
  </section>`;
}

/** Entry point for /admin/jobs. */
export function renderHiringWorkspace(d) {
  const { isOwner, tab, csrfToken } = d;
  const k = d.kpis;
  const strip = isOwner
    ? `<p class="kpi-section-label">Job Openings Lifecycle</p>${kpis([
        { value: k.totalJobs, label: 'Total Jobs', hint: k.archived ? `${k.archived} archived` : 'All your job openings' },
        { value: k.draft, label: 'Draft Jobs', hint: 'Not public yet' },
        { value: k.published, label: 'Published Jobs', hint: 'Live on the Careers page', accent: true },
        { value: k.closed, label: 'Closed Jobs', hint: 'No longer accepting applications' },
      ], 'kpi-grid kpi-grid--4')}<p class="kpi-section-label">Applications &amp; Reviews</p>${kpis([
        { value: k.totalApps, label: 'Total Applications', hint: 'Across your jobs' },
        { value: k.pending, label: 'Pending Reviews', hint: k.unassigned ? `${k.unassigned} waiting for a reviewer` : 'Waiting for reviewer feedback', accent: k.pending > 0 },
        { value: k.completed, label: 'Completed Reviews', hint: 'Ready for your decision' },
      ], 'kpi-grid kpi-grid--3')}`
    : kpis([
        { value: k.assignedJobs, label: 'Assigned Jobs', hint: 'Jobs you review' },
        { value: k.totalAssigned, label: 'Assigned Applications', hint: 'Assigned to you' },
        { value: k.pending, label: 'Pending Reviews', hint: 'Not started', accent: true },
        { value: k.inProgress, label: 'In Progress', hint: 'Notes saved, review not submitted' },
        { value: k.completed, label: 'Completed Reviews', hint: 'Submitted to the Hiring Owner' },
      ], 'kpi-grid kpi-grid--5');

  let body = '';
  if (tab === 'notifications') {
    body = notificationsList(d.notifications);
  } else if (tab === 'applications') {
    body = `<div class="admin-split">
      ${applicationList({
        isOwner,
        jobs: d.jobsForFilter,
        applications: d.applications,
        appsMeta: d.appsMeta,
        filters: d.filters,
        selectedApp: d.selectedApp,
        scopedCount: d.scopedCount,
        allReviewed: d.allReviewed,
        reviewerOptionsForFilter: d.reviewerOptionsForFilter,
      })}
      ${
        d.selectedApp
          ? applicationDetail({ app: d.selectedApp, isOwner, csrfToken })
          : `<section class="admin-card">${empty(isOwner ? 'Select an application to see the candidate, reviews and decision options.' : 'Select an application to review the candidate and submit your feedback.')}</section>`
      }
    </div>`;
  } else if (isOwner) {
    body = `<section class="admin-card">
      <div class="admin-card__header">
        <div>
          <h2>Job Openings</h2>
          <p class="muted" style="margin:0;font-size:0.85rem;">Draft → Published → Closed → Archived. Schedules use America/Phoenix time.</p>
        </div>
        ${d.canExport ? '<a href="/admin/api/applications/export.csv" class="btn btn--secondary">Export applicants (CSV)</a>' : ''}
      </div>
      ${ownerJobList({ jobs: d.jobs, jobFilters: d.jobFilters, totalJobs: d.kpis.totalJobs })}
      ${createJobForm({ activeReviewers: d.activeReviewers, csrfToken })}
    </section>
    ${d.selectedJob ? ownerJobDetail({ job: d.selectedJob, activeReviewers: d.activeReviewers, csrfToken }) : ''}`;
  } else {
    body = `<section class="admin-card">
      <h2>My Assigned Jobs</h2>
      <p class="muted" style="margin-top:-0.4rem;font-size:0.85rem;">Only jobs the Hiring Owner assigned to you are shown.</p>
      ${reviewerJobCards(d.jobs)}
    </section>`;
  }
  return `${strip}${tabs(isOwner, tab, { jobs: isOwner ? k.totalJobs - k.archived : d.jobs.length, pending: k.pending, unread: d.unread })}${body}`;
}

export const hiringActionLabel = (action) => HIRING_ACTION_LABELS[action] || action.replace(/_/g, ' ');
