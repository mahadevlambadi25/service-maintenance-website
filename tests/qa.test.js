// Pre-staging comprehensive QA: roles, CMS workflow, projects, campaigns, articles, analytics,
// quote routing, SEO/sitemap/redirects, broken links, catalog launch/rollback, content
// corrections and production demo-account safety. Isolated temporary databases only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { utcIsoToPhoenixInput } from '../src/lib/time.js';
import { ROLES, SERVICE_FAMILIES, isProductionEnvironment } from '../src/config.js';
import { getDb } from '../src/db/database.js';
import { CONTENT_CORRECTIONS, DEMO_USERS, applyContentCorrections, seedDatabase } from '../src/db/seed.js';
import { createAppServer } from '../src/server.js';
import { ROLE_PERMISSION_MAP, PERMISSIONS as P } from '../src/services/auth.js';
import { runScheduleEvaluation } from '../src/services/campaign-engine.js';
import { CATALOG_PAGE_IDS, LEGACY_SERVICE_MAP, SERVICE_CATEGORIES } from '../src/content/service-catalog.js';

// This suite exercises the preserved, optional Freshsales adapter path, so it opts in explicitly.
// The default (internal CRM, no external delivery) is covered by tests/crm.test.js.
process.env.CRM_PROVIDER = 'freshsales';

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

// Admin page guards exactly as implemented in src/routes/admin-pages.js
const ADMIN_PAGE_GUARDS = {
  '/admin/pages': [P.VIEW_CONTENT, P.EDIT_CONTENT],
  '/admin/campaigns': [P.MANAGE_CAMPAIGNS, P.PUBLISH_CAMPAIGNS],
  '/admin/projects': [P.EDIT_PROJECTS, P.UPLOAD_PROJECT_MEDIA, P.PUBLISH_PROJECTS],
  '/admin/jobs': [P.MANAGE_VACANCIES, P.REVIEW_APPLICATIONS],
  '/admin/crm': [P.MANAGE_LEADS_CRM], // internal CRM (legacy /admin/leads redirects here)
  '/admin/reviews': [P.APPROVE_CONTENT, P.PUBLISH_CONTENT, P.VIEW_AUDIT],
  '/admin/analytics': [P.VIEW_ANALYTICS, P.MANAGE_LEADS_CRM, P.MANAGE_VACANCIES, P.REVIEW_APPLICATIONS],
  '/admin/users': [P.MANAGE_USERS],
  '/admin/settings': [P.MANAGE_SETTINGS, P.MANAGE_BACKUPS, P.MANAGE_USERS],
};

const EXPECTED_ROLE_PERMISSIONS = {
  [ROLES.PLATFORM_ADMIN]: [P.VIEW_CONTENT, P.MANAGE_USERS, P.MANAGE_SETTINGS, P.MANAGE_LEADS_CRM, P.VIEW_ANALYTICS, P.VIEW_AUDIT, P.MANAGE_BACKUPS],
  [ROLES.CONTENT_EDITOR]: [P.VIEW_CONTENT, P.EDIT_CONTENT, P.MANAGE_CAMPAIGNS, P.EDIT_PROJECTS, P.UPLOAD_PROJECT_MEDIA],
  [ROLES.APPROVER_PUBLISHER]: [P.VIEW_CONTENT, P.EDIT_CONTENT, P.APPROVE_CONTENT, P.PUBLISH_CONTENT, P.MANAGE_CAMPAIGNS, P.PUBLISH_CAMPAIGNS, P.EDIT_PROJECTS, P.UPLOAD_PROJECT_MEDIA, P.PUBLISH_PROJECTS, P.VIEW_AUDIT],
  [ROLES.HIRING_OWNER]: [P.MANAGE_VACANCIES, P.REVIEW_APPLICATIONS, P.EXPORT_APPLICATIONS],
  [ROLES.HIRING_REVIEWER]: [P.REVIEW_APPLICATIONS],
  [ROLES.PROJECT_CONTRIBUTOR]: [P.EDIT_PROJECTS, P.UPLOAD_PROJECT_MEDIA],
  [ROLES.ANALYST]: [P.VIEW_ANALYTICS],
};

test('QA-ENV: production detection and permission matrix unchanged (7 roles)', () => {
  assert.equal(isProductionEnvironment({ NODE_ENV: 'production' }), true);
  assert.equal(isProductionEnvironment({ VERCEL_ENV: 'production' }), true);
  assert.equal(isProductionEnvironment({ APP_ENV: 'production' }), true);
  assert.equal(isProductionEnvironment({ NODE_ENV: 'development', APP_ENV: 'staging' }), false);
  assert.equal(Object.keys(ROLE_PERMISSION_MAP).length, 7);
  for (const [role, perms] of Object.entries(EXPECTED_ROLE_PERMISSIONS)) {
    assert.deepEqual([...ROLE_PERMISSION_MAP[role]].sort(), [...perms].sort(), `permissions changed for ${role}`);
  }
});

test('QA-SECURITY: production never seeds demo accounts; admin:create bootstrap works', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-qa-prod-'));
  const dbPath = path.join(tmp, 'prod.db');
  const prev = process.env.NODE_ENV;
  const db = await getDb(dbPath);
  try {
    process.env.NODE_ENV = 'production';
    await seedDatabase(db);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM users').get()).c), 0);
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
    await db.close();
  }

  const runCli = (args, extraEnv = {}) =>
    spawnSync(process.execPath, ['scripts/admin-recovery.mjs', ...args], {
      env: { ...process.env, DATABASE_URL: '', DATABASE_URL_UNPOOLED: '', DB_PATH: dbPath, ...extraEnv },
      encoding: 'utf8',
    });
  const demoPw = runCli(['--create-admin', '--email', 'owner@example.com', '--name', 'Site Owner', '--password-env', 'QA_PW', '--confirm-create'], { QA_PW: 'SM-Staff-2026!' });
  assert.notEqual(demoPw.status, 0);
  const noConfirm = runCli(['--create-admin', '--email', 'owner@example.com', '--name', 'Site Owner', '--password-env', 'QA_PW'], { QA_PW: 'Str0ng-Unique-Passphrase!' });
  assert.notEqual(noConfirm.status, 0);
  const ok = runCli(['--create-admin', '--email', 'owner@example.com', '--name', 'Site Owner', '--password-env', 'QA_PW', '--confirm-create'], { QA_PW: 'Str0ng-Unique-Passphrase!' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes('Sign in at /admin/login'));
  assert.equal(ok.stdout.includes('Str0ng-Unique-Passphrase!'), false);
  const dup = runCli(['--create-admin', '--email', 'owner@example.com', '--name', 'Site Owner', '--password-env', 'QA_PW', '--confirm-create'], { QA_PW: 'Str0ng-Unique-Passphrase!' });
  assert.notEqual(dup.status, 0);

  const check = await getDb(dbPath);
  const users = await check.prepare('SELECT email, role FROM users').all();
  await check.close();
  assert.deepEqual(users.map((u) => ({ ...u })), [{ email: 'owner@example.com', role: ROLES.PLATFORM_ADMIN }]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('QA-GUARDS: no accidental production writes from local runs; startup never runs content migrations', async () => {
  const { isProductionDatabaseTarget, assertSafeDatabaseTarget } = await import('../src/config.js');
  // Fake, unresolvable hosts only — even a broken guard could never reach a real database.
  const fakeProd = 'postgresql://u:p@ep-fake-prod-123456-pooler.invalid.example/neondb';
  assert.equal(isProductionDatabaseTarget({ DATABASE_URL: fakeProd, NEON_BRANCH: 'production' }), true);
  assert.equal(isProductionDatabaseTarget({ DATABASE_URL: fakeProd, NEON_BRANCH: 'dev-local', PRODUCTION_DATABASE_HOSTS: 'ep-fake-prod-123456' }), true);
  assert.equal(isProductionDatabaseTarget({ DATABASE_URL: fakeProd, NEON_BRANCH: 'dev-local' }), false);
  assert.equal(isProductionDatabaseTarget({ DATABASE_URL: '', NEON_BRANCH: 'production' }), false);
  assert.throws(() => assertSafeDatabaseTarget('test', { DATABASE_URL: fakeProd, NEON_BRANCH: 'production' }), /REFUSED/);
  assert.doesNotThrow(() => assertSafeDatabaseTarget('test', { DATABASE_URL: fakeProd, NEON_BRANCH: 'production', NODE_ENV: 'production' }));
  assert.doesNotThrow(() => assertSafeDatabaseTarget('test', { DATABASE_URL: fakeProd, NEON_BRANCH: 'production', ALLOW_PRODUCTION_DATABASE: 'true' }));

  const run = (args, extraEnv) =>
    spawnSync(process.execPath, args, {
      env: { ...process.env, DATABASE_URL: fakeProd, DATABASE_URL_UNPOOLED: fakeProd, NODE_ENV: 'development', PORT: '0', ...extraEnv },
      encoding: 'utf8',
      timeout: 20000,
    });
  const migrate = run(['src/db/migrate.js'], { NEON_BRANCH: 'production' });
  assert.equal(migrate.status, 2, migrate.stderr);
  assert.ok(migrate.stdout.includes('[PRODUCTION]') && migrate.stderr.includes('REFUSED'));
  const migrateListed = run(['src/db/migrate.js'], { NEON_BRANCH: 'dev-local', PRODUCTION_DATABASE_HOSTS: 'ep-fake-prod-123456' });
  assert.equal(migrateListed.status, 2);
  const seed = run(['src/db/seed.js'], { NEON_BRANCH: 'production' });
  assert.equal(seed.status, 2);
  const start = run(['src/server.js'], { NEON_BRANCH: 'production' });
  assert.notEqual(start.status, 0);
  assert.ok(start.stderr.includes('REFUSED (application startup)'), start.stderr);
  assert.equal(start.stdout.includes('listening'), false);

  // Existing database: startup must not re-add catalog drafts; the explicit migrate command does.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-qa-guard-'));
  const dbPath = path.join(tmp, 'guard.db');
  const first = await createAppServer({ dbPath, storageRoot: path.join(tmp, 'storage'), startWorker: false });
  await first.db.prepare(`DELETE FROM pages WHERE page_id = ?`).run(CATALOG_PAGE_IDS[0]);
  await first.db.close();
  const second = await createAppServer({ dbPath, storageRoot: path.join(tmp, 'storage'), startWorker: false });
  assert.equal(await second.db.prepare('SELECT page_id FROM pages WHERE page_id = ?').get(CATALOG_PAGE_IDS[0]), undefined);
  await second.db.close();
  const explicit = spawnSync(process.execPath, ['src/db/migrate.js'], {
    env: { ...process.env, DATABASE_URL: '', DATABASE_URL_UNPOOLED: '', NEON_BRANCH: '', DB_PATH: dbPath, NODE_ENV: 'development' },
    encoding: 'utf8',
  });
  assert.equal(explicit.status, 0, explicit.stderr);
  const check = await getDb(dbPath);
  const restored = await check.prepare('SELECT editorial_state, activation_state FROM pages WHERE page_id = ?').get(CATALOG_PAGE_IDS[0]);
  await check.close();
  assert.deepEqual({ ...restored }, { editorial_state: 'Draft', activation_state: 'Unpublished' });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('QA-PREVIEW-SAFETY: previews never use production DB; kill switch blocks all external delivery', async () => {
  const { assertSafeDatabaseTarget } = await import('../src/config.js');
  const fakeProd = 'postgresql://u:p@ep-fake-prod-123456-pooler.invalid.example/neondb';
  const fakeStaging = 'postgresql://u:p@ep-fake-staging-654321-pooler.invalid.example/neondb';
  const preview = { NODE_ENV: 'production', VERCEL_ENV: 'preview', PRODUCTION_DATABASE_HOSTS: 'ep-fake-prod-123456' };
  assert.throws(() => assertSafeDatabaseTarget('test', { ...preview, DATABASE_URL: fakeProd, NEON_BRANCH: 'staging' }), /PREVIEW/);
  assert.throws(() => assertSafeDatabaseTarget('test', { ...preview, DATABASE_URL: fakeStaging, NEON_BRANCH: 'production' }), /PREVIEW/);
  assert.throws(() => assertSafeDatabaseTarget('test', { ...preview, DATABASE_URL: fakeProd, ALLOW_PRODUCTION_DATABASE: 'true' }), /PREVIEW/);
  assert.doesNotThrow(() => assertSafeDatabaseTarget('test', { ...preview, DATABASE_URL: fakeStaging, NEON_BRANCH: 'staging-preview' }));
  assert.doesNotThrow(() => assertSafeDatabaseTarget('test', { NODE_ENV: 'production', VERCEL_ENV: 'production', DATABASE_URL: fakeProd, NEON_BRANCH: 'production' }));

  const { deliverInquiryToFreshsales, setCrmFetch } = await import('../src/services/crm-adapter.js');
  const { sendEmailViaMicrosoftGraph, setMailerFetch, clearMailerTokenCache } = await import('../src/services/mailer.js');
  const keys = ['DISABLE_EXTERNAL_DELIVERY', 'FRESHSALES_DOMAIN', 'FRESHSALES_API_KEY', 'MS_GRAPH_TENANT_ID', 'MS_GRAPH_CLIENT_ID', 'MS_GRAPH_CLIENT_SECRET', 'M365_SENDER', 'NODE_ENV'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  let outbound = 0;
  setCrmFetch(async () => { outbound += 1; return new Response('{}', { status: 200 }); });
  setMailerFetch(async () => { outbound += 1; return new Response('{}', { status: 200 }); });
  try {
    Object.assign(process.env, {
      DISABLE_EXTERNAL_DELIVERY: 'true', FRESHSALES_DOMAIN: 'real.myfreshworks.com', FRESHSALES_API_KEY: 'k',
      MS_GRAPH_TENANT_ID: 't', MS_GRAPH_CLIENT_ID: 'c', MS_GRAPH_CLIENT_SECRET: 's', M365_SENDER: 'n@example.com', NODE_ENV: 'production',
    });
    clearMailerTokenCache();
    const crm = await deliverInquiryToFreshsales({
      inquiry: { inquiry_id: 'inq-kill-switch-0001', routing_queue: 'q', service_family: 'hvac-mechanical', inquiry_kind: 'new_business', classification: 'valid', payload_json: '{}', attribution_json: '{}' },
      account: { account_id: 'acct-kill-switch-01', organization_name: 'X' },
      contact: { contact_id: 'cont-kill-switch-01', name: 'Y', email: 'y@example.com' },
      property: null,
    });
    assert.equal(crm.ok, false);
    const mail = await sendEmailViaMicrosoftGraph({ to: 'someone@example.com', subject: 's', bodyText: 'b' });
    assert.equal(mail.ok, false);
    assert.equal(outbound, 0, 'no outbound request may be made while the kill switch is on');
  } finally {
    setCrmFetch(null);
    setMailerFetch(null);
    clearMailerTokenCache();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('QA: full platform walkthrough (isolated database)', async (t) => {
  const prevDisableS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-qa-'));
  // TEST_USE_PG=1 runs the walkthrough against the (non-production, freshly created) DATABASE_URL.
  const { server, db } = await createAppServer({ dbPath: process.env.TEST_USE_PG === '1' ? null : path.join(tmpDir, 'qa.db'), storageRoot: path.join(tmpDir, 'storage'), startWorker: false });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    if (prevDisableS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevDisableS3;
    server.closeAllConnections(); // drop keep-alive sockets left by fetch so close() cannot hang
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const get = (route, cookie) => fetch(`${baseUrl}${route}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  const text = async (route, cookie) => (await get(route, cookie)).text();
  const post = (route, auth, body = {}) =>
    fetch(`${baseUrl}${route}`, {
      method: 'POST',
      headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
      body: JSON.stringify({ csrf_token: auth.csrf, ...body }),
    });
  const sessions = {};
  for (const u of DEMO_USERS) sessions[u.role] = await loginAs(baseUrl, u.email);
  const editor = sessions[ROLES.CONTENT_EDITOR];
  const publisher = sessions[ROLES.APPROVER_PUBLISHER];

  // Internal link crawler: every reachable public URL must resolve (<400) without console-level breakage
  async function crawl(label) {
    const seen = new Set();
    const queue = ['/', '/services/', '/properties/', '/projects/', '/careers/', '/request-proposal/', '/sitemap.xml'];
    const broken = [];
    while (queue.length && seen.size < 400) {
      const route = queue.shift();
      if (seen.has(route)) continue;
      seen.add(route);
      let res = await get(route);
      let finalRoute = route;
      for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop++) {
        const loc = new URL(res.headers.get('location'), baseUrl);
        finalRoute = loc.pathname + loc.search;
        res = await get(finalRoute);
      }
      if (res.status >= 400) {
        broken.push(`${route} -> ${res.status}`);
        continue;
      }
      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('text/html')) continue;
      const html = await res.text();
      for (const m of html.matchAll(/(?:href|src)="(\/[^"#]*)(?:#[^"]*)?"/g)) {
        const target = m[1].replace(/&amp;/g, '&');
        if (target.startsWith('/admin') || target.startsWith('/api/') || target.startsWith('//')) continue;
        if (!seen.has(target)) queue.push(target);
      }
    }
    assert.deepEqual(broken, [], `${label}: broken internal links`);
    return seen.size;
  }

  await t.test('ROLES: every role sees exactly the admin areas its permissions allow', async () => {
    for (const [role, auth] of Object.entries(sessions)) {
      const perms = new Set(ROLE_PERMISSION_MAP[role]);
      for (const [route, needed] of Object.entries(ADMIN_PAGE_GUARDS)) {
        const allowed = needed.some((perm) => perms.has(perm));
        const res = await get(route, auth.cookie);
        if (allowed) assert.equal(res.status, 200, `${role} should access ${route}`);
        else assert.ok([302, 403].includes(res.status), `${role} must be denied ${route} (got ${res.status})`);
      }
      const pub = await post(`/admin/api/pages/${CATALOG_PAGE_IDS[0]}/publish`, auth);
      if (!perms.has(P.PUBLISH_CONTENT)) {
        assert.equal(pub.status, 403, `${role} denied catalog publish`);
      } else {
        // Strict workflow: unapproved Draft cannot be published even with PUBLISH_CONTENT (409)
        assert.equal(pub.status, 409, `${role} must approve before publishing Draft`);
      }
    }
  });

  await t.test('CMS WORKFLOW: editor draft -> review -> approver return -> resubmit -> approve -> publisher publish', async () => {
    const pageId = 'pg-svc-hvac-mechanical';
    const page = await db.prepare('SELECT * FROM pages WHERE page_id = ?').get(pageId);
    const draft = await post(`/admin/api/pages/${pageId}/draft`, editor, {
      expected_revision: page.current_revision,
      hero_summary: 'QA edited summary for HVAC & Mechanical.',
    });
    assert.equal(draft.status, 200);
    assert.equal((await post(`/admin/api/pages/${pageId}/publish`, editor)).status, 403);
    assert.equal((await post(`/admin/api/pages/${pageId}/submit-review`, editor)).status, 200);
    assert.equal((await db.prepare('SELECT editorial_state FROM pages WHERE page_id = ?').get(pageId)).editorial_state, 'In review');
    assert.equal((await post(`/admin/api/pages/${pageId}/return-draft`, publisher, { review_comment: '' })).status, 422);
    assert.equal((await post(`/admin/api/pages/${pageId}/return-draft`, publisher, { review_comment: 'Tighten wording.' })).status, 200);
    assert.equal((await db.prepare('SELECT editorial_state FROM pages WHERE page_id = ?').get(pageId)).editorial_state, 'Draft');
    assert.equal((await post(`/admin/api/pages/${pageId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/pages/${pageId}/approve`, publisher)).status, 200);
    assert.equal((await post(`/admin/api/pages/${pageId}/publish`, publisher)).status, 200);
    const live = await text('/services/hvac-mechanical/');
    assert.ok(live.includes('QA edited summary for HVAC &amp; Mechanical.'));
    const audit = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'publish_page' AND object_id = ?`).get(pageId);
    assert.ok(Number(audit.c) >= 1);
  });

  await t.test('PROJECTS: create (wizard API) with services, edit, publish gate, association', async () => {
    const create = await post('/admin/api/projects', editor, {
      title: 'QA Lighting Retrofit', slug: 'qa-lighting-retrofit', property_type: 'HOA / Community Common Areas',
      city_region: 'Mesa', completion_date: '2026-10-01', challenge: 'Dim common-area lighting.',
      agreed_scope: 'LED conversion.', completed_work: 'Converted fixtures.', related_services: ['electrical-lighting', 'bogus'],
    });
    assert.equal(create.status, 201);
    const { project_id: projectId } = await create.json();
    const row = await db.prepare('SELECT related_services_json FROM projects WHERE project_id = ?').get(projectId);
    assert.deepEqual(JSON.parse(row.related_services_json), ['electrical-lighting']);
    assert.equal((await post(`/admin/api/projects/${projectId}`, editor, { related_services: ['electrical-lighting', 'day-porter'], verified_result: 'Brighter walkways.' })).status, 200);
    assert.equal((await post(`/admin/api/projects/${projectId}/publish`, publisher)).status, 409); // approval gate first
    assert.equal((await post(`/admin/api/projects/${projectId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/projects/${projectId}/approve`, publisher)).status, 200);
    assert.equal((await post(`/admin/api/projects/${projectId}/publish`, publisher)).status, 422); // evidence gate
    await post(`/admin/api/projects/${projectId}`, editor, { completion_documented: true, client_permission_verified: true });
    assert.equal((await post(`/admin/api/projects/${projectId}/publish`, editor)).status, 403);
    assert.equal((await post(`/admin/api/projects/${projectId}/publish`, publisher)).status, 200);
    assert.equal((await get('/projects/qa-lighting-retrofit/')).status, 200);
    const legacyPorter = await text('/services/day-porter/'); // pre-launch: legacy page shows equivalent project
    assert.ok(legacyPorter.includes('QA Lighting Retrofit'));
  });

  await t.test('CAMPAIGNS + ARTICLES: catalog pickers validated; contextual campaign follows mapping', async () => {
    const create = await post('/admin/api/campaigns', editor, {
      internal_title: 'QA Porter Push', slug: 'qa-porter-push', placement_slot: 'service_contextual', priority: 20,
      start_phoenix: phoenixFromNow(-DAY_MS), end_phoenix: phoenixFromNow(30 * DAY_MS),
      heading: 'QA Porter Seasonal Note', summary: 'Seasonal porter scheduling.', cta_label: 'Request a Quote',
      cta_destination: '/request-proposal/', target_service_slugs: ['/services/day-porter/', '/evil/'],
    });
    assert.equal(create.status, 201);
    const { campaign_id: campaignId } = await create.json();
    const camp = await db.prepare('SELECT target_service_slugs_json FROM campaigns WHERE campaign_id = ?').get(campaignId);
    assert.deepEqual(JSON.parse(camp.target_service_slugs_json), ['/services/day-porter/']);
    assert.equal((await post(`/admin/api/campaigns/${campaignId}/approve-schedule`, editor)).status, 403);
    assert.equal((await post(`/admin/api/campaigns/${campaignId}/approve-schedule`, publisher)).status, 409);
    assert.equal((await post(`/admin/api/campaigns/${campaignId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/campaigns/${campaignId}/approve`, publisher)).status, 200);
    assert.equal((await post(`/admin/api/campaigns/${campaignId}/approve-schedule`, publisher)).status, 200);
    await runScheduleEvaluation(db, new Date());
    assert.ok((await text('/services/day-porter/')).includes('QA Porter Seasonal Note'));

    const art = await post('/admin/api/articles', editor, {
      title: 'QA HVAC Checklist', slug: 'qa-hvac-checklist', buyer_target: 'Property managers',
      related_service: 'hvac-mechanical', summary: 'Seasonal HVAC checklist.', body_html: '<p>Checklist.</p>', sources_note: 'QA',
    });
    assert.equal(art.status, 201);
    const { article_id: articleId } = await art.json();
    assert.equal((await db.prepare('SELECT related_service FROM articles WHERE article_id = ?').get(articleId)).related_service, 'hvac-mechanical');
    const bad = await post(`/admin/api/articles/${articleId}`, editor, { related_service: 'landscaping' });
    assert.equal(bad.status, 200);
    assert.equal((await db.prepare('SELECT related_service FROM articles WHERE article_id = ?').get(articleId)).related_service, null);
    assert.equal((await post(`/admin/api/articles/${articleId}/submit-review`, editor)).status, 200);
    assert.equal((await post(`/admin/api/articles/${articleId}/approve`, publisher)).status, 200);
    assert.equal((await post(`/admin/api/articles/${articleId}/publish`, publisher)).status, 200);
    assert.equal((await get('/insights/qa-hvac-checklist/')).status, 200);
  });

  await t.test('QUOTE FORMS: every service id validates and routes to its queue; HOA; validation errors', async () => {
    let i = 0;
    for (const family of SERVICE_FAMILIES) {
      i += 1;
      const res = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: `qa-route-${i}`, name: 'Quinn Test', company: 'QA Holdings', preferred_contact_method: 'telephone',
          telephone: '+1 480 555 0100', property_city_or_zip: 'Tempe 85281', property_type: i % 2 ? 'hoa' : 'office',
          service_needed: family.id, description: 'QA routing check.',
        }),
      });
      assert.equal(res.status, 201, `submit ${family.id}`);
      const { inquiry_id: id } = await res.json();
      const row = await db.prepare('SELECT service_family, routing_queue FROM inquiries WHERE inquiry_id = ?').get(id);
      assert.equal(row.service_family, family.id);
      assert.equal(row.routing_queue, family.queue, `queue for ${family.id}`);
    }
    for (const [label, patch] of [
      ['missing name', { name: '' }],
      ['bad email', { preferred_contact_method: 'email', email: 'nope' }],
      ['missing location', { property_city_or_zip: '' }],
      ['unknown service', { service_needed: 'irrigation' }],
      ['unknown property type', { property_type: 'castle' }],
    ]) {
      const res = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: `qa-bad-${label}`, name: 'Quinn', company: 'QA', preferred_contact_method: 'telephone',
          telephone: '+1 480 555 0100', property_city_or_zip: 'Tempe', service_needed: 'hvac-mechanical', ...patch,
        }),
      });
      assert.equal(res.status, 422, label);
    }
  });

  await t.test('ANALYTICS: historical legacy-id inquiries roll up with catalog ids', async () => {
    const analyst = sessions[ROLES.ANALYST];
    const html = await text('/admin/analytics', analyst.cookie);
    assert.ok(html.includes('Inquiry Funnel by Master Service Catalog Category'));
    // inquiries from the routing test: legacy day-porter + recurring-property-care + catalog cleaning-day-porter
    const m = html.match(/01 Day Porter, Janitorial &amp; Commercial Cleaning<\/td><td><small class="muted">([^<]+)<\/small><\/td><td>(\d+)<\/td>/);
    assert.ok(m, 'category row present');
    assert.ok(m[1].includes('day-porter') && m[1].includes('cleaning-day-porter'));
    assert.ok(Number(m[2]) >= 3);
  });

  await t.test('CONTENT: no landscaping/irrigation service claims; correction migration idempotent', async () => {
    for (const route of ['/', '/services/', '/services/day-porter/', '/services/recurring-property-care/', '/properties/']) {
      const html = await text(route);
      assert.equal(/landscaping|irrigation/i.test(html), false, route);
    }
    assert.ok((await text('/services/day-porter/')).includes('landscape-area litter removal'));
    // Simulate a database seeded before the fix, then run the correction twice
    for (const c of CONTENT_CORRECTIONS) {
      const pg = await db.prepare('SELECT published_revision FROM pages WHERE page_id = ?').get(c.pageId);
      const rev = await db.prepare(`SELECT revision_id, ${c.field} AS v FROM page_revisions WHERE page_id = ? AND revision_number = ?`).get(c.pageId, pg.published_revision);
      await db.prepare(`UPDATE page_revisions SET ${c.field} = ? WHERE revision_id = ?`).run(rev.v.split(c.to).join(c.from), rev.revision_id);
    }
    assert.ok(/landscaping/i.test(await text('/services/recurring-property-care/')));
    assert.equal(await applyContentCorrections(db), 3);
    assert.equal(await applyContentCorrections(db), 0);
    assert.equal(/landscaping/i.test(await text('/services/recurring-property-care/')), false);
    const audits = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'content_correction_no_landscaping'`).get();
    assert.equal(Number(audits.c), 3);
  });

  await t.test('SEO PRE-LAUNCH: sitemap URLs resolve, robots, legacy redirects, link crawl', async () => {
    const robots = await text('/robots.txt');
    assert.ok(robots.includes('Disallow: /admin/'));
    const sitemap = await text('/sitemap.xml');
    assert.ok(sitemap.startsWith('<?xml'));
    for (const m of sitemap.matchAll(/<loc>[^<]*?(\/[^<]*)<\/loc>/g)) {
      const route = new URL(m[1], baseUrl).pathname;
      assert.equal((await get(route)).status, 200, `sitemap ${route}`);
    }
    assert.equal(sitemap.includes('/services/electrical-lighting/'), false); // drafts excluded (hvac published above is allowed)
    for (const [oldPath, dest] of [['/day-porter-services', '/services/day-porter/'], ['/contact-us', '/contact/']]) {
      const r = await get(oldPath);
      assert.equal(r.status, 301);
      assert.equal(r.headers.get('location'), dest);
    }
    const crawled = await crawl('pre-launch');
    assert.ok(crawled > 20);
  });

  await t.test('LAUNCH: 15 service pages (content, quote CTA, SEO), redirects, crawl', async () => {
    for (const pageId of CATALOG_PAGE_IDS) {
      const row = await db.prepare('SELECT editorial_state, activation_state FROM pages WHERE page_id = ?').get(pageId);
      if (row.activation_state === 'Live' && row.editorial_state === 'Approved') continue;
      if (row.editorial_state === 'Draft') assert.equal((await post(`/admin/api/pages/${pageId}/submit-review`, editor)).status, 200);
      if (row.editorial_state !== 'Approved') assert.equal((await post(`/admin/api/pages/${pageId}/approve`, publisher)).status, 200);
      assert.equal((await post(`/admin/api/pages/${pageId}/publish`, publisher)).status, 200);
    }
    for (const c of SERVICE_CATEGORIES) {
      const html = await text(c.slug);
      assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${c.slug} single h1`);
      assert.ok(html.includes(`<link rel="canonical" href="`) && html.includes(`${c.slug}">`), `${c.slug} canonical`);
      assert.ok(/<title>[^<]+\| Service Maintenance<\/title>/.test(html), `${c.slug} title`);
      assert.ok(html.includes('"@type":"Service"'), `${c.slug} JSON-LD`);
      assert.ok(html.includes(`/request-proposal/?service=${c.id}`) && html.includes('Request a Quote'), `${c.slug} quote`);
      for (const sec of c.sections) {
        assert.ok(html.includes(sec.heading.replace(/&/g, '&amp;')), `${c.slug} heading ${sec.heading}`);
        for (const item of sec.items) {
          const enc = item.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
          assert.ok(html.includes(enc) || html.includes(item), `${c.slug} item: ${item}`);
        }
      }
      assert.equal(/landscaping|irrigation/i.test(html), false, `${c.slug} landscaping`);
    }
    for (const [legacyId, entry] of Object.entries(LEGACY_SERVICE_MAP)) {
      const r = await get(entry.slug);
      assert.equal(r.status, 301, `legacy ${legacyId}`);
    }
    // contextual campaign aimed at the old day porter URL now shows on category 01
    assert.ok((await text('/services/day-porter-janitorial-cleaning/')).includes('QA Porter Seasonal Note'));
    const crawled = await crawl('post-launch');
    assert.ok(crawled > 30);
  });

  await t.test('ROLLBACK: unpublish one catalog page reverts structure; republish restores', async () => {
    await db.prepare(`UPDATE pages SET activation_state = 'Unpublished', published_revision = NULL WHERE page_id = ?`).run(CATALOG_PAGE_IDS[3]);
    assert.ok((await text('/')).includes('Three core pillars'));
    assert.equal((await get('/services/day-porter/')).status, 200);
    assert.equal((await post(`/admin/api/pages/${CATALOG_PAGE_IDS[3]}/publish`, publisher)).status, 200);
    assert.ok((await text('/')).includes('data-smart-search'));
    assert.ok((await text('/services/')).includes('id="recurring-programs"'));
    await crawl('after-rollback-and-relaunch');
  });

  await t.test('CRM CONCURRENCY: overlapping worker passes deliver each lead to Freshsales exactly once', async () => {
    const { setCrmFetch } = await import('../src/services/crm-adapter.js');
    const { processDeliveryQueues } = await import('../src/services/delivery-worker.js');
    const { resetRateLimitBuckets } = await import('../src/services/auth.js');
    resetRateLimitBuckets(); // earlier quote-form steps exhaust the per-IP submission limit
    const saved = { d: process.env.FRESHSALES_DOMAIN, k: process.env.FRESHSALES_API_KEY };
    process.env.FRESHSALES_DOMAIN = 'concurrency-test.myfreshworks.com';
    process.env.FRESHSALES_API_KEY = 'fs-concurrency-key';
    const calls = [];
    setCrmFetch(async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      await new Promise((r) => setTimeout(r, 150)); // slow CRM widens the race window
      if (url.endsWith('/sales_accounts/upsert')) return new Response(JSON.stringify({ sales_account: { id: 11 } }), { status: 200 });
      if (url.includes('/contacts')) return new Response(JSON.stringify({ contact: { id: 22 } }), { status: 200 });
      if (url.endsWith('/notes')) return new Response(JSON.stringify({ note: { id: 33 + calls.length } }), { status: 201 });
      return new Response(JSON.stringify({ deal: { id: 44 } }), { status: 201 });
    });
    try {
      // Settle anything still queued from earlier steps so only this lead is in flight.
      await db.prepare(`UPDATE crm_delivery_queue SET status = 'delivered' WHERE status = 'pending'`).run();
      await db.prepare(`UPDATE notification_queue SET status = 'sent' WHERE status = 'pending'`).run();
      // Queue one delivery job directly (no HTTP submission, so no extra background pass is in flight).
      const lead = await db.prepare(`SELECT inquiry_id, account_id, contact_id, property_id FROM inquiries ORDER BY received_at DESC LIMIT 1`).get();
      assert.ok(lead, 'an inquiry exists from earlier steps');
      const inquiryId = lead.inquiry_id;
      // Make it a first-time delivery (local sandbox mode stores placeholder CRM ids earlier).
      await db.prepare('UPDATE inquiries SET crm_note_id = NULL WHERE inquiry_id = ?').run(inquiryId);
      await db.prepare('UPDATE accounts SET crm_account_id = NULL WHERE account_id = ?').run(lead.account_id);
      await db.prepare('UPDATE contacts SET crm_contact_id = NULL WHERE contact_id = ?').run(lead.contact_id);
      if (lead.property_id) await db.prepare('UPDATE properties SET crm_property_note_id = NULL WHERE property_id = ?').run(lead.property_id);
      await db.prepare(`DELETE FROM crm_delivery_queue WHERE inquiry_id = ?`).run(inquiryId);
      const nowIso = new Date(Date.now() - 1000).toISOString();
      await db.prepare(
        `INSERT INTO crm_delivery_queue (delivery_id, inquiry_id, target_system, status, attempts, max_attempts, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, 'freshsales', 'pending', 0, 4, ?, ?, ?)`
      ).run(`qa-race-${Date.now()}`, inquiryId, nowIso, nowIso, nowIso);
      calls.length = 0;
      await Promise.all([processDeliveryQueues(db), processDeliveryQueues(db), processDeliveryQueues(db)]);
      const notes = calls.filter((c) => c.url.endsWith('/notes')).length;
      const accountUpserts = calls.filter((c) => c.url.endsWith('/sales_accounts/upsert')).length;
      assert.equal(accountUpserts, 1, `account upserts: ${accountUpserts}`);
      assert.equal(notes, 2, `notes created: ${notes}`);
      assert.equal((await db.prepare('SELECT status FROM crm_delivery_queue WHERE inquiry_id = ?').get(inquiryId)).status, 'delivered');

      // Retry idempotency: the inquiry note fails once (HTTP 500) after the property note was created;
      // the retry must reuse the stored property note instead of creating a second one.
      await db.prepare('UPDATE inquiries SET crm_note_id = NULL WHERE inquiry_id = ?').run(inquiryId);
      await db.prepare('UPDATE accounts SET crm_account_id = NULL WHERE account_id = ?').run(lead.account_id);
      await db.prepare('UPDATE contacts SET crm_contact_id = NULL WHERE contact_id = ?').run(lead.contact_id);
      if (lead.property_id) await db.prepare('UPDATE properties SET crm_property_note_id = NULL WHERE property_id = ?').run(lead.property_id);
      const retryId = `qa-retry-${Date.now()}`;
      const t0 = new Date(Date.now() - 1000).toISOString();
      await db.prepare(
        `INSERT INTO crm_delivery_queue (delivery_id, inquiry_id, target_system, status, attempts, max_attempts, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, 'freshsales', 'pending', 0, 4, ?, ?, ?)`
      ).run(retryId, inquiryId, t0, t0, t0);
      let failContactNoteOnce = true;
      const retryCalls = [];
      setCrmFetch(async (url, opts) => {
        const body = JSON.parse(opts.body);
        retryCalls.push({ url, body });
        if (url.endsWith('/sales_accounts/upsert')) return new Response(JSON.stringify({ sales_account: { id: 11 } }), { status: 200 });
        if (url.includes('/contacts')) return new Response(JSON.stringify({ contact: { id: 22 } }), { status: 200 });
        if (url.endsWith('/notes')) {
          if (body.note.targetable_type === 'Contact' && failContactNoteOnce) {
            failContactNoteOnce = false;
            return new Response('{}', { status: 500 });
          }
          return new Response(JSON.stringify({ note: { id: 500 + retryCalls.length } }), { status: 201 });
        }
        return new Response(JSON.stringify({ deal: { id: 44 } }), { status: 201 });
      });
      await processDeliveryQueues(db);
      assert.equal((await db.prepare('SELECT status FROM crm_delivery_queue WHERE delivery_id = ?').get(retryId)).status, 'pending');
      await processDeliveryQueues(db, new Date(Date.now() + 10 * 60_000)); // past backoff and lease
      assert.equal((await db.prepare('SELECT status FROM crm_delivery_queue WHERE delivery_id = ?').get(retryId)).status, 'delivered');
      const propertyNotes = retryCalls.filter((c) => c.url.endsWith('/notes') && c.body.note.targetable_type === 'SalesAccount').length;
      const contactNotesOk = retryCalls.filter((c) => c.url.endsWith('/notes') && c.body.note.targetable_type === 'Contact').length;
      if (lead.property_id) assert.equal(propertyNotes, 1, `property notes created: ${propertyNotes}`);
      assert.equal(contactNotesOk, 2, 'one failed + one successful inquiry note attempt');
    } finally {
      setCrmFetch(null);
      if (saved.d === undefined) delete process.env.FRESHSALES_DOMAIN; else process.env.FRESHSALES_DOMAIN = saved.d;
      if (saved.k === undefined) delete process.env.FRESHSALES_API_KEY; else process.env.FRESHSALES_API_KEY = saved.k;
    }
  });
});
