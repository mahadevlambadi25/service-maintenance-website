// End-to-end integration tests for Content Editor, Approver & Publisher workflow:
// Draft -> Submitted / In Review -> Changes Requested (feedback) -> Resubmit -> Approved (Ready to Publish, NOT live!)
// -> Published -> Public site live -> Reapproval on edits -> Notifications (deduped) -> RBAC -> Audit trail.
// Isolated temporary SQLite database only (never touches staging or production).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';
import { utcIsoToPhoenixInput } from '../src/lib/time.js';

const DAY_MS = 86_400_000;
const phoenixFromNow = (ms) => utcIsoToPhoenixInput(new Date(Date.now() + ms).toISOString());

async function loginAs(baseUrl, email) {
  const body = new URLSearchParams({ email, password: 'SM-Staff-2026!' });
  const res = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'manual',
  });
  assert.equal(res.status, 302, `Login failed for ${email}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const html = await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: cookie } })).text();
  return { cookie, csrf: (html.match(/data-csrf="([^"]+)"/) || [])[1] || '' };
}

test('Content Editor, Approver & Publisher end-to-end workflow', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cw-'));
  const { server, db } = await createAppServer({
    dbPath: path.join(tmpDir, 'cw.db'),
    storageRoot: path.join(tmpDir, 'storage'),
    startWorker: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    if (prevS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevS3;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const get = (route, auth) => fetch(`${baseUrl}${route}`, { redirect: 'manual', headers: auth ? { Cookie: auth.cookie } : {} });
  const text = async (route, auth) => (await get(route, auth)).text();
  const post = (route, auth, body = {}) =>
    fetch(`${baseUrl}${route}`, {
      method: 'POST',
      headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
      body: JSON.stringify({ csrf_token: auth.csrf, ...body }),
    });

  const editor = await loginAs(baseUrl, 'editor@smiaz.local');
  const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
  const admin = await loginAs(baseUrl, 'admin@smiaz.local');
  const contributor = await loginAs(baseUrl, 'projects@smiaz.local');
  const analyst = await loginAs(baseUrl, 'analyst@smiaz.local');
  const reviewer = await loginAs(baseUrl, 'reviewer@smiaz.local');

  await t.test('1. Role dashboards & RBAC boundaries (no unauthorized access)', async () => {
    // Content Editor lands on dedicated Content Editor Dashboard
    const edHome = await text('/admin/', editor);
    assert.ok(edHome.includes('Content Editor Workspace'));
    assert.ok(edHome.includes('My Drafts'));
    assert.ok(edHome.includes('Changes Requested'));
    assert.ok(edHome.includes('Pending Review'));
    assert.ok(edHome.includes('Approved — Ready'));
    assert.ok(edHome.includes('Published Content'));

    // Content Editor cannot access /admin/reviews queue directly (403)
    assert.equal((await get('/admin/reviews', editor)).status, 403);
    // Content Editor CAN access their own content notifications page
    assert.equal((await get('/admin/content/notifications', editor)).status, 200);

    // Approver & Publisher sees Approvals & Publishing workspace with all tabs
    const pubReviews = await text('/admin/reviews', publisher);
    assert.ok(pubReviews.includes('Pending Approval'));
    assert.ok(pubReviews.includes('Ready to Publish'));
    assert.ok(pubReviews.includes('Changes Requested'));
    assert.ok(pubReviews.includes('Published'));
    assert.ok(pubReviews.includes('Archived'));
    assert.ok(pubReviews.includes('Audit Trail'));

    // Platform Admin sees Audit Trail (read-only), NOT approval controls
    const admReviews = await text('/admin/reviews', admin);
    assert.ok(admReviews.includes('Audit Trail'));
    assert.equal(admReviews.includes('Pending Approval Queue'), false);

    // Unauthorized roles blocked from review & notifications routes
    for (const denied of [analyst, reviewer]) {
      assert.equal((await get('/admin/reviews', denied)).status, 403);
      assert.equal((await get('/admin/reviews/item?type=page&id=pg-about', denied)).status, 403);
      assert.equal((await get('/admin/content/notifications', denied)).status, 403);
    }
    // Contributor blocked from page review
    assert.equal((await get('/admin/reviews/item?type=page&id=pg-about', contributor)).status, 403);
    // Unauthorized roles blocked from approve/return-draft APIs
    assert.equal((await post('/admin/api/pages/pg-about/approve', editor)).status, 403);
    assert.equal((await post('/admin/api/pages/pg-about/return-draft', editor, { review_comment: 'nope' })).status, 403);
    assert.equal((await post('/admin/api/articles/fake-id/approve', editor)).status, 403);
    assert.equal((await post('/admin/api/projects/fake-id/approve', contributor)).status, 403);
    assert.equal((await post('/admin/api/campaigns/fake-id/approve', editor)).status, 403);
  });

  await t.test('2. Full ARTICLE lifecycle: Draft -> Submit -> Request Changes -> Feedback -> Resubmit -> Approve (not live!) -> Ready -> Publish -> Public', async () => {
    // Editor creates draft
    const createRes = await post('/admin/api/articles', editor, {
      title: 'CW Test Monsoon Guide',
      slug: 'cw-test-monsoon-guide',
      buyer_target: 'Commercial property managers',
      related_service: 'exterior-site-maintenance',
      summary: 'Preparing commercial sites before Phoenix monsoon storms.',
      body_html: '<p>Inspect scuppers, drains, and exterior lighting.</p>',
      sources_note: 'Internal operations checklist 2026',
    });
    assert.equal(createRes.status, 201);
    const { article_id: articleId } = await createRes.json();

    // Still hidden publicly
    assert.equal((await get('/insights/cw-test-monsoon-guide/')).status, 404);

    // Editor edits draft
    const editRes = await post(`/admin/api/articles/${articleId}`, editor, {
      summary: 'Updated checklist for Greater Phoenix monsoon prep.',
    });
    assert.equal(editRes.status, 200);

    // Editor submits for approval (repeat click within same minute must dedupe notification!)
    assert.equal((await post(`/admin/api/articles/${articleId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/articles/${articleId}/submit-review`, editor)).status, 200);
    const pubNotifs = await db
      .prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'usr-publisher-01' AND notification_type = 'content_submitted' AND link LIKE ?`)
      .get(`%${articleId}%`);
    assert.equal(Number(pubNotifs.c), 1, 'duplicate submit notifications must be prevented');

    // CRM notifications MUST NOT include content notifications
    const crmLeaks = await db
      .prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE notification_type LIKE 'content_%' AND notification_type NOT LIKE 'content_%'`)
      .get();
    assert.equal(Number(crmLeaks.c), 0);
    const { countUnreadNotifications } = await import('../src/services/crm.js');
    assert.equal(await countUnreadNotifications(db, 'usr-publisher-01'), 0, 'content notifications stay isolated from CRM');

    // Approver sees submission in Pending Approval queue & opens review detail screen
    const pendingHtml = await text('/admin/reviews?tab=pending', publisher);
    assert.ok(pendingHtml.includes('CW Test Monsoon Guide'));
    const detailHtml = await text(`/admin/reviews/item?type=article&id=${articleId}`, publisher);
    assert.ok(detailHtml.includes('Content Details &amp; Preview'));
    assert.ok(detailHtml.includes('Approve (Ready to Publish)'));
    assert.ok(detailHtml.includes('Request Changes'));
    assert.ok(detailHtml.includes('Marcus Chen (Content Editor)'));

    // Blank feedback rejected (422)
    assert.equal((await post(`/admin/api/articles/${articleId}/return-draft`, publisher, { review_comment: '   ' })).status, 422);

    // Approver requests changes with clear explanation
    const retRes = await post(`/admin/api/articles/${articleId}/return-draft`, publisher, {
      review_comment: 'Add a note about scheduling roof drain checks before June.',
    });
    assert.equal(retRes.status, 200);

    // Editor sees feedback on dashboard & Changes Requested queue & notifications
    const edDash = await text('/admin/', editor);
    assert.ok(edDash.includes('Add a note about scheduling roof drain checks before June.'));
    const edNotifs = await text('/admin/content/notifications', editor);
    assert.ok(edNotifs.includes('Changes requested on article: CW Test Monsoon Guide'));
    const changesTab = await text('/admin/reviews?tab=changes', publisher);
    assert.ok(changesTab.includes('CW Test Monsoon Guide'));

    // Editor updates and resubmits
    assert.equal(
      (
        await post(`/admin/api/articles/${articleId}`, editor, {
          body_html: '<p>Inspect scuppers, drains, and schedule roof drain checks before June.</p>',
        })
      ).status,
      200
    );
    assert.equal((await post(`/admin/api/articles/${articleId}/submit-review`, editor)).status, 200);

    // Approver approves -> MUST stay Unpublished (Ready to Publish), NOT live!
    const appRes = await post(`/admin/api/articles/${articleId}/approve`, publisher);
    assert.equal(appRes.status, 200);
    const afterApprove = await db.prepare('SELECT editorial_state, activation_state FROM articles WHERE article_id = ?').get(articleId);
    assert.equal(afterApprove.editorial_state, 'Approved');
    assert.equal(afterApprove.activation_state, 'Unpublished');
    assert.equal((await get('/insights/cw-test-monsoon-guide/')).status, 404, 'approved article must NOT auto-publish');

    // Publisher sees it in Ready to Publish queue
    const readyHtml = await text('/admin/reviews?tab=ready', publisher);
    assert.ok(readyHtml.includes('CW Test Monsoon Guide'));
    const readyDetail = await text(`/admin/reviews/item?type=article&id=${articleId}`, publisher);
    assert.ok(readyDetail.includes('Publish Now'));

    // Preview route works for articles
    const prevHtml = await text(`/admin/preview?article=${articleId}&viewport=desktop`, editor);
    assert.ok(prevHtml.includes('CW Test Monsoon Guide'));

    // Publisher publishes live -> visible on public website
    const pubRes = await post(`/admin/api/articles/${articleId}/publish`, publisher);
    assert.equal(pubRes.status, 200);
    const liveHtml = await text('/insights/cw-test-monsoon-guide/');
    assert.ok(liveHtml.includes('schedule roof drain checks before June'));

    // Published tab lists it
    assert.ok((await text('/admin/reviews?tab=published', publisher)).includes('CW Test Monsoon Guide'));

    // Audit history records full sequence
    const auditActions = (
      await db.prepare(`SELECT action FROM audit_log WHERE object_type = 'article' AND object_id = ? ORDER BY created_at ASC`).all(articleId)
    ).map((r) => r.action);
    for (const expected of ['create_article_draft', 'article_submit_review', 'article_return_draft', 'article_approve', 'article_publish']) {
      assert.ok(auditActions.includes(expected), `missing audit action ${expected}`);
    }
  });

  await t.test('3. LIVE PAGE REAPPROVAL BUG FIX: editing a Live page keeps published_revision online while new draft is reviewed', async () => {
    const pageRow = await db.prepare('SELECT * FROM pages WHERE page_id = ?').get('pg-about');
    const origPublished = pageRow.published_revision;
    const liveBefore = await text('/about/');
    assert.ok(liveBefore.includes('Promptitude'));

    // Editor saves a new draft revision on the Live page
    const draftRes = await post('/admin/api/pages/pg-about/draft', editor, {
      expected_revision: pageRow.current_revision,
      hero_headline: 'Updated About Headline Pending Approval',
    });
    assert.equal(draftRes.status, 200);
    const { revision_number: newRev } = await draftRes.json();

    // Public site MUST STILL return 200 with OLD published content (NOT 404, NOT draft headline!)
    const liveDuringDraft = await get('/about/');
    assert.equal(liveDuringDraft.status, 200, 'Live page must NOT 404 when editor saves a new draft');
    const liveDuringHtml = await liveDuringDraft.text();
    assert.equal(liveDuringHtml.includes('Updated About Headline Pending Approval'), false, 'Unapproved draft must NOT leak publicly');

    // Submit -> Approve (still NOT published yet!)
    assert.equal((await post('/admin/api/pages/pg-about/submit-review', editor)).status, 200);
    assert.equal((await post('/admin/api/pages/pg-about/approve', publisher)).status, 200);
    const afterApp = await db.prepare('SELECT editorial_state, activation_state, published_revision FROM pages WHERE page_id = ?').get('pg-about');
    assert.equal(afterApp.editorial_state, 'Approved');
    assert.equal(afterApp.activation_state, 'Live');
    assert.equal(afterApp.published_revision, origPublished, 'published_revision stays on old version until Publish Now');
    assert.ok((await text('/admin/reviews?tab=ready', publisher)).includes('About'), 'approved pending revision shows in Ready to Publish');

    // Review detail page shows inline diff between published and current revision
    const revDetail = await text('/admin/reviews/item?type=page&id=pg-about', publisher);
    assert.ok(revDetail.includes('Updated About Headline Pending Approval'));
    assert.ok(revDetail.includes('Changes vs Previous Revision'));

    // Publish Now swaps live revision
    assert.equal((await post('/admin/api/pages/pg-about/publish', publisher)).status, 200);
    const afterPub = await db.prepare('SELECT published_revision FROM pages WHERE page_id = ?').get('pg-about');
    assert.equal(afterPub.published_revision, newRev);
  });

  await t.test('4. PROJECT & CAMPAIGN separate Approve vs Publish + feedback comment required', async () => {
    // Project
    const pRes = await post('/admin/api/projects', contributor, {
      title: 'CW Workflow Project',
      slug: 'cw-workflow-project',
      property_type: 'Commercial Office',
      city_region: 'Tempe',
      completion_date: '2026-10-15',
      challenge: 'Lobby refresh needed.',
      agreed_scope: 'Paint and hardware repair.',
      completed_work: 'Completed paint and hardware.',
    });
    assert.equal(pRes.status, 201);
    const { project_id: projId } = await pRes.json();

    assert.equal((await post(`/admin/api/projects/${projId}/submit-review`, contributor)).status, 200);
    assert.ok((await text('/admin/reviews?tab=pending', publisher)).includes('CW Workflow Project'));
    assert.equal((await post(`/admin/api/projects/${projId}/return-draft`, publisher, { review_comment: '' })).status, 422, 'project feedback required');
    assert.equal((await post(`/admin/api/projects/${projId}/return-draft`, publisher, { review_comment: 'Verify client naming approval.' })).status, 200);
    assert.ok((await text(`/admin/projects?view=edit&id=${projId}`, contributor)).includes('Verify client naming approval.'));

    // Contributor fulfills evidence and resubmits -> Approve (stays Unpublished!)
    assert.equal((await post(`/admin/api/projects/${projId}`, contributor, { completion_documented: true, client_permission_verified: true })).status, 200);
    assert.equal((await post(`/admin/api/projects/${projId}/submit-review`, contributor)).status, 200);
    assert.equal((await post(`/admin/api/projects/${projId}/approve`, publisher)).status, 200);
    const prState = await db.prepare('SELECT editorial_state, activation_state FROM projects WHERE project_id = ?').get(projId);
    assert.deepEqual({ ...prState }, { editorial_state: 'Approved', activation_state: 'Unpublished' });

    // Editing substantive copy on Approved (Unpublished) project triggers re-approval!
    const reedit = await post(`/admin/api/projects/${projId}`, contributor, { challenge: 'Lobby and corridor refresh needed.' });
    assert.equal(reedit.status, 200);
    assert.equal((await reedit.json()).reapproval_triggered, true);
    assert.equal((await db.prepare('SELECT editorial_state FROM projects WHERE project_id = ?').get(projId)).editorial_state, 'Draft');

    // Re-submit -> Approve -> Publish
    assert.equal((await post(`/admin/api/projects/${projId}/submit-review`, contributor)).status, 200);
    assert.equal((await post(`/admin/api/projects/${projId}/approve`, publisher)).status, 200);
    assert.equal((await post(`/admin/api/projects/${projId}/publish`, publisher)).status, 200);
    assert.equal((await get('/projects/cw-workflow-project/')).status, 200);

    // Campaign submit -> return -> approve -> schedule
    const cRes = await post('/admin/api/campaigns', editor, {
      internal_title: 'CW Fall Campaign',
      slug: 'cw-fall-campaign',
      placement_slot: 'service_contextual',
      priority: 15,
      start_phoenix: phoenixFromNow(-DAY_MS),
      end_phoenix: phoenixFromNow(14 * DAY_MS),
      heading: 'Fall Exterior Prep',
      summary: 'Schedule exterior upkeep ahead of winter.',
      cta_label: 'Request a Quote',
      cta_destination: '/request-proposal/',
    });
    assert.equal(cRes.status, 201);
    const { campaign_id: campId } = await cRes.json();
    assert.equal((await post(`/admin/api/campaigns/${campId}/submit-review`, editor)).status, 200);
    assert.ok((await text('/admin/reviews?tab=pending', publisher)).includes('CW Fall Campaign'));
    assert.equal((await post(`/admin/api/campaigns/${campId}/return-draft`, publisher, { review_comment: '' })).status, 422);
    assert.equal((await post(`/admin/api/campaigns/${campId}/return-draft`, publisher, { review_comment: 'Add target services.' })).status, 200);
    assert.ok((await text(`/admin/campaigns?edit=${campId}`, editor)).includes('Add target services.'));
    assert.equal((await post(`/admin/api/campaigns/${campId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/campaigns/${campId}/approve`, publisher)).status, 200);
    const cState = await db.prepare('SELECT editorial_state, activation_state FROM campaigns WHERE campaign_id = ?').get(campId);
    assert.deepEqual({ ...cState }, { editorial_state: 'Approved', activation_state: 'Unpublished' });
    assert.ok((await text(`/admin/preview?campaign=${campId}&viewport=desktop`, editor)).includes('Fall Exterior Prep'));
    assert.equal((await post(`/admin/api/campaigns/${campId}/approve-schedule`, publisher)).status, 200);
    assert.equal((await db.prepare('SELECT activation_state FROM campaigns WHERE campaign_id = ?').get(campId)).activation_state, 'Live');

    // Mark all read works for Editor
    assert.equal((await post('/admin/api/content/notifications/read-all', editor)).status, 200);
    const unreadAfter = await db
      .prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'usr-editor-01' AND notification_type LIKE 'content_%' AND read_at IS NULL`)
      .get();
    assert.equal(Number(unreadAfter.c), 0);
  });
});
