// Content Editor, Approver & Publisher workflow rules shared by admin pages, APIs, review screens and notifications.
// Maps strictly onto existing database states (editorial_state, activation_state, review_comment, published_revision)
// without introducing fake statuses or new roles.
//
// Existing RBAC model preserved:
// - Content Editor: VIEW_CONTENT, EDIT_CONTENT, MANAGE_CAMPAIGNS, EDIT_PROJECTS, UPLOAD_PROJECT_MEDIA
// - Project Contributor: EDIT_PROJECTS, UPLOAD_PROJECT_MEDIA
// - Approver and Publisher (combined role): holds APPROVE_CONTENT + PUBLISH_CONTENT + PUBLISH_PROJECTS + PUBLISH_CAMPAIGNS
// - Platform Administrator: VIEW_CONTENT + VIEW_AUDIT (read-only governance view)

import { ROLES } from '../config.js';
import { generateUuid } from '../lib/crypto.js';
import { detectCampaignSlotConflicts } from './campaign-engine.js';
import { getUserRoles, hasPermission, PERMISSIONS } from './auth.js';

export const WORKFLOW_STAGE_LABELS = {
  draft: 'Draft',
  changes_requested: 'Changes Requested',
  in_review: 'In Review',
  approved: 'Approved — Ready to Publish',
  published: 'Published',
  scheduled: 'Scheduled',
  paused: 'Paused',
  ended: 'Ended',
  archived: 'Archived',
};

export function workflowBadgeClass(stage) {
  if (stage === 'published') return 'badge--live';
  if (stage === 'approved') return 'badge--info';
  if (stage === 'in_review') return 'badge--warn';
  if (stage === 'changes_requested' || stage === 'archived') return 'badge--err';
  if (stage === 'scheduled' || stage === 'paused') return 'badge--warn';
  return '';
}

export function workflowLabel(stage) {
  return WORKFLOW_STAGE_LABELS[stage] || stage;
}

export const CONTENT_TYPE_LABELS = {
  page: 'Website Page',
  article: 'Insights Article',
  project: 'Project Case Study',
  campaign: 'Seasonal Campaign',
  claim: 'Fact / Claim',
};

/**
 * Derives the exact workflow stage from an item's REAL stored database fields.
 * No fake statuses are written to the database.
 */
export function deriveWorkflowStage(type, item, latestRev = null) {
  if (!item) return 'draft';

  if (type === 'claim') {
    if (item.status === 'withdrawn') return 'archived';
    if (item.status === 'approved for publication' || item.status === 'established company fact') return 'published';
    if (String(item.review_comment || '').trim()) return 'changes_requested';
    return 'in_review';
  }

  const ed = String(item.editorial_state || 'Draft');
  const act = String(item.activation_state || 'Unpublished');
  const comment = String(
    type === 'page' ? (latestRev?.review_comment ?? item.review_comment ?? '') : (item.review_comment ?? '')
  ).trim();

  if (act === 'Archived') return 'archived';

  if (type === 'page') {
    const hasPendingRevision = item.published_revision != null && Number(item.current_revision) !== Number(item.published_revision);
    if (ed === 'In review') return 'in_review';
    if (ed === 'Draft') return comment ? 'changes_requested' : 'draft';
    if (ed === 'Approved' && (act !== 'Live' || hasPendingRevision)) return 'approved';
    return 'published';
  }

  if (type === 'campaign') {
    if (ed === 'In review') return 'in_review';
    if (ed === 'Draft') return comment ? 'changes_requested' : 'draft';
    if (act === 'Live') return 'published';
    if (act === 'Scheduled') return 'scheduled';
    if (act === 'Paused') return 'paused';
    if (act === 'Ended') return 'ended';
    return 'approved';
  }

  // article & project
  if (ed === 'In review') return 'in_review';
  if (ed === 'Draft') return comment ? 'changes_requested' : 'draft';
  if (type === 'article' && ed === 'Approved' && act === 'Live' && item.published_snapshot_json) {
    try {
      const snap = JSON.parse(item.published_snapshot_json);
      const dirty =
        snap.title !== item.title ||
        snap.buyer_target !== item.buyer_target ||
        (snap.related_service || null) !== (item.related_service || null) ||
        snap.summary !== item.summary ||
        snap.body_html !== item.body_html ||
        snap.sources_note !== item.sources_note;
      if (dirty) return 'approved';
    } catch {}
  }
  if (ed === 'Approved' && act === 'Live') return 'published';
  if (ed === 'Approved') return 'approved';
  if (act === 'Live') return 'published';
  return 'draft';
}

export function isLiveWithPendingChanges(type, item) {
  if (!item) return false;
  if (type === 'page') {
    return item.activation_state === 'Live' && item.published_revision != null && Number(item.current_revision) !== Number(item.published_revision);
  }
  if (type === 'article' && item.activation_state === 'Live' && item.published_snapshot_json) {
    if (item.editorial_state !== 'Approved') return true;
    try {
      const snap = JSON.parse(item.published_snapshot_json);
      return (
        snap.title !== item.title ||
        snap.buyer_target !== item.buyer_target ||
        (snap.related_service || null) !== (item.related_service || null) ||
        snap.summary !== item.summary ||
        snap.body_html !== item.body_html ||
        snap.sources_note !== item.sources_note
      );
    } catch {}
  }
  return item.activation_state === 'Live' && item.editorial_state !== 'Approved';
}

export function contentReviewHref(type, id) {
  return `/admin/reviews/item?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`;
}

export function contentEditHref(type, id) {
  if (type === 'page') return `/admin/pages?tab=pages&id=${encodeURIComponent(id)}#page-editor-section`;
  if (type === 'article') return `/admin/pages?tab=articles&article=${encodeURIComponent(id)}`;
  if (type === 'claim') return `/admin/pages?tab=claims&claim=${encodeURIComponent(id)}`;
  if (type === 'project') return `/admin/projects?view=edit&id=${encodeURIComponent(id)}`;
  if (type === 'campaign') return `/admin/campaigns?edit=${encodeURIComponent(id)}#campaign-editor-panel`;
  return '/admin/reviews';
}

export function contentPreviewHref(type, item, latestRev = null, viewport = 'desktop') {
  if (!item) return '';
  if (type === 'page') {
    const revNum = latestRev?.revision_number || item.current_revision || 1;
    return `/admin/preview?path=${encodeURIComponent(item.slug)}&rev=${encodeURIComponent(revNum)}&viewport=${viewport}`;
  }
  if (type === 'project') {
    return `/admin/preview?project=${encodeURIComponent(item.slug)}&viewport=${viewport}`;
  }
  if (type === 'article') {
    return `/admin/preview?article=${encodeURIComponent(item.article_id)}&viewport=${viewport}`;
  }
  if (type === 'campaign') {
    return `/admin/preview?campaign=${encodeURIComponent(item.campaign_id)}&viewport=${viewport}`;
  }
  return '';
}

export function contentPublicHref(type, item) {
  if (!item) return '';
  if (type === 'page' && item.activation_state === 'Live') return item.slug;
  if (type === 'article' && item.activation_state === 'Live') return `/insights/${item.slug}/`;
  if (type === 'project' && item.activation_state === 'Live' && !item.is_private_test) return `/projects/${item.slug}/`;
  if (type === 'campaign' && item.activation_state === 'Live' && item.landing_page_enabled) return `/lp/${item.slug}/`;
  return '';
}

/**
 * Checks whether the current user authored/submitted this item (used to display a clear self-review caution
 * on combined Approver & Publisher accounts, without breaking existing combined-role policy).
 */
export function isSelfAuthored(user, item, latestRev = null) {
  if (!user || !item) return false;
  const uid = user.user_id;
  if (latestRev?.author_id && latestRev.author_id === uid) return true;
  if (item.submitted_by && item.submitted_by === uid) return true;
  if (item.owner_id && item.owner_id === uid) return true;
  if (item.author_name && item.author_name === user.full_name) return true;
  if (item.owner_name && item.owner_name === user.full_name) return true;
  return false;
}

/** Builds a user lookup map (user_id -> full_name) so UI never shows raw IDs like "usr-editor-01". */
export async function buildUserNameMap(db) {
  const rows = await db.prepare('SELECT user_id, full_name, role, extra_roles_json, active FROM users').all();
  const byId = new Map();
  const byName = new Map();
  for (const r of rows) {
    byId.set(r.user_id, r);
    byName.set(r.full_name, r);
  }
  return {
    rows,
    byId,
    byName,
    nameOf(idOrName, fallback = 'Staff member') {
      if (!idOrName) return fallback;
      const found = byId.get(idOrName);
      if (found) return found.full_name;
      if (idOrName === 'system-catalog-migration') return 'System Catalog Setup';
      if (String(idOrName).startsWith('usr-')) return 'Former staff member';
      return String(idOrName);
    },
  };
}

/** Active accounts holding the requested permission (used for in-app workflow notifications). */
export async function listActiveUsersWithPermission(db, perm) {
  const rows = await db.prepare('SELECT user_id, full_name, role, extra_roles_json, active FROM users WHERE active = 1').all();
  return rows.filter((u) => hasPermission(u, perm));
}

export async function listActiveApprovers(db, type = 'page') {
  const perm =
    type === 'project'
      ? PERMISSIONS.PUBLISH_PROJECTS
      : type === 'campaign'
        ? PERMISSIONS.PUBLISH_CAMPAIGNS
        : PERMISSIONS.APPROVE_CONTENT;
  return listActiveUsersWithPermission(db, perm);
}

/** Finds recipient user IDs for "changes requested" / "approved" / "published" notifications to the author/owner. */
export async function resolveItemRecipientIds(db, type, item, latestRev = null, { fallbackRolePerm = PERMISSIONS.EDIT_CONTENT } = {}) {
  const ids = new Set();
  const { byId, byName, rows } = await buildUserNameMap(db);
  const addIfActive = (id) => {
    const u = byId.get(id);
    if (u && u.active) ids.add(u.user_id);
  };
  if (latestRev?.author_id) addIfActive(latestRev.author_id);
  if (item?.submitted_by) addIfActive(item.submitted_by);
  if (item?.owner_id) addIfActive(item.owner_id);
  if (item?.author_name && byName.has(item.author_name)) addIfActive(byName.get(item.author_name).user_id);
  if (item?.owner_name && byName.has(item.owner_name)) addIfActive(byName.get(item.owner_name).user_id);

  // If the original owner is inactive or seeded by role label (e.g. "Operations Lead"), notify active editors.
  if (ids.size === 0) {
    for (const u of rows) {
      if (!u.active) continue;
      if (getUserRoles(u).includes(ROLES.CONTENT_EDITOR) || hasPermission(u, fallbackRolePerm)) {
        if (!hasPermission(u, PERMISSIONS.PUBLISH_CONTENT)) {
          ids.add(u.user_id);
        }
      }
    }
  }
  return Array.from(ids);
}

/**
 * In-app notifications for content workflows (reuses crm_notifications with type prefix "content_").
 * Dedupe keys prevent duplicate notifications on retries or repeated clicks.
 */
export async function notifyContent(db, userIds, { type, title, body = null, link = null, dedupeKey = null }) {
  const nowIso = new Date().toISOString();
  const unique = Array.from(new Set((userIds || []).filter(Boolean)));
  for (const uid of unique) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO crm_notifications (notification_id, user_id, notification_type, title, body, link, dedupe_key, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        generateUuid(),
        uid,
        `content_${type}`,
        String(title || '').slice(0, 200),
        body ? String(body).slice(0, 500) : null,
        link || '/admin/reviews',
        dedupeKey || `content:${type}:${generateUuid()}`,
        nowIso
      );
  }
}

export async function countUnreadContentNotifications(db, userId) {
  return Number(
    (
      await db
        .prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = ? AND read_at IS NULL AND notification_type LIKE 'content_%'`)
        .get(userId)
    )?.c || 0
  );
}

export async function listContentNotifications(db, userId, limit = 50) {
  return db
    .prepare(`SELECT * FROM crm_notifications WHERE user_id = ? AND notification_type LIKE 'content_%' ORDER BY created_at DESC LIMIT ?`)
    .all(userId, limit);
}

export async function markContentNotificationsRead(db, userId, notificationId = null) {
  const nowIso = new Date().toISOString();
  if (notificationId) {
    return db
      .prepare(
        `UPDATE crm_notifications SET read_at = COALESCE(read_at, ?) WHERE notification_id = ? AND user_id = ? AND notification_type LIKE 'content_%'`
      )
      .run(nowIso, notificationId, userId);
  }
  return db
    .prepare(`UPDATE crm_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND notification_type LIKE 'content_%'`)
    .run(nowIso, userId);
}

/** Publishing readiness checks shared across Editors, Approvers, and Publishers. */
export async function buildContentReadinessChecks(db, type, item, extra = {}) {
  const checks = [];

  if (type === 'page') {
    const rev = extra.latestRev || {};
    checks.push({
      key: 'title',
      label: 'Page title & hero headline completed',
      passed: Boolean(String(rev.title || '').trim() && String(rev.hero_headline || '').trim()),
      blocker: 'Fill in both Page Title and Hero Headline before publishing.',
    });
    checks.push({
      key: 'seo',
      label: 'SEO meta title & description present',
      passed: Boolean(String(rev.meta_title || '').trim() && String(rev.meta_description || '').trim()),
      blocker: 'Add SEO Meta Title and Meta Description in the page editor.',
    });
    checks.push({
      key: 'body',
      label: 'Page body or hero summary content provided',
      passed: Boolean(String(rev.body_html || '').replace(/<[^>]+>/g, '').trim() || String(rev.hero_summary || '').trim()),
      blocker: 'Add meaningful page content or hero summary.',
    });
    checks.push({
      key: 'approved',
      label: 'Current revision approved for publishing',
      passed: item.editorial_state === 'Approved',
      blocker: 'Approve this revision before publishing it live.',
    });
    return checks;
  }

  if (type === 'article') {
    checks.push({
      key: 'title_summary',
      label: 'Title, buyer target & summary completed',
      passed: Boolean(String(item.title || '').trim() && String(item.buyer_target || '').trim() && String(item.summary || '').trim()),
      blocker: 'Complete Title, Buyer Target, and Summary.',
    });
    checks.push({
      key: 'body',
      label: 'Article body content provided',
      passed: Boolean(String(item.body_html || '').replace(/<[^>]+>/g, '').trim()),
      blocker: 'Add article body copy before publishing.',
    });
    checks.push({
      key: 'sources',
      label: 'Sources & editorial review note documented',
      passed: Boolean(String(item.sources_note || '').trim()),
      blocker: 'Add a sources/review note documenting where facts come from.',
    });
    checks.push({
      key: 'approved',
      label: 'Article approved for publishing',
      passed: item.editorial_state === 'Approved',
      blocker: 'Approve this article before publishing it live.',
    });
    return checks;
  }

  if (type === 'project') {
    const galleryItems = extra.galleryItems || [];
    const pairs = extra.pairs || [];
    const assets = extra.assets || [];
    const assetById = new Map(assets.map((a) => [a.asset_id, a]));
    const hasDetails = Boolean(
      item.title && item.property_type && item.city_region && item.challenge && item.agreed_scope && item.completed_work
    );
    const usedIds = Array.from(
      new Set(
        [
          item.cover_asset_id,
          ...pairs.map((p) => p.before_asset_id),
          ...pairs.map((p) => p.after_asset_id),
          ...galleryItems.map((g) => g.asset_id),
        ].filter(Boolean)
      )
    );
    const unapproved = usedIds.map((id) => assetById.get(id)).filter((a) => !a || a.rights_status !== 'approved');
    checks.push({
      key: 'details',
      label: 'Required project details, challenge & scope completed',
      passed: hasDetails,
      blocker: 'Complete title, property type, city, challenge, agreed scope, and completed work.',
    });
    checks.push({
      key: 'photos_exist',
      label: 'At least one cover photo, gallery image, or Before/After pair attached',
      passed: Boolean(item.cover_asset_id || galleryItems.length > 0 || pairs.length > 0),
      blocker: 'Attach a cover photo, gallery image, or Before/After comparison.',
    });
    checks.push({
      key: 'evidence',
      label: 'Completion evidence documented',
      passed: Boolean(item.completion_documented),
      blocker: 'Confirm completion evidence in Permissions & Evidence.',
    });
    checks.push({
      key: 'permission',
      label: 'Client naming & photo permission verified',
      passed: Boolean(item.client_permission_verified),
      blocker: 'Confirm client naming/anonymity and photo permission.',
    });
    checks.push({
      key: 'not_test',
      label: 'Not marked as a private staging/test record',
      passed: !item.is_private_test,
      blocker: 'Uncheck "Private Staging / Training Test Record" before publishing.',
    });
    checks.push({
      key: 'media_rights',
      label: 'All attached photos have Approved publication rights',
      passed: unapproved.length === 0,
      blocker:
        unapproved.length > 0
          ? `${unapproved.length} photo(s) need Approved rights before publishing.`
          : '',
    });
    return checks;
  }

  if (type === 'campaign') {
    const asset = item.asset_id ? await db.prepare('SELECT * FROM media_assets WHERE asset_id = ?').get(item.asset_id) : null;
    const { equalPriorityConflicts } = await detectCampaignSlotConflicts(db, item);
    const endValid = item.is_evergreen || (item.end_at && new Date(item.end_at).getTime() > Date.now());
    checks.push({
      key: 'copy',
      label: 'Heading, summary, CTA label & valid internal destination',
      passed: Boolean(item.heading && item.summary && item.cta_label && String(item.cta_destination || '').startsWith('/')),
      blocker: 'Complete campaign heading, summary, CTA label, and internal destination starting with /.',
    });
    checks.push({
      key: 'schedule',
      label: 'Schedule window valid (future or evergreen)',
      passed: Boolean(item.start_at && endValid),
      blocker: 'End date has already elapsed or start date is missing.',
    });
    checks.push({
      key: 'conflicts',
      label: 'No equal-priority conflict in the same placement slot',
      passed: equalPriorityConflicts.length === 0,
      blocker:
        equalPriorityConflicts.length > 0
          ? `Conflicts with "${equalPriorityConflicts[0].internal_title}" in slot ${item.placement_slot}.`
          : '',
    });
    if (item.asset_id) {
      checks.push({
        key: 'media_rights',
        label: 'Attached campaign image has Approved publication rights',
        passed: Boolean(asset && asset.rights_status === 'approved'),
        blocker: 'Attached image lacks Approved publication rights.',
      });
    }
    return checks;
  }

  if (type === 'claim') {
    checks.push({
      key: 'wording',
      label: 'Exact wording & attribution provided',
      passed: Boolean(String(item.exact_text || '').trim() && String(item.attribution || '').trim()),
      blocker: 'Provide exact wording and attribution.',
    });
    checks.push({
      key: 'evidence',
      label: 'Evidence source recorded',
      passed: Boolean(String(item.evidence_source || '').trim()),
      blocker: 'Record the source evidence verifying this claim or testimonial.',
    });
    return checks;
  }

  return checks;
}

/** Unified readable labels for content-workflow audit history timelines. */
export const CONTENT_ACTION_LABELS = {
  save_page_draft: 'Saved page draft',
  submit_page_review: 'Submitted page for approval',
  approve_page: 'Approved page (ready to publish)',
  return_page_draft: 'Requested changes on page',
  publish_page: 'Published page live',
  restore_revision_to_draft: 'Restored earlier revision as draft',
  create_article_draft: 'Created article draft',
  edit_article_draft: 'Updated article draft',
  article_submit_review: 'Submitted article for approval',
  'article_submit-review': 'Submitted article for approval',
  article_approve: 'Approved article (ready to publish)',
  'article_return-draft': 'Requested changes on article',
  article_return_draft: 'Requested changes on article',
  article_publish: 'Published article live',
  article_archive: 'Archived article',
  create_project_draft: 'Created project draft',
  update_project: 'Updated project details',
  submit_project_review: 'Submitted project for approval',
  approve_project: 'Approved project (ready to publish)',
  return_project_draft: 'Requested changes on project',
  publish_project: 'Published project live',
  archive_project: 'Archived project',
  set_cover_image: 'Updated project cover photo',
  remove_cover_image: 'Removed project cover photo',
  add_gallery_item: 'Added gallery photo',
  delete_gallery_item: 'Removed gallery photo',
  approve_rights: 'Approved photo rights',
  withdraw_rights: 'Withdrew photo rights',
  create_campaign_draft: 'Created campaign draft',
  update_campaign: 'Updated campaign draft',
  submit_campaign_review: 'Submitted campaign for approval',
  approve_campaign: 'Approved campaign (ready to publish)',
  return_campaign_draft: 'Requested changes on campaign',
  approve_schedule_campaign: 'Approved & scheduled campaign',
  campaign_pause: 'Paused campaign',
  campaign_resume: 'Resumed campaign',
  campaign_archive: 'Archived campaign',
  create_claim: 'Added fact/claim record',
  edit_claim: 'Edited fact/claim wording',
  approve_claim: 'Approved claim for publication',
  return_claim_draft: 'Requested changes on claim',
  withdraw_claim: 'Withdrew claim from publication',
};

export function contentActionLabel(action) {
  return CONTENT_ACTION_LABELS[action] || action;
}

/**
 * Loads the unified catalog of content items across Pages, Articles, Projects, Campaigns & Claims,
 * normalized with workflow stage, author/editor name, dates, and action links.
 */
export async function loadUnifiedContentItems(db, { includePages = true, includeProjects = true, includeCampaigns = true } = {}) {
  const userMap = await buildUserNameMap(db);
  const items = [];

  if (includePages) {
    const pages = await db.prepare('SELECT * FROM pages ORDER BY updated_at DESC').all();
    const latestRevs = await db
      .prepare(
        `SELECT r.* FROM page_revisions r
         JOIN pages p ON p.page_id = r.page_id AND p.current_revision = r.revision_number`
      )
      .all();
    const revByPage = new Map(latestRevs.map((r) => [r.page_id, r]));
    for (const p of pages) {
      const rev = revByPage.get(p.page_id) || null;
      const stage = deriveWorkflowStage('page', p, rev);
      const editorName = rev?.author_id ? userMap.nameOf(rev.author_id, p.owner_name) : (p.owner_name || 'Operations');
      items.push({
        type: 'page',
        typeLabel: 'Website Page',
        id: p.page_id,
        title: `${p.title}`,
        subtitle: p.slug,
        category: p.service_family || p.template || 'page',
        stage,
        stageLabel: workflowLabel(stage),
        badgeClass: workflowBadgeClass(stage),
        liveWithPending: isLiveWithPendingChanges('page', p),
        editorName,
        authorId: rev?.author_id || null,
        submittedAt: p.submitted_at || (stage === 'in_review' ? p.updated_at : null),
        submittedByName: p.submitted_by ? userMap.nameOf(p.submitted_by) : null,
        approvedAt: p.approved_at || null,
        approverName: rev?.approver_id ? userMap.nameOf(rev.approver_id) : null,
        updatedAt: p.updated_at,
        reviewComment: String(rev?.review_comment || '').trim(),
        revisionLabel: `v${p.current_revision}${p.published_revision ? ` (live v${p.published_revision})` : ''}`,
        reviewHref: contentReviewHref('page', p.page_id),
        editHref: contentEditHref('page', p.page_id),
        previewHref: contentPreviewHref('page', p, rev),
        publicHref: contentPublicHref('page', p),
        raw: p,
        latestRev: rev,
      });
    }

    const articles = await db.prepare('SELECT * FROM articles ORDER BY updated_at DESC').all();
    for (const a of articles) {
      const stage = deriveWorkflowStage('article', a);
      items.push({
        type: 'article',
        typeLabel: 'Insights Article',
        id: a.article_id,
        title: a.title,
        subtitle: `/insights/${a.slug}/`,
        category: a.related_service || a.buyer_target || 'article',
        stage,
        stageLabel: workflowLabel(stage),
        badgeClass: workflowBadgeClass(stage),
        liveWithPending: isLiveWithPendingChanges('article', a),
        editorName: userMap.nameOf(a.author_name, 'Content Editor'),
        authorId: a.submitted_by || null,
        submittedAt: a.submitted_at || (stage === 'in_review' ? a.updated_at : null),
        submittedByName: a.submitted_by ? userMap.nameOf(a.submitted_by) : null,
        approvedAt: a.approved_at || null,
        approverName: a.reviewer_name || null,
        updatedAt: a.updated_at,
        reviewComment: String(a.review_comment || '').trim(),
        revisionLabel: '',
        reviewHref: contentReviewHref('article', a.article_id),
        editHref: contentEditHref('article', a.article_id),
        previewHref: contentPreviewHref('article', a),
        publicHref: contentPublicHref('article', a),
        raw: a,
      });
    }

    const claims = await db.prepare('SELECT * FROM testimonials_claims ORDER BY updated_at DESC').all();
    for (const c of claims) {
      const stage = deriveWorkflowStage('claim', c);
      items.push({
        type: 'claim',
        typeLabel: 'Fact / Claim',
        id: c.claim_id,
        title: c.title,
        subtitle: c.claim_type,
        category: c.claim_type,
        stage,
        stageLabel: stage === 'published' ? 'Approved / Live' : workflowLabel(stage),
        badgeClass: workflowBadgeClass(stage),
        liveWithPending: false,
        editorName: userMap.nameOf(c.owner_name, 'Content Editor'),
        authorId: null,
        submittedAt: c.submitted_at || (stage === 'in_review' ? c.updated_at : null),
        submittedByName: c.submitted_by ? userMap.nameOf(c.submitted_by) : null,
        approvedAt: c.approved_at || null,
        approverName: null,
        updatedAt: c.updated_at,
        reviewComment: String(c.review_comment || '').trim(),
        revisionLabel: c.status,
        reviewHref: contentReviewHref('claim', c.claim_id),
        editHref: contentEditHref('claim', c.claim_id),
        previewHref: '',
        publicHref: '',
        raw: c,
      });
    }
  }

  if (includeProjects) {
    const projects = await db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all();
    for (const pr of projects) {
      const stage = deriveWorkflowStage('project', pr);
      items.push({
        type: 'project',
        typeLabel: 'Project Case Study',
        id: pr.project_id,
        title: pr.title,
        subtitle: `/projects/${pr.slug}/`,
        category: pr.property_type || 'Commercial Project',
        stage,
        stageLabel: workflowLabel(stage),
        badgeClass: workflowBadgeClass(stage),
        liveWithPending: isLiveWithPendingChanges('project', pr),
        editorName: userMap.nameOf(pr.owner_id, 'Project Contributor'),
        authorId: pr.owner_id || null,
        submittedAt: pr.submitted_at || (stage === 'in_review' ? pr.updated_at : null),
        submittedByName: pr.submitted_by ? userMap.nameOf(pr.submitted_by) : null,
        approvedAt: pr.approved_at || null,
        approverName: pr.approver_id ? userMap.nameOf(pr.approver_id) : null,
        updatedAt: pr.updated_at,
        reviewComment: String(pr.review_comment || '').trim(),
        revisionLabel: pr.is_private_test ? 'PRIVATE TEST' : '',
        reviewHref: contentReviewHref('project', pr.project_id),
        editHref: contentEditHref('project', pr.project_id),
        previewHref: contentPreviewHref('project', pr),
        publicHref: contentPublicHref('project', pr),
        raw: pr,
      });
    }
  }

  if (includeCampaigns) {
    const campaigns = await db.prepare('SELECT * FROM campaigns ORDER BY updated_at DESC').all();
    for (const c of campaigns) {
      const stage = deriveWorkflowStage('campaign', c);
      items.push({
        type: 'campaign',
        typeLabel: 'Seasonal Campaign',
        id: c.campaign_id,
        title: c.internal_title,
        subtitle: c.placement_slot,
        category: c.placement_slot,
        stage,
        stageLabel: workflowLabel(stage),
        badgeClass: workflowBadgeClass(stage),
        liveWithPending: false,
        editorName: userMap.nameOf(c.owner_name, 'Content Editor'),
        authorId: c.submitted_by || null,
        submittedAt: c.submitted_at || (stage === 'in_review' ? c.updated_at : null),
        submittedByName: c.submitted_by ? userMap.nameOf(c.submitted_by) : null,
        approvedAt: c.approved_at || null,
        approverName: c.approver_id ? userMap.nameOf(c.approver_id) : null,
        updatedAt: c.updated_at,
        reviewComment: String(c.review_comment || '').trim(),
        revisionLabel: `rev ${c.content_revision}`,
        reviewHref: contentReviewHref('campaign', c.campaign_id),
        editHref: contentEditHref('campaign', c.campaign_id),
        previewHref: contentPreviewHref('campaign', c),
        publicHref: contentPublicHref('campaign', c),
        raw: c,
      });
    }
  }

  items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return { items, userMap };
}
