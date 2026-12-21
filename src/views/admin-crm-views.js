// Internal CRM Admin views (server-rendered; all interactive behaviour uses the shared admin.js handlers).
import { ADMIN_DISPLAY_TZ } from '../config.js';
import { ALL_SERVICE_ID_OPTIONS, serviceLabel } from '../content/service-catalog.js';
import { escapeHtml } from '../lib/sanitize.js';
import { formatDateInTz, formatDualTimeHeader, getTimeZoneAbbr } from '../lib/time.js';
import {
  ACTIVITY_TYPES,
  CLASSIFICATIONS,
  CONTACT_OUTCOMES,
  CRM_PROPERTY_TYPES,
  HANDOVER_STATUSES,
  HANDOVER_STATUS_LABELS,
  KIND_LABELS,
  LEAD_SOURCES,
  LEAD_STATUS_LABELS,
  MANUAL_ACTIVITY_TYPES,
  MANUAL_LEAD_SOURCES,
  MANUAL_LEAD_STATUSES,
  OPEN_OPP_STAGES,
  OPP_STAGES,
  OPP_STAGE_LABELS,
  PRIORITIES,
  PROPOSAL_RESPONSES,
  PROPOSAL_STATUSES,
  PROPOSAL_STATUS_LABELS,
  SERVICE_JOB_STATUSES,
  SERVICE_JOB_STATUS_LABELS,
  TASK_TYPES,
  TEAM_LABELS,
  computeGuidedWorkflow,
  computeLeadRequirements,
  displayRef,
  leadSource,
  leadTeam,
  parseProposalLineItems,
} from '../services/crm.js';
import { renderDualTimestamp, renderPaginationNav } from './admin-views.js';

const e = escapeHtml;
const money = (v) =>
  v === null || v === undefined || v === '' ? '—' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const dt = (iso) => renderDualTimestamp(iso);
const dtInline = (iso) => renderDualTimestamp(iso, { compact: true });
const DISPLAY_TZ_ABBR = getTimeZoneAbbr(new Date(), ADMIN_DISPLAY_TZ);
const DUAL_TZ_LABEL = formatDualTimeHeader();
const propTypeLabel = (v) => CRM_PROPERTY_TYPES.find((t) => t.value === v)?.label || v || '—';
const opt = (value, label, selected) => `<option value="${e(value)}"${String(selected ?? '') === String(value) ? ' selected' : ''}>${e(label)}</option>`;
const options = (map, selected) => Object.entries(map).map(([v, l]) => opt(v, l, selected)).join('');
const userOptions = (users, selected, emptyLabel = 'Unassigned') =>
  `${emptyLabel !== null ? opt('', emptyLabel, selected || '') : ''}${users.map((u) => opt(u.user_id, u.full_name, selected)).join('')}`;
const csrfInput = (csrf) => `<input type="hidden" name="csrf_token" value="${e(csrf)}">`;

// Full access, used when a caller does not pass the viewer's CRM access (administrators).
const FULL_ACCESS = { admin: true, sales: true, service: true, customers: true, followups: true, team: true, assign: true, reports: true, export: true, settings: true, areas: ['sales', 'service'], any: true, userId: null };
const A = (acc) => acc || FULL_ACCESS;
// Customer records link only for people who may open them; everyone else sees plain text.
const custLink = (acc, href, text) => (A(acc).customers ? `<a href="${e(href)}">${e(text)}</a>` : e(text));
const exportBtn = (acc, ok, href, label = 'Export CSV') => (A(acc).export && ok ? `<a href="${e(href)}" class="btn btn--secondary btn--compact">${e(label)}</a>` : '');

const STATUS_BADGE = {
  received: 'badge--info',
  contacted: 'badge--info',
  qualified: 'badge--live',
  proposal_sent: 'badge--live',
  negotiation: 'badge--warn',
  closed_won: 'badge--live',
  closed_lost: 'badge--err',
  disqualified: 'badge--err',
  resolved: 'badge--live',
};
const PRIORITY_BADGE = { low: '', normal: '', high: 'badge--warn', urgent: 'badge--err' };
export const statusBadge = (s) => `<span class="badge ${STATUS_BADGE[s] || ''}">${e(LEAD_STATUS_LABELS[s] || s)}</span>`;
const priorityBadge = (p) => `<span class="badge ${PRIORITY_BADGE[p] || ''}">${e(PRIORITIES[p] || p || 'Normal')}</span>`;

// One CRM menu, filtered by permission. Companies, contacts and properties are grouped under Customers.
export const CRM_TABS = [
  { id: 'overview', href: '/admin/crm', label: 'My work', show: () => true },
  { id: 'leads', href: '/admin/crm/leads', label: 'Leads', show: (a) => a.areas.length > 0 },
  { id: 'opportunities', href: '/admin/crm/opportunities', label: 'Pipeline', show: (a) => a.sales },
  { id: 'handovers', href: '/admin/crm/handovers', label: 'Handovers', show: (a) => a.admin || a.sales || a.service },
  { id: 'service-jobs', href: '/admin/crm/service-jobs', label: 'Service Jobs', show: (a) => a.admin || a.sales || a.service },
  { id: 'customers', href: '/admin/crm/companies', label: 'Customers', show: (a) => a.customers },
  { id: 'follow-ups', href: '/admin/crm/follow-ups', label: 'Follow-ups', show: (a) => a.followups },
  { id: 'reports', href: '/admin/crm/reports', label: 'Reports', show: (a) => a.reports },
  { id: 'settings', href: '/admin/crm/settings', label: 'Settings', show: (a) => a.settings },
];
const CUSTOMER_TABS = [
  { id: 'companies', href: '/admin/crm/companies', label: 'Companies' },
  { id: 'contacts', href: '/admin/crm/contacts', label: 'Contacts' },
  { id: 'properties', href: '/admin/crm/properties', label: 'Properties' },
];

export function renderCrmTabs(active, { acc } = {}) {
  const a = A(acc);
  const isCustomer = CUSTOMER_TABS.some((t) => t.id === active);
  const top = isCustomer ? 'customers' : active;
  const tab = (t, current) =>
    `<a href="${t.href}" class="admin-tab${current === t.id ? ' is-active' : ''}"${current === t.id ? ' aria-current="page"' : ''}>${e(t.label)}</a>`;
  return `<nav class="admin-tabs crm-tabs" aria-label="CRM sections">${CRM_TABS.filter((t) => t.show(a)).map((t) => tab(t, top)).join('')}</nav>
  ${isCustomer ? `<nav class="crm-subtabs" aria-label="Customer records">${CUSTOMER_TABS.map((t) => tab(t, active)).join('')}</nav>` : ''}`;
}

function emptyState(text) {
  return `<div class="admin-empty-state">${e(text)}</div>`;
}

// Adds data-label attributes so rows can stack as labelled cards on small screens.
function labelCells(rowHtml, headers) {
  let i = 0;
  return rowHtml.replace(/<td(?=[\s>])/g, () => `<td data-label="${e(headers[i++] || '')}"`);
}

function table(caption, headers, rowsHtml, emptyText) {
  if (!rowsHtml.length) return emptyState(emptyText);
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${e(caption)}">
    <table class="data-table crm-table">
      <caption class="visually-hidden">${e(caption)}</caption>
      <thead><tr>${headers.map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead>
      <tbody>${rowsHtml.map((row) => labelCells(row, headers)).join('')}</tbody>
    </table>
  </div>`;
}

function field(id, label, control, hint = '') {
  return `<div class="field"><label for="${e(id)}">${e(label)}</label>${control}${hint ? `<small class="muted crm-hint">${e(hint)}</small>` : ''}</div>`;
}

function dateRangeForm(action, range, extra = '') {
  const presets = { all: 'All time', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', ytd: 'Year to date' };
  return `<form method="GET" action="${e(action)}" class="admin-filter-bar crm-filter-bar">
    <div class="field"><label for="rng-preset">Period</label>
      <select id="rng-preset" name="preset">${Object.entries(presets).map(([v, l]) => opt(v, l, range.preset === 'custom' ? '' : range.preset)).join('')}${range.preset === 'custom' ? opt('custom', 'Custom range', 'custom') : ''}</select>
    </div>
    <div class="field"><label for="rng-from">From</label><input id="rng-from" name="from" type="date" value="${e(range.preset === 'custom' ? range.from : '')}"></div>
    <div class="field"><label for="rng-to">To</label><input id="rng-to" name="to" type="date" value="${e(range.preset === 'custom' ? range.to : '')}"></div>
    ${extra}
    <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Apply</button><a href="${e(action)}" class="btn btn--secondary btn--compact">Reset</a></div>
  </form>
  <p class="muted crm-range-note">Showing: ${e(range.label)}. Custom dates override the period.</p>`;
}

// ------------------------------------------------------------------
// Timeline / shared panels
// ------------------------------------------------------------------
function renderTimeline(activities, history = []) {
  const items = [
    ...activities.map((a) => ({
      at: a.occurred_at,
      html: `<li class="crm-timeline__item crm-timeline__item--${e(a.activity_type)}">
        <div class="crm-timeline__meta"><span class="badge">${e(ACTIVITY_TYPES[a.activity_type] || a.activity_type)}</span>${a.outcome ? ` <span class="badge badge--info">${e(CONTACT_OUTCOMES[a.outcome] || a.outcome)}</span>` : ''} ${dtInline(a.occurred_at)} &middot; ${e(a.actor_name || 'System')}</div>
        <div class="crm-timeline__subject">${e(a.subject)}</div>
        ${a.body ? `<div class="crm-timeline__body">${e(a.body)}</div>` : ''}
      </li>`,
    })),
    ...history.map((h) => ({
      at: h.created_at,
      html: `<li class="crm-timeline__item crm-timeline__item--stage">
        <div class="crm-timeline__meta"><span class="badge badge--info">Stage</span> ${dtInline(h.created_at)} &middot; ${e(h.actor_name || 'System')}</div>
        <div class="crm-timeline__subject">${e(h.from_stage ? LEAD_STATUS_LABELS[h.from_stage] || h.from_stage : 'Created')} &rarr; ${e(LEAD_STATUS_LABELS[h.to_stage] || h.to_stage)}</div>
        ${h.note ? `<div class="crm-timeline__body">${e(h.note)}</div>` : ''}
      </li>`,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  return `<section class="admin-card" id="activity-timeline"><h2>Activity history</h2>
    ${items.length ? `<ol class="crm-timeline">${items.map((i) => i.html).join('')}</ol>` : emptyState('No activity recorded yet. Log a call, email or note after contacting the customer.')}
  </section>`;
}

function renderActivityForm(csrf, relation) {
  const [key, id] = relation;
  return `<section class="admin-card" id="log-activity"><h2>Record contact or note</h2>
    <form method="POST" action="/admin/api/crm/activities" class="js-ajax-form crm-form" data-success-msg="Activity recorded.">
      ${csrfInput(csrf)}<input type="hidden" name="${e(key)}" value="${e(id)}">
      <div class="crm-form-grid">
        ${field(`act-type-${e(id)}`, 'Type', `<select id="act-type-${e(id)}" name="activity_type">${MANUAL_ACTIVITY_TYPES.map((t) => opt(t, ACTIVITY_TYPES[t], 'call')).join('')}</select>`)}
        ${field(`act-out-${e(id)}`, 'Contact outcome (optional)', `<select id="act-out-${e(id)}" name="outcome">${opt('', 'Not applicable / Note', '')}${options(CONTACT_OUTCOMES, '')}</select>`)}
        ${field(`act-when-${e(id)}`, 'When (America/Phoenix)', `<input id="act-when-${e(id)}" name="occurred_at" type="datetime-local">`, 'Leave blank for now.')}
      </div>
      ${field(`act-subj-${e(id)}`, 'Summary', `<input id="act-subj-${e(id)}" name="subject" maxlength="200" placeholder="e.g. Discussed scope by phone">`)}
      ${field(`act-body-${e(id)}`, 'Details / notes', `<textarea id="act-body-${e(id)}" name="body" rows="3" maxlength="4000" required></textarea>`)}
      <button type="submit" class="btn btn--primary btn--compact">Save activity</button>
    </form>
  </section>`;
}

function renderTaskForm(csrf, relation, users, currentUserId, acc) {
  const [key, id] = relation;
  const a = A(acc);
  if (!a.followups) return '';
  const canPick = (a.admin || a.assign) && users.length > 0;
  const assignField = canPick
    ? field(`task-user-${e(id)}`, 'Assign to', `<select id="task-user-${e(id)}" name="assigned_user_id">${userOptions(users, currentUserId, null)}</select>`)
    : `<input type="hidden" name="assigned_user_id" value="${e(currentUserId)}">`;
  return `<section class="admin-card"><h2>Schedule a follow-up</h2>
    <form method="POST" action="/admin/api/crm/tasks" class="js-ajax-form crm-form" data-success-msg="Follow-up scheduled.">
      ${csrfInput(csrf)}<input type="hidden" name="${e(key)}" value="${e(id)}">
      ${field(`task-title-${e(id)}`, 'What needs to be done', `<input id="task-title-${e(id)}" name="title" maxlength="200" required placeholder="e.g. Call to confirm site walk">`)}
      <div class="crm-form-grid">
        ${field(`task-due-${e(id)}`, 'Due (America/Phoenix)', `<input id="task-due-${e(id)}" name="due_at" type="datetime-local" required>`)}
        ${field(`task-type-${e(id)}`, 'Type', `<select id="task-type-${e(id)}" name="task_type">${options(TASK_TYPES, 'follow_up')}</select>`)}
        ${field(`task-pri-${e(id)}`, 'Priority', `<select id="task-pri-${e(id)}" name="priority">${options(PRIORITIES, 'normal')}</select>`)}
        ${canPick ? assignField : ''}
      </div>${canPick ? '' : assignField}
      ${field(`task-desc-${e(id)}`, 'Notes', `<textarea id="task-desc-${e(id)}" name="description" rows="2" maxlength="2000"></textarea>`)}
      <button type="submit" class="btn btn--primary btn--compact">Schedule follow-up</button>
    </form>
  </section>`;
}

function canActOnTask(acc, t) {
  const a = A(acc);
  return a.admin || a.team || t.assigned_user_id === a.userId || (!t.assigned_user_id && t.created_by === a.userId);
}

function taskActions(t, acc, csrf = '') {
  if (!canActOnTask(acc, t)) return '';
  if (t.status === 'open') {
    return `<div class="crm-task-action-wrap">
      <div class="admin-action-group">
        <button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/crm/tasks/${e(t.task_id)}/complete" data-success-msg="Follow-up completed.">Mark Complete</button>
        <button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/crm/tasks/${e(t.task_id)}/cancel" data-confirm="Cancel this follow-up? It stays in the history." data-confirm-label="Cancel follow-up">Cancel</button>
      </div>
      ${csrf ? `<div class="crm-inline-tools">
        <details class="crm-mini-details"><summary>Reschedule</summary>
          <form method="POST" action="/admin/api/crm/tasks/${e(t.task_id)}/reschedule" class="js-ajax-form crm-form" data-success-msg="Follow-up rescheduled.">
            ${csrfInput(csrf)}
            <label class="visually-hidden" for="rs-${e(t.task_id)}">New due date (America/Phoenix)</label>
            <input id="rs-${e(t.task_id)}" name="due_at" type="datetime-local" required>
            <input name="note" maxlength="500" placeholder="Reason (optional)">
            <button type="submit" class="btn btn--secondary btn--compact">Save new time</button>
          </form>
        </details>
        <details class="crm-mini-details"><summary>Add Note</summary>
          <form method="POST" action="/admin/api/crm/tasks/${e(t.task_id)}/note" class="js-ajax-form crm-form" data-success-msg="Note added.">
            ${csrfInput(csrf)}
            <input name="note" maxlength="1000" placeholder="Add quick update..." required>
            <button type="submit" class="btn btn--secondary btn--compact">Save note</button>
          </form>
        </details>
      </div>` : ''}
    </div>`;
  }
  return `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/crm/tasks/${e(t.task_id)}/reopen">Reopen</button>`;
}

function taskStatusBadge(t) {
  if (t.status === 'completed') return '<span class="badge badge--live">Completed</span>';
  if (t.status === 'cancelled') return '<span class="badge">Cancelled</span>';
  return t.due_at < new Date().toISOString() ? '<span class="badge badge--err">Overdue</span>' : '<span class="badge badge--info">Open</span>';
}

function relatedLink(t, acc) {
  const a = A(acc);
  if (t.opportunity_id) return a.sales ? `<a href="/admin/crm/opportunities/${e(t.opportunity_id)}">${e(displayRef('O', t.opportunity_id))}</a>` : e(displayRef('O', t.opportunity_id));
  if (t.inquiry_id) return a.areas.length ? `<a href="/admin/crm/leads/${e(t.inquiry_id)}">${e(displayRef('L', t.inquiry_id))}</a>` : e(displayRef('L', t.inquiry_id));
  if (t.contact_id) return custLink(acc, `/admin/crm/contacts/${t.contact_id}`, 'Contact');
  if (t.property_id) return custLink(acc, `/admin/crm/properties/${t.property_id}`, 'Property');
  if (t.account_id) return custLink(acc, `/admin/crm/companies/${t.account_id}`, 'Company');
  return '—';
}

function renderTaskTable(tasks, caption = 'Follow-ups', acc = null, csrf = '') {
  return table(
    caption,
    [`Follow-up`, `Due (${DUAL_TZ_LABEL})`, 'Status', 'Assigned to', 'Related', 'Actions'],
    tasks.map(
      (t) => `<tr>
        <td><strong>${e(t.title)}</strong><br><small class="muted">${e(TASK_TYPES[t.task_type] || t.task_type)} &middot; ${priorityBadge(t.priority)}</small>${t.description ? `<div class="crm-small" style="white-space:pre-line;">${e(t.description)}</div>` : ''}${t.completion_note ? `<div class="crm-small muted">Outcome: ${e(t.completion_note)}</div>` : ''}</td>
        <td style="white-space:nowrap;">${dt(t.due_at)}</td>
        <td>${taskStatusBadge(t)}${t.completed_at ? `<br><small class="muted">${dtInline(t.completed_at)}</small>` : ''}</td>
        <td>${e(t.assignee_name || 'Unassigned')}</td>
        <td>${relatedLink(t, acc)}${t.org_name ? `<br><small class="muted">${e(t.org_name)}</small>` : ''}</td>
        <td>${taskActions(t, acc, csrf)}</td>
      </tr>`
    ),
    'No follow-ups in this view.'
  );
}

function renderTaskListCompact(tasks, acc = null, csrf = '') {
  if (!tasks.length) return emptyState('No follow-ups scheduled yet. Add one below so nothing is missed.');
  return `<ul class="crm-task-list">${tasks
    .map(
      (t) => `<li class="crm-task">
        <div class="crm-task__head"><strong>${e(t.title)}</strong> ${taskStatusBadge(t)}</div>
        <div class="crm-small muted">Due ${dtInline(t.due_at)} &middot; ${e(t.assignee_name || 'Unassigned')} &middot; ${e(TASK_TYPES[t.task_type] || t.task_type)} &middot; ${e(PRIORITIES[t.priority] || t.priority)}</div>
        ${t.description ? `<div class="crm-small" style="white-space:pre-line;">${e(t.description)}</div>` : ''}
        ${t.completion_note ? `<div class="crm-small muted">Outcome: ${e(t.completion_note)}</div>` : ''}
        <div class="crm-task__actions">${taskActions(t, acc, csrf)}</div>
      </li>`
    )
    .join('')}</ul>`;
}

function proposalStatusBadge(s) {
  const cls = { draft: '', pending_approval: 'badge--warn', sent: 'badge--info', viewed: 'badge--warn', accepted: 'badge--live', rejected: 'badge--err', expired: 'badge--err' }[s] || '';
  return `<span class="badge ${cls}">${e(PROPOSAL_STATUS_LABELS[s] || s)}</span>`;
}

function proposalResponseBadge(r) {
  if (!r) return '';
  const cls = { awaiting_response: '', interested: 'badge--info', changes_requested: 'badge--warn', accepted: 'badge--live', rejected: 'badge--err' }[r] || '';
  return `<span class="badge ${cls}">${e(PROPOSAL_RESPONSES[r] || r)}</span>`;
}

function serviceJobStatusBadge(s) {
  const cls = { scheduled: 'badge--info', in_progress: 'badge--warn', completed: 'badge--live', cancelled: 'badge--err' }[s] || '';
  return `<span class="badge ${cls}">${e(SERVICE_JOB_STATUS_LABELS[s] || s)}</span>`;
}

function renderGuidedStepper(wf) {
  if (!wf || !wf.steps?.length) return '';
  return `<section class="gw-progress-card" aria-label="Guided workflow progress">
    <div class="gw-progress-head">
      <div class="gw-progress-title">Workflow Progress: <strong>${e(wf.completedCount)} of ${e(wf.totalSteps)} steps completed</strong> (${e(wf.progressPct)}%)</div>
      <div class="gw-progress-bar" role="progressbar" aria-valuenow="${e(wf.progressPct)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${e(wf.progressPct)}%;"></span></div>
    </div>
    <ol class="gw-stepper">
      ${wf.steps
      .map(
        (st) => `<li class="gw-step gw-step--${e(st.state)}"${st.state === 'current' ? ' aria-current="step"' : ''}>
            <span class="gw-step__num">${st.state === 'completed' ? '✓' : e(st.id)}</span>
            <span class="gw-step__label">${e(st.label)}${st.conditional && st.state !== 'completed' ? ' <small>(opt.)</small>' : ''}</span>
          </li>`
      )
      .join('')}
    </ol>
  </section>`;
}

function renderGuidedNba(wf) {
  const nba = wf?.nba;
  if (!nba) return '';
  const toneCls = nba.tone === 'done' ? ' ld-nba--done' : nba.tone === 'closed' ? ' ld-nba--closed' : '';
  return `<section class="ld-nba gw-nba${toneCls}" aria-label="Next best action">
    <div class="gw-nba-grid">
      <div>
        <div class="ld-nba__kicker">Current Step</div>
        <h3 class="ld-nba__title">${e(nba.currentStep)}</h3>
        <div class="gw-nba-row">
          <div><span class="gw-nba-label">What you need to do</span><p class="ld-nba__desc">${e(nba.whatToDo)}</p></div>
          <div><span class="gw-nba-label">After completion</span><p class="ld-nba__desc">${e(nba.afterCompletion)}</p></div>
        </div>
      </div>
      ${nba.primaryLabel && nba.primaryHref ? `<div class="ld-nba__action"><a href="${e(nba.primaryHref)}" class="btn btn--primary">${e(nba.primaryLabel)}</a></div>` : ''}
    </div>
  </section>`;
}

function renderProposalLineItemsInputs(prefix) {
  return `<fieldset class="admin-fieldset gw-line-items"><legend>Service line items (optional — auto-calculates total if Amount left blank)</legend>
    ${[1, 2, 3]
      .map(
        (n) => `<div class="gw-li-row">
          <input name="item_desc_${n}" maxlength="300" placeholder="Service item #${n} (e.g. Quarterly RTU PM)" aria-label="Item ${n} description">
          <input name="item_qty_${n}" type="number" min="0.01" step="0.01" placeholder="Qty" aria-label="Item ${n} quantity">
          <input name="item_price_${n}" type="number" min="0" step="0.01" placeholder="Unit $" aria-label="Item ${n} unit price">
        </div>`
      )
      .join('')}
  </fieldset>`;
}

function renderProposalCardItems(pr, canEdit, csrf, canApprove = false) {
  const items = parseProposalLineItems(pr.line_items_json);
  const ver = Number(pr.version_number || 1);
  const isAccepted = pr.status === 'accepted';
  const awaitingApproval = pr.status === 'pending_approval';
  return `<li class="crm-proposal-item">
    <div class="crm-proposal-item__head">
      <div><strong>${e(pr.title)}</strong> <span class="badge">v${e(ver)}</span> ${proposalStatusBadge(pr.status)} ${pr.customer_response ? proposalResponseBadge(pr.customer_response) : ''}</div>
      <strong>${e(money(pr.amount))}</strong>
    </div>
    <div class="crm-small muted">Date: ${e(pr.proposal_date || '—')}${pr.valid_until ? ` &middot; Valid until: ${e(pr.valid_until)}` : ''}${pr.created_by_name ? ` &middot; By ${e(pr.created_by_name)}` : ''}</div>
    ${pr.services_summary ? `<div class="crm-small">${e(pr.services_summary)}</div>` : ''}
    ${items.length
      ? `<div class="table-scroll" style="margin-top:0.45rem;"><table class="data-table gw-items-table"><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>${items
        .map((it) => `<tr><td>${e(it.description)}</td><td>${e(it.quantity)}</td><td>${e(money(it.unit_price))}</td><td>${e(money(it.total))}</td></tr>`)
        .join('')}</tbody></table></div>`
      : ''
    }
    ${pr.terms_and_conditions ? `<div class="crm-small muted" style="margin-top:0.35rem;"><strong>Terms:</strong> ${e(pr.terms_and_conditions)}</div>` : ''}
    ${pr.customer_feedback ? `<div class="crm-small" style="margin-top:0.35rem;"><strong>Customer feedback:</strong> ${e(pr.customer_feedback)}</div>` : ''}
    ${pr.sent_at ? `<div class="crm-small muted">Sent: ${dtInline(pr.sent_at)}</div>` : ''}
    ${pr.responded_at ? `<div class="crm-small muted">Response recorded: ${dtInline(pr.responded_at)}</div>` : ''}
    ${canEdit
      ? isAccepted
        ? `<p class="crm-small muted" style="margin-top:0.5rem;">This proposal is <strong>Accepted</strong> and locked to preserve history. Create a revised version below if changes are agreed.</p>`
        : awaitingApproval && !canApprove
          ? `<p class="crm-small muted" style="margin-top:0.5rem;">Pending approval from a CRM manager or administrator before it can be marked Sent.</p>`
          : `<form method="POST" action="/admin/api/crm/proposals/${e(pr.proposal_id)}" class="js-ajax-form crm-form" style="margin-top:0.55rem;" data-success-msg="Proposal updated.">
                ${csrfInput(csrf)}
                <div class="crm-form-grid">
                  ${field(`prs-${e(pr.proposal_id)}`, 'Proposal status', `<select id="prs-${e(pr.proposal_id)}" name="status">${PROPOSAL_STATUSES.map((s) => opt(s, PROPOSAL_STATUS_LABELS[s], pr.status)).join('')}</select>`)}
                  ${field(`prr-${e(pr.proposal_id)}`, 'Customer response', `<select id="prr-${e(pr.proposal_id)}" name="customer_response">${opt('', 'Not sent / none yet', pr.customer_response || '')}${options(PROPOSAL_RESPONSES, pr.customer_response || '')}</select>`)}
                </div>
                ${field(`prf-${e(pr.proposal_id)}`, 'Customer feedback / notes (optional)', `<input id="prf-${e(pr.proposal_id)}" name="customer_feedback" maxlength="2000" value="${e(pr.customer_feedback || '')}" placeholder="e.g. Requested revised price for 4 units">`)}
                <button type="submit" class="btn btn--secondary btn--compact">Save Proposal Status &amp; Response</button>
              </form>`
      : ''
    }
    ${canEdit
      ? `<details class="ld-disclosure" style="margin-top:0.5rem;">
            <summary>+ Create Revised Proposal (v${e(ver + 1)})</summary>
            <form method="POST" action="/admin/api/crm/proposals/${e(pr.proposal_id)}/revise" class="js-ajax-form crm-form" data-success-msg="Revised proposal created.">
              ${csrfInput(csrf)}
              ${field(`rev-title-${e(pr.proposal_id)}`, 'Proposal title', `<input id="rev-title-${e(pr.proposal_id)}" name="title" maxlength="200" required value="${e(pr.title)}">`)}
              <div class="crm-form-grid">
                ${field(`rev-amt-${e(pr.proposal_id)}`, 'Revised amount (USD)', `<input id="rev-amt-${e(pr.proposal_id)}" name="amount" type="number" min="0" step="0.01" value="${e(pr.amount ?? '')}">`)}
                ${field(`rev-status-${e(pr.proposal_id)}`, 'Initial status', `<select id="rev-status-${e(pr.proposal_id)}" name="status">${opt('draft', 'Draft', 'draft')}${opt('pending_approval', 'Pending Approval', '')}${canApprove ? opt('sent', 'Sent', '') : ''}</select>`)}
                ${field(`rev-valid-${e(pr.proposal_id)}`, 'Valid until', `<input id="rev-valid-${e(pr.proposal_id)}" name="valid_until" type="date" value="${e(pr.valid_until || '')}">`)}
              </div>
              ${renderProposalLineItemsInputs(`rev-${pr.proposal_id}`)}
              ${field(`rev-terms-${e(pr.proposal_id)}`, 'Terms & conditions', `<textarea id="rev-terms-${e(pr.proposal_id)}" name="terms_and_conditions" rows="2" maxlength="4000">${e(pr.terms_and_conditions || '')}</textarea>`)}
              <button type="submit" class="btn btn--primary btn--compact">Create Revised Proposal</button>
            </form>
          </details>`
      : ''
    }
  </li>`;
}

function renderProposalsPanel({ proposals = [], relation, defaultTitle = '', defaultServices = '', canEdit = false, canApprove = false, csrf = '', sectionId = 'proposals', detailsId = 'opp-create-proposal', hideEmptyWhenNoCreate = false }) {
  const [key, id] = relation;
  if (hideEmptyWhenNoCreate && !proposals.length && !canEdit) return '';
  return `<section class="admin-card" id="${e(sectionId)}">
    <div class="admin-card__header" style="align-items:flex-start;"><div style="flex:1;min-width:0;"><h2>Proposals</h2><p class="muted crm-sub">Proposal Status and Customer Response are tracked separately from Deal Stage. Mark Accepted only with real customer confirmation.</p></div><span class="badge" style="flex-shrink:0;">${proposals.length}</span></div>
    ${proposals.length
      ? `<ul class="crm-proposal-list">${proposals.map((pr) => renderProposalCardItems(pr, canEdit, csrf, canApprove)).join('')}</ul>`
      : emptyState('No proposals created yet. Create a proposal once customer requirements are verified.')
    }
    ${canEdit
      ? `<details class="ld-disclosure" id="${e(detailsId)}" style="margin-top:0.85rem;"><summary>${proposals.length ? '+ Create Proposal' : 'Create Proposal'}</summary>
            <form method="POST" action="/admin/api/crm/proposals" class="js-ajax-form crm-form" data-success-msg="Proposal saved.">
              ${csrfInput(csrf)}<input type="hidden" name="${e(key)}" value="${e(id)}">
              ${field(`pr-title-${e(id)}`, 'Proposal title', `<input id="pr-title-${e(id)}" name="title" maxlength="200" required value="${e(defaultTitle)}" placeholder="e.g. Quarterly HVAC Preventive Maintenance">`)}
              <div class="crm-form-grid">
                ${field(`pr-amt-${e(id)}`, 'Proposal amount (USD, optional if itemized)', `<input id="pr-amt-${e(id)}" name="amount" type="number" min="0" step="0.01">`)}
                ${field(`pr-status-${e(id)}`, 'Status', `<select id="pr-status-${e(id)}" name="status">${opt('draft', 'Draft', 'draft')}${opt('pending_approval', 'Pending Approval', '')}${canApprove ? opt('sent', 'Sent', '') : ''}</select>`)}
                ${field(`pr-date-${e(id)}`, 'Proposal date', `<input id="pr-date-${e(id)}" name="proposal_date" type="date">`)}
                ${field(`pr-valid-${e(id)}`, 'Valid until', `<input id="pr-valid-${e(id)}" name="valid_until" type="date">`)}
              </div>
              ${renderProposalLineItemsInputs(`new-${id}`)}
              ${field(`pr-svc-${e(id)}`, 'Services summary', `<textarea id="pr-svc-${e(id)}" name="services_summary" rows="2" maxlength="2000">${e(defaultServices)}</textarea>`)}
              ${field(`pr-terms-${e(id)}`, 'Terms & conditions (optional)', `<textarea id="pr-terms-${e(id)}" name="terms_and_conditions" rows="2" maxlength="4000"></textarea>`)}
              ${field(`pr-notes-${e(id)}`, 'Internal notes', `<textarea id="pr-notes-${e(id)}" name="notes" rows="2" maxlength="2000"></textarea>`)}
              <button type="submit" class="btn btn--primary btn--compact">Save proposal</button>
            </form>
          </details>`
      : ''
    }
  </section>`;
}

function leadRows(leads, acc = null, { selectable = false } = {}) {
  return leads.map(
    (l) => `<tr>
      ${selectable ? `<td><input type="checkbox" name="inquiry_ids" value="${e(l.inquiry_id)}" form="bulk-assign-form" aria-label="Select lead ${e(displayRef('L', l.inquiry_id))}"></td>` : ''}
      <td>${A(acc).areas.length ? `<a href="/admin/crm/leads/${e(l.inquiry_id)}"><strong>${e(displayRef('L', l.inquiry_id))}</strong></a>` : `<strong>${e(displayRef('L', l.inquiry_id))}</strong>`}<br><small class="muted">${e(KIND_LABELS[l.inquiry_kind] || l.inquiry_kind)} &middot; ${e(TEAM_LABELS[leadTeam(l)])}</small></td>
      <td>${l.account_id ? custLink(acc, `/admin/crm/companies/${l.account_id}`, l.org_name || '—') : e(l.org_name || '—')}<br><small class="muted">${e(l.contact_name || '')}</small></td>
      <td>${e(serviceLabel(l.service_family))}<br><small class="muted">${e(l.prop_loc || '')}</small></td>
      <td>${statusBadge(l.status)} ${priorityBadge(l.priority)}${l.classification !== 'valid' && l.classification !== 'existing_service' ? ` <span class="badge badge--err">${e(CLASSIFICATIONS[l.classification] || l.classification)}</span>` : ''}</td>
      <td>${e(l.owner_name || 'Unassigned')}</td>
      <td style="white-space:nowrap;">${dt(l.received_at)}<br><small class="muted">${e(LEAD_SOURCES[leadSource(l)] || leadSource(l))}</small></td>
    </tr>`
  );
}

function oppRows(opps, acc = null) {
  return opps.map(
    (o) => `<tr>
      <td>${A(acc).sales ? `<a href="/admin/crm/opportunities/${e(o.opportunity_id)}"><strong>${e(o.name)}</strong></a>` : `<strong>${e(o.name)}</strong>`}<br><small class="muted">${e(displayRef('O', o.opportunity_id))}</small></td>
      <td>${o.account_id ? custLink(acc, `/admin/crm/companies/${o.account_id}`, o.org_name || '—') : '—'}</td>
      <td>${statusBadge(o.stage)}</td>
      <td>${e(money(o.estimated_value))}</td>
      <td>${e(o.expected_close_date || '—')}</td>
      <td>${e(o.owner_name || 'Unassigned')}</td>
    </tr>`
  );
}

const OPP_HEADERS = ['Deal', 'Company', 'Stage', 'Estimated value', 'Expected close', 'Owner'];
const LEAD_HEADERS = ['Lead', 'Company & contact', 'Service & location', 'Status', 'Owner', `Received (${DUAL_TZ_LABEL}) & source`];

// ------------------------------------------------------------------
// Overview dashboard
// ------------------------------------------------------------------
function workList(title, total, items, emptyText, href, renderItem) {
  return `<section class="admin-card crm-work">
    <div class="admin-card__header"><h2>${e(title)} <span class="badge">${e(total)}</span></h2>${href && total > items.length ? `<a href="${e(href)}" class="kpi-card__link">View all &rarr;</a>` : ''}</div>
    ${items.length ? `<ul class="crm-work__list">${items.map(renderItem).join('')}</ul>` : emptyState(emptyText)}
  </section>`;
}

const workLead = (l) =>
  `<li><a href="/admin/crm/leads/${e(l.inquiry_id)}"><strong>${e(l.org_name || 'Unknown company')}</strong></a> ${statusBadge(l.status)}
    <div class="crm-small muted">${e(displayRef('L', l.inquiry_id))} &middot; ${e(serviceLabel(l.service_family))} &middot; received ${dtInline(l.received_at)}</div></li>`;

/** Personal work list: 7-section daily dashboard shared by CRM overview and main admin dashboard. */
export function renderMyWorkPanels(work, acc) {
  const a = A(acc);
  const panels = [];
  if (a.areas.length) {
    panels.push(workList('My open leads', work.myLeadsTotal, work.myLeads, 'No open leads assigned to you yet. Check unassigned leads to pick one up.', '/admin/crm/leads?owner=me', workLead));
    if (work.needsFirstContact !== undefined) {
      panels.push(
        workList(
          'Requiring first contact',
          work.needsFirstContactTotal || 0,
          work.needsFirstContact || [],
          'All assigned new leads have been contacted.',
          '/admin/crm/leads?owner=me&status=received',
          workLead
        )
      );
    }
    panels.push(workList('Unassigned leads to pick up', work.pickupTotal, work.pickup, 'Nothing waiting. New inquiries appear here automatically.', '/admin/crm/leads?owner=unassigned', workLead));
  }
  if (a.followups || a.areas.length || (work.dueTodayTasks || []).length) {
    panels.push(
      workList(
        'Follow-ups due today',
        work.dueTodayTasksTotal || 0,
        work.dueTodayTasks || [],
        'No follow-ups due today. Schedule next steps on your active leads.',
        a.followups ? '/admin/crm/follow-ups?status=due_today&assignee=me' : '',
        (t) => `<li><strong>${e(t.title)}</strong> ${taskStatusBadge(t)}<div class="crm-small muted">Due ${dtInline(t.due_at)} &middot; ${relatedLink(t, acc)}${t.org_name ? ` &middot; ${e(t.org_name)}` : ''}</div></li>`
      )
    );
    panels.push(
      workList(
        'Overdue follow-ups',
        work.overdueTasks || 0,
        work.overdueTasksList || work.myTasks.filter((t) => t.due_at < new Date().toISOString()),
        'No overdue follow-ups. Great job staying on top of customers!',
        a.followups ? '/admin/crm/follow-ups?status=overdue&assignee=me' : '',
        (t) => `<li><strong>${e(t.title)}</strong> ${taskStatusBadge(t)}<div class="crm-small muted">Due ${dtInline(t.due_at)} &middot; ${relatedLink(t, acc)}${t.org_name ? ` &middot; ${e(t.org_name)}` : ''}</div></li>`
      )
    );
  }
  if (a.sales && work.awaitingProposals !== undefined) {
    panels.push(
      workList(
        'Proposals awaiting response',
        work.awaitingProposalsTotal || 0,
        work.awaitingProposals || [],
        'No sent proposals waiting on customers right now.',
        '/admin/crm/opportunities?view=list&stage=proposal_sent',
        (pr) => `<li><a href="${pr.opportunity_id ? `/admin/crm/opportunities/${e(pr.opportunity_id)}#proposals` : `/admin/crm/leads/${e(pr.inquiry_id)}#proposals`}"><strong>${e(pr.title)}</strong></a> ${proposalStatusBadge(pr.status)}<div class="crm-small muted">${e(pr.org_name || '—')} &middot; ${e(money(pr.amount))}${pr.valid_until ? ` &middot; expires ${e(pr.valid_until)}` : ''}</div></li>`
      )
    );
  }
  if (a.areas.length && work.recentlyUpdated !== undefined) {
    panels.push(
      workList('Recently updated leads', work.recentlyUpdated.length, work.recentlyUpdated, 'No lead updates yet.', '/admin/crm/leads?owner=me', workLead)
    );
    panels.push(
      workList('Completed / closed leads', work.closedLeadsTotal || 0, work.closedLeads || [], 'No closed leads yet. Won, Lost and Resolved leads appear here.', '/admin/crm/leads?owner=me&status=closed_won', workLead)
    );
  }
  if (work.myOpps) {
    panels.push(
      workList('My open deals', work.myOppsTotal, work.myOpps, 'No open deals owned by you. Qualify a lead to start a deal.', '/admin/crm/opportunities?view=list&stage=open&owner=me', (o) =>
        `<li><a href="/admin/crm/opportunities/${e(o.opportunity_id)}"><strong>${e(o.name)}</strong></a> ${statusBadge(o.stage)}<div class="crm-small muted">${e(money(o.estimated_value))}${o.expected_close_date ? ` &middot; close ${e(o.expected_close_date)}` : ''}</div></li>`
      )
    );
  }
  return panels.length ? `<div class="crm-work-grid">${panels.join('')}</div>` : '';
}

export function renderCrmOverview({ work, metrics, workflowSummary = null, acc }) {
  const a = A(acc);
  const actions = [
    a.areas.length ? '<a href="/admin/crm/leads/new" class="btn btn--primary btn--compact">Add lead</a>' : '',
  ].filter(Boolean);
  const adminStripHtml = workflowSummary
    ? `<section class="admin-card" aria-label="Admin workflow control overview">
        <div class="admin-card__header"><div><h2>Workflow Control Overview</h2><p class="muted crm-sub">Live counts across every stage from new lead through completed service delivery.</p></div></div>
        <div class="gw-admin-strip">
          <a href="/admin/crm/leads?owner=unassigned" class="gw-admin-tile"><span>Unassigned leads</span><strong>${e(workflowSummary.unassignedLeads)}</strong></a>
          <a href="/admin/crm/leads?status=received" class="gw-admin-tile"><span>Awaiting contact</span><strong>${e(workflowSummary.awaitingContact)}</strong></a>
          <a href="/admin/crm/leads?status=contacted" class="gw-admin-tile"><span>Incomplete reqs</span><strong>${e(workflowSummary.incompleteRequirements)}</strong></a>
          <a href="/admin/crm/opportunities" class="gw-admin-tile"><span>Open opportunities</span><strong>${e(workflowSummary.oppsInProgress)}</strong></a>
          <a href="/admin/crm/opportunities?view=list&stage=proposal_sent" class="gw-admin-tile"><span>Proposals awaiting</span><strong>${e(workflowSummary.proposalsAwaiting)}</strong></a>
          <a href="/admin/crm/follow-ups?status=due_today&assignee=all" class="gw-admin-tile"><span>Follow-ups due</span><strong>${e(workflowSummary.followUpsDueToday)}</strong></a>
          <a href="/admin/crm/follow-ups?status=overdue&assignee=all" class="gw-admin-tile${workflowSummary.followUpsOverdue > 0 ? ' is-alert' : ''}"><span>Overdue follow-ups</span><strong>${e(workflowSummary.followUpsOverdue)}</strong></a>
          <a href="/admin/crm/opportunities?view=list&stage=negotiation" class="gw-admin-tile"><span>Negotiations</span><strong>${e(workflowSummary.negotiations)}</strong></a>
          <a href="/admin/crm/opportunities?view=list&stage=closed_won" class="gw-admin-tile"><span>Won / Lost</span><strong>${e(workflowSummary.wonDeals)} / ${e(workflowSummary.lostDeals)}</strong></a>
          <a href="/admin/crm/handovers?status=pending" class="gw-admin-tile"><span>Pending handovers</span><strong>${e(workflowSummary.pendingHandovers)}</strong></a>
          <a href="/admin/crm/service-jobs?status=in_progress" class="gw-admin-tile"><span>Jobs in progress</span><strong>${e(workflowSummary.jobsInProgress)}</strong></a>
          <a href="/admin/crm/service-jobs?status=completed" class="gw-admin-tile"><span>Completed services</span><strong>${e(workflowSummary.completedServices)}</strong></a>
        </div>
      </section>`
    : '';
  const crmIcons = {
    inquiries: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    unassigned: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>',
    overdue: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    pipeline: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
    won: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  };
  let kpiHtml = '';
  if (metrics) {
    const m = metrics;
    const salesScope = a.admin || a.sales;
    const kpis = [
      { icon: crmIcons.inquiries, label: 'New inquiries', value: m.totalInquiries, hint: `${m.newBusinessInquiries} new business · ${m.serviceRequests} service requests`, href: a.areas.length ? '/admin/crm/leads' : '', cta: 'Leads' },
      { icon: crmIcons.unassigned, label: 'Unassigned leads', value: m.unassignedLeads, hint: 'Open leads without an owner (now)', href: a.areas.length ? '/admin/crm/leads?owner=unassigned' : '', cta: a.admin || a.assign ? 'Assign' : 'View', accent: m.unassignedLeads > 0 },
      { icon: crmIcons.overdue, label: 'Overdue follow-ups', value: m.overdueFollowUps, hint: `${m.openFollowUps} open in total (now)`, href: a.followups ? `/admin/crm/follow-ups?status=overdue${a.admin || a.team ? '&assignee=all' : ''}` : '', cta: 'Follow up', accent: m.overdueFollowUps > 0 },
      salesScope && { icon: crmIcons.pipeline, label: 'Open pipeline (estimated)', value: money(m.pipelineValue), hint: `${m.openOpportunities} open opportunities`, href: '/admin/crm/opportunities', cta: 'Pipeline' },
      salesScope && { icon: crmIcons.won, label: 'Won / lost deals', value: `${m.wonDeals} / ${m.lostDeals}`, hint: `Closed in this period · conversion ${m.conversionRate === null ? '—' : `${m.conversionRate}%`}`, href: a.admin || a.reports ? '/admin/crm/reports' : '', cta: 'Reports' },
    ].filter(Boolean);
    kpiHtml = `<section class="admin-card crm-team-summary"><div class="admin-card__header"><h2>Team summary</h2><a href="/admin/crm/reports" class="kpi-card__link">Full reports &rarr;</a></div>
      ${dateRangeForm('/admin/crm', m.range)}
      <div class="kpi-grid crm-kpi-grid">${kpis
        .map(
          (k) => `<article class="kpi-card kpi-card--saas${k.accent ? ' kpi-card--accent' : ''}">
          <div class="kpi-card__head"><span class="kpi-card__label">${e(k.label)}</span><span class="kpi-card__icon">${k.icon}</span></div>
          <span class="kpi-card__num">${e(k.value)}</span>
          <div class="kpi-card__foot"><span class="kpi-card__hint">${e(k.hint)}</span>${k.href ? `<a href="${e(k.href)}" class="kpi-card__link">${e(k.cta)} &rarr;</a>` : ""}</div>
        </article>`
        )
        .join('')}</div></section>`;
  }
  return `<div class="crm-tabs-bar">${renderCrmTabs('overview', { acc })}${actions.length ? `<div class="admin-action-group">${actions.join('')}</div>` : ''}</div>
  ${adminStripHtml}
  ${renderMyWorkPanels(work, acc) || (kpiHtml ? '' : '<section class="admin-card"><p class="muted">Nothing to show here yet. Your CRM access does not include an area (Sales leads or Service requests); ask a Platform Administrator if you need one.</p></section>')}
  ${kpiHtml}`;
}

// ------------------------------------------------------------------
// Leads
// ------------------------------------------------------------------
export function renderLeadsList({ result, filters, users, workload = null, csrf = '', acc }) {
  const a = A(acc);
  const f = filters;
  const canBulk = (a.admin || a.assign) && users.length > 0 && csrf;
  const exportQs = new URLSearchParams({
    owner: f.owner || '',
    ...(f.from ? { from: f.from } : {}),
    ...(f.to ? { to: f.to } : {}),
    ...(f.tz ? { tz: f.tz } : {}),
  }).toString();
  const activeFilterTz = f.tz || ADMIN_DISPLAY_TZ;
  const activeTzAbbr = getTimeZoneAbbr(new Date(), activeFilterTz);
  const headers = canBulk ? ['Select', ...LEAD_HEADERS] : LEAD_HEADERS;
  return `${renderCrmTabs('leads', { acc })}
  ${workload ? `<section class="admin-card crm-workload-card" aria-label="Employee open lead workload">
    <div class="crm-workload-strip">
      <a href="/admin/crm/leads?owner=unassigned" class="crm-workload-pill${f.owner === 'unassigned' ? ' is-active' : ''}"><span>Unassigned</span><strong>${e(workload.unassigned)}</strong></a>
      ${workload.employees.map((emp) => `<a href="/admin/crm/leads?owner=${encodeURIComponent(emp.user_id)}" class="crm-workload-pill${f.owner === emp.user_id ? ' is-active' : ''}"><span>${e(emp.full_name)}</span><strong>${e(emp.openLeads)}</strong></a>`).join('')}
    </div>
  </section>` : ''}
  <section class="admin-card">
    <div class="admin-card__header">
      <div><h2>Leads &amp; inquiries</h2><p class="muted crm-sub">${a.admin || a.team ? 'Every website inquiry is stored here automatically.' : 'Leads assigned to you and unassigned leads you can pick up.'} Times shown in <strong>${e(DISPLAY_TZ_ABBR)}</strong> (${e(ADMIN_DISPLAY_TZ)}) with Phoenix business time below.</p></div>
      <div class="admin-action-group">
        ${exportBtn(acc, true, `/admin/api/crm/export/leads.csv?${exportQs}`)}
        <a href="/admin/crm/leads/new" class="btn btn--primary btn--compact">Add lead</a>
      </div>
    </div>
    <form method="GET" action="/admin/crm/leads" class="admin-filter-bar crm-filter-bar">
      <div class="field crm-filter-wide"><label for="ld-q">Search</label><input id="ld-q" name="q" type="search" value="${e(f.q || '')}" placeholder="Company, contact, email, phone, location or lead ref"></div>
      <div class="field"><label for="ld-status">Status</label><select id="ld-status" name="status">${opt('', 'All statuses', f.status)}${options(LEAD_STATUS_LABELS, f.status)}</select></div>
      ${a.areas.length > 1 ? `<div class="field"><label for="ld-team">Team</label><select id="ld-team" name="team">${opt('', 'All teams', f.team)}${options(TEAM_LABELS, f.team)}</select></div>` : ''}
      <div class="field"><label for="ld-owner">Owner</label><select id="ld-owner" name="owner">${opt('', a.admin || a.team ? 'Any owner' : 'Mine and unassigned', f.owner)}${opt('me', 'Me', f.owner)}${opt('unassigned', 'Unassigned', f.owner)}${users.map((u) => opt(u.user_id, u.full_name, f.owner)).join('')}</select></div>
      <div class="field"><label for="ld-pri">Priority</label><select id="ld-pri" name="priority">${opt('', 'Any', f.priority)}${options(PRIORITIES, f.priority)}</select></div>
      <div class="field"><label for="ld-src">Source</label><select id="ld-src" name="source">${opt('', 'Any source', f.source)}${options(LEAD_SOURCES, f.source)}</select></div>
      <div class="field"><label for="ld-cls">Classification</label><select id="ld-cls" name="classification">${opt('', 'Active (hide spam & test)', f.classification)}${opt('all', 'All, including spam & test', f.classification)}${options(CLASSIFICATIONS, f.classification)}</select></div>
      <div class="field"><label for="ld-from">Received from (${e(activeTzAbbr)})</label><input id="ld-from" name="from" type="date" value="${e(f.from || '')}"></div>
      <div class="field"><label for="ld-to">Received to (${e(activeTzAbbr)})</label><input id="ld-to" name="to" type="date" value="${e(f.to || '')}"></div>
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button><a href="/admin/crm/leads" class="btn btn--secondary btn--compact">Clear</a></div>
    </form>
    ${canBulk && result.items.length ? `<form id="bulk-assign-form" method="POST" action="/admin/api/crm/leads/bulk-assign" class="js-ajax-form crm-bulk-bar" data-success-msg="Selected leads updated.">
      ${csrfInput(csrf)}
      <span class="crm-small muted"><strong>Bulk assign selected leads:</strong></span>
      <label class="visually-hidden" for="bulk-owner">Assign selected leads to</label>
      <select id="bulk-owner" name="owner_user_id">${userOptions(users, '', 'Unassign selected')}</select>
      <button type="submit" class="btn btn--secondary btn--compact">Apply</button>
    </form>` : ''}
    ${table('Leads', headers, leadRows(result.items, acc, { selectable: Boolean(canBulk) }), 'No leads match these filters.')}
    ${renderPaginationNav('/admin/crm/leads', result, f)}
  </section>`;
}

export function renderLeadNewForm({ csrf, users, currentUserId, idempotencyKey, companies, acc }) {
  const a = A(acc);
  return `${renderCrmTabs('leads', { acc })}
  <section class="admin-card">
    <h2>Add a lead manually</h2>
    <p class="muted crm-sub">Use this for phone calls, emails, referrals and walk-ins. The company, contact and property are matched to existing records using the same rules as the website: exact company name, then the same email (or phone) within that company, then the same city/ZIP and property type.</p>
    <form method="POST" action="/admin/api/crm/leads" class="js-ajax-form crm-form" data-success-msg="Lead created.">
      ${csrfInput(csrf)}<input type="hidden" name="idempotency_key" value="${e(idempotencyKey)}">
      <fieldset class="admin-fieldset"><legend>Lead</legend>
        <div class="crm-form-grid">
          ${field('nl-kind', 'Lead type', `<select id="nl-kind" name="inquiry_kind">${a.areas.includes('sales') ? opt('new_business', 'New business (Sales)', 'new_business') : ''}${a.areas.includes('service') ? opt('existing_service', 'Existing customer service request (Operations)', '') : ''}</select>`)}
          ${field('nl-source', 'Source', `<select id="nl-source" name="source" required>${opt('', 'Select…', '')}${MANUAL_LEAD_SOURCES.map((s) => opt(s, LEAD_SOURCES[s], '')).join('')}</select>`)}
          ${field('nl-priority', 'Priority', `<select id="nl-priority" name="priority">${options(PRIORITIES, 'normal')}</select>`)}
          ${a.admin || a.assign ? field('nl-owner', 'Owner', `<select id="nl-owner" name="owner_user_id">${userOptions(users, currentUserId)}</select>`) : `<input type="hidden" name="owner_user_id" value="${e(currentUserId)}">`}
        </div>
        ${field('nl-service', 'Requested service', `<select id="nl-service" name="service_family">${ALL_SERVICE_ID_OPTIONS.map((s) => opt(s.value, `${s.label} (${s.group})`, 'not-sure')).join('')}</select>`, 'For service requests the service is recorded as an existing-customer request.')}
        ${field('nl-desc', 'Customer requirements', `<textarea id="nl-desc" name="description" rows="4" maxlength="4000" required></textarea>`)}
      </fieldset>
      <fieldset class="admin-fieldset"><legend>Company &amp; contact</legend>
        <div class="crm-form-grid">
          ${field('nl-company', 'Company', `<input id="nl-company" name="company" maxlength="200" required list="nl-company-list" autocomplete="off"><datalist id="nl-company-list">${companies.map((c) => `<option value="${e(c.organization_name)}"></option>`).join('')}</datalist>`, 'Pick an existing company to link the lead to it.')}
          ${field('nl-name', 'Contact name', `<input id="nl-name" name="name" maxlength="100" required>`)}
          ${field('nl-email', 'Email', `<input id="nl-email" name="email" type="email" maxlength="254">`)}
          ${field('nl-phone', 'Telephone', `<input id="nl-phone" name="telephone" type="tel" maxlength="40">`)}
          ${field('nl-pref', 'Preferred contact method', `<select id="nl-pref" name="preferred_contact_method">${opt('email', 'Email', 'email')}${opt('telephone', 'Telephone', '')}</select>`)}
        </div>
      </fieldset>
      <fieldset class="admin-fieldset"><legend>Property</legend>
        <div class="crm-form-grid">
          ${field('nl-pname', 'Property name', `<input id="nl-pname" name="property_name" maxlength="160" placeholder="Optional, e.g. Mesa Gateway Plaza">`)}
          ${field('nl-city', 'City or ZIP', `<input id="nl-city" name="property_city_or_zip" maxlength="120" required>`)}
          ${field('nl-ptype', 'Property type', `<select id="nl-ptype" name="property_type">${CRM_PROPERTY_TYPES.map((t) => opt(t.value, t.label, 'commercial')).join('')}</select>`)}
        </div>
      </fieldset>
      <div class="admin-action-group"><button type="submit" class="btn btn--primary">Create lead</button><a href="/admin/crm/leads" class="btn btn--secondary">Cancel</a></div>
    </form>
  </section>`;
}

const PAYLOAD_LABELS = {
  name: 'Contact name',
  company: 'Company',
  email: 'Email',
  telephone: 'Telephone',
  preferred_contact_method: 'Preferred contact method',
  service_needed: 'Requested service',
  property_city_or_zip: 'Property city/ZIP',
  property_type: 'Property type',
  property_name: 'Property name',
  property: 'Property',
  desired_timing: 'Desired timing',
  urgency: 'Urgency',
  reference_number: 'Customer reference',
  description: 'Customer requirements',
  multiple_properties: 'Multiple properties',
};

function renderPayload(payload) {
  const skip = new Set(['marketing_opt_in', 'entered_by_staff', 'website_url_hp', 'privacy_ack']);
  const entries = Object.entries(payload).filter(([k, v]) => !skip.has(k) && v !== '' && v !== null && v !== undefined && typeof v !== 'object' && !(k === 'multiple_properties' && !v));
  if (!entries.length) return emptyState('No submitted details.');
  return `<dl class="lead-detail-dl crm-dl">${entries
    .map(([k, v]) => {
      let val = typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
      if (k === 'service_needed') val = serviceLabel(v);
      if (k === 'property_type') val = propTypeLabel(v);
      const full = k === 'description' ? ' class="lead-detail-dl__full"' : '';
      return `<div${full}><dt>${e(PAYLOAD_LABELS[k] || k.replace(/_/g, ' '))}</dt><dd>${e(val)}</dd></div>`;
    })
    .join('')}</dl>`;
}

export function renderLeadDetail({ data, csrf, users, currentUserId, externalCrmEnabled, deliveryRows, lostReasons = null, perms = null, acc }) {
  const a = A(acc);
  const p = perms || { edit: true, assignAny: true, takeIt: false, oppLink: true, handoverEdit: false, serviceJobEdit: false };
  const { lead: l, payload, attachments, opportunity, tasks, activities, history, proposals = [], handover = null, serviceJobs = [] } = data;
  const kind = l.inquiry_kind;
  const manualStatuses = MANUAL_LEAD_STATUSES[kind] || MANUAL_LEAD_STATUSES.new_business;
  const canCreateOpp = p.edit && a.sales && !opportunity && kind === 'new_business' && l.classification === 'valid' && l.status !== 'disqualified';
  const canLogActivity = p.edit && a.followups;
  const canScheduleFollowUp = p.edit && a.followups;
  const canProposal = p.edit && a.sales && kind === 'new_business' && opportunity?.stage !== 'closed_lost';
  const legacyIds = [l.crm_deal_id, l.crm_note_id].filter(Boolean);
  const reqs = computeLeadRequirements(l, payload);
  const wf = computeGuidedWorkflow({
    lead: l,
    payload,
    opportunity,
    proposals,
    tasks,
    activities,
    handover,
    serviceJobs,
    perms: p,
    canProposal,
    canCreateOpp,
    canLogActivity,
    canScheduleFollowUp,
    canHandover: p.handoverEdit,
    canServiceJob: p.serviceJobEdit,
    onOpportunityPage: false,
  });

  const timelineItems = [
    ...activities.map((act) => ({
      at: act.occurred_at,
      html: `<li class="crm-timeline__item crm-timeline__item--${e(act.activity_type)}">
        <div class="crm-timeline__meta"><span class="badge">${e(ACTIVITY_TYPES[act.activity_type] || act.activity_type)}</span>${act.outcome ? ` <span class="badge badge--info">${e(CONTACT_OUTCOMES[act.outcome] || act.outcome)}</span>` : ''} ${dtInline(act.occurred_at)} &middot; ${e(act.actor_name || 'System')}</div>
        <div class="crm-timeline__subject">${e(act.subject)}</div>
        ${act.body ? `<div class="crm-timeline__body">${e(act.body)}</div>` : ''}
      </li>`,
    })),
    ...history.map((h) => ({
      at: h.created_at,
      html: `<li class="crm-timeline__item crm-timeline__item--stage">
        <div class="crm-timeline__meta"><span class="badge badge--info">Status</span> ${dtInline(h.created_at)} &middot; ${e(h.actor_name || 'System')}</div>
        <div class="crm-timeline__subject">${e(h.from_stage ? LEAD_STATUS_LABELS[h.from_stage] || h.from_stage : 'Created')} &rarr; ${e(LEAD_STATUS_LABELS[h.to_stage] || h.to_stage)}</div>
        ${h.note ? `<div class="crm-timeline__body">${e(h.note)}</div>` : ''}
      </li>`,
    })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1));

  const propertyDisplay = [l.prop_label || l.prop_loc || '', l.prop_loc && l.prop_loc !== l.prop_label ? l.prop_loc : ''].filter(Boolean).join(' · ');

  return `${renderCrmTabs('leads', { acc })}
  <div class="ld-topbar">
    <a href="/admin/crm/leads" class="btn btn--secondary btn--compact">&larr; Back to Leads</a>
  </div>

  <section class="ld-header" aria-label="Lead summary">
    <div>
      <div class="ld-header__id">${e(displayRef('L', l.inquiry_id))}</div>
      <h2 class="ld-header__title">${e(l.contact_name || l.org_name || 'Unnamed Lead')}</h2>
      <p class="ld-header__sub">${e(l.org_name || 'No company provided')}</p>
    </div>
    <div class="ld-header__meta">
      <div class="ld-header__stat">
        <span class="ld-header__label">Status</span>
        <div>${statusBadge(opportunity ? opportunity.stage : l.status)}</div>
      </div>
      <div class="ld-header__stat">
        <span class="ld-header__label">Owner</span>
        <div><strong>${e(l.owner_name || 'Unassigned')}</strong></div>
      </div>
    </div>
  </section>

  ${renderGuidedNba(wf)}
  ${renderGuidedStepper(wf)}

  <div class="ld-grid">
    <div class="ld-main">
      <section class="admin-card">
        <div class="admin-card__header">
          <h2>Customer Information</h2>
          <div class="ld-contact-actions">
            ${l.contact_phone ? `<a href="tel:${e(l.contact_phone)}" class="btn btn--secondary btn--compact">Call Customer</a>` : ''}
            ${l.contact_email ? `<a href="mailto:${e(l.contact_email)}" class="btn btn--secondary btn--compact">Email Customer</a>` : ''}
          </div>
        </div>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Customer name</dt><dd>${l.contact_id ? custLink(acc, `/admin/crm/contacts/${l.contact_id}`, l.contact_name || '—') : e(l.contact_name || '—')}</dd></div>
          <div><dt>Company</dt><dd>${l.account_id ? custLink(acc, `/admin/crm/companies/${l.account_id}`, l.org_name || '—') : e(l.org_name || '—')}</dd></div>
          <div><dt>Phone</dt><dd>${l.contact_phone ? `<a href="tel:${e(l.contact_phone)}">${e(l.contact_phone)}</a>` : '<span class="muted">Not provided</span>'}</dd></div>
          <div><dt>Email</dt><dd>${l.contact_email ? `<a href="mailto:${e(l.contact_email)}">${e(l.contact_email)}</a>` : '<span class="muted">Not provided</span>'}</dd></div>
          <div><dt>Property address</dt><dd>${l.property_id ? custLink(acc, `/admin/crm/properties/${l.property_id}`, propertyDisplay || '—') : e(propertyDisplay || 'Not provided')}</dd></div>
          <div><dt>Requested service</dt><dd>${e(reqs.serviceText)}</dd></div>
        </dl>
        <div class="ld-meta-strip">
          <span><strong>Received:</strong> ${dtInline(l.received_at)}</span>
          <span><strong>Source:</strong> ${e(LEAD_SOURCES[leadSource(l)] || leadSource(l))}</span>
        </div>
      </section>

      <section class="admin-card" id="lead-requirements">
        <div class="admin-card__header">
          <h2>Lead Requirements</h2>
          ${reqs.missing.length ? `<span class="badge badge--warn">${reqs.missing.length} missing</span>` : '<span class="badge badge--live">Complete</span>'}
        </div>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Service required</dt><dd>${e(reqs.serviceText)}</dd></div>
          <div><dt>Property details</dt><dd>${reqs.propertyDetails ? `${e(reqs.propertyDetails)}${l.prop_type ? ` <small class="muted">(${e(propTypeLabel(l.prop_type))})</small>` : ''}` : '<span class="muted">Not provided</span>'}</dd></div>
          <div><dt>Site count</dt><dd>${reqs.siteCount ? e(reqs.siteCount) : '<span class="muted">Not provided</span>'}</dd></div>
          <div><dt>Urgency</dt><dd>${reqs.urgency ? e(reqs.urgency) : '<span class="muted">Not provided</span>'}</dd></div>
          ${reqs.budget ? `<div><dt>Budget</dt><dd>${e(reqs.budget)}</dd></div>` : ''}
          <div class="lead-detail-dl__full"><dt>Additional requirements</dt><dd>${reqs.description ? e(reqs.description) : '<span class="muted">No additional requirements recorded.</span>'}</dd></div>
        </dl>
        ${reqs.missing.length ? `<p class="ld-missing-note">Missing information: <strong>${e(reqs.missing.join(', '))}</strong></p>` : ''}
        ${attachments.length
      ? `<hr class="ld-divider"><h3 class="crm-h3">Attachments</h3><ul class="crm-list">${attachments
        .map((att) =>
          att.scan_state === 'clean'
            ? `<li><a href="/admin/api/inquiries/${e(l.inquiry_id)}/attachments/${e(att.attachment_id)}">${e(att.original_name)}</a> <small class="muted">(${Math.round(Number(att.byte_size) / 1024)} KB)</small></li>`
            : `<li>${e(att.original_name)} <span class="badge badge--err">${e(att.scan_state)}</span></li>`
        )
        .join('')}</ul>`
      : ''
    }
        ${p.edit
      ? `<details class="ld-disclosure" id="lead-update-requirements">
                <summary>Update Requirements</summary>
                <form method="POST" action="/admin/api/crm/leads/${e(l.inquiry_id)}/update" class="js-ajax-form crm-form" data-success-msg="Requirements updated.">
                  ${csrfInput(csrf)}
                  <input type="hidden" name="version" value="${e(l.crm_version ?? 0)}">
                  <input type="hidden" name="update_requirements" value="1">
                  <div class="crm-form-grid">
                    ${field('req-svc', 'Service required', `<select id="req-svc" name="service_family">${ALL_SERVICE_ID_OPTIONS.map((s) => opt(s.value, `${s.label} (${s.group})`, l.service_family)).join('')}</select>`)}
                    ${field('req-ptype', 'Property type', `<select id="req-ptype" name="property_type">${CRM_PROPERTY_TYPES.map((t) => opt(t.value, t.label, payload.property_type || l.prop_type || 'commercial')).join('')}</select>`)}
                    ${field('req-pdet', 'Property details', `<input id="req-pdet" name="property_details" maxlength="300" value="${e(reqs.propertyDetails)}" placeholder="Building name, address or suite">`)}
                    ${field('req-sites', 'Site count', `<input id="req-sites" name="site_count" type="number" min="1" max="10000" step="1" value="${e(payload.site_count ?? '')}" placeholder="e.g. 1">`)}
                    ${field('req-urg', 'Urgency', `<input id="req-urg" name="desired_timing" maxlength="120" value="${e(reqs.urgency)}" placeholder="e.g. Urgent, Within 30 days, Flexible">`)}
                    ${field('req-budget', 'Budget (optional — only if stated by customer)', `<input id="req-budget" name="budget" maxlength="120" value="${e(reqs.budget)}" placeholder="Leave blank if not provided">`)}
                  </div>
                  ${field('req-desc', 'Additional requirements', `<textarea id="req-desc" name="description" rows="3" maxlength="4000">${e(reqs.description)}</textarea>`)}
                  <button type="submit" class="btn btn--primary btn--compact">Save requirements</button>
                </form>
              </details>`
      : ''
    }
      </section>

      ${opportunity
      ? `<section class="admin-card" id="lead-opportunity">
              <div class="admin-card__header"><h2>Opportunity</h2>${statusBadge(opportunity.stage)}</div>
              ${p.oppLink
        ? `<dl class="lead-detail-dl crm-dl">
                      <div><dt>Deal</dt><dd><a href="/admin/crm/opportunities/${e(opportunity.opportunity_id)}"><strong>${e(opportunity.name)}</strong></a></dd></div>
                      <div><dt>Reference</dt><dd>${e(displayRef('O', opportunity.opportunity_id))}</dd></div>
                      <div><dt>Value</dt><dd>${e(money(opportunity.won_value ?? opportunity.estimated_value))}${opportunity.stage === 'closed_won' ? ' <small class="muted">(final)</small>' : ' <small class="muted">(estimate)</small>'}</dd></div>
                      <div><dt>Expected close</dt><dd>${e(opportunity.expected_close_date || '—')}</dd></div>
                    </dl>
                    ${handover ? `<p class="crm-small" style="margin-top:0.65rem;">Service handover: <span class="badge badge--info">${e(HANDOVER_STATUS_LABELS[handover.status] || handover.status)}</span> &middot; <a href="/admin/crm/opportunities/${e(opportunity.opportunity_id)}#service-handover">Open handover &rarr;</a></p>` : ''}`
        : '<p class="muted crm-sub">An opportunity exists for this lead and is managed by its deal owner.</p>'
      }
            </section>`
      : canCreateOpp
        ? `<section class="admin-card">
                <details class="ld-disclosure" id="lead-create-opportunity" style="margin-top:0;">
                  <summary>Create Opportunity</summary>
                  <form method="POST" action="/admin/api/crm/leads/${e(l.inquiry_id)}/opportunity" class="js-ajax-form crm-form" data-success-msg="Opportunity created." data-confirm="Create a sales opportunity for this lead? The lead will be marked Qualified." data-confirm-title="Create opportunity" data-confirm-label="Create opportunity">
                    ${csrfInput(csrf)}
                    ${field('op-name', 'Deal name', `<input id="op-name" name="name" maxlength="200" placeholder="${e(`${l.org_name || 'Customer'} — ${reqs.serviceText}`)}">`)}
                    <div class="crm-form-grid">
                      ${field('op-value', 'Estimated value (USD, optional)', `<input id="op-value" name="estimated_value" type="number" min="0" step="0.01">`)}
                      ${field('op-close', 'Expected closing date', `<input id="op-close" name="expected_close_date" type="date">`)}
                    </div>
                    ${p.assignAny ? field('op-owner', 'Deal owner', `<select id="op-owner" name="owner_user_id">${userOptions(users, l.owner_user_id || currentUserId)}</select>`) : ''}
                    <button type="submit" class="btn btn--primary btn--compact">Create Opportunity</button>
                  </form>
                </details>
              </section>`
        : ''
    }

      ${kind === 'new_business' ? renderProposalsPanel({ proposals, relation: ['inquiry_id', l.inquiry_id], defaultTitle: `${l.org_name || 'Customer'} — ${reqs.serviceText}`, defaultServices: reqs.serviceText, canEdit: canProposal, canApprove: Boolean(p.approveProposal), csrf, sectionId: 'lead-proposals', detailsId: 'lead-create-proposal', hideEmptyWhenNoCreate: true }) : ''}
      ${serviceJobs.length ? `<section class="admin-card"><div class="admin-card__header"><h2>Service Delivery Jobs</h2><a href="/admin/crm/service-jobs" class="kpi-card__link">All jobs &rarr;</a></div><ul class="crm-list">${serviceJobs.map((j) => `<li><strong>${e(j.title)}</strong> ${serviceJobStatusBadge(j.status)}${j.assigned_user_name ? ` · <small class="muted">${e(j.assigned_user_name)}</small>` : ''}${j.scheduled_date ? ` · <small class="muted">Scheduled ${e(j.scheduled_date)}</small>` : ''}</li>`).join('')}</ul></section>` : ''}

      <section class="admin-card" id="activity-timeline">
        <div class="admin-card__header"><h2>Activity Timeline</h2><span class="badge">${timelineItems.length}</span></div>
        ${canLogActivity
      ? `<details class="ld-disclosure" id="lead-record-activity" style="margin-top:0;margin-bottom:0.85rem;">
                <summary>Record Activity</summary>
                <form method="POST" action="/admin/api/crm/activities" class="js-ajax-form crm-form" data-success-msg="Activity recorded.">
                  ${csrfInput(csrf)}<input type="hidden" name="inquiry_id" value="${e(l.inquiry_id)}">
                  <div class="crm-form-grid">
                    ${field(`act-type-${e(l.inquiry_id)}`, 'Type', `<select id="act-type-${e(l.inquiry_id)}" name="activity_type">${MANUAL_ACTIVITY_TYPES.map((t) => opt(t, ACTIVITY_TYPES[t], 'call')).join('')}</select>`)}
                    ${field(`act-out-${e(l.inquiry_id)}`, 'Contact outcome (optional)', `<select id="act-out-${e(l.inquiry_id)}" name="outcome">${opt('', 'Not applicable / Note', '')}${options(CONTACT_OUTCOMES, '')}</select>`)}
                    ${field(`act-when-${e(l.inquiry_id)}`, 'When (America/Phoenix)', `<input id="act-when-${e(l.inquiry_id)}" name="occurred_at" type="datetime-local">`, 'Leave blank for now.')}
                  </div>
                  ${field(`act-subj-${e(l.inquiry_id)}`, 'Summary', `<input id="act-subj-${e(l.inquiry_id)}" name="subject" maxlength="200" placeholder="e.g. Discussed scope by phone">`)}
                  ${field(`act-body-${e(l.inquiry_id)}`, 'Details / notes', `<textarea id="act-body-${e(l.inquiry_id)}" name="body" rows="3" maxlength="4000" required></textarea>`)}
                  <button type="submit" class="btn btn--primary btn--compact">Save Activity</button>
                </form>
              </details>`
      : ''
    }
        ${timelineItems.length ? `<ol class="crm-timeline">${timelineItems.map((i) => i.html).join('')}</ol>` : '<div class="ld-compact-empty">No activity recorded yet. Record a call, email, or note after reaching out.</div>'}
      </section>
    </div>

    <div class="ld-side">
      <section class="admin-card" id="lead-owner-card">
        <h2>Owner &amp; Status</h2>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Lead owner</dt><dd><strong>${e(l.owner_name || 'Unassigned')}</strong>${l.assigned_by_name ? `<br><small class="muted">Assigned by ${e(l.assigned_by_name)}${l.assigned_at ? ` · ${dtInline(l.assigned_at)}` : ''}</small>` : ''}</dd></div>
          <div><dt>Priority</dt><dd>${priorityBadge(l.priority || 'normal')}</dd></div>
        </dl>
        ${p.assignAny
      ? `<hr class="ld-divider"><form method="POST" action="/admin/api/crm/leads/${e(l.inquiry_id)}/assign" class="js-ajax-form crm-form" data-success-msg="Owner updated.">
                ${csrfInput(csrf)}<input type="hidden" name="version" value="${e(l.crm_version ?? 0)}">
                ${field('ld-assign', 'Assign Lead', `<select id="ld-assign" name="owner_user_id">${userOptions(users, l.owner_user_id)}</select>`)}
                <div class="admin-action-group">
                  <button type="submit" class="btn btn--primary btn--compact">Assign Lead</button>
                  ${l.owner_user_id !== currentUserId ? `<button type="button" class="btn btn--secondary btn--compact js-assign-me" data-user="${e(currentUserId)}">Assign to me</button>` : ''}
                </div>
              </form>`
      : p.takeIt
        ? `<hr class="ld-divider"><form method="POST" action="/admin/api/crm/leads/${e(l.inquiry_id)}/assign" class="js-ajax-form crm-form" data-success-msg="The lead is now yours.">
                  ${csrfInput(csrf)}<input type="hidden" name="version" value="${e(l.crm_version ?? 0)}"><input type="hidden" name="owner_user_id" value="${e(currentUserId)}">
                  <button type="submit" class="btn btn--primary btn--compact">Assign Lead to Me</button>
                </form>`
        : ''
    }
        ${p.edit
      ? `<hr class="ld-divider">
              <form method="POST" action="/admin/api/crm/leads/${e(l.inquiry_id)}/update" class="js-ajax-form crm-form" data-success-msg="Lead updated." data-confirm-stages="disqualified">
                ${csrfInput(csrf)}<input type="hidden" name="version" value="${e(l.crm_version ?? 0)}">
                ${opportunity
        ? `<p class="muted crm-small">Pipeline stage is managed on <a href="/admin/crm/opportunities/${e(opportunity.opportunity_id)}">${e(displayRef('O', opportunity.opportunity_id))}</a>.</p>`
        : field('ld-status', 'Status', `<select id="ld-status" name="status">${manualStatuses.map((s) => opt(s, LEAD_STATUS_LABELS[s], l.status)).join('')}${manualStatuses.includes(l.status) ? '' : opt(l.status, LEAD_STATUS_LABELS[l.status] || l.status, l.status)}</select>`)
      }
                ${field('ld-class', 'Classification', `<select id="ld-class" name="classification">${options(CLASSIFICATIONS, l.classification)}</select>`)}
                ${field('ld-pri', 'Priority', `<select id="ld-pri" name="priority">${options(PRIORITIES, l.priority || 'normal')}</select>`)}
                ${field('ld-note', 'Note (required when marking Disqualified)', `<textarea id="ld-note" name="note" rows="2" maxlength="2000"></textarea>`)}
                <button type="submit" class="btn btn--secondary btn--compact">Update Status</button>
              </form>`
      : ''
    }
      </section>

      <section class="admin-card" id="lead-followups">
        <div class="admin-card__header"><h2>Follow-ups</h2><span class="badge">${tasks.filter((t) => t.status === 'open').length} open</span></div>
        ${tasks.length ? renderTaskListCompact(tasks, acc, csrf) : '<div class="ld-compact-empty">No follow-ups scheduled.</div>'}
        ${canScheduleFollowUp
      ? `<details class="ld-disclosure" id="lead-schedule-followup">
                <summary>Schedule Follow-up</summary>
                <form method="POST" action="/admin/api/crm/tasks" class="js-ajax-form crm-form" data-success-msg="Follow-up scheduled.">
                  ${csrfInput(csrf)}<input type="hidden" name="inquiry_id" value="${e(l.inquiry_id)}">
                  ${field(`task-title-${e(l.inquiry_id)}`, 'What needs to be done', `<input id="task-title-${e(l.inquiry_id)}" name="title" maxlength="200" required placeholder="e.g. Call to confirm site walk">`)}
                  <div class="crm-form-grid">
                    ${field(`task-due-${e(l.inquiry_id)}`, 'Due (America/Phoenix)', `<input id="task-due-${e(l.inquiry_id)}" name="due_at" type="datetime-local" required>`)}
                    ${field(`task-type-${e(l.inquiry_id)}`, 'Type', `<select id="task-type-${e(l.inquiry_id)}" name="task_type">${options(TASK_TYPES, 'follow_up')}</select>`)}
                  </div>
                  ${(a.admin || a.assign) && users.length ? field(`task-user-${e(l.inquiry_id)}`, 'Assign to', `<select id="task-user-${e(l.inquiry_id)}" name="assigned_user_id">${userOptions(users, currentUserId, null)}</select>`) : `<input type="hidden" name="assigned_user_id" value="${e(currentUserId)}">`}
                  ${field(`task-desc-${e(l.inquiry_id)}`, 'Notes', `<textarea id="task-desc-${e(l.inquiry_id)}" name="description" rows="2" maxlength="2000"></textarea>`)}
                  <button type="submit" class="btn btn--primary btn--compact">Schedule Follow-up</button>
                </form>
              </details>`
      : ''
    }
      </section>

      ${a.admin && (deliveryRows.length || legacyIds.length)
      ? `<section class="admin-card">
              <details class="ld-disclosure" style="margin-top:0;">
                <summary>External CRM History</summary>
                <p class="muted crm-sub">${externalCrmEnabled ? 'Freshsales delivery is enabled.' : 'Freshsales delivery is disabled; the internal CRM is the system of record.'}</p>
                <ul class="crm-list">${deliveryRows.map((d) => `<li>${e(d.target_system)}: <span class="badge">${e(d.status)}</span> ${dtInline(d.updated_at)}</li>`).join('')}${legacyIds.map((id) => `<li><small class="muted">Stored external reference: <code>${e(id)}</code>${String(id).startsWith('fs_sandbox_') ? ' (placeholder, not a real Freshsales record)' : ''}</small></li>`).join('')}</ul>
              </details>
            </section>`
      : ''
    }
    </div>
  </div>`;
}

// ------------------------------------------------------------------
// Opportunities
// ------------------------------------------------------------------
export function renderOpportunitiesList({ result, board, view, filters, users, acc }) {
  const a = A(acc);
  const canEditItem = (o) => a.admin || a.team || o.owner_user_id === a.userId || (!o.owner_user_id && o.lead_owner_user_id === a.userId);
  const f = filters;
  const viewTabs = `<div class="admin-action-group" role="group" aria-label="View">
    <a href="/admin/crm/opportunities?view=board" class="btn btn--compact ${view === 'board' ? 'btn--primary' : 'btn--secondary'}"${view === 'board' ? ' aria-current="page"' : ''}>Board</a>
    <a href="/admin/crm/opportunities?view=list" class="btn btn--compact ${view === 'list' ? 'btn--primary' : 'btn--secondary'}"${view === 'list' ? ' aria-current="page"' : ''}>List</a>
    ${exportBtn(acc, true, '/admin/api/crm/export/opportunities.csv')}
  </div>`;
  const ownerSelect = `<div class="field"><label for="op-owner-f">Owner</label><select id="op-owner-f" name="owner">${opt('', a.admin || a.team ? 'Any owner' : 'Mine', f.owner)}${opt('me', 'Me', f.owner)}${opt('unassigned', 'Unassigned', f.owner)}${users.map((u) => opt(u.user_id, u.full_name, f.owner)).join('')}</select></div>`;
  if (view === 'board') {
    return `${renderCrmTabs('opportunities', { acc })}
    <section class="admin-card">
      <div class="admin-card__header"><div><h2>Sales pipeline</h2><p class="muted crm-sub">New and Contacted show leads not yet qualified. Closed columns show the last 90 days. To close a deal as lost, open it and record the lost reason.</p></div>${viewTabs}</div>
      <form method="GET" action="/admin/crm/opportunities" class="admin-filter-bar crm-filter-bar"><input type="hidden" name="view" value="board">${ownerSelect}<div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button></div></form>
      <div class="crm-board" role="list" aria-label="Pipeline stages">
        ${board.columns
        .map(
          (c) => `<section class="crm-board__col" role="listitem" aria-labelledby="col-${e(c.id)}">
              <h3 id="col-${e(c.id)}" class="crm-board__title">${e(c.label)} <span class="badge">${c.items.length}</span>${c.kind === 'opportunity' && c.items.length ? `<small class="muted crm-board__sum">${e(money(c.items.reduce((s, o) => s + (Number(o.estimated_value) || 0), 0)))}</small>` : ''}</h3>
              ${c.items.length
              ? c.items
                .map((item) =>
                  c.kind === 'lead'
                    ? `<article class="crm-board__card"><a href="/admin/crm/leads/${e(item.inquiry_id)}"><strong>${e(item.org_name || '—')}</strong></a><div class="crm-small">${e(serviceLabel(item.service_family))}</div><div class="crm-small muted">${e(displayRef('L', item.inquiry_id))} &middot; ${e(item.owner_name || 'Unassigned')}</div></article>`
                    : `<article class="crm-board__card"><a href="/admin/crm/opportunities/${e(item.opportunity_id)}"><strong>${e(item.name)}</strong></a><div class="crm-small">${e(money(item.estimated_value))}${item.expected_close_date ? ` &middot; close ${e(item.expected_close_date)}` : ''}</div><div class="crm-small muted">${e(item.owner_name || 'Unassigned')}</div>
                              ${OPEN_OPP_STAGES.includes(item.stage) && canEditItem(item)
                      ? `<form method="POST" action="/admin/api/crm/opportunities/${e(item.opportunity_id)}" class="js-ajax-form crm-board__move" data-success-msg="Stage updated." data-confirm-stages="closed_won">
                                      <input type="hidden" name="version" value="${e(item.version)}">
                                      <label class="visually-hidden" for="mv-${e(item.opportunity_id)}">Move ${e(item.name)} to stage</label>
                                      <select id="mv-${e(item.opportunity_id)}" name="stage">${['qualified', 'proposal_sent', 'negotiation', 'closed_won'].map((s) => opt(s, OPP_STAGE_LABELS[s], item.stage)).join('')}</select>
                                      <button type="submit" class="btn btn--secondary btn--compact">Move</button>
                                    </form>`
                      : ''
                    }</article>`
                )
                .join('')
              : '<p class="muted crm-small">Empty</p>'
            }
            </section>`
        )
        .join('')}
      </div>
    </section>`;
  }
  return `${renderCrmTabs('opportunities', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Opportunities</h2><p class="muted crm-sub">Opportunities are created from qualified leads. Values are estimates, not invoiced or collected revenue.</p></div>${viewTabs}</div>
    <form method="GET" action="/admin/crm/opportunities" class="admin-filter-bar crm-filter-bar">
      <input type="hidden" name="view" value="list">
      <div class="field crm-filter-wide"><label for="op-q">Search</label><input id="op-q" name="q" type="search" value="${e(f.q || '')}" placeholder="Deal name, company or reference"></div>
      <div class="field"><label for="op-stage">Stage</label><select id="op-stage" name="stage">${opt('', 'All stages', f.stage)}${opt('open', 'Open (not closed)', f.stage)}${options(OPP_STAGE_LABELS, f.stage)}</select></div>
      ${ownerSelect}
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button><a href="/admin/crm/opportunities?view=list" class="btn btn--secondary btn--compact">Clear</a></div>
    </form>
    ${table('Opportunities', OPP_HEADERS, oppRows(result.items, acc), 'No opportunities yet. Qualify a lead to create one.')}
    ${renderPaginationNav('/admin/crm/opportunities', result, { ...f, view: 'list' })}
  </section>`;
}

export function renderOpportunityDetail({ data, csrf, users, opsUsers = [], currentUserId, lostReasons = null, perms = null, acc }) {
  const { opportunity: o, history, tasks, activities, proposals = [], handover = null, serviceJobs = [] } = data;
  const p = perms || { edit: true, assignAny: true, reopen: false, handoverEdit: false, serviceJobEdit: false };
  const reasonLabels = lostReasons ? lostReasons.labels : {};
  const reasonOptions = lostReasons ? lostReasons.list.filter((r) => r.active || r.key === o.lost_reason) : [];
  const isClosed = o.stage === 'closed_won' || o.stage === 'closed_lost';
  const wf = computeGuidedWorkflow({
    opportunity: o,
    proposals,
    tasks,
    activities,
    handover,
    serviceJobs,
    perms: p,
    canProposal: p.edit && !isClosed,
    canScheduleFollowUp: p.edit && A(acc).followups,
    canHandover: p.handoverEdit,
    canServiceJob: p.serviceJobEdit,
    onOpportunityPage: true,
  });
  return `${renderCrmTabs('opportunities', { acc })}
  <p><a href="/admin/crm/opportunities">&larr; Pipeline</a>${o.inquiry_id ? ` &middot; <a href="/admin/crm/leads/${e(o.inquiry_id)}">View Lead ${e(displayRef('L', o.inquiry_id))}</a>` : ''}</p>
  ${renderGuidedNba(wf)}
  ${renderGuidedStepper(wf)}
  <div class="crm-detail">
    <div class="crm-detail__main">
      <section class="admin-card">
        <h2>${e(o.name)}</h2>
        <div class="crm-badges">${statusBadge(o.stage)} <span class="badge">${e(displayRef('O', o.opportunity_id))}</span></div>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Company</dt><dd>${o.account_id ? custLink(acc, `/admin/crm/companies/${o.account_id}`, o.org_name || '—') : '—'}</dd></div>
          <div><dt>Contact</dt><dd>${o.contact_id ? custLink(acc, `/admin/crm/contacts/${o.contact_id}`, o.contact_name || '—') : '—'}</dd></div>
          <div><dt>Property</dt><dd>${o.property_id ? custLink(acc, `/admin/crm/properties/${o.property_id}`, o.prop_label || o.prop_loc || '—') : '—'}</dd></div>
          <div><dt>Source lead</dt><dd>${o.inquiry_id ? `<a href="/admin/crm/leads/${e(o.inquiry_id)}">${e(displayRef('L', o.inquiry_id))}</a>` : '—'}</dd></div>
          <div><dt>Service</dt><dd>${e(serviceLabel(o.service_family))}</dd></div>
          <div><dt>Deal value</dt><dd>${e(money(o.won_value ?? o.estimated_value))} <small class="muted">${o.stage === 'closed_won' ? '(final deal value)' : '(estimate, not revenue)'}</small></dd></div>
          <div><dt>Expected close</dt><dd>${e(o.expected_close_date || '—')}</dd></div>
          <div><dt>Owner</dt><dd>${e(o.owner_name || 'Unassigned')}</dd></div>
          ${o.closed_at ? `<div><dt>Closed</dt><dd>${dt(o.closed_at)}${o.closed_by_name ? `<br><small class="muted">Closed by ${e(o.closed_by_name)}</small>` : ''}</dd></div>` : ''}
          ${o.converted_at ? `<div><dt>Converted to customer</dt><dd>${dt(o.converted_at)}</dd></div>` : ''}
          ${o.lost_reason ? `<div><dt>Lost reason</dt><dd>${e(reasonLabels[o.lost_reason] || o.lost_reason)}${o.lost_reason_detail ? ` — ${e(o.lost_reason_detail)}` : ''}</dd></div>` : ''}
          ${o.acceptance_note ? `<div class="lead-detail-dl__full"><dt>Acceptance confirmation</dt><dd>${e(o.acceptance_note)}</dd></div>` : ''}
          ${o.negotiation_notes ? `<div class="lead-detail-dl__full"><dt>Negotiation notes</dt><dd>${e(o.negotiation_notes)}</dd></div>` : ''}
          ${o.description ? `<div class="lead-detail-dl__full"><dt>Description</dt><dd>${e(o.description)}</dd></div>` : ''}
        </dl>
      </section>
      ${renderProposalsPanel({ proposals, relation: ['opportunity_id', o.opportunity_id], defaultTitle: o.name, defaultServices: serviceLabel(o.service_family), canEdit: p.edit && !isClosed, canApprove: Boolean(p.approveProposal), csrf })}
      ${o.stage === 'closed_won' || handover
      ? `<section class="admin-card" id="service-handover">
              <div class="admin-card__header"><div><h2>Service handover (Sales &rarr; Operations)</h2><p class="muted crm-sub">Coordinate agreed services and site requirements. No fake completed projects are created automatically.</p></div><span class="badge badge--info">${e(HANDOVER_STATUS_LABELS[handover?.status || 'pending'])}</span></div>
              ${p.handoverEdit
        ? `<form method="POST" action="/admin/api/crm/opportunities/${e(o.opportunity_id)}/handover" class="js-ajax-form crm-form" data-success-msg="Service handover saved.">
                      ${csrfInput(csrf)}
                      <div class="crm-form-grid">
                        ${field('ho-status', 'Handover status', `<select id="ho-status" name="status">${HANDOVER_STATUSES.map((s) => opt(s, HANDOVER_STATUS_LABELS[s], handover?.status || 'pending')).join('')}</select>`)}
                        ${field('ho-ops', 'Operations contact', `<select id="ho-ops" name="ops_contact_user_id">${userOptions(opsUsers.length ? opsUsers : users, handover?.ops_contact_user_id || '', 'Assign operations contact…')}</select>`)}
                      </div>
                      ${field('ho-svc', 'Agreed services', `<textarea id="ho-svc" name="agreed_services" rows="2" maxlength="2000">${e(handover?.agreed_services || serviceLabel(o.service_family))}</textarea>`)}
                      ${field('ho-loc', 'Property / location', `<input id="ho-loc" name="property_location" maxlength="500" value="${e(handover?.property_location || o.prop_loc || '')}">`)}
                      ${field('ho-req', 'Special requirements', `<textarea id="ho-req" name="special_requirements" rows="2" maxlength="2000">${e(handover?.special_requirements || '')}</textarea>`)}
                      ${field('ho-notes', 'Important handover notes', `<textarea id="ho-notes" name="important_notes" rows="2" maxlength="2000">${e(handover?.important_notes || '')}</textarea>`)}
                      <button type="submit" class="btn btn--primary btn--compact">Save handover</button>
                    </form>`
        : `<dl class="lead-detail-dl crm-dl">
                      <div><dt>Agreed services</dt><dd>${e(handover?.agreed_services || '—')}</dd></div>
                      <div><dt>Location</dt><dd>${e(handover?.property_location || '—')}</dd></div>
                      <div><dt>Operations contact</dt><dd>${e(handover?.ops_contact_name || 'Unassigned')}</dd></div>
                      <div><dt>Final amount</dt><dd>${e(money(handover?.final_amount ?? o.won_value ?? o.estimated_value))}</dd></div>
                    </dl>`
      }
            </section>`
      : ''
    }
      ${o.stage === 'closed_won' || handover || serviceJobs.length
      ? `<section class="admin-card" id="service-delivery">
              <div class="admin-card__header"><div><h2>Service Delivery Jobs</h2><p class="muted crm-sub">Post-handover job execution. Kept strictly separate from sales deal completion and Hiring jobs.</p></div><span class="badge">${serviceJobs.length}</span></div>
              ${serviceJobs.length
        ? `<ul class="crm-proposal-list">${serviceJobs
          .map(
            (j) => `<li class="crm-proposal-item">
                          <div class="crm-proposal-item__head">
                            <div><strong>${e(j.title)}</strong> ${serviceJobStatusBadge(j.status)}</div>
                            <span class="crm-small muted">${j.scheduled_date ? `Scheduled ${e(j.scheduled_date)}` : 'Unscheduled'}</span>
                          </div>
                          <div class="crm-small muted">Assigned: ${e(j.assignee_name || j.assigned_user_name || 'Unassigned')}${j.completed_at ? ` · Completed ${dtInline(j.completed_at)}` : ''}</div>
                          ${j.scope_summary ? `<div class="crm-small">${e(j.scope_summary)}</div>` : ''}
                          ${j.progress_notes ? `<div class="crm-small muted"><strong>Progress:</strong> ${e(j.progress_notes)}</div>` : ''}
                          ${j.completion_note ? `<div class="crm-small"><strong>Completion note:</strong> ${e(j.completion_note)}</div>` : ''}
                          ${p.serviceJobEdit
                ? `<form method="POST" action="/admin/api/crm/service-jobs/${e(j.service_job_id)}" class="js-ajax-form crm-form" style="margin-top:0.5rem;" data-success-msg="Service job updated.">
                                  ${csrfInput(csrf)}
                                  <div class="crm-form-grid">
                                    ${field(`sjs-${e(j.service_job_id)}`, 'Job status', `<select id="sjs-${e(j.service_job_id)}" name="status">${SERVICE_JOB_STATUSES.map((s) => opt(s, SERVICE_JOB_STATUS_LABELS[s], j.status)).join('')}</select>`)}
                                    ${field(`sja-${e(j.service_job_id)}`, 'Service staff', `<select id="sja-${e(j.service_job_id)}" name="assigned_user_id">${userOptions(opsUsers.length ? opsUsers : users, j.assigned_user_id || '', 'Unassigned')}</select>`)}
                                    ${field(`sjd-${e(j.service_job_id)}`, 'Scheduled date', `<input id="sjd-${e(j.service_job_id)}" name="scheduled_date" type="date" value="${e(j.scheduled_date || '')}">`)}
                                  </div>
                                  ${field(`sjp-${e(j.service_job_id)}`, 'Progress updates', `<textarea id="sjp-${e(j.service_job_id)}" name="progress_notes" rows="2" maxlength="2000">${e(j.progress_notes || '')}</textarea>`)}
                                  ${field(`sjc-${e(j.service_job_id)}`, 'Completion note (required to mark Completed)', `<input id="sjc-${e(j.service_job_id)}" name="completion_note" maxlength="2000" value="${e(j.completion_note || '')}" placeholder="Summary of completed work">`)}
                                  <button type="submit" class="btn btn--secondary btn--compact">Save Job Update</button>
                                </form>`
                : ''
              }
                        </li>`
          )
          .join('')}</ul>`
        : emptyState('No service delivery job created yet. Start service delivery after handover.')
      }
              ${p.serviceJobEdit
        ? `<details class="ld-disclosure" style="margin-top:0.75rem;">
                      <summary>+ Start Service Delivery Job</summary>
                      <form method="POST" action="/admin/api/crm/service-jobs" class="js-ajax-form crm-form" data-success-msg="Service job created.">
                        ${csrfInput(csrf)}
                        <input type="hidden" name="opportunity_id" value="${e(o.opportunity_id)}">
                        ${handover ? `<input type="hidden" name="handover_id" value="${e(handover.handover_id)}">` : ''}
                        ${field('sj-new-title', 'Job title', `<input id="sj-new-title" name="title" maxlength="200" required value="${e(o.name)} — Service Delivery">`)}
                        <div class="crm-form-grid">
                          ${field('sj-new-assignee', 'Assign service staff', `<select id="sj-new-assignee" name="assigned_user_id">${userOptions(opsUsers.length ? opsUsers : users, handover?.ops_contact_user_id || '', 'Unassigned')}</select>`)}
                          ${field('sj-new-date', 'Scheduled date', `<input id="sj-new-date" name="scheduled_date" type="date">`)}
                        </div>
                        ${field('sj-new-scope', 'Service scope', `<textarea id="sj-new-scope" name="scope_summary" rows="2" maxlength="2000">${e(handover?.agreed_services || serviceLabel(o.service_family))}</textarea>`)}
                        ${field('sj-new-loc', 'Property / location', `<input id="sj-new-loc" name="property_location" maxlength="500" value="${e(handover?.property_location || o.prop_loc || '')}">`)}
                        <button type="submit" class="btn btn--primary btn--compact">Create Service Job</button>
                      </form>
                    </details>`
        : ''
      }
            </section>`
      : ''
    }
      ${renderTimeline(activities, history)}
    </div>
    <div class="crm-detail__side">
      ${isClosed
      ? `<section class="admin-card"><h2>Deal closed (${e(OPP_STAGE_LABELS[o.stage])})</h2>
              <p class="muted crm-sub">Closed deals cannot be moved directly to keep audit history accurate.</p>
              ${p.reopen
        ? `<form method="POST" action="/admin/api/crm/opportunities/${e(o.opportunity_id)}/reopen" class="js-ajax-form crm-form" data-success-msg="Deal reopened." data-confirm="Reopen this closed deal and return it to the active pipeline?">
                      ${csrfInput(csrf)}
                      ${field('reopen-stage', 'Reopen to stage', `<select id="reopen-stage" name="target_stage">${opt('qualified', 'Qualified', 'qualified')}${opt('negotiation', 'Negotiation', '')}</select>`)}
                      ${field('reopen-note', 'Reason for reopening', `<input id="reopen-note" name="note" maxlength="500" placeholder="e.g. Customer requested revised scope">`)}
                      <button type="submit" class="btn btn--secondary btn--compact">Reopen deal</button>
                    </form>`
        : '<p class="muted crm-small">Ask a CRM manager or administrator if this deal needs to be reopened.</p>'
      }
            </section>`
      : p.edit
        ? `<section class="admin-card" id="opp-update-card"><h2>Update opportunity</h2>
                <p class="muted crm-small">Closing <strong>Won</strong> requires an owner, final deal value (&gt; 0), and acceptance confirmation. Closing <strong>Lost</strong> requires a loss reason.</p>
                <form method="POST" action="/admin/api/crm/opportunities/${e(o.opportunity_id)}" class="js-ajax-form crm-form" data-success-msg="Opportunity updated." data-confirm-stages="closed_won,closed_lost">
                  ${csrfInput(csrf)}<input type="hidden" name="version" value="${e(o.version)}">
                  ${field('opd-stage', 'Stage', `<select id="opd-stage" name="stage">${OPP_STAGES.map((s) => opt(s, OPP_STAGE_LABELS[s], o.stage)).join('')}</select>`)}
                  ${field('opd-acc', 'Acceptance confirmation (required for Closed Won)', `<input id="opd-acc" name="acceptance_note" maxlength="2000" value="${e(o.acceptance_note || '')}" placeholder="e.g. Signed PDF agreement received Dec 21">`)}
                  ${field('opd-lost', 'Lost reason (required for Closed Lost)', `<select id="opd-lost" name="lost_reason">${opt('', 'Select…', o.lost_reason || '')}${reasonOptions.map((r) => opt(r.key, r.label, o.lost_reason || '')).join('')}</select>`)}
                  ${field('opd-lostd', 'Lost reason comments (optional)', `<input id="opd-lostd" name="lost_reason_detail" maxlength="500" value="${e(o.lost_reason_detail || '')}">`)}
                  ${field('opd-name', 'Deal name', `<input id="opd-name" name="name" maxlength="200" required value="${e(o.name)}">`)}
                  ${field('opd-value', 'Deal value (USD)', `<input id="opd-value" name="estimated_value" type="number" min="0" step="0.01" value="${e(o.estimated_value ?? '')}">`)}
                  ${field('opd-close', 'Expected closing date', `<input id="opd-close" name="expected_close_date" type="date" value="${e(o.expected_close_date || '')}">`)}
                  ${p.assignAny ? field('opd-owner', 'Deal owner', `<select id="opd-owner" name="owner_user_id">${userOptions(users, o.owner_user_id)}</select>`) : ''}
                  ${field('opd-neg', 'Negotiation notes (price/scope/terms)', `<textarea id="opd-neg" name="negotiation_notes" rows="2" maxlength="4000">${e(o.negotiation_notes || '')}</textarea>`)}
                  ${field('opd-desc', 'Description', `<textarea id="opd-desc" name="description" rows="3" maxlength="4000">${e(o.description || '')}</textarea>`)}
                  ${field('opd-note', 'Note for the history (optional)', `<textarea id="opd-note" name="note" rows="2" maxlength="2000"></textarea>`)}
                  <button type="submit" class="btn btn--primary btn--compact">Save opportunity</button>
                </form>
              </section>`
        : `<section class="admin-card"><p class="muted crm-sub">Only the deal owner or a team lead can update this opportunity.</p></section>`
    }
      <section class="admin-card" id="opp-schedule-followup"><h2>Follow-ups</h2>${renderTaskListCompact(tasks, acc, csrf)}</section>
      ${p.edit ? renderTaskForm(csrf, ['opportunity_id', o.opportunity_id], users, currentUserId, acc) : ''}
      ${p.edit && A(acc).followups ? renderActivityForm(csrf, ['opportunity_id', o.opportunity_id]) : ''}
    </div>
  </div>`;
}

export function renderHandoversList({ items = [], statusFilter = '', acc }) {
  return `${renderCrmTabs('handovers', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Service handovers</h2><p class="muted crm-sub">Won sales deals handed over to Operations. Keeps sales and project execution separate.</p></div></div>
    <div class="admin-action-group" role="group" aria-label="Filter handovers" style="margin-bottom:0.85rem;">
      <a href="/admin/crm/handovers" class="btn btn--compact ${!statusFilter ? 'btn--primary' : 'btn--secondary'}">All</a>
      ${HANDOVER_STATUSES.map((s) => `<a href="/admin/crm/handovers?status=${e(s)}" class="btn btn--compact ${statusFilter === s ? 'btn--primary' : 'btn--secondary'}">${e(HANDOVER_STATUS_LABELS[s])}</a>`).join('')}
    </div>
    ${table(
    'Service handovers',
    ['Customer / Deal', 'Agreed services', 'Location', 'Final value', 'Ops contact', 'Status', 'Action'],
    items.map(
      (h) => `<tr>
          <td><strong>${e(h.org_name || '—')}</strong><br><small class="muted">${e(h.opp_name || '')}${h.inquiry_id ? ` · ${e(displayRef('L', h.inquiry_id))}` : ''}</small></td>
          <td>${e(h.agreed_services || '—')}</td>
          <td>${e(h.property_location || '—')}</td>
          <td>${e(money(h.final_amount))}</td>
          <td>${e(h.ops_name || h.ops_contact_name || 'Unassigned')}</td>
          <td><span class="badge ${h.status === 'completed' ? 'badge--live' : h.status === 'acknowledged' ? 'badge--info' : 'badge--warn'}">${e(HANDOVER_STATUS_LABELS[h.status] || h.status)}</span></td>
          <td><a href="/admin/crm/opportunities/${e(h.opportunity_id)}#service-handover" class="btn btn--secondary btn--compact">Open</a></td>
        </tr>`
    ),
    'No service handovers yet. Marking a sales deal as Won creates a handover record automatically.'
  )}
  </section>`;
}

export function renderServiceJobsList({ items = [], opsUsers = [], statusFilter = '', canManage = false, csrf = '', acc }) {
  return `${renderCrmTabs('service-jobs', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Service Delivery Jobs</h2><p class="muted crm-sub">Post-handover service execution and completion tracking. Separate from sales pipeline and Hiring jobs.</p></div></div>
    <div class="admin-action-group" role="group" aria-label="Filter service jobs" style="margin-bottom:0.85rem;">
      <a href="/admin/crm/service-jobs" class="btn btn--compact ${!statusFilter ? 'btn--primary' : 'btn--secondary'}">All</a>
      ${SERVICE_JOB_STATUSES.map((s) => `<a href="/admin/crm/service-jobs?status=${e(s)}" class="btn btn--compact ${statusFilter === s ? 'btn--primary' : 'btn--secondary'}">${e(SERVICE_JOB_STATUS_LABELS[s])}</a>`).join('')}
    </div>
    ${items.length
      ? `<div class="table-scroll"><table class="data-table crm-table"><thead><tr><th>Job / Customer</th><th>Scope &amp; location</th><th>Assigned</th><th>Scheduled</th><th>Status</th><th>Action</th></tr></thead><tbody>${items
        .map(
          (j) => `<tr>
                <td data-label="Job"><strong>${e(j.title)}</strong><br><small class="muted">${e(j.org_name || '—')}${j.opportunity_id ? ` · ${e(displayRef('O', j.opportunity_id))}` : ''}</small></td>
                <td data-label="Scope">${e(j.scope_summary || '—')}<br><small class="muted">${e(j.property_location || '')}</small></td>
                <td data-label="Assigned">${e(j.assignee_name || j.assigned_user_name || 'Unassigned')}</td>
                <td data-label="Scheduled">${e(j.scheduled_date || '—')}</td>
                <td data-label="Status">${serviceJobStatusBadge(j.status)}${j.completion_note ? `<br><small class="muted">${e(j.completion_note)}</small>` : ''}</td>
                <td data-label="Action">${j.opportunity_id ? `<a href="/admin/crm/opportunities/${e(j.opportunity_id)}#service-delivery" class="btn btn--secondary btn--compact">${canManage ? 'Manage' : 'View'}</a>` : '—'}</td>
              </tr>`
        )
        .join('')}</tbody></table></div>`
      : emptyState('No service delivery jobs yet. Open a won deal handover to start service delivery.')
    }
  </section>`;
}

// ------------------------------------------------------------------
// Companies
// ------------------------------------------------------------------
export function renderCompaniesList({ result, filters, users, acc }) {
  const f = filters;
  return `${renderCrmTabs('companies', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Companies</h2><p class="muted crm-sub">Customer organizations. One company can have many contacts and properties.</p></div>
      <div class="admin-action-group">${exportBtn(acc, true, '/admin/api/crm/export/companies.csv')}<a href="/admin/crm/companies/new" class="btn btn--primary btn--compact">Add company</a></div></div>
    <form method="GET" action="/admin/crm/companies" class="admin-filter-bar crm-filter-bar">
      <div class="field crm-filter-wide"><label for="co-q">Search</label><input id="co-q" name="q" type="search" value="${e(f.q || '')}" placeholder="Company name, email or phone"></div>
      <div class="field"><label for="co-owner">Account owner</label><select id="co-owner" name="owner">${opt('', 'Any owner', f.owner)}${opt('unassigned', 'Unassigned', f.owner)}${users.map((u) => opt(u.user_id, u.full_name, f.owner)).join('')}</select></div>
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button><a href="/admin/crm/companies" class="btn btn--secondary btn--compact">Clear</a></div>
    </form>
    ${table(
    'Companies',
    ['Company', 'Contacts', 'Properties', 'Inquiries', 'Open opportunities', 'Account owner'],
    result.items.map(
      (c) => `<tr><td><a href="/admin/crm/companies/${e(c.account_id)}"><strong>${e(c.organization_name)}</strong></a>${c.phone || c.email ? `<br><small class="muted">${e([c.phone, c.email].filter(Boolean).join(' · '))}</small>` : ''}</td>
          <td>${e(c.contact_count)}</td><td>${e(c.property_count)}</td><td>${e(c.inquiry_count)}</td><td>${e(c.open_opp_count)}</td><td>${e(c.owner_name || 'Unassigned')}</td></tr>`
    ),
    'No companies match.'
  )}
    ${renderPaginationNav('/admin/crm/companies', result, f)}
  </section>`;
}

function companyForm({ csrf, company = null, users, acc = null }) {
  const c = company || {};
  const a = A(acc);
  const ownerField =
    a.admin || a.assign
      ? field('co-owner-s', 'Account owner', `<select id="co-owner-s" name="owner_user_id">${userOptions(users, c.owner_user_id)}</select>`)
      : field('co-owner-s', 'Account owner', `<input id="co-owner-s" value="${e(c.owner_name || (company ? 'Unassigned' : 'You'))}" disabled>`);
  const action = company ? `/admin/api/crm/companies/${e(c.account_id)}` : '/admin/api/crm/companies';
  return `<form method="POST" action="${action}" class="js-ajax-form crm-form" data-success-msg="Company saved.">
    ${csrfInput(csrf)}
    ${field('co-name', 'Company name', `<input id="co-name" name="organization_name" maxlength="200" required value="${e(c.organization_name || '')}">`)}
    <div class="crm-form-grid">
      ${field('co-phone', 'Main phone', `<input id="co-phone" name="phone" type="tel" maxlength="40" value="${e(c.phone || '')}">`)}
      ${field('co-email', 'Main email', `<input id="co-email" name="email" type="email" maxlength="254" value="${e(c.email || '')}">`)}
      ${field('co-web', 'Website', `<input id="co-web" name="website" type="url" maxlength="200" placeholder="https://" value="${e(c.website || '')}">`)}
      ${ownerField}
    </div>
    ${field('co-addr', 'Address', `<input id="co-addr" name="address" maxlength="300" value="${e(c.address || '')}">`)}
    ${field('co-notes', 'Internal notes', `<textarea id="co-notes" name="notes" rows="3" maxlength="4000">${e(c.notes || '')}</textarea>`)}
    <button type="submit" class="btn btn--primary btn--compact">${company ? 'Save company' : 'Create company'}</button>
  </form>`;
}

export function renderCompanyNew({ csrf, users, acc }) {
  return `${renderCrmTabs('companies', { acc })}<section class="admin-card"><h2>Add company</h2>${companyForm({ csrf, users, acc })}</section>`;
}

export function renderCompanyDetail({ data, csrf, users, currentUserId, acc }) {
  const { company: c, contacts, properties, leads, opportunities, tasks, activities } = data;
  return `${renderCrmTabs('companies', { acc })}
  <p><a href="/admin/crm/companies">&larr; All companies</a></p>
  <div class="crm-detail">
    <div class="crm-detail__main">
      <section class="admin-card"><h2>${e(c.organization_name)}</h2>
        <p class="muted crm-sub">Account owner: ${e(c.owner_name || 'Unassigned')} &middot; Customer since ${e(formatDateInTz(c.created_at, ADMIN_DISPLAY_TZ, { includeTz: true }))}</p>
        ${c.notes ? `<div class="crm-note">${e(c.notes)}</div>` : ''}
      </section>
      <section class="admin-card"><div class="admin-card__header"><h2>Contacts (${contacts.length})</h2><a href="/admin/crm/contacts/new?account_id=${e(c.account_id)}" class="btn btn--secondary btn--compact">Add contact</a></div>
        ${table('Contacts', ['Name', 'Email', 'Phone', 'Preferred'], contacts.map((x) => `<tr><td><a href="/admin/crm/contacts/${e(x.contact_id)}">${e(x.name)}</a>${x.job_title ? `<br><small class="muted">${e(x.job_title)}</small>` : ''}</td><td>${e(x.email || '—')}</td><td>${e(x.phone || '—')}</td><td>${e(x.preferred_method)}</td></tr>`), 'No contacts yet.')}
      </section>
      <section class="admin-card"><div class="admin-card__header"><h2>Properties (${properties.length})</h2><a href="/admin/crm/properties/new?account_id=${e(c.account_id)}" class="btn btn--secondary btn--compact">Add property</a></div>
        ${table('Properties', ['Property', 'Type', 'City/ZIP'], properties.map((p) => `<tr><td><a href="/admin/crm/properties/${e(p.property_id)}">${e(p.site_label)}</a></td><td>${e(propTypeLabel(p.property_type))}</td><td>${e(p.city_or_zip)}</td></tr>`), 'No properties yet.')}
      </section>
      ${A(acc).areas.length ? `<section class="admin-card"><h2>Inquiries (${leads.length})</h2>${table('Inquiries', LEAD_HEADERS, leadRows(leads, acc), 'No inquiries you can view.')}</section>` : ''}
      ${A(acc).sales ? `<section class="admin-card"><h2>Opportunities &amp; deal history (${opportunities.length})</h2>${table('Opportunities', OPP_HEADERS, oppRows(opportunities, acc), 'No opportunities you can view.')}</section>` : ''}
      ${renderTimeline(activities)}
    </div>
    <div class="crm-detail__side">
      <section class="admin-card"><h2>Company details</h2>${companyForm({ csrf, company: c, users, acc })}</section>
      <section class="admin-card"><h2>Open follow-ups</h2>${renderTaskListCompact(tasks, acc)}</section>
      ${renderTaskForm(csrf, ['account_id', c.account_id], users, currentUserId, acc)}
      ${A(acc).followups ? renderActivityForm(csrf, ['account_id', c.account_id]) : ''}
    </div>
  </div>`;
}

// ------------------------------------------------------------------
// Contacts
// ------------------------------------------------------------------
export function renderContactsList({ result, filters, acc }) {
  const f = filters;
  return `${renderCrmTabs('contacts', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Contacts</h2><p class="muted crm-sub">Duplicate check: the same email address is one person; the same phone number within one company is one person. Contacts are never merged just because they share an email domain.</p></div>
      <div class="admin-action-group">${exportBtn(acc, true, '/admin/api/crm/export/contacts.csv')}<a href="/admin/crm/contacts/new" class="btn btn--primary btn--compact">Add contact</a></div></div>
    <form method="GET" action="/admin/crm/contacts" class="admin-filter-bar crm-filter-bar">
      <div class="field crm-filter-wide"><label for="ct-q">Search</label><input id="ct-q" name="q" type="search" value="${e(f.q || '')}" placeholder="Name, email, phone or company"></div>
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Search</button><a href="/admin/crm/contacts" class="btn btn--secondary btn--compact">Clear</a></div>
    </form>
    ${table(
    'Contacts',
    ['Name', 'Company', 'Email', 'Phone', 'Preferred', 'Inquiries', 'Opportunities'],
    result.items.map(
      (c) => `<tr><td><a href="/admin/crm/contacts/${e(c.contact_id)}"><strong>${e(c.name)}</strong></a>${c.job_title ? `<br><small class="muted">${e(c.job_title)}</small>` : ''}</td>
          <td>${c.account_id ? `<a href="/admin/crm/companies/${e(c.account_id)}">${e(c.org_name || '—')}</a>` : '—'}</td><td>${e(c.email || '—')}</td><td>${e(c.phone || '—')}</td><td>${e(c.preferred_method)}</td><td>${e(c.inquiry_count)}</td><td>${e(c.opp_count)}</td></tr>`
    ),
    'No contacts match.'
  )}
    ${renderPaginationNav('/admin/crm/contacts', result, f)}
  </section>`;
}

function contactForm({ csrf, contact = null, companies, presetAccountId = '' }) {
  const c = contact || {};
  const action = contact ? `/admin/api/crm/contacts/${e(c.contact_id)}` : '/admin/api/crm/contacts';
  return `<form method="POST" action="${action}" class="js-ajax-form crm-form" data-success-msg="Contact saved.">
    ${csrfInput(csrf)}
    <div class="crm-form-grid">
      ${field('ct-name', 'Name', `<input id="ct-name" name="name" maxlength="100" required value="${e(c.name || '')}">`)}
      ${field('ct-title', 'Job title', `<input id="ct-title" name="job_title" maxlength="120" value="${e(c.job_title || '')}">`)}
      ${field('ct-email', 'Email', `<input id="ct-email" name="email" type="email" maxlength="254" value="${e(c.email || '')}">`)}
      ${field('ct-phone', 'Phone', `<input id="ct-phone" name="phone" type="tel" maxlength="40" value="${e(c.phone || '')}">`)}
      ${field('ct-pref', 'Preferred contact method', `<select id="ct-pref" name="preferred_method">${opt('email', 'Email', c.preferred_method || 'email')}${opt('telephone', 'Telephone', c.preferred_method)}</select>`)}
      ${field('ct-company', 'Company', `<select id="ct-company" name="account_id">${opt('', 'No company', c.account_id ?? presetAccountId)}${companies.map((co) => opt(co.account_id, co.organization_name, c.account_id ?? presetAccountId)).join('')}</select>`)}
    </div>
    ${field('ct-notes', 'Notes', `<textarea id="ct-notes" name="notes" rows="3" maxlength="4000">${e(c.notes || '')}</textarea>`)}
    <button type="submit" class="btn btn--primary btn--compact">${contact ? 'Save contact' : 'Create contact'}</button>
  </form>`;
}

export function renderContactNew({ csrf, companies, presetAccountId, acc }) {
  return `${renderCrmTabs('contacts', { acc })}<section class="admin-card"><h2>Add contact</h2>${contactForm({ csrf, companies, presetAccountId })}</section>`;
}

export function renderContactDetail({ data, csrf, users, companies, currentUserId, acc }) {
  const { contact: c, properties, leads, opportunities, tasks, activities } = data;
  return `${renderCrmTabs('contacts', { acc })}
  <p><a href="/admin/crm/contacts">&larr; All contacts</a></p>
  <div class="crm-detail">
    <div class="crm-detail__main">
      <section class="admin-card"><h2>${e(c.name)}</h2>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Company</dt><dd>${c.account_id ? `<a href="/admin/crm/companies/${e(c.account_id)}">${e(c.org_name || '—')}</a>` : '—'}</dd></div>
          <div><dt>Email</dt><dd>${c.email ? `<a href="mailto:${e(c.email)}">${e(c.email)}</a>` : '—'}</dd></div>
          <div><dt>Phone</dt><dd>${c.phone ? `<a href="tel:${e(c.phone)}">${e(c.phone)}</a>` : '—'}</dd></div>
          <div><dt>Preferred contact</dt><dd>${e(c.preferred_method)}</dd></div>
          <div><dt>Marketing consent</dt><dd>${Number(c.consent_marketing) ? `Yes (${e(c.consent_version || '')})` : 'No'}</dd></div>
        </dl>
      </section>
      <section class="admin-card"><h2>Properties</h2>${table('Properties', ['Property', 'Type', 'City/ZIP'], properties.map((p) => `<tr><td><a href="/admin/crm/properties/${e(p.property_id)}">${e(p.site_label)}</a></td><td>${e(propTypeLabel(p.property_type))}</td><td>${e(p.city_or_zip)}</td></tr>`), 'No associated properties.')}</section>
      ${A(acc).areas.length ? `<section class="admin-card"><h2>Inquiry history (${leads.length})</h2>${table('Inquiries', LEAD_HEADERS, leadRows(leads, acc), 'No inquiries you can view.')}</section>` : ''}
      ${A(acc).sales ? `<section class="admin-card"><h2>Opportunities (${opportunities.length})</h2>${table('Opportunities', OPP_HEADERS, oppRows(opportunities, acc), 'No opportunities you can view.')}</section>` : ''}
      ${renderTimeline(activities)}
    </div>
    <div class="crm-detail__side">
      <section class="admin-card"><h2>Contact details</h2>${contactForm({ csrf, contact: c, companies })}</section>
      <section class="admin-card"><h2>Open follow-ups</h2>${renderTaskListCompact(tasks, acc)}</section>
      ${renderTaskForm(csrf, ['contact_id', c.contact_id], users, currentUserId, acc)}
      ${A(acc).followups ? renderActivityForm(csrf, ['contact_id', c.contact_id]) : ''}
    </div>
  </div>`;
}

// ------------------------------------------------------------------
// Properties
// ------------------------------------------------------------------
export function renderPropertiesList({ result, filters, acc }) {
  const f = filters;
  return `${renderCrmTabs('properties', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Customer properties</h2><p class="muted crm-sub">Sites owned or managed by customers (separate from the public Properties We Serve pages). A new location never overwrites an existing property.</p></div>
      <div class="admin-action-group">${exportBtn(acc, true, '/admin/api/crm/export/properties.csv')}<a href="/admin/crm/properties/new" class="btn btn--primary btn--compact">Add property</a></div></div>
    <form method="GET" action="/admin/crm/properties" class="admin-filter-bar crm-filter-bar">
      <div class="field crm-filter-wide"><label for="pr-q">Search</label><input id="pr-q" name="q" type="search" value="${e(f.q || '')}" placeholder="Property, address, city/ZIP or company"></div>
      <div class="field"><label for="pr-type">Type</label><select id="pr-type" name="property_type">${opt('', 'All types', f.property_type)}${CRM_PROPERTY_TYPES.map((t) => opt(t.value, t.label, f.property_type)).join('')}</select></div>
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button><a href="/admin/crm/properties" class="btn btn--secondary btn--compact">Clear</a></div>
    </form>
    ${table(
    'Properties',
    ['Property', 'Company', 'Type', 'City/ZIP', 'Primary contact', 'Inquiries'],
    result.items.map(
      (p) => `<tr><td><a href="/admin/crm/properties/${e(p.property_id)}"><strong>${e(p.site_label)}</strong></a>${p.address ? `<br><small class="muted">${e(p.address)}</small>` : ''}</td>
          <td>${p.account_id ? `<a href="/admin/crm/companies/${e(p.account_id)}">${e(p.org_name || '—')}</a>` : '—'}</td><td>${e(propTypeLabel(p.property_type))}</td><td>${e(p.city_or_zip)}</td><td>${e(p.primary_contact_name || '—')}</td><td>${e(p.inquiry_count)}</td></tr>`
    ),
    'No properties match.'
  )}
    ${renderPaginationNav('/admin/crm/properties', result, f)}
  </section>`;
}

function propertyForm({ csrf, property = null, companies, contacts = [], presetAccountId = '' }) {
  const p = property || {};
  const action = property ? `/admin/api/crm/properties/${e(p.property_id)}` : '/admin/api/crm/properties';
  const acct = p.account_id || presetAccountId;
  return `<form method="POST" action="${action}" class="js-ajax-form crm-form" data-success-msg="Property saved.">
    ${csrfInput(csrf)}
    ${field('pr-company', 'Company', `<select id="pr-company" name="account_id" required>${opt('', 'Select company…', acct)}${companies.map((co) => opt(co.account_id, co.organization_name, acct)).join('')}</select>`)}
    <div class="crm-form-grid">
      ${field('pr-name', 'Property name', `<input id="pr-name" name="site_label" maxlength="160" required value="${e(p.site_label || '')}">`)}
      ${field('pr-city', 'City or ZIP', `<input id="pr-city" name="city_or_zip" maxlength="120" required value="${e(p.city_or_zip || '')}">`)}
      ${field('pr-ptype', 'Property type', `<select id="pr-ptype" name="property_type">${CRM_PROPERTY_TYPES.map((t) => opt(t.value, t.label, p.property_type || 'commercial')).join('')}</select>`)}
      ${property
      ? field('pr-contact', 'Primary contact', `<select id="pr-contact" name="primary_contact_id">${opt('', 'None', p.primary_contact_id || '')}${contacts.map((c) => opt(c.contact_id, c.name, p.primary_contact_id)).join('')}</select>`, 'Contacts of the selected company.')
      : ''
    }
    </div>
    ${field('pr-addr', 'Street address', `<input id="pr-addr" name="address" maxlength="300" value="${e(p.address || '')}">`)}
    ${field('pr-notes', 'Property notes', `<textarea id="pr-notes" name="notes" rows="3" maxlength="4000">${e(p.notes || '')}</textarea>`)}
    <button type="submit" class="btn btn--primary btn--compact">${property ? 'Save property' : 'Add property'}</button>
  </form>`;
}

export function renderPropertyNew({ csrf, companies, presetAccountId, acc }) {
  return `${renderCrmTabs('properties', { acc })}<section class="admin-card"><h2>Add property</h2>${companies.length ? propertyForm({ csrf, companies, presetAccountId }) : `<p>Add a company first. <a href="/admin/crm/companies/new">Add company</a></p>`
    }</section>`;
}

export function renderPropertyDetail({ data, csrf, users, companies, companyContacts, currentUserId, acc }) {
  const { property: p, contacts, leads, opportunities, tasks, activities, services } = data;
  return `${renderCrmTabs('properties', { acc })}
  <p><a href="/admin/crm/properties">&larr; All properties</a></p>
  <div class="crm-detail">
    <div class="crm-detail__main">
      <section class="admin-card"><h2>${e(p.site_label)}</h2>
        <dl class="lead-detail-dl crm-dl">
          <div><dt>Company</dt><dd>${p.account_id ? `<a href="/admin/crm/companies/${e(p.account_id)}">${e(p.org_name || '—')}</a>` : '—'}</dd></div>
          <div><dt>Type</dt><dd>${e(propTypeLabel(p.property_type))}</dd></div>
          <div><dt>City/ZIP</dt><dd>${e(p.city_or_zip)}</dd></div>
          <div><dt>Address</dt><dd>${e(p.address || '—')}</dd></div>
          <div class="lead-detail-dl__full"><dt>Requested services</dt><dd>${services.length ? services.map((s) => `<span class="badge">${e(serviceLabel(s))}</span>`).join(' ') : '—'}</dd></div>
        </dl>
        ${p.notes ? `<div class="crm-note">${e(p.notes)}</div>` : ''}
      </section>
      <section class="admin-card"><h2>Associated contacts</h2>${table('Contacts', ['Name', 'Email', 'Phone'], contacts.map((c) => `<tr><td><a href="/admin/crm/contacts/${e(c.contact_id)}">${e(c.name)}</a>${c.contact_id === p.primary_contact_id ? ' <span class="badge badge--info">Primary</span>' : ''}</td><td>${e(c.email || '—')}</td><td>${e(c.phone || '—')}</td></tr>`), 'No contacts linked yet.')}</section>
      ${A(acc).areas.length ? `<section class="admin-card"><h2>Inquiry &amp; service request history (${leads.length})</h2>${table('Inquiries', LEAD_HEADERS, leadRows(leads, acc), 'No inquiries you can view for this property.')}</section>` : ''}
      ${A(acc).sales ? `<section class="admin-card"><h2>Opportunities (${opportunities.length})</h2>${table('Opportunities', OPP_HEADERS, oppRows(opportunities, acc), 'No opportunities you can view.')}</section>` : ''}
      ${renderTimeline(activities)}
    </div>
    <div class="crm-detail__side">
      <section class="admin-card"><h2>Property details</h2>${propertyForm({ csrf, property: p, companies, contacts: companyContacts })}</section>
      <section class="admin-card"><h2>Open follow-ups</h2>${renderTaskListCompact(tasks, acc)}</section>
      ${renderTaskForm(csrf, ['property_id', p.property_id], users, currentUserId, acc)}
      ${A(acc).followups ? renderActivityForm(csrf, ['property_id', p.property_id]) : ''}
    </div>
  </div>`;
}

// ------------------------------------------------------------------
// Follow-ups, notifications, reports, queues
// ------------------------------------------------------------------
export function renderFollowUps({ result, taskCounts = null, filters, users, csrf = '', acc }) {
  const a = A(acc);
  const f = filters;
  const statusOpts = { open: 'All open', due_today: 'Due today', overdue: 'Overdue', upcoming: 'Upcoming', completed: 'Completed', cancelled: 'Cancelled', all: 'All' };
  const tabHref = (st) => `/admin/crm/follow-ups?status=${st}${f.assignee ? `&assignee=${encodeURIComponent(f.assignee)}` : ''}`;
  return `${renderCrmTabs('follow-ups', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Follow-ups</h2><p class="muted crm-sub">Times shown in ${e(DISPLAY_TZ_ABBR)} (${e(ADMIN_DISPLAY_TZ)}) and Phoenix business time (MST). Date-time inputs use America/Phoenix wall-clock time.</p></div>
      ${exportBtn(acc, true, '/admin/api/crm/export/follow-ups.csv')}</div>
    ${taskCounts ? `<div class="admin-action-group" role="group" aria-label="Follow-up buckets" style="margin-bottom:0.85rem;">
      <a href="${e(tabHref('due_today'))}" class="btn btn--compact ${f.status === 'due_today' ? 'btn--primary' : 'btn--secondary'}">Due Today (${e(taskCounts.dueToday)})</a>
      <a href="${e(tabHref('overdue'))}" class="btn btn--compact ${f.status === 'overdue' ? 'btn--primary' : 'btn--secondary'}">Overdue (${e(taskCounts.overdue)})</a>
      <a href="${e(tabHref('upcoming'))}" class="btn btn--compact ${f.status === 'upcoming' ? 'btn--primary' : 'btn--secondary'}">Upcoming (${e(taskCounts.upcoming)})</a>
      <a href="${e(tabHref('completed'))}" class="btn btn--compact ${f.status === 'completed' ? 'btn--primary' : 'btn--secondary'}">Completed (${e(taskCounts.completed)})</a>
      <a href="${e(tabHref('open'))}" class="btn btn--compact ${f.status === 'open' ? 'btn--primary' : 'btn--secondary'}">All Open (${e(taskCounts.open)})</a>
    </div>` : ''}
    <form method="GET" action="/admin/crm/follow-ups" class="admin-filter-bar crm-filter-bar">
      <div class="field"><label for="fu-status">Show</label><select id="fu-status" name="status">${options(statusOpts, f.status)}</select></div>
      ${a.admin || a.team ? `<div class="field"><label for="fu-assignee">Assigned to</label><select id="fu-assignee" name="assignee">${opt('me', 'Me', f.assignee)}${opt('all', a.admin ? 'Everyone' : 'My team', f.assignee)}${users.map((u) => opt(u.user_id, u.full_name, f.assignee)).join('')}</select></div>` : ''}
      <div class="admin-action-group"><button type="submit" class="btn btn--primary btn--compact">Filter</button></div>
    </form>
    ${renderTaskTable(result.items, 'Follow-ups', acc, csrf)}
    ${renderPaginationNav('/admin/crm/follow-ups', result, f)}
  </section>`;
}

export function renderNotifications({ result, filter, unread, acc }) {
  return `${renderCrmTabs('notifications', { acc })}
  <section class="admin-card">
    <div class="admin-card__header"><div><h2>Notifications</h2><p class="muted crm-sub">New inquiries for your area, leads assigned to you, follow-up reminders and deal changes.</p></div>
      ${unread > 0 ? `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/crm/notifications/read-all">Mark all as read</button>` : ''}</div>
    <div class="admin-action-group" role="group" aria-label="Filter notifications">
      <a href="/admin/crm/notifications" class="btn btn--compact ${filter === 'all' ? 'btn--primary' : 'btn--secondary'}">All</a>
      <a href="/admin/crm/notifications?filter=unread" class="btn btn--compact ${filter === 'unread' ? 'btn--primary' : 'btn--secondary'}">Unread (${unread})</a>
    </div>
    ${result.items.length
      ? `<ul class="crm-notif-list">${result.items
        .map(
          (n) => `<li class="crm-notif${n.read_at ? '' : ' crm-notif--unread'}">
                <div><strong>${n.link ? `<a href="${e(n.link)}">${e(n.title)}</a>` : e(n.title)}</strong>${n.read_at ? '' : ' <span class="badge badge--warn">New</span>'}
                  ${n.body ? `<div class="crm-small">${e(n.body)}</div>` : ''}<div class="crm-small muted">${dtInline(n.created_at)}</div></div>
                ${n.read_at ? '' : `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/crm/notifications/${e(n.notification_id)}/read">Mark read</button>`}
              </li>`
        )
        .join('')}</ul>`
      : emptyState(filter === 'unread' ? 'No unread notifications.' : 'No notifications yet.')
    }
    ${renderPaginationNav('/admin/crm/notifications', result, { filter: filter === 'unread' ? 'unread' : '' })}
  </section>`;
}

export function renderReports({ reports, users, owner, acc }) {
  const a = A(acc);
  const salesScope = a.admin || a.sales;
  const r = reports;
  const ownerSelect = `<div class="field"><label for="rp-owner">Owner</label><select id="rp-owner" name="owner">${opt('', 'All owners', owner)}${opt('unassigned', 'Unassigned', owner)}${users.map((u) => opt(u.user_id, u.full_name, owner)).join('')}</select></div>`;
  const qs = new URLSearchParams({ preset: r.range.preset === 'custom' ? '' : r.range.preset, from: r.range.preset === 'custom' ? r.range.from : '', to: r.range.preset === 'custom' ? r.range.to : '', owner }).toString();
  const exp = (kind) => `/admin/api/crm/export/${kind}.csv?${qs}`;
  const rate = (v) => (v === null ? '—' : `${v}%`);
  const statuses = Array.from(new Set(r.leadsByOwnerStatus.flatMap((x) => Object.keys(x.statuses))));
  return `${renderCrmTabs('reports', { acc })}
  ${dateRangeForm('/admin/crm/reports', r.range, ownerSelect)}
  ${a.export
      ? `<section class="admin-card"><div class="admin-card__header"><h2>Exports</h2></div>
    <p class="muted crm-sub">CSV exports contain customer personal information and are recorded in the audit history.</p>
    <div class="admin-action-group">
      ${exportBtn(acc, true, exp('report-summary'), 'Report summary CSV')}
      ${exportBtn(acc, a.areas.length > 0, exp('leads'), 'Leads CSV')}
      ${exportBtn(acc, a.sales, exp('opportunities'), 'Opportunities CSV')}
      ${exportBtn(acc, a.followups, exp('follow-ups'), 'Follow-ups CSV')}
    </div>
  </section>`
      : ''
    }
  <div class="crm-report-grid">
    <section class="admin-card"><h2>Leads by month and source</h2>${table('Leads by month and source', ['Month', 'Source', 'Leads'], r.leadsByDateSource.map((x) => `<tr><td>${e(x.month)}</td><td>${e(x.sourceLabel)}</td><td>${e(x.count)}</td></tr>`), 'No leads in this period.')}</section>
    <section class="admin-card"><h2>Leads by requested service</h2>${table('Leads by service', ['Service', 'Leads', 'Qualified', 'Won'], r.leadsByService.map((x) => `<tr><td>${e(x.label)}</td><td>${e(x.count)}</td><td>${e(x.qualified)}</td><td>${e(x.won)}</td></tr>`), 'No leads in this period.')}</section>
    <section class="admin-card crm-report-wide"><h2>Leads by owner and status</h2>${table('Leads by owner and status', ['Owner', 'Total', ...statuses.map((s) => LEAD_STATUS_LABELS[s] || s)], r.leadsByOwnerStatus.map((x) => `<tr><td>${e(x.owner)}</td><td>${e(x.total)}</td>${statuses.map((s) => `<td>${e(x.statuses[s] || 0)}</td>`).join('')}</tr>`), 'No leads in this period.')}</section>
    ${salesScope ? `<section class="admin-card"><h2>Opportunity pipeline</h2>${table('Pipeline', ['Stage', 'Deals', 'Estimated value'], r.pipeline.map((x) => `<tr><td>${e(x.label)}</td><td>${e(x.count)}</td><td>${e(money(x.value))}</td></tr>`), 'No opportunities.')}<p class="muted crm-small">Open pipeline (estimated): ${e(money(r.pipelineOpenValue))}. Closed stages are limited to the selected period.</p></section>
    <section class="admin-card"><h2>Won and lost deals</h2>
      <dl class="lead-detail-dl crm-dl">
        <div><dt>Won</dt><dd>${e(r.wonLost.won)} (${e(money(r.wonLost.wonValue))} estimated)</dd></div>
        <div><dt>Lost</dt><dd>${e(r.wonLost.lost)} (${e(money(r.wonLost.lostValue))} estimated)</dd></div>
        <div><dt>Win rate</dt><dd>${e(rate(r.wonLost.winRate))}</dd></div>
      </dl>
      <p class="muted crm-small">Won deal value is the estimated contract value, not collected revenue.</p>
      ${table('Lost reasons', ['Lost reason', 'Deals'], r.wonLost.lostReasons.map((x) => `<tr><td>${e(x.label)}</td><td>${e(x.count)}</td></tr>`), 'No lost deals in this period.')}
    </section>
    <section class="admin-card"><h2>Conversion rates</h2>${table('Conversion', ['Step', 'Leads', 'Rate'], r.conversion.map((x) => `<tr><td>${e(x.step)}</td><td>${e(x.count)}</td><td>${e(rate(x.rate))}</td></tr>`), 'No data.')}<p class="muted crm-small">Based on new-business leads received in the selected period. Each rate is relative to the previous step; the last row is overall.</p></section>` : ''}
    <section class="admin-card"><h2>Follow-up performance</h2>${table('Follow-up performance', ['Assignee', 'Open', 'Overdue', 'Completed in period', 'On time'], r.followUpPerformance.map((x) => `<tr><td>${e(x.assignee)}</td><td>${e(x.open)}</td><td>${e(x.overdue)}</td><td>${e(x.completed)}</td><td>${e(rate(x.onTimeRate))}</td></tr>`), 'No follow-ups.')}</section>
    ${Array.isArray(r.employeePerformance) ? `<section class="admin-card crm-report-wide"><h2>Employee-wise performance</h2>${table('Employee performance', ['Employee', 'Total leads', 'Open leads', 'Proposals sent', 'Won', 'Lost', 'Won value (est.)', 'Overdue follow-ups'], r.employeePerformance.map((x) => `<tr><td><strong>${e(x.owner)}</strong></td><td>${e(x.totalLeads)}</td><td>${e(x.openLeads)}</td><td>${e(x.proposalsSent)}</td><td>${e(x.wonDeals)}</td><td>${e(x.lostDeals)}</td><td>${e(money(x.wonValue))}</td><td>${e(x.overdueFollowUps)}</td></tr>`), 'No employee data yet.')}</section>` : ''}
    ${Array.isArray(r.sourcePerformance) ? `<section class="admin-card crm-report-wide"><h2>Lead source performance</h2>${table('Lead source performance', ['Source', 'Leads', 'Qualified', 'Proposals sent', 'Won', 'Lost', 'Conversion rate'], r.sourcePerformance.map((x) => `<tr><td><strong>${e(x.label)}</strong></td><td>${e(x.leads)}</td><td>${e(x.qualified)}</td><td>${e(x.proposalsSent)}</td><td>${e(x.won)}</td><td>${e(x.lost)}</td><td>${e(rate(x.conversionRate))}</td></tr>`), 'No leads in this period.')}</section>` : ''}
  </div>`;
}

export function renderDeliveryHistory({ crmQueue, notifications, externalCrmEnabled, mailConfigured }) {
  return `<div class="status-banner ${externalCrmEnabled ? 'status-banner--warning' : 'status-banner--success'}" role="status">
    <strong>CRM system of record: ${externalCrmEnabled ? 'Freshsales (external delivery enabled)' : 'Internal Admin CRM'}.</strong>
    ${externalCrmEnabled ? '' : ' External Freshsales delivery is disabled. Historical queue records below are preserved for reference and are not replayed.'}
    Email notifications (Microsoft 365): ${mailConfigured ? 'configured' : 'not configured; emails stay in the review list and are not sent'}.
  </div>
  <div class="crm-delivery-grid">
    <section class="admin-card"><h2>Freshsales delivery history</h2>
      ${table(
    'Freshsales delivery queue',
    ['Lead', 'Status', 'Attempts', 'External ID / error', 'Action'],
    crmQueue.map(
      (q) => `<tr><td><a href="/admin/crm/leads/${e(q.inquiry_id)}">${e(displayRef('L', q.inquiry_id))}</a></td>
            <td><span class="badge ${q.status === 'delivered' ? 'badge--live' : q.status === 'failed_review' ? 'badge--err' : 'badge--warn'}">${e(q.status)}</span></td>
            <td>${e(q.attempts)}</td><td>${e(q.external_record_id || q.last_error || 'Pending')}</td>
            <td>${externalCrmEnabled && (q.status === 'failed_review' || q.status === 'pending') ? `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/crm/replay/${e(q.delivery_id)}" data-confirm="Send this record to Freshsales again?">Replay</button>` : '—'}</td></tr>`
    ),
    'No external CRM delivery records.'
  )}
    </section>
    <section class="admin-card"><h2>Email notification queue</h2>
      ${table(
    'Email notification queue',
    ['Recipient', 'Status', 'Attempts', 'Provider ID / error', 'Action'],
    notifications.map(
      (n) => `<tr><td><strong>${e(n.recipient_target)}</strong><br><small class="muted">${e(n.domain)} &middot; ${e(n.subject)}</small></td>
            <td><span class="badge ${n.status === 'sent' ? 'badge--live' : n.status === 'failed_review' ? 'badge--err' : 'badge--warn'}">${e(n.status)}</span></td>
            <td>${e(n.attempts)}</td><td>${e(n.provider_message_id || n.last_error || 'Pending')}</td>
            <td>${mailConfigured && n.status !== 'sent' ? `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/notifications/replay/${e(n.notification_id)}" data-confirm="Send this email notification again?">Replay</button>` : '—'}</td></tr>`
    ),
    'No email notifications recorded.'
  )}
    </section>
  </div>`;
}


// ------------------------------------------------------------------
// CRM settings (crm_settings permission): lost reasons and the unassigned-lead reminder.
// ------------------------------------------------------------------
export function renderCrmSettings({ settings, csrf, acc }) {
  const reasons = settings.lostReasons;
  return `${renderCrmTabs('settings', { acc })}
  <section class="admin-card">
    <h2>CRM settings</h2>
    <p class="muted crm-sub">Changes apply immediately and are recorded in the audit history. Lost reasons are never deleted: turning one off hides it from new deals while past deals keep their reason.</p>
    <form method="POST" action="/admin/api/crm/settings" class="js-ajax-form crm-form" data-success-msg="CRM settings saved.">
      ${csrfInput(csrf)}
      <fieldset class="admin-fieldset"><legend>Unassigned lead reminder</legend>
        ${field('cs-hours', 'Remind after (hours)', `<input id="cs-hours" name="unassigned_reminder_hours" type="number" min="1" max="72" step="1" required value="${e(settings.unassignedReminderHours)}">`, 'If a new lead has no owner after this many hours, people who can assign leads in that area are reminded. Default: 4.')}
      </fieldset>
      <fieldset class="admin-fieldset"><legend>Lost reasons</legend>
        <div class="table-scroll"><table class="data-table crm-table"><caption class="visually-hidden">Lost reasons</caption>
          <thead><tr><th scope="col">Reason</th><th scope="col">In use for new deals</th></tr></thead>
          <tbody>${reasons
      .map(
        (r) => `<tr><td data-label="Reason"><label class="visually-hidden" for="lr-${e(r.key)}">Lost reason name</label><input id="lr-${e(r.key)}" name="reason_label_${e(r.key)}" maxlength="80" required value="${e(r.label)}"></td>
                <td data-label="In use"><input type="hidden" name="reason_active_${e(r.key)}" value="0"><label class="crm-check"><input type="checkbox" name="reason_active_${e(r.key)}" value="1"${r.active ? ' checked' : ''}> Active</label></td></tr>`
      )
      .join('')}</tbody></table></div>
        ${field('cs-new', 'Add a lost reason', '<input id="cs-new" name="new_reason" maxlength="80" placeholder="Optional">')}
      </fieldset>
      <button type="submit" class="btn btn--primary">Save settings</button>
    </form>
  </section>`;
}
