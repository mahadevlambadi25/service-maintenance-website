// Project cover image: admin set / upload / replace / remove, gallery independence, rights workflow,
// public 4:3 cards with neutral placeholder and "Representative image" label. Isolated temp database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';

const PROJECT_ID = 'proj-cover-test-01';
const SLUG = 'cover-test-retail-plaza';
const OTHER_ID = 'proj-cover-test-02';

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

test('Project cover image: admin management and public display', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cover-'));
  const { server, db } = await createAppServer({ dbPath: path.join(tmp, 'cover.db'), storageRoot: path.join(tmp, 'storage'), startWorker: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    if (prevS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevS3;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = new Date().toISOString();
  const insertProject = (id, slug, title) =>
    db.prepare(
      `INSERT INTO projects (project_id, slug, title, is_private_test, naming_decision, property_type, city_region, completion_date,
        completion_documented, client_permission_verified, challenge, agreed_scope, delivery_role, self_performed_notes, coordinated_notes,
        operating_constraints, completed_work, verified_result, related_services_json, editorial_state, activation_state, owner_id, updated_at)
       VALUES (?, ?, ?, 0, 'anonymized', 'Retail Centers', 'Mesa', '2026-10-01', 1, 1, 'c', 'Signage upgrade scope', 'In-house', 's', 'co',
        'o', 'w', 'r', '[]', 'Approved', 'Live', 'usr-contributor-01', ?)`
    ).run(id, slug, title, now);
  await insertProject(PROJECT_ID, SLUG, 'Cover Test Retail Plaza');
  await insertProject(OTHER_ID, 'cover-test-other', 'Cover Test Other Project');

  const editor = await loginAs(base, 'editor@smiaz.local');
  const publisher = await loginAs(base, 'publisher@smiaz.local');
  const analyst = await loginAs(base, 'analyst@smiaz.local');
  const post = (who, route, body) =>
    fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': who.csrf, Cookie: who.cookie, Accept: 'application/json' },
      body: JSON.stringify({ csrf_token: who.csrf, ...body }),
    });
  const upload = async (who, file, extra = {}) => {
    const fd = new FormData();
    fd.append('csrf_token', who.csrf);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    fd.append('photos', new Blob([fs.readFileSync(file)], { type: 'image/jpeg' }), path.basename(file));
    const res = await fetch(`${base}/admin/api/media/upload`, { method: 'POST', body: fd, headers: { 'x-csrf-token': who.csrf, Cookie: who.cookie, Accept: 'application/json' } });
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    return data.accepted[0].asset_id;
  };
  const publicList = async () => (await fetch(`${base}/projects/?cb=${Date.now()}${Math.random()}`)).text();
  const publicDetail = async () => (await fetch(`${base}/projects/${SLUG}/?cb=${Date.now()}${Math.random()}`)).text();
  const cardFor = (html) => {
    const i = html.indexOf(`/projects/${SLUG}/`);
    const start = html.lastIndexOf('<article', i);
    return html.slice(start, html.indexOf('</article>', i));
  };
  const cover = async (id = PROJECT_ID) => (await db.prepare('SELECT cover_asset_id FROM projects WHERE project_id = ?').get(id)).cover_asset_id;
  const counts = async () => ({
    inquiries: Number((await db.prepare('SELECT COUNT(*) AS n FROM inquiries').get()).n),
    users: Number((await db.prepare('SELECT COUNT(*) AS n FROM users').get()).n),
    pages: Number((await db.prepare('SELECT COUNT(*) AS n FROM pages').get()).n),
  });
  const before = await counts();

  await t.test('no cover -> neutral 4:3 placeholder on the public card', async () => {
    const card = cardFor(await publicList());
    assert.match(card, /project-cover project-cover--card project-cover--placeholder/);
    assert.doesNotMatch(card, /\/media\//);
  });

  let repId;
  await t.test('upload a representative cover: stored pending with the representative marker', async () => {
    repId = await upload(editor, 'public/assets/prop-retail.jpg', { alt_text: 'Retail plaza exterior', representative_image: '1' });
    const a = await db.prepare('SELECT rights_status, is_public_published, credit FROM media_assets WHERE asset_id = ?').get(repId);
    assert.deepEqual({ ...a }, { rights_status: 'pending', is_public_published: 0, credit: 'Representative image' });
    const plain = await upload(editor, 'public/assets/prop-office.jpg', { representative_image: 'yes-please' });
    assert.equal((await db.prepare('SELECT credit FROM media_assets WHERE asset_id = ?').get(plain)).credit, '', 'only the marker value is accepted');
  });

  await t.test('set cover via dedicated endpoint: pending photo stays private until a Publisher approves', async () => {
    const res = await post(editor, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: repId });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.match(data.message, /after a Publisher approves/);
    assert.equal(await cover(), repId);
    assert.match(cardFor(await publicList()), /project-cover--placeholder/, 'pending cover is not public');

    const edit = await (await fetch(`${base}/admin/projects?view=edit&id=${PROJECT_ID}`, { headers: { Cookie: editor.cookie } })).text();
    assert.match(edit, /id="project-cover-section"/);
    assert.match(edit, /Project Cover Image/);
    assert.match(edit, /cover-editor__status--pending/);
    assert.match(edit, new RegExp(`value="${repId}"[^>]*selected`));
    assert.match(edit, /id="sp-cover-upload-btn"/);
    assert.match(edit, /id="sp-cover-remove"/);
  });

  await t.test('publisher approval publishes the cover of a Live project; card shows 4:3 image + label', async () => {
    const v0 = Number((await db.prepare('SELECT cache_version FROM scheduler_health WHERE id = 1').get()).cache_version);
    assert.equal((await post(publisher, `/admin/api/media/${repId}/approve-rights`, {})).status, 200);
    const a = await db.prepare('SELECT rights_status, is_public_published, public_derivative_key FROM media_assets WHERE asset_id = ?').get(repId);
    assert.equal(a.rights_status, 'approved');
    assert.equal(Number(a.is_public_published), 1);
    assert.ok(Number((await db.prepare('SELECT cache_version FROM scheduler_health WHERE id = 1').get()).cache_version) > v0, 'public cache bumped');
    const card = cardFor(await publicList());
    assert.match(card, /<figure class="project-cover project-cover--card">/);
    assert.ok(card.includes(`/media/${a.public_derivative_key}`));
    assert.match(card, /object-fit:cover/);
    assert.match(card, /project-cover__label">Representative image</);
    const img = await fetch(`${base}/media/${a.public_derivative_key}`);
    assert.equal(img.status, 200);
    const detail = await publicDetail();
    assert.match(detail, /project-cover project-cover--hero/);
    assert.ok(detail.includes(`/media/${a.public_derivative_key}`));
    // Professional detail layout: overview steps from the project's own fields, facts sidebar, quote + call
    assert.ok(detail.includes('Project overview') && detail.includes('Signage upgrade scope'));
    assert.ok(detail.includes('Project facts') && detail.includes('<dt>Property type</dt><dd>Retail Centers</dd>'));
    const facts = detail.slice(detail.indexOf('class="project-facts"'));
    assert.ok(facts.includes('Discuss a similar scope') && facts.includes('href="tel:'), 'facts sidebar has quote + call actions');
    const res = await fetch(`${base}/projects/`);
    assert.match(res.headers.get('cache-control') || '', /max-age=60/);
  });

  let galleryAsset;
  await t.test('gallery photo can be set as cover; gallery and cover stay independent', async () => {
    galleryAsset = await upload(editor, 'public/assets/prop-portfolio.jpg', { alt_text: 'Plaza parking lot' });
    assert.equal((await post(publisher, `/admin/api/media/${galleryAsset}/approve-rights`, {})).status, 200);
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}/gallery`, { asset_id: galleryAsset, caption: '', alt_text: 'Plaza parking lot' })).status < 300, true);
    const galleryBefore = Number((await db.prepare('SELECT COUNT(*) AS n FROM project_gallery_items WHERE project_id = ?').get(PROJECT_ID)).n);
    const edit = await (await fetch(`${base}/admin/projects?view=edit&id=${PROJECT_ID}&tab=photos`, { headers: { Cookie: editor.cookie } })).text();
    assert.ok(edit.includes(`/cover?asset_id=${galleryAsset}`), 'Set as Cover action rendered on the gallery item');
    // js-action-btn posts only the CSRF token; asset_id travels in the query string
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}/cover?asset_id=${galleryAsset}`, {})).status, 200);
    assert.equal(await cover(), galleryAsset);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM project_gallery_items WHERE project_id = ?').get(PROJECT_ID)).n), galleryBefore);
    assert.equal(Number((await db.prepare('SELECT is_public_published FROM media_assets WHERE asset_id = ?').get(galleryAsset)).is_public_published), 1);
    const card = cardFor(await publicList());
    assert.doesNotMatch(card, /Representative image/, 'own project photo has no representative label');
  });

  await t.test('Save Changes persists the selected cover (replace) and rejects withdrawn photos', async () => {
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}`, { title: 'Cover Test Retail Plaza', cover_asset_id: repId })).status, 200);
    assert.equal(await cover(), repId);
    const edit = await (await fetch(`${base}/admin/projects?view=edit&id=${PROJECT_ID}`, { headers: { Cookie: editor.cookie } })).text();
    assert.match(edit, new RegExp(`value="${repId}"[^>]*selected`), 'selection survives a refresh');

    const withdrawn = await upload(editor, 'public/assets/hero-building.jpg');
    assert.equal((await post(publisher, `/admin/api/media/${withdrawn}/withdraw`, {})).status, 200);
    const r1 = await post(editor, `/admin/api/projects/${PROJECT_ID}`, { cover_asset_id: withdrawn });
    assert.equal(r1.status, 422);
    const r2 = await post(editor, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: withdrawn });
    assert.equal(r2.status, 422);
    const r3 = await post(editor, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: 'does-not-exist' });
    assert.equal(r3.status, 422);
    assert.equal(await cover(), repId, 'cover unchanged after rejected attempts');
    assert.ok(!edit.includes(`value="${withdrawn}"`));
  });

  await t.test('remove cover via Save Changes -> placeholder; gallery untouched', async () => {
    const gal = Number((await db.prepare('SELECT COUNT(*) AS n FROM project_gallery_items WHERE project_id = ?').get(PROJECT_ID)).n);
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}`, { cover_asset_id: '' })).status, 200);
    assert.equal(await cover(), null);
    assert.match(cardFor(await publicList()), /project-cover--placeholder/);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM project_gallery_items WHERE project_id = ?').get(PROJECT_ID)).n), gal);
    // remove via dedicated endpoint (empty asset_id) is also accepted
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: repId })).status, 200);
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: '' })).status, 200);
    assert.equal(await cover(), null);
  });

  await t.test('representative gallery photos are labelled on the case study', async () => {
    assert.equal((await post(editor, `/admin/api/projects/${PROJECT_ID}/gallery`, { asset_id: repId, caption: '', alt_text: 'Retail plaza exterior' })).status < 300, true);
    const detail = await publicDetail();
    const gallery = detail.slice(detail.indexOf('id="gallery-heading"'));
    assert.match(gallery, /gallery-media[\s\S]*project-cover__label">Representative image</);
    assert.equal((gallery.match(/project-cover__label/g) || []).length, 1, 'only the representative photo is labelled');
  });

  await t.test('permissions preserved; unrelated data unchanged', async () => {
    assert.equal((await post(analyst, `/admin/api/projects/${PROJECT_ID}/cover`, { asset_id: repId })).status, 403);
    assert.equal((await post(editor, `/admin/api/media/${repId}/approve-rights`, {})).status, 403, 'editors still cannot approve rights');
    assert.equal(await cover(OTHER_ID), null);
    assert.deepEqual(await counts(), before);
    const audit = await db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE object_id = ? AND action IN ('set_cover_image','remove_cover_image')`).get(PROJECT_ID);
    assert.ok(Number(audit.n) >= 3, 'cover changes are audited');
  });
});
