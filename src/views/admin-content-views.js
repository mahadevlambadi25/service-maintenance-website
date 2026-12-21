// Content Editor, Approver & Publisher dashboards, queues, notifications and single-screen review UI.
// Reuses existing Service Maintenance admin CSS tokens and components (matching admin-hiring-views.js).
import { escapeHtml } from '../lib/sanitize.js';
import { formatDualTimeHeader } from '../lib/time.js';
import { hasPermission, PERMISSIONS } from '../services/auth.js';
import {
  CONTENT_TYPE_LABELS,
  contentActionLabel,
  contentEditHref,
  contentPreviewHref,
  contentPublicHref,
  isSelfAuthored,
  workflowBadgeClass,
  workflowLabel,
} from '../services/content-workflow.js';
import { renderDualTimestamp, renderPaginationNav } from './admin-views.js';

const e = escapeHtml;
const when = (iso) => renderDualTimestamp(iso);
const DUAL_TZ_LABEL = formatDualTimeHeader();
const stageBadge = (stage, label = null) =>
  `<span class="badge ${workflowBadgeClass(stage)}">${e(label || workflowLabel(stage))}</span>`;

function kpiStrip(cards) {
  const defaultIcons = {
    draft: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    warn: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    globe: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
    archive: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
  };
  const iconFor = (label) => {
    const l = String(label || '').toLowerCase();
    if (l.includes('change')) return defaultIcons.warn;
    if (l.includes('pending') || l.includes('review')) return defaultIcons.clock;
    if (l.includes('ready') || l.includes('approved')) return defaultIcons.check;
    if (l.includes('publish')) return defaultIcons.globe;
    if (l.includes('archiv')) return defaultIcons.archive;
    return defaultIcons.draft;
  };
  return `<div class="kpi-grid cw-kpi-grid">${cards
    .map(
      (c) => `<a href="${e(c.href || '#')}" class="kpi-card kpi-card--saas cw-kpi-link${c.accent ? ' kpi-card--accent' : ''}">
        <div class="kpi-card__head">
          <span class="kpi-card__label">${e(c.label)}</span>
          <span class="kpi-card__icon">${iconFor(c.label)}</span>
        </div>
        <span class="kpi-card__num">${e(c.value)}</span>
        <div class="kpi-card__foot">
          <span class="kpi-card__hint">${c.hint ? e(c.hint) : ''}</span>
          <span class="kpi-card__link">View &rarr;</span>
        </div>
      </a>`
    )
    .join('')}</div>`;
}

function editorNextAction(item) {
  if (item.stage === 'changes_requested') {
    return { label: 'View Feedback & Edit', href: item.editHref, primary: true };
  }
  if (item.stage === 'draft') {
    return { label: 'Continue Editing', href: item.editHref, primary: false };
  }
  if (item.stage === 'in_review') {
    return { label: 'Check Status', href: item.reviewHref || item.editHref, primary: false };
  }
  if (item.stage === 'approved') {
    return { label: 'Preview', href: item.previewHref || item.editHref, primary: false, external: Boolean(item.previewHref) };
  }
  if (item.stage === 'published' && item.publicHref) {
    return { label: 'View Live', href: item.publicHref, primary: false, external: true };
  }
  return { label: 'Open', href: item.editHref, primary: false };
}

function renderNotificationsList(notifications = [], unread = 0, csrfToken = '', emptyText = 'No content workflow notifications yet.') {
  return `<section class="admin-card">
    <div class="admin-card__header">
      <div>
        <h2>Content Workflow Notifications</h2>
        <p class="muted" style="margin:0;font-size:0.85rem;">Submissions, change requests, approvals, and published updates for your account.</p>
      </div>
      ${
        unread > 0
          ? `<button type="button" class="btn btn--secondary btn--compact js-action-btn" data-url="/admin/api/content/notifications/read-all">Mark All Read (${e(unread)})</button>`
          : ''
      }
    </div>
    ${
      notifications.length === 0
        ? `<div class="admin-empty-state">${e(emptyText)}</div>`
        : `<ul class="crm-notif-list" aria-label="Content notifications">
            ${notifications
              .map(
                (n) => `<li class="crm-notif${n.read_at ? '' : ' crm-notif--unread'}">
                  <div style="min-width:0;flex:1;">
                    <strong style="display:block;font-size:0.9rem;">${e(n.title)}</strong>
                    ${n.body ? `<div class="muted" style="font-size:0.84rem;margin-top:0.2rem;">${e(n.body)}</div>` : ''}
                    <div class="muted" style="font-size:0.78rem;margin-top:0.25rem;">${when(n.created_at)}${n.read_at ? '' : ' · <strong>Unread</strong>'}</div>
                  </div>
                  <a href="/admin/content/notifications/${encodeURIComponent(n.notification_id)}" class="btn btn--secondary btn--compact">Open &rarr;</a>
                </li>`
              )
              .join('')}
          </ul>`
    }
  </section>`;
}

/** Dedicated Notifications page for Editors who don't access /admin/reviews. */
export function renderContentNotificationsPage({ notifications = [], unread = 0, csrfToken = '' }) {
  return `
  <div style="margin-bottom:1rem;">
    <a href="/admin/" class="btn btn--secondary btn--compact">&larr; Back to Dashboard</a>
  </div>
  ${renderNotificationsList(notifications, unread, csrfToken)}`;
}

/** Dedicated Content Editor Dashboard (/admin/). */
export function renderContentEditorDashboard({ user, items = [], filterStage = '', notifications = [], unread = 0, csrfToken = '' }) {
  const counts = {
    draft: items.filter((i) => i.stage === 'draft').length,
    changes_requested: items.filter((i) => i.stage === 'changes_requested').length,
    in_review: items.filter((i) => i.stage === 'in_review').length,
    approved: items.filter((i) => i.stage === 'approved').length,
    published: items.filter((i) => i.stage === 'published' || i.stage === 'scheduled').length,
  };
  const changesItems = items.filter((i) => i.stage === 'changes_requested');
  const shown = filterStage
    ? items.filter((i) => (filterStage === 'published' ? i.stage === 'published' || i.stage === 'scheduled' : i.stage === filterStage))
    : items.filter((i) => i.stage !== 'archived');

  return `
  <div class="contrib-action-bar">
    <div>
      <strong style="font-size:1rem;color:var(--color-carbon);">Content Editor Workspace</strong>
      <p class="muted" style="margin:0.15rem 0 0;font-size:0.85rem;">Create drafts, respond to Approver feedback, and submit content for approval before publishing.</p>
    </div>
    <div class="admin-action-group">
      <a href="/admin/pages?tab=pages" class="btn btn--secondary">Edit Pages</a>
      <a href="/admin/pages?tab=articles" class="btn btn--secondary">+ New Article</a>
      <a href="/admin/campaigns#campaign-editor-panel" class="btn btn--secondary">+ New Campaign</a>
      <a href="/admin/projects?view=create" class="btn btn--primary">+ Create Project</a>
    </div>
  </div>

  ${kpiStrip([
    { value: counts.draft, label: 'My Drafts', hint: 'Work in progress', href: '/admin/?cw=draft' },
    { value: counts.changes_requested, label: 'Changes Requested', hint: 'Needs your updates', href: '/admin/?cw=changes_requested', accent: counts.changes_requested > 0 },
    { value: counts.in_review, label: 'Pending Review', hint: 'Awaiting Approver', href: '/admin/?cw=in_review' },
    { value: counts.approved, label: 'Approved — Ready', hint: 'Awaiting Publisher', href: '/admin/?cw=approved' },
    { value: counts.published, label: 'Published Content', hint: 'Live on website', href: '/admin/?cw=published' },
  ])}

  ${
    changesItems.length > 0
      ? `<section class="admin-card cw-feedback-card" aria-labelledby="cw-changes-heading">
          <div class="admin-card__header">
            <div>
              <h2 id="cw-changes-heading" style="color:var(--color-danger, #b42318);">Changes Requested (${e(changesItems.length)})</h2>
              <p class="muted" style="margin:0;font-size:0.84rem;">Review the Approver feedback below, update the content, and resubmit for approval.</p>
            </div>
          </div>
          <ul class="cw-feedback-list">
            ${changesItems
              .slice(0, 6)
              .map(
                (it) => `<li class="cw-feedback-item">
                  <div class="cw-feedback-item__body">
                    <div style="display:flex;flex-wrap:wrap;gap:0.4rem;align-items:center;margin-bottom:0.25rem;">
                      <span class="badge">${e(it.typeLabel)}</span>
                      <strong>${e(it.title)}</strong>
                    </div>
                    <div class="cw-feedback-quote"><strong>Feedback:</strong> ${e(it.reviewComment || 'See item details for requested updates.')}</div>
                    <div class="muted" style="font-size:0.78rem;margin-top:0.25rem;">Updated ${when(it.updatedAt)}</div>
                  </div>
                  <div class="admin-action-group cw-feedback-item__action">
                    <a href="${e(it.editHref)}" class="btn btn--primary btn--compact">Update &amp; Resubmit &rarr;</a>
                  </div>
                </li>`
              )
              .join('')}
          </ul>
        </section>`
      : ''
  }

  <section class="admin-card" aria-labelledby="cw-editor-list-title">
    <div class="admin-card__header">
      <div>
        <h2 id="cw-editor-list-title">Content Pipeline</h2>
        <p class="muted" style="margin:0;font-size:0.84rem;">Every row shows its current workflow status and your next available action.</p>
      </div>
      ${unread > 0 ? `<a href="/admin/content/notifications" class="btn btn--secondary btn--compact">${e(unread)} unread notification(s)</a>` : ''}
    </div>

    <nav class="admin-tabs" aria-label="Filter content by status" style="margin-bottom:1rem;">
      ${[
        ['', 'Active', items.filter((i) => i.stage !== 'archived').length],
        ['draft', 'Drafts', counts.draft],
        ['changes_requested', 'Changes Requested', counts.changes_requested],
        ['in_review', 'Pending Review', counts.in_review],
        ['approved', 'Approved', counts.approved],
        ['published', 'Published', counts.published],
      ]
        .map(
          ([val, label, n]) =>
            `<a href="/admin/${val ? `?cw=${val}` : ''}" class="admin-tab${filterStage === val ? ' is-active' : ''}"${filterStage === val ? ' aria-current="page"' : ''}>${e(label)} <span class="badge">${e(n)}</span></a>`
        )
        .join('')}
    </nav>

    ${
      shown.length === 0
        ? `<div class="admin-empty-state">No content items in this status right now. Use the buttons above to create a draft.</div>`
        : `<div class="table-scroll admin-desktop-only" tabindex="0" role="region" aria-label="Editor content list">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Title &amp; Route</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated (${e(DUAL_TZ_LABEL)})</th>
                  <th scope="col">Next Action</th>
                </tr>
              </thead>
              <tbody>
                ${shown
                  .slice(0, 30)
                  .map((it) => {
                    const act = editorNextAction(it);
                    return `<tr>
                      <td><span class="badge">${e(it.typeLabel)}</span></td>
                      <td>
                        <strong>${e(it.title)}</strong>
                        <br><small class="muted"><code>${e(it.subtitle)}</code>${it.revisionLabel ? ` &middot; ${e(it.revisionLabel)}` : ''}</small>
                        ${it.reviewComment && it.stage === 'changes_requested' ? `<div class="cw-inline-comment">${e(it.reviewComment)}</div>` : ''}
                      </td>
                      <td>
                        ${stageBadge(it.stage, it.stageLabel)}
                        ${it.liveWithPending ? '<div style="margin-top:0.2rem;"><span class="badge badge--warn">Live copy unchanged</span></div>' : ''}
                      </td>
                      <td>${when(it.updatedAt)}</td>
                      <td>
                        <div class="admin-action-group">
                          <a href="${e(act.href)}" class="btn ${act.primary ? 'btn--primary' : 'btn--secondary'} btn--compact"${act.external ? ' target="_blank" rel="noopener"' : ''}>${e(act.label)}</a>
                          ${it.previewHref && !act.external ? `<a href="${e(it.previewHref)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">Preview</a>` : ''}
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
          <div class="admin-mobile-cards">
            ${shown
              .slice(0, 30)
              .map((it) => {
                const act = editorNextAction(it);
                return `<article class="admin-mobile-card">
                  <div class="admin-mobile-card__top">
                    <span class="admin-mobile-card__title">${e(it.title)}</span>
                    ${stageBadge(it.stage, it.stageLabel)}
                  </div>
                  <div class="admin-mobile-card__meta">${e(it.typeLabel)} &middot; <code>${e(it.subtitle)}</code> &middot; ${when(it.updatedAt)}</div>
                  ${it.reviewComment && it.stage === 'changes_requested' ? `<div class="cw-inline-comment">${e(it.reviewComment)}</div>` : ''}
                  <div class="admin-mobile-card__actions">
                    <a href="${e(act.href)}" class="btn ${act.primary ? 'btn--primary' : 'btn--secondary'} btn--compact"${act.external ? ' target="_blank" rel="noopener"' : ''}>${e(act.label)}</a>
                  </div>
                </article>`;
              })
              .join('')}
          </div>`
    }
  </section>

  ${notifications.length > 0 ? renderNotificationsList(notifications.slice(0, 5), unread, csrfToken) : ''}`;
}

function renderQueueTable(items, { emptyMsg, mode = 'pending', csrfToken = '', canPublish = false } = {}) {
  if (!items.length) return `<div class="admin-empty-state">${e(emptyMsg)}</div>`;
  const ctaLabel =
    mode === 'pending'
      ? 'Review Content →'
      : mode === 'ready'
        ? 'Review & Publish →'
        : mode === 'published'
          ? 'Manage →'
          : 'Open Item →';
  return `<div class="table-scroll admin-desktop-only" tabindex="0" role="region" aria-label="Content queue">
    <table class="data-table">
      <thead>
        <tr>
          <th scope="col">Type</th>
          <th scope="col">Content Title &amp; Route</th>
          <th scope="col">Editor</th>
          <th scope="col">${mode === 'ready' ? 'Approved' : 'Submitted / Updated'}</th>
          <th scope="col">Status</th>
          <th scope="col">Action</th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map(
            (it) => `<tr>
              <td><span class="badge">${e(it.typeLabel)}</span></td>
              <td>
                <strong>${e(it.title)}</strong>
                <br><small class="muted"><code>${e(it.subtitle)}</code>${it.revisionLabel ? ` &middot; ${e(it.revisionLabel)}` : ''}</small>
                ${mode === 'changes' && it.reviewComment ? `<div class="cw-inline-comment">${e(it.reviewComment)}</div>` : ''}
              </td>
              <td>${e(it.editorName)}${it.approverName && mode === 'ready' ? `<br><small class="muted">Approved by ${e(it.approverName)}</small>` : ''}</td>
              <td>
                ${
                  mode === 'ready'
                    ? `${when(it.approvedAt || it.updatedAt)}`
                    : `<div>${it.submittedAt ? `Submitted: ${when(it.submittedAt)}` : '—'}</div><small class="muted">Updated: ${when(it.updatedAt)}</small>`
                }
              </td>
              <td>
                ${stageBadge(it.stage, it.stageLabel)}
                ${it.liveWithPending ? '<div style="margin-top:0.2rem;"><span class="badge badge--warn">New revision</span></div>' : ''}
              </td>
              <td>
                <div class="admin-action-group">
                  <a href="${e(it.reviewHref)}" class="btn ${mode === 'pending' || mode === 'ready' ? 'btn--primary' : 'btn--secondary'} btn--compact">${e(ctaLabel)}</a>
                  ${mode === 'published' && it.publicHref ? `<a href="${e(it.publicHref)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">View Live</a>` : ''}
                </div>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  </div>
  <div class="admin-mobile-cards" aria-label="Content queue cards">
    ${items
      .map(
        (it) => `<article class="admin-mobile-card">
          <div class="admin-mobile-card__top">
            <span class="admin-mobile-card__title">${e(it.title)}</span>
            ${stageBadge(it.stage, it.stageLabel)}
          </div>
          <div class="admin-mobile-card__meta">${e(it.typeLabel)} &middot; Editor: ${e(it.editorName)} &middot; ${when(it.submittedAt || it.updatedAt)}</div>
          ${mode === 'changes' && it.reviewComment ? `<div class="cw-inline-comment">${e(it.reviewComment)}</div>` : ''}
          <div class="admin-mobile-card__actions">
            <a href="${e(it.reviewHref)}" class="btn ${mode === 'pending' || mode === 'ready' ? 'btn--primary' : 'btn--secondary'} btn--compact">${e(ctaLabel)}</a>
            ${mode === 'published' && it.publicHref ? `<a href="${e(it.publicHref)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">View Live</a>` : ''}
          </div>
        </article>`
      )
      .join('')}
  </div>`;
}

/** Unified Approver & Publisher Queue + Audit Log (/admin/reviews). */
export function renderApproverPublisherWorkspace({
  tab = 'pending',
  items = [],
  notifications = [],
  unread = 0,
  logs = [],
  logsMeta = null,
  filters = {},
  user,
  csrfToken = '',
}) {
  const canApproveOrPublish =
    hasPermission(user, PERMISSIONS.APPROVE_CONTENT) ||
    hasPermission(user, PERMISSIONS.PUBLISH_CONTENT) ||
    hasPermission(user, PERMISSIONS.PUBLISH_PROJECTS);
  const canPublish = hasPermission(user, PERMISSIONS.PUBLISH_CONTENT) || hasPermission(user, PERMISSIONS.PUBLISH_PROJECTS);

  const pending = items.filter((i) => i.stage === 'in_review');
  const ready = items.filter((i) => i.stage === 'approved');
  const changes = items.filter((i) => i.stage === 'changes_requested');
  const published = items.filter((i) => i.stage === 'published' || i.stage === 'scheduled' || i.stage === 'paused');
  const archived = items.filter((i) => i.stage === 'archived' || i.stage === 'ended');

  const tabs = canApproveOrPublish
    ? [
        { key: 'pending', label: 'Pending Approval', count: pending.length, tone: pending.length ? 'badge--warn' : '' },
        { key: 'ready', label: 'Ready to Publish', count: ready.length, tone: ready.length ? 'badge--info' : '' },
        { key: 'changes', label: 'Changes Requested', count: changes.length, tone: changes.length ? 'badge--err' : '' },
        { key: 'published', label: 'Published', count: published.length, tone: '' },
        { key: 'archived', label: 'Archived', count: archived.length, tone: '' },
        { key: 'notifications', label: 'Notifications', count: unread, tone: unread ? 'badge--warn' : '' },
        { key: 'audit', label: 'Audit Trail', count: null, tone: '' },
      ]
    : [{ key: 'audit', label: 'Audit Trail', count: null, tone: '' }];

  const activeTab = tabs.some((t) => t.key === tab) ? tab : tabs[0].key;

  return `
  ${
    canApproveOrPublish
      ? kpiStrip([
          { value: pending.length, label: 'Pending Approval', hint: 'Needs reviewer decision', href: '/admin/reviews?tab=pending', accent: pending.length > 0 },
          { value: ready.length, label: 'Ready to Publish', hint: 'Approved, not live yet', href: '/admin/reviews?tab=ready' },
          { value: changes.length, label: 'Changes Requested', hint: 'Waiting on Editor updates', href: '/admin/reviews?tab=changes' },
          { value: published.length, label: 'Published Content', hint: 'Live on public website', href: '/admin/reviews?tab=published' },
          { value: archived.length, label: 'Archived', hint: 'Retired or ended', href: '/admin/reviews?tab=archived' },
        ])
      : ''
  }

  <nav class="admin-tabs cw-tabs" aria-label="Content Review & Publishing views" style="margin-bottom:1.25rem;">
    ${tabs
      .map(
        (t) =>
          `<a href="/admin/reviews?tab=${t.key}" class="admin-tab${activeTab === t.key ? ' is-active' : ''}"${activeTab === t.key ? ' aria-current="page"' : ''}>${e(t.label)}${
            t.count !== null ? ` <span class="badge ${t.tone}">${e(t.count)}</span>` : ''
          }</a>`
      )
      .join('')}
  </nav>

  ${
    activeTab === 'pending'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Pending Approval Queue</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">Click <strong>Review Content</strong> to inspect full copy, media, revision changes, and history — then Approve or Request Changes.</p>
            </div>
            <span class="badge ${pending.length > 0 ? 'badge--warn' : 'badge--live'}">${e(pending.length)} pending</span>
          </div>
          ${renderQueueTable(pending, { emptyMsg: 'No items waiting for approval. Everything submitted has been reviewed.', mode: 'pending', csrfToken, canPublish })}
        </section>`
      : ''
  }

  ${
    activeTab === 'ready'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Approved &amp; Ready to Publish</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">These items have been approved and are waiting for final publishing check and <strong>Publish Now</strong>.</p>
            </div>
            <span class="badge ${ready.length > 0 ? 'badge--info' : ''}">${e(ready.length)} ready</span>
          </div>
          ${renderQueueTable(ready, { emptyMsg: 'No approved items waiting to publish right now.', mode: 'ready', csrfToken, canPublish })}
        </section>`
      : ''
  }

  ${
    activeTab === 'changes'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Changes Requested (Waiting on Editor)</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">Returned with reviewer feedback. Once the Editor updates and resubmits, items return to Pending Approval.</p>
            </div>
          </div>
          ${renderQueueTable(changes, { emptyMsg: 'No items currently awaiting requested changes.', mode: 'changes', csrfToken, canPublish })}
        </section>`
      : ''
  }

  ${
    activeTab === 'published'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Published Content</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">Currently live pages, articles, projects, campaigns, and verified claims.</p>
            </div>
          </div>
          ${renderQueueTable(published, { emptyMsg: 'No published content items yet.', mode: 'published', csrfToken, canPublish })}
        </section>`
      : ''
  }

  ${
    activeTab === 'archived'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Archived &amp; Ended Content</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">Retired items removed from public listings. History is preserved for reference.</p>
            </div>
          </div>
          ${renderQueueTable(archived, { emptyMsg: 'No archived content items.', mode: 'archived', csrfToken, canPublish })}
        </section>`
      : ''
  }

  ${activeTab === 'notifications' ? renderNotificationsList(notifications, unread, csrfToken) : ''}

  ${
    activeTab === 'audit'
      ? `<section class="admin-card">
          <div class="admin-card__header">
            <div>
              <h2>Audit Trail (Non-Hiring Operations)</h2>
              <p class="muted" style="margin:0;font-size:0.85rem;">Recruiting and private applicant logs remain strictly isolated from this operational feed.</p>
            </div>
          </div>
          <form method="GET" action="/admin/reviews" class="admin-filter-bar">
            <input type="hidden" name="tab" value="audit">
            <div class="field" style="flex:1;min-width:13rem;">
              <label for="aud-q">Search actor, action, or object</label>
              <input id="aud-q" name="q" type="search" value="${e(filters.q || '')}" placeholder="Filter audit trail...">
            </div>
            <div class="field" style="min-width:11rem;">
              <label for="aud-domain">Domain</label>
              <select id="aud-domain" name="domain">
                <option value="">All domains</option>
                ${['auth', 'users', 'content', 'campaigns', 'projects', 'media', 'crm', 'notifications', 'settings', 'ops']
                  .map((d) => `<option value="${d}"${filters.domain === d ? ' selected' : ''}>${d}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="admin-action-group">
              <button type="submit" class="btn btn--secondary">Filter</button>
              ${filters.domain || filters.q ? '<a href="/admin/reviews?tab=audit" class="btn btn--secondary">Clear</a>' : ''}
            </div>
          </form>
          ${
            logs.length === 0
              ? '<div class="admin-empty-state">No non-hiring audit events match your filter criteria.</div>'
              : `<div class="table-scroll admin-desktop-only" tabindex="0" role="region" aria-label="Audit Trail Table">
                  <table class="data-table" style="font-size:0.875rem;">
                    <thead><tr><th scope="col">Time (${e(DUAL_TZ_LABEL)})</th><th scope="col">Actor</th><th scope="col">Domain</th><th scope="col">Action</th><th scope="col">Object</th><th scope="col">Details</th></tr></thead>
                    <tbody>
                      ${logs
                        .map(
                          (l) => `<tr>
                            <td>${when(l.created_at)}</td>
                            <td>${e(l.actor_name)}<br><small class="muted">${e(l.actor_role)}</small></td>
                            <td><span class="badge">${e(l.domain)}</span></td>
                            <td>${e(contentActionLabel(l.action))}</td>
                            <td><code>${e(l.object_type)}:${e(l.object_id)}</code></td>
                            <td><small class="muted">${e(l.details_json)}</small></td>
                          </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
                <div class="admin-mobile-cards" aria-label="Audit Trail Cards">
                  ${logs
                    .map(
                      (l) => `<article class="admin-mobile-card">
                        <div class="admin-mobile-card__head">
                          <div>
                            <strong>${e(contentActionLabel(l.action))}</strong>
                            <div class="muted" style="font-size:0.85rem;">${e(l.actor_name)} (${e(l.actor_role)})</div>
                          </div>
                          <span class="badge">${e(l.domain)}</span>
                        </div>
                        <div class="admin-mobile-card__meta">
                          <span>Time: <strong>${when(l.created_at)}</strong></span>
                          <span>Object: <code>${e(l.object_type)}:${e(l.object_id)}</code></span>
                        </div>
                        ${l.details_json ? `<div class="muted" style="font-size:0.82rem;word-break:break-word;">${e(l.details_json)}</div>` : ''}
                      </article>`
                    )
                    .join('')}
                </div>`
          }
          ${renderPaginationNav('/admin/reviews', logsMeta, { tab: 'audit', ...filters })}
        </section>`
      : ''
  }`;
}

function renderLifecycleStepper(stage) {
  const order = ['draft', 'in_review', 'approved', 'published', 'archived'];
  const idx = stage === 'changes_requested' ? 0 : stage === 'scheduled' || stage === 'paused' ? 3 : stage === 'ended' ? 4 : order.indexOf(stage);
  const steps = [
    { label: 'Draft' },
    { label: 'Submitted / In Review' },
    { label: 'Approved (Ready)' },
    { label: 'Published Live' },
    { label: 'Archived' },
  ];
  return `<ol class="wizard-stepper wizard-stepper--compact cw-stepper" aria-label="Content lifecycle status">
    ${steps
      .map((s, i) => {
        const state = i < idx ? 'done' : i === idx ? 'active' : 'upcoming';
        return `<li class="wizard-stepper__item" data-state="${state}"${i === idx ? ' aria-current="step"' : ''}><span class="wizard-stepper__num">${i + 1}</span><span>${e(s.label)}</span></li>`;
      })
      .join('')}
  </ol>`;
}

/** Single-screen dedicated Content Review & Publishing Interface (/admin/reviews/item?type=...&id=...). */
export function renderContentReviewDetailView({
  item,
  type,
  checks = [],
  mediaData = null,
  revCompare = null,
  revisions = [],
  history = [],
  user,
  csrfToken = '',
}) {
  const canEdit =
    type === 'project'
      ? hasPermission(user, PERMISSIONS.EDIT_PROJECTS)
      : type === 'campaign'
        ? hasPermission(user, PERMISSIONS.MANAGE_CAMPAIGNS)
        : hasPermission(user, PERMISSIONS.EDIT_CONTENT);
  const canApprove =
    type === 'project'
      ? hasPermission(user, PERMISSIONS.PUBLISH_PROJECTS) || hasPermission(user, PERMISSIONS.APPROVE_CONTENT)
      : type === 'campaign'
        ? hasPermission(user, PERMISSIONS.PUBLISH_CAMPAIGNS) || hasPermission(user, PERMISSIONS.APPROVE_CONTENT)
        : hasPermission(user, PERMISSIONS.APPROVE_CONTENT);
  const canPublish =
    type === 'project'
      ? hasPermission(user, PERMISSIONS.PUBLISH_PROJECTS)
      : type === 'campaign'
        ? hasPermission(user, PERMISSIONS.PUBLISH_CAMPAIGNS)
        : hasPermission(user, PERMISSIONS.PUBLISH_CONTENT);

  const backHref = canApprove || canPublish ? `/admin/reviews?tab=${item.stage === 'approved' ? 'ready' : item.stage === 'in_review' ? 'pending' : item.stage === 'published' ? 'published' : item.stage === 'archived' ? 'archived' : 'pending'}` : '/admin/';
  const selfReview = isSelfAuthored(user, item.raw, item.latestRev);
  const allChecksPass = checks.length === 0 || checks.every((c) => c.passed);
  const publishChecksExceptApproved = checks.filter((c) => c.key !== 'approved');
  const approveReady = publishChecksExceptApproved.length === 0 || publishChecksExceptApproved.every((c) => c.passed);

  const apiBase =
    type === 'page'
      ? `/admin/api/pages/${encodeURIComponent(item.id)}`
      : type === 'article'
        ? `/admin/api/articles/${encodeURIComponent(item.id)}`
        : type === 'project'
          ? `/admin/api/projects/${encodeURIComponent(item.id)}`
          : type === 'campaign'
            ? `/admin/api/campaigns/${encodeURIComponent(item.id)}`
            : `/admin/api/claims/${encodeURIComponent(item.id)}`;

  const publishEndpoint = type === 'campaign' ? `${apiBase}/approve-schedule` : `${apiBase}/publish`;
  const previewDesktop = contentPreviewHref(type, item.raw, item.latestRev, 'desktop');
  const previewMobile = contentPreviewHref(type, item.raw, item.latestRev, 'mobile');
  const publicUrl = contentPublicHref(type, item.raw);

  // Content Preview body per type
  let contentFieldsHtml = '';
  if (type === 'page' && item.latestRev) {
    const r = item.latestRev;
    contentFieldsHtml = `
      <dl class="lead-detail-dl">
        <div><dt>Page Title</dt><dd>${e(r.title)}</dd></div>
        <div><dt>URL Route</dt><dd><code>${e(item.raw.slug)}</code></dd></div>
        <div><dt>SEO Meta Title</dt><dd>${e(r.meta_title || '—')}</dd></div>
        <div><dt>CTA Label</dt><dd>${e(r.cta_label || '—')}</dd></div>
        <div class="lead-detail-dl__full"><dt>SEO Meta Description</dt><dd>${e(r.meta_description || '—')}</dd></div>
        <div class="lead-detail-dl__full"><dt>Hero Headline</dt><dd><strong>${e(r.hero_headline)}</strong></dd></div>
        <div class="lead-detail-dl__full"><dt>Hero Summary</dt><dd>${e(r.hero_summary || '—')}</dd></div>
      </dl>
      <div class="cw-preview-box">
        <div class="cw-preview-label">Body Content Preview (v${e(r.revision_number)})</div>
        <div class="cw-preview-body">${r.body_html || '<em class="muted">No body copy.</em>'}</div>
      </div>`;
  } else if (type === 'article') {
    const a = item.raw;
    contentFieldsHtml = `
      <dl class="lead-detail-dl">
        <div><dt>Title</dt><dd><strong>${e(a.title)}</strong></dd></div>
        <div><dt>Slug</dt><dd><code>/insights/${e(a.slug)}/</code></dd></div>
        <div><dt>Buyer Target</dt><dd>${e(a.buyer_target)}</dd></div>
        <div><dt>Related Service</dt><dd>${e(a.related_service || 'General')}</dd></div>
        <div class="lead-detail-dl__full"><dt>Summary</dt><dd>${e(a.summary)}</dd></div>
        <div class="lead-detail-dl__full"><dt>Sources &amp; Review Note</dt><dd>${e(a.sources_note || '—')}</dd></div>
      </dl>
      <div class="cw-preview-box">
        <div class="cw-preview-label">Article Body Preview</div>
        <div class="cw-preview-body">${a.body_html || '<em class="muted">No body copy.</em>'}</div>
      </div>`;
  } else if (type === 'project') {
    const p = item.raw;
    contentFieldsHtml = `
      <dl class="lead-detail-dl">
        <div><dt>Project Title</dt><dd><strong>${e(p.title)}</strong></dd></div>
        <div><dt>Property Category</dt><dd>${e(p.property_type)}</dd></div>
        <div><dt>City / Region</dt><dd>${e(p.city_region)}</dd></div>
        <div><dt>Completion Date</dt><dd>${e(p.completion_date || 'Not set')}</dd></div>
        <div><dt>Naming Decision</dt><dd>${e(p.naming_decision)}</dd></div>
        <div><dt>Evidence &amp; Permission</dt><dd>${p.completion_documented ? 'Evidence verified' : 'Missing evidence'} · ${p.client_permission_verified ? 'Permission verified' : 'Missing permission'}</dd></div>
        <div class="lead-detail-dl__full"><dt>Challenge</dt><dd>${e(p.challenge || '—')}</dd></div>
        <div class="lead-detail-dl__full"><dt>Agreed Scope</dt><dd>${e(p.agreed_scope || '—')}</dd></div>
        <div class="lead-detail-dl__full"><dt>Completed Work</dt><dd>${e(p.completed_work || '—')}</dd></div>
        <div class="lead-detail-dl__full"><dt>Verified Result</dt><dd>${e(p.verified_result || '—')}</dd></div>
      </dl>`;
  } else if (type === 'campaign') {
    const c = item.raw;
    contentFieldsHtml = `
      <dl class="lead-detail-dl">
        <div><dt>Internal Title</dt><dd><strong>${e(c.internal_title)}</strong></dd></div>
        <div><dt>Placement Slot</dt><dd><code>${e(c.placement_slot)}</code> (Priority ${e(c.priority)})</dd></div>
        <div><dt>Start (${e(DUAL_TZ_LABEL)})</dt><dd>${when(c.start_at)}</dd></div>
        <div><dt>End (${e(DUAL_TZ_LABEL)})</dt><dd>${c.is_evergreen ? 'Evergreen' : when(c.end_at)}</dd></div>
        <div><dt>CTA Label</dt><dd>${e(c.cta_label)}</dd></div>
        <div><dt>CTA Destination</dt><dd><code>${e(c.cta_destination)}</code></dd></div>
        <div class="lead-detail-dl__full"><dt>Public Heading</dt><dd><strong>${e(c.heading)}</strong></dd></div>
        <div class="lead-detail-dl__full"><dt>Public Summary</dt><dd>${e(c.summary)}</dd></div>
      </dl>`;
  } else if (type === 'claim') {
    const c = item.raw;
    contentFieldsHtml = `
      <dl class="lead-detail-dl">
        <div><dt>Title</dt><dd><strong>${e(c.title)}</strong></dd></div>
        <div><dt>Claim Type</dt><dd>${e(c.claim_type)}</dd></div>
        <div><dt>Attribution</dt><dd>${e(c.attribution)}</dd></div>
        <div><dt>Current Register Status</dt><dd>${e(c.status)}</dd></div>
        <div class="lead-detail-dl__full"><dt>Exact Wording</dt><dd>${e(c.exact_text)}</dd></div>
        <div class="lead-detail-dl__full"><dt>Evidence Source</dt><dd>${e(c.evidence_source)}</dd></div>
      </dl>`;
  }

  // Media preview (Projects & Campaigns)
  let mediaHtml = '';
  if (mediaData) {
    if (type === 'project') {
      const { cover, galleryItems = [], pairs = [], assetById = new Map() } = mediaData;
      mediaHtml = `<section class="admin-card">
        <h3>Images &amp; Before/After Media</h3>
        ${
          cover
            ? `<div class="cw-media-block">
                <div class="cw-media-head">
                  <strong>Cover Photo</strong>
                  <span class="badge ${cover.rights_status === 'approved' ? 'badge--live' : cover.rights_status === 'withdrawn' ? 'badge--err' : 'badge--warn'}">${e(cover.rights_status)}</span>
                  ${canPublish && cover.rights_status !== 'approved' && cover.rights_status !== 'withdrawn' ? `<button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/media/${e(cover.asset_id)}/approve-rights">Approve Rights</button>` : ''}
                </div>
                <img src="/admin/api/media/preview/${e(cover.asset_id)}" alt="${e(cover.alt_text || cover.original_filename)}" class="cw-cover-preview">
                <small class="muted">${e(cover.original_filename)} &middot; Alt: ${e(cover.alt_text || 'None')}</small>
              </div>`
            : '<p class="muted">No cover photo attached.</p>'
        }
        ${
          pairs.length > 0
            ? `<h4 style="margin:1rem 0 0.5rem;">Before &amp; After Comparisons (${e(pairs.length)})</h4>
               ${pairs
                 .map((pr) => {
                   const bA = assetById.get(pr.before_asset_id);
                   const aA = assetById.get(pr.after_asset_id);
                   return `<div class="pair-visual-card" style="margin-bottom:0.75rem;">
                     <div class="pair-visual-card__head"><strong>${e(pr.pair_title)}</strong></div>
                     <div class="pair-visual-card__thumbs">
                       <div class="pair-thumb-box">
                         <div style="display:flex;gap:0.35rem;align-items:center;flex-wrap:wrap;">
                           <span class="badge">Before</span>
                           ${bA ? `<span class="badge ${bA.rights_status === 'approved' ? 'badge--live' : 'badge--warn'}">${e(bA.rights_status)}</span>` : ''}
                           ${canPublish && bA && bA.rights_status !== 'approved' && bA.rights_status !== 'withdrawn' ? `<button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/media/${e(bA.asset_id)}/approve-rights">Approve</button>` : ''}
                         </div>
                         <img src="/admin/api/media/preview/${e(pr.before_asset_id)}" alt="${e(pr.before_caption || 'Before')}" class="project-thumb">
                         <small class="muted">${e(pr.before_caption || '')}</small>
                       </div>
                       <div class="pair-thumb-box">
                         <div style="display:flex;gap:0.35rem;align-items:center;flex-wrap:wrap;">
                           <span class="badge badge--live">After</span>
                           ${aA ? `<span class="badge ${aA.rights_status === 'approved' ? 'badge--live' : 'badge--warn'}">${e(aA.rights_status)}</span>` : ''}
                           ${canPublish && aA && aA.rights_status !== 'approved' && aA.rights_status !== 'withdrawn' ? `<button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/media/${e(aA.asset_id)}/approve-rights">Approve</button>` : ''}
                         </div>
                         <img src="/admin/api/media/preview/${e(pr.after_asset_id)}" alt="${e(pr.after_caption || 'After')}" class="project-thumb">
                         <small class="muted">${e(pr.after_caption || '')}</small>
                       </div>
                     </div>
                   </div>`;
                 })
                 .join('')}`
            : ''
        }
        ${
          galleryItems.length > 0
            ? `<h4 style="margin:1rem 0 0.5rem;">Gallery Photos (${e(galleryItems.length)})</h4>
               <div class="media-thumb-grid">
                 ${galleryItems
                   .map(
                     (g) => `<article class="media-card">
                       <img src="/admin/api/media/preview/${e(g.asset_id)}" alt="${e(g.alt_text || g.original_filename)}">
                       <div style="font-size:0.82rem;">
                         <strong>${e(g.original_filename)}</strong>
                         <div style="display:flex;gap:0.35rem;align-items:center;margin-top:0.25rem;flex-wrap:wrap;">
                           <span class="badge ${g.rights_status === 'approved' ? 'badge--live' : 'badge--warn'}">${e(g.rights_status)}</span>
                           ${canPublish && g.rights_status !== 'approved' && g.rights_status !== 'withdrawn' ? `<button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/media/${e(g.asset_id)}/approve-rights">Approve</button>` : ''}
                         </div>
                       </div>
                     </article>`
                   )
                   .join('')}
               </div>`
            : ''
        }
      </section>`;
    } else if (type === 'campaign' && mediaData.asset) {
      const a = mediaData.asset;
      mediaHtml = `<section class="admin-card">
        <h3>Campaign Media Preview</h3>
        <div class="cw-media-head">
          <strong>${e(a.original_filename)}</strong>
          <span class="badge ${a.rights_status === 'approved' ? 'badge--live' : 'badge--warn'}">${e(a.rights_status)}</span>
          ${canPublish && a.rights_status !== 'approved' && a.rights_status !== 'withdrawn' ? `<button type="button" class="btn btn--primary btn--compact js-action-btn" data-url="/admin/api/media/${e(a.asset_id)}/approve-rights">Approve Rights</button>` : ''}
        </div>
        <img src="/admin/api/media/preview/${e(a.asset_id)}" alt="${e(a.alt_text || a.original_filename)}" class="cw-cover-preview">
      </section>`;
    }
  }

  // Page Revision Diff (Published vs Current)
  let diffHtml = '';
  if (type === 'page' && revCompare) {
    const compareFields = [
      { key: 'title', label: 'Page Title' },
      { key: 'meta_title', label: 'Meta Title' },
      { key: 'meta_description', label: 'Meta Description' },
      { key: 'hero_headline', label: 'Hero Headline' },
      { key: 'hero_summary', label: 'Hero Summary' },
      { key: 'cta_label', label: 'CTA Label' },
      { key: 'body_html', label: 'Body HTML' },
    ];
    diffHtml = `<section class="admin-card">
      <h3>Changes vs Previous Revision (v${e(revCompare.revA.revision_number)} &rarr; v${e(revCompare.revB.revision_number)})</h3>
      <div class="table-scroll" tabindex="0" role="region" aria-label="Revision changes">
        <table class="data-table" style="font-size:0.84rem;">
          <thead><tr><th>Field</th><th>v${e(revCompare.revA.revision_number)}</th><th>v${e(revCompare.revB.revision_number)}</th><th>Changed</th></tr></thead>
          <tbody>
            ${compareFields
              .map((f) => {
                const a = String(revCompare.revA[f.key] || '');
                const b = String(revCompare.revB[f.key] || '');
                const changed = a !== b;
                return `<tr>
                  <td><strong>${e(f.label)}</strong></td>
                  <td>${e(a.slice(0, 120))}${a.length > 120 ? '...' : ''}</td>
                  <td>${e(b.slice(0, 120))}${b.length > 120 ? '...' : ''}</td>
                  <td><span class="badge ${changed ? 'badge--warn' : 'badge--live'}">${changed ? 'Changed' : 'Same'}</span></td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>`;
  }

  return `
  <div class="sticky-edit-bar">
    <div style="min-width:0;">
      <div style="display:flex;flex-wrap:wrap;gap:0.45rem;align-items:center;">
        <a href="${e(backHref)}" class="btn btn--secondary btn--compact">&larr; Back</a>
        <span class="badge">${e(CONTENT_TYPE_LABELS[type] || type)}</span>
        ${stageBadge(item.stage, item.stageLabel)}
        ${item.liveWithPending ? '<span class="badge badge--warn">Published copy stays live until republished</span>' : ''}
      </div>
      <h2 style="margin:0.45rem 0 0.1rem;border:0;padding:0;font-size:1.35rem;">${e(item.title)}</h2>
      <small class="muted"><code>${e(item.subtitle)}</code>${item.revisionLabel ? ` &middot; ${e(item.revisionLabel)}` : ''}</small>
    </div>
    <div class="admin-action-group">
      ${previewDesktop ? `<a href="${e(previewDesktop)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">Preview Desktop</a>` : ''}
      ${previewMobile ? `<a href="${e(previewMobile)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">Preview Mobile</a>` : ''}
      ${publicUrl ? `<a href="${e(publicUrl)}" target="_blank" rel="noopener" class="btn btn--secondary btn--compact">View Live &rarr;</a>` : ''}
      ${canEdit ? `<a href="${e(item.editHref)}" class="btn btn--secondary btn--compact">Edit Content</a>` : ''}
    </div>
  </div>

  ${renderLifecycleStepper(item.stage)}

  <div class="cw-split">
    <div class="cw-main">
      ${
        item.reviewComment
          ? `<div class="status-banner status-banner--warning" role="status"><strong>Previous Review Feedback:</strong> ${e(item.reviewComment)}</div>`
          : ''
      }

      <section class="admin-card">
        <div class="admin-card__header">
          <div>
            <h2>Content Details &amp; Preview</h2>
            <p class="muted" style="margin:0;font-size:0.84rem;">Review fields are clearly separated from approval and publishing controls on the right.</p>
          </div>
        </div>
        ${contentFieldsHtml}
      </section>

      ${mediaHtml}
      ${diffHtml}

      <section class="admin-card">
        <h2>Publishing Readiness Checklist</h2>
        <ul class="readiness-list cw-checklist">
          ${checks
            .map(
              (chk) => `<li class="readiness-item ${chk.passed ? 'is-pass' : 'is-fail'}">
                <span class="readiness-item__icon" aria-hidden="true">${chk.passed ? '&#10003;' : '!'}</span>
                <div style="flex:1;min-width:0;">
                  <strong>${e(chk.label)}</strong>
                  ${!chk.passed && chk.blocker ? `<div class="readiness-item__blocker">${e(chk.blocker)}</div>` : ''}
                </div>
              </li>`
            )
            .join('')}
        </ul>
      </section>

      <section class="admin-card">
        <h2>Submission &amp; Review History</h2>
        ${
          history.length === 0
            ? '<div class="admin-empty-state">No review or edit history recorded yet for this item.</div>'
            : `<ul class="crm-timeline">
                ${history
                  .map(
                    (h) => `<li class="crm-timeline__item crm-timeline__item--system">
                      <div class="crm-timeline__meta"><strong>${e(h.actor_name || 'System')}</strong> <span>(${e(h.actor_role || 'System')}) &middot; ${when(h.created_at)}</span></div>
                      <div class="crm-timeline__subject">${e(h.label)}</div>
                      ${h.detail ? `<div class="crm-timeline__body">${e(h.detail)}</div>` : ''}
                    </li>`
                  )
                  .join('')}
              </ul>`
        }
      </section>
    </div>

    <aside class="cw-side cw-sticky" aria-label="Review and publishing controls">
      <section class="admin-card">
        <h2 style="margin-top:0;">Review &amp; Publishing Controls</h2>
        <dl class="cw-meta-dl">
          <div><dt>Status</dt><dd>${stageBadge(item.stage, item.stageLabel)}</dd></div>
          <div><dt>Editor / Author</dt><dd>${e(item.editorName)}</dd></div>
          <div><dt>Submitted</dt><dd>${when(item.submittedAt)}</dd></div>
          <div><dt>Approved</dt><dd>${item.approvedAt ? `${when(item.approvedAt)}${item.approverName ? ` by ${e(item.approverName)}` : ''}` : 'Not approved yet'}</dd></div>
          <div><dt>Last Updated</dt><dd>${when(item.updatedAt)}</dd></div>
        </dl>

        ${
          selfReview && (canApprove || canPublish) && (item.stage === 'in_review' || item.stage === 'approved')
            ? `<div class="status-banner status-banner--warning" style="margin:0.75rem 0;font-size:0.84rem;" role="status"><strong>Self-Review Notice:</strong> You authored or submitted this item. Double-check all details and rights before approving or publishing.</div>`
            : ''
        }

        ${
          item.stage === 'in_review' && canApprove
            ? `<div class="cw-control-block">
                <h3 style="margin:0 0 0.35rem;font-size:0.98rem;">1. Approve Content</h3>
                <p class="muted" style="margin:0 0 0.65rem;font-size:0.84rem;">Approving moves this item to <strong>Ready to Publish</strong>. It will <em>not</em> go live until a Publisher clicks <strong>Publish Now</strong>.</p>
                <button type="button" class="btn btn--primary js-action-btn" style="width:100%;" data-confirm-title="Approve Content (Ready to Publish)?" data-confirm="Approve &quot;${e(item.title)}&quot;? It will move to the Ready to Publish queue and stay unpublished until you publish it live." data-confirm-label="Approve Content" data-url="${apiBase}/approve">Approve (Ready to Publish)</button>
              </div>
              <div class="cw-control-block cw-control-block--danger">
                <h3 style="margin:0 0 0.35rem;font-size:0.98rem;">2. Request Changes</h3>
                <p class="muted" style="margin:0 0 0.55rem;font-size:0.84rem;">Return to Draft with a clear explanation so the Editor knows what to fix.</p>
                <form method="POST" action="${apiBase}/return-draft" class="js-ajax-form" data-confirm-title="Request Changes?" data-confirm="Return &quot;${e(item.title)}&quot; to the Editor with your feedback?">
                  <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
                  <div class="field" style="margin-bottom:0.6rem;">
                    <label for="cw-review-comment">Required Feedback Explanation</label>
                    <textarea id="cw-review-comment" name="review_comment" rows="3" placeholder="Explain clearly what needs to be updated before approval..." required></textarea>
                  </div>
                  <button type="submit" class="btn btn--secondary" style="width:100%;">Request Changes</button>
                </form>
              </div>`
            : ''
        }

        ${
          item.stage === 'approved' && canPublish && type !== 'claim'
            ? `<div class="cw-control-block">
                <h3 style="margin:0 0 0.35rem;font-size:0.98rem;">Ready to Publish</h3>
                <p class="muted" style="margin:0 0 0.65rem;font-size:0.84rem;">${allChecksPass ? 'All readiness checks pass. Confirm final preview, then publish live.' : 'Resolve all failing readiness checklist items before publishing live.'}</p>
                <button type="button" class="btn btn--primary js-action-btn" style="width:100%;" data-url="${publishEndpoint}" data-confirm-title="Publish Live Now?" data-confirm="Publish &quot;${e(item.title)}&quot; live to the public website immediately?" data-confirm-label="Publish Now"${allChecksPass ? '' : ' disabled aria-disabled="true"'}>Publish Now</button>
              </div>
              <details class="admin-accordion" style="margin-top:0.85rem;">
                <summary>Request Changes Instead</summary>
                <form method="POST" action="${apiBase}/return-draft" class="js-ajax-form" data-confirm-title="Return Approved Content to Draft?" data-confirm="Move &quot;${e(item.title)}&quot; back to Draft for re-approval?">
                  <input type="hidden" name="csrf_token" value="${e(csrfToken)}">
                  <div class="field" style="margin-bottom:0.6rem;">
                    <label for="cw-pub-comment">Required Feedback</label>
                    <textarea id="cw-pub-comment" name="review_comment" rows="3" placeholder="Why is this being returned before publishing?" required></textarea>
                  </div>
                  <button type="submit" class="btn btn--secondary" style="width:100%;">Request Changes</button>
                </form>
              </details>`
            : ''
        }

        ${
          (item.stage === 'draft' || item.stage === 'changes_requested') && canEdit && type !== 'claim'
            ? `<div class="cw-control-block">
                <h3 style="margin:0 0 0.35rem;font-size:0.98rem;">Editor Actions</h3>
                <p class="muted" style="margin:0 0 0.65rem;font-size:0.84rem;">${item.stage === 'changes_requested' ? 'Address the Approver feedback, save your edits, then resubmit for approval.' : 'Finish drafting your content, then submit it for approval.'}</p>
                <div style="display:grid;gap:0.5rem;">
                  <a href="${e(item.editHref)}" class="btn btn--secondary" style="width:100%;">Edit Content</a>
                  <button type="button" class="btn btn--primary js-action-btn" style="width:100%;" data-url="${apiBase}/submit-review" data-confirm-title="Submit for Approval?" data-confirm="Submit &quot;${e(item.title)}&quot; to the Approver queue?">Submit for Approval</button>
                </div>
              </div>`
            : ''
        }

        ${
          (item.stage === 'published' || item.stage === 'scheduled' || item.stage === 'paused') && canPublish
            ? `<div class="cw-control-block">
                <h3 style="margin:0 0 0.35rem;font-size:0.98rem;">Published Controls</h3>
                <div style="display:grid;gap:0.5rem;">
                  ${publicUrl ? `<a href="${e(publicUrl)}" target="_blank" rel="noopener" class="btn btn--primary" style="width:100%;">View Live Content &rarr;</a>` : ''}
                  ${
                    type === 'article' || type === 'project' || type === 'campaign'
                      ? `<button type="button" class="btn btn--secondary js-action-btn" style="width:100%;" data-url="${apiBase}/archive" data-confirm-title="Archive Content?" data-confirm="Archive &quot;${e(item.title)}&quot; and remove it from the public website?">Archive Content</button>`
                      : type === 'claim'
                        ? `<button type="button" class="btn btn--secondary js-action-btn" style="width:100%;" data-url="${apiBase}/withdraw" data-confirm-title="Withdraw Claim?" data-confirm="Withdraw &quot;${e(item.title)}&quot; from public use?">Withdraw Claim</button>`
                        : ''
                  }
                </div>
              </div>`
            : ''
        }

        ${
          item.stage === 'in_review' && !canApprove
            ? `<div class="status-banner" style="margin-top:0.75rem;font-size:0.84rem;"><strong>Awaiting Approval:</strong> An Approver will review this submission and either approve it or request changes.</div>`
            : ''
        }

        ${
          item.stage === 'approved' && !canPublish
            ? `<div class="status-banner" style="margin-top:0.75rem;font-size:0.84rem;"><strong>Approved — Awaiting Publisher:</strong> A Publisher will complete final checks and publish this live.</div>`
            : ''
        }
      </section>
    </aside>
  </div>`;
}
