// Per-user CRM permissions within the existing seven roles (client decisions D1-D7):
// grant combinations, record-level authorization, IDOR attempts, assignment rules, notification routing,
// exports, CRM settings, the Users & Roles grant API, and permission-based navigation.
// Runs on an isolated temporary SQLite database (TEST_USE_PG=1: a fresh NON-production Postgres DATABASE_URL).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAdminMfaRequired, ROLES } from '../src/config.js';
import { randomToken } from '../src/lib/crypto.js';
import { createAppServer } from '../src/server.js';
import { SESSION_COOKIE_NAME } from '../src/services/auth.js';
import { getCrmSettings, generateDueNotifications, listCompanies, resetDueSweepThrottle } from '../src/services/crm.js';
import { crmAccess } from '../src/services/crm-access.js';
import { crmScopes } from '../src/routes/admin-crm.js';

delete process.env.CRM_PROVIDER;

const SALES = ['crm_sales', 'crm_customers', 'crm_followups'];
const SERVICE = ['crm_service', 'crm_customers', 'crm_followups'];
const LEAD = ['crm_sales', 'crm_service', 'crm_customers', 'crm_followups', 'crm_team', 'crm_assign', 'crm_reports'];

test('CRM granular permissions (existing seven roles only)', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-crmperm-'));
  const { server, db } = await createAppServer({
    dbPath: process.env.TEST_USE_PG === '1' ? null : path.join(tmp, 'crm.db'),
    storageRoot: path.join(tmp, 'storage'),
    startWorker: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    if (prevS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevS3;
    server.closeAllConnections();
    server.close();
    await db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // ---- staff: existing roles + per-user CRM grants -----------------------------------
  const adminRow = await db.prepare(`SELECT * FROM users WHERE user_id = 'usr-admin-01'`).get();
  const nowIso = new Date().toISOString();
  async function addUser(id, name, role, grants) {
    const row = { ...adminRow, user_id: id, email: `${id}@perm.test`, full_name: name, role, extra_roles_json: '[]', crm_permissions_json: JSON.stringify(grants), created_at: nowIso, updated_at: nowIso };
    const cols = Object.keys(row);
    await db.prepare(`INSERT INTO users (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
  }
  await addUser('usr-anna', 'Anna Sales', ROLES.ANALYST, SALES);
  await addUser('usr-ben', 'Ben Sales', ROLES.ANALYST, SALES);
  await addUser('usr-cal', 'Cal SalesOnly', ROLES.ANALYST, ['crm_sales']);
  await addUser('usr-bo', 'Bo Service', ROLES.CONTENT_EDITOR, SERVICE);
  await addUser('usr-lee', 'Lee Lead', ROLES.ANALYST, [...LEAD, 'crm_export']);
  await addUser('usr-rita', 'Rita Reports', ROLES.ANALYST, ['crm_reports']);
  await addUser('usr-hiro', 'Hiro Hiring', ROLES.HIRING_OWNER, [...LEAD, 'crm_export', 'crm_settings']);
  await addUser('usr-plain', 'Pat Analyst', ROLES.ANALYST, []);

  async function sessionFor(userId) {
    const sid = randomToken(32);
    const csrf = randomToken(24);
    await db
      .prepare('INSERT INTO sessions (session_id, user_id, csrf_token, mfa_verified, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sid, userId, csrf, isAdminMfaRequired() ? 1 : 0, new Date(Date.now() + 3_600_000).toISOString(), nowIso);
    return { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sid)}`, csrf, userId };
  }
  const S = {};
  for (const id of ['usr-admin-01', 'usr-anna', 'usr-ben', 'usr-cal', 'usr-bo', 'usr-lee', 'usr-rita', 'usr-hiro', 'usr-plain']) S[id] = await sessionFor(id);
  const admin = S['usr-admin-01'];
  const get = (url, who) => fetch(`${base}${url}`, { headers: { Cookie: who.cookie }, redirect: 'manual' });
  const html = async (url, who) => (await get(url, who)).text();
  const post = (url, body, who) =>
    fetch(`${base}${url}`, {
      method: 'POST',
      headers: { Cookie: who.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': who.csrf },
      body: JSON.stringify({ csrf_token: who.csrf, ...body }),
    });
  let seq = 0;
  async function newLead(kind, owner, who = admin) {
    seq += 1;
    const res = await post(
      '/admin/api/crm/leads',
      {
        idempotency_key: `perm-${seq}`,
        inquiry_kind: kind,
        source: 'phone',
        company: `Perm Test Co ${seq}`,
        name: `Contact ${seq}`,
        email: `c${seq}@perm.example`,
        property_city_or_zip: 'Mesa, AZ',
        property_type: 'retail',
        description: 'Permission test lead',
        owner_user_id: owner || '',
      },
      who
    );
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.inquiry_id;
  }
  const notifs = async (type, inquiryId) =>
    (await db.prepare(`SELECT user_id FROM crm_notifications WHERE notification_type = ? AND link LIKE ?`).all(type, `%${inquiryId}%`)).map((r) => r.user_id).sort();

  let L1, L2, L3, L4, L5, opp;

  await t.test('access gate: no grant, hiring roles and partial grants', async () => {
    assert.equal((await get('/admin/crm', S['usr-plain'])).status, 403, 'Analyst without grants has no CRM');
    assert.equal((await post('/admin/api/crm/companies', { organization_name: 'X' }, S['usr-plain'])).status, 403);
    assert.equal((await get('/admin/crm', S['usr-hiro'])).status, 403, 'Hiring Owner grants are ignored');
    assert.equal((await get('/admin/api/crm/export/leads.csv', S['usr-hiro'])).status, 403);
    const plainDash = await html('/admin/', S['usr-plain']);
    assert.equal(plainDash.includes('href="/admin/crm"'), false, 'no CRM nav without access');

    assert.equal((await get('/admin/crm', S['usr-rita'])).status, 200, 'reports-only user reaches CRM');
    assert.equal((await get('/admin/crm/reports', S['usr-rita'])).status, 200);
    assert.equal((await get('/admin/crm/leads', S['usr-rita'])).status, 403);
    assert.equal((await get('/admin/crm/companies', S['usr-rita'])).status, 403);
    assert.equal((await get('/admin/api/crm/export/report-summary.csv', S['usr-rita'])).status, 403, 'reports do not include exports');

    const calHtml = await html('/admin/crm', S['usr-cal']);
    for (const label of ['>Leads<', '>Pipeline<']) assert.ok(calHtml.includes(label), label);
    for (const label of ['>Customers<', '>Follow-ups<', '>Reports<', '>Settings<']) assert.equal(calHtml.includes(label), false, label);
    assert.equal((await get('/admin/crm/companies', S['usr-cal'])).status, 403);
    assert.equal((await get('/admin/crm/follow-ups', S['usr-cal'])).status, 403);
    assert.equal((await get('/admin/crm/settings', S['usr-anna'])).status, 403);
    assert.equal((await get('/admin/crm/opportunities', S['usr-bo'])).status, 403, 'service staff have no sales pipeline');

    // Existing role responsibilities are unchanged.
    assert.equal((await get('/admin/analytics', S['usr-anna'])).status, 200, 'Analyst keeps analytics');
    assert.equal((await get('/admin/pages', S['usr-bo'])).status, 200, 'Content Editor keeps pages');
    assert.equal((await get('/admin/users', S['usr-lee'])).status, 403, 'CRM grants never grant user management');
    assert.equal((await get('/admin/settings', S['usr-lee'])).status, 403);
  });

  await t.test('routing: unassigned leads notify the area; assigned leads only their owner', async () => {
    L1 = await newLead('new_business', '');
    L2 = await newLead('new_business', 'usr-anna');
    L3 = await newLead('new_business', 'usr-ben');
    L4 = await newLead('existing_service', '');
    L5 = await newLead('existing_service', 'usr-bo');
    assert.deepEqual(await notifs('new_inquiry', L1), ['usr-anna', 'usr-ben', 'usr-cal', 'usr-lee']);
    assert.deepEqual(await notifs('new_inquiry', L4), ['usr-bo', 'usr-lee']);
    assert.deepEqual(await notifs('new_inquiry', L2), [], 'assigned lead is not broadcast');
    assert.deepEqual(await notifs('lead_assigned', L2), ['usr-anna']);
    assert.deepEqual(await notifs('lead_assigned', L5), ['usr-bo']);
    assert.equal((await notifs('new_inquiry', L1)).includes('usr-rita'), false);
    assert.equal((await notifs('new_inquiry', L1)).includes('usr-hiro'), false);
  });

  await t.test('record-level visibility: own + unassigned in area; team-wide only with crm_team', async () => {
    const annaList = await html('/admin/crm/leads', S['usr-anna']);
    const ref = (id) => `L-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const has = (h, id) => h.includes(`/admin/crm/leads/${id}"`);
    assert.ok(has(annaList, L1) && has(annaList, L2));
    assert.equal(has(annaList, L3) || has(annaList, L4) || has(annaList, L5), false);
    const boList = await html('/admin/crm/leads', S['usr-bo']);
    assert.ok(has(boList, L4) && has(boList, L5));
    assert.equal(has(boList, L1) || has(boList, L2), false);
    const leeList = await html('/admin/crm/leads', S['usr-lee']);
    for (const id of [L1, L2, L3, L4, L5]) assert.ok(has(leeList, id), `team lead sees ${ref(id)}`);

    // IDOR: direct URLs and API calls for records outside the user's scope look like missing records.
    assert.equal((await get(`/admin/crm/leads/${L3}`, S['usr-anna'])).status, 404);
    assert.equal((await get(`/admin/crm/leads/${L4}`, S['usr-anna'])).status, 404);
    assert.equal((await get(`/admin/crm/leads/${L2}`, S['usr-bo'])).status, 404);
    assert.equal((await post(`/admin/api/crm/leads/${L3}/update`, { status: 'contacted' }, S['usr-anna'])).status, 404);
    assert.equal((await post(`/admin/api/crm/leads/${L3}/assign`, { owner_user_id: 'usr-anna' }, S['usr-anna'])).status, 404);
    assert.equal((await post('/admin/api/crm/activities', { inquiry_id: L3, activity_type: 'note', body: 'x' }, S['usr-anna'])).status, 404);
    assert.equal((await post('/admin/api/crm/tasks', { inquiry_id: L3, title: 'x', due_at: '2030-01-01T09:00' }, S['usr-anna'])).status, 404);
    const l3 = await db.prepare('SELECT status, owner_user_id FROM inquiries WHERE inquiry_id = ?').get(L3);
    assert.equal(l3.status, 'received');
    assert.equal(l3.owner_user_id, 'usr-ben');
  });

  await t.test('assignment: take unassigned leads yourself; reassigning needs crm_assign', async () => {
    assert.equal((await post(`/admin/api/crm/leads/${L1}/update`, { status: 'contacted' }, S['usr-cal'])).status, 403, 'must take the lead before editing');
    const take = await post(`/admin/api/crm/leads/${L1}/assign`, { owner_user_id: 'usr-anna', version: 0 }, S['usr-anna']);
    assert.equal(take.status, 200, await take.text());
    assert.equal((await post(`/admin/api/crm/leads/${L1}/assign`, { owner_user_id: 'usr-ben' }, S['usr-anna'])).status, 403, 'no reassign without crm_assign');
    assert.equal((await get(`/admin/crm/leads/${L1}`, S['usr-cal'])).status, 404, 'taken lead leaves the unassigned pool');
    const v = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(L1)).crm_version;
    const reassign = await post(`/admin/api/crm/leads/${L1}/assign`, { owner_user_id: 'usr-ben', version: v }, S['usr-lee']);
    assert.equal(reassign.status, 200, await reassign.text());
    assert.ok((await notifs('lead_assigned', L1)).includes('usr-ben'));
    const v2 = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(L1)).crm_version;
    const wrongArea = await post(`/admin/api/crm/leads/${L1}/assign`, { owner_user_id: 'usr-bo', version: v2 }, S['usr-lee']);
    assert.equal(wrongArea.status, 400, 'service-only staff cannot own a sales lead');
    // Without crm_assign a new lead is always owned by its creator.
    const own = await newLead('new_business', 'usr-ben', S['usr-anna']);
    assert.equal((await db.prepare('SELECT owner_user_id FROM inquiries WHERE inquiry_id = ?').get(own)).owner_user_id, 'usr-anna');
    assert.equal((await post('/admin/api/crm/leads', { inquiry_kind: 'existing_service', source: 'phone', company: 'Y', name: 'Y', email: 'y@y.example', property_city_or_zip: 'Mesa', description: 'x' }, S['usr-anna'])).status, 403, 'sales staff cannot add service requests');
  });

  await t.test('opportunities: owner-only edits, owner changes need crm_assign', async () => {
    const created = await post(`/admin/api/crm/leads/${L2}/opportunity`, { name: 'Anna deal', estimated_value: '5000', owner_user_id: 'usr-ben' }, S['usr-anna']);
    const body = await created.json();
    assert.equal(created.status, 200, JSON.stringify(body));
    opp = body.opportunity_id;
    const o = await db.prepare('SELECT owner_user_id, version FROM crm_opportunities WHERE opportunity_id = ?').get(opp);
    assert.equal(o.owner_user_id, 'usr-anna', 'owner forced to creator without crm_assign');
    assert.equal((await get(`/admin/crm/opportunities/${opp}`, S['usr-cal'])).status, 404);
    assert.equal((await get(`/admin/crm/opportunities/${opp}`, S['usr-ben'])).status, 404);
    assert.equal((await post(`/admin/api/crm/opportunities/${opp}`, { stage: 'proposal_sent', version: o.version }, S['usr-ben'])).status, 404);
    assert.equal((await post(`/admin/api/crm/opportunities/${opp}`, { name: 'Anna deal', stage: 'qualified', owner_user_id: 'usr-ben', version: o.version }, S['usr-anna'])).status, 403);
    const move = await post(`/admin/api/crm/opportunities/${opp}`, { name: 'Anna deal', stage: 'proposal_sent', owner_user_id: 'usr-anna', version: o.version }, S['usr-anna']);
    assert.equal(move.status, 200, await move.text());
    assert.deepEqual(
      (await db.prepare(`SELECT user_id FROM crm_notifications WHERE notification_type = 'deal_stage' AND link LIKE ?`).all(`%${opp}%`)).map((r) => r.user_id),
      [],
      'owner changing their own deal is not notified'
    );
    const leeView = await get(`/admin/crm/opportunities/${opp}`, S['usr-lee']);
    assert.equal(leeView.status, 200);
    const pipeline = await html('/admin/crm/opportunities?view=list', S['usr-ben']);
    assert.equal(pipeline.includes(opp), false, "another rep's deal is not listed");
  });

  await t.test('follow-ups: crm_followups required; assigning others needs crm_assign', async () => {
    assert.equal((await post('/admin/api/crm/tasks', { inquiry_id: L2, title: 'Call', due_at: '2030-01-01T09:00' }, S['usr-cal'])).status, 403);
    assert.equal((await post('/admin/api/crm/tasks', { inquiry_id: L2, title: 'Call', due_at: '2030-01-01T09:00', assigned_user_id: 'usr-ben' }, S['usr-anna'])).status, 403);
    const mine = await post('/admin/api/crm/tasks', { inquiry_id: L2, title: 'Call back', due_at: '2030-01-01T09:00' }, S['usr-anna']);
    const taskId = (await mine.json()).task_id;
    assert.equal(mine.status, 200);
    assert.equal((await post(`/admin/api/crm/tasks/${taskId}/complete`, {}, S['usr-ben'])).status, 404, "cannot complete someone else's follow-up");
    assert.equal((await post(`/admin/api/crm/tasks/${taskId}/complete`, {}, S['usr-anna'])).status, 200);
    const benFollow = await html('/admin/crm/follow-ups?status=all&assignee=all', S['usr-ben']);
    assert.equal(benFollow.includes('Call back'), false, 'assignee filter is ignored without team view');
  });

  await t.test('customers: crm_customers required; account owner kept without crm_assign', async () => {
    assert.equal((await post('/admin/api/crm/companies', { organization_name: 'Cal Co' }, S['usr-cal'])).status, 403);
    const res = await post('/admin/api/crm/companies', { organization_name: 'Anna Prospect LLC', owner_user_id: 'usr-ben' }, S['usr-anna']);
    const id = (await res.json()).account_id;
    assert.equal(res.status, 200);
    assert.equal((await db.prepare('SELECT owner_user_id FROM accounts WHERE account_id = ?').get(id)).owner_user_id, 'usr-anna');
    const detail = await html(`/admin/crm/companies/${id}`, S['usr-anna']);
    assert.equal(detail.includes('name="owner_user_id"'), false, 'no owner picker without crm_assign');
  });

  await t.test('exports: separate crm_export permission, scoped to visible records', async () => {
    assert.equal((await get('/admin/api/crm/export/leads.csv', S['usr-anna'])).status, 403);
    assert.equal((await get('/admin/api/crm/export/contacts.csv', S['usr-anna'])).status, 403);
    const leadsCsv = await get('/admin/api/crm/export/leads.csv', S['usr-lee']);
    assert.equal(leadsCsv.status, 200);
    const csv = await leadsCsv.text();
    assert.ok(csv.includes('Perm Test Co 3') && csv.includes('Perm Test Co 4'));
    const annaPage = await html('/admin/crm/leads', S['usr-anna']);
    assert.equal(annaPage.includes('/admin/api/crm/export/'), false, 'no export buttons without crm_export');
    const audit = await db.prepare(`SELECT details_json FROM audit_log WHERE action = 'export_crm_csv' AND actor_id = 'usr-lee'`).get();
    assert.ok(audit, 'exports are audited');
  });

  await t.test('CRM settings: lost reasons and reminder hours (defaults preserved)', async () => {
    const before = await getCrmSettings(db);
    assert.equal(before.unassignedReminderHours, 4);
    assert.equal(before.lostReasons.filter((r) => r.active).length, 7);
    assert.equal((await post('/admin/api/crm/settings', { unassigned_reminder_hours: '6' }, S['usr-lee'])).status, 403);
    const save = await post('/admin/api/crm/settings', { unassigned_reminder_hours: '6', reason_active_price: false, new_reason: 'Site access issue' }, admin);
    assert.equal(save.status, 200, await save.text());
    const after = await getCrmSettings(db);
    assert.equal(after.unassignedReminderHours, 6);
    assert.equal(after.lostReasons.find((r) => r.key === 'price').active, false);
    assert.ok(after.lostReasons.find((r) => r.label === 'Site access issue'));
    assert.equal(after.lostReasons.length, 8, 'reasons are never deleted');
    const bad = await post('/admin/api/crm/settings', { unassigned_reminder_hours: '0' }, admin);
    assert.equal(bad.status, 422);
    const o = await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(opp);
    const lostInactive = await post(`/admin/api/crm/opportunities/${opp}`, { name: 'Anna deal', stage: 'closed_lost', lost_reason: 'price', owner_user_id: 'usr-anna', version: o.version }, S['usr-anna']);
    assert.equal(lostInactive.status, 400, 'an inactive reason cannot be chosen for a new loss');
    const detail = await html(`/admin/crm/opportunities/${opp}`, S['usr-anna']);
    assert.ok(detail.includes('Site access issue'));
    assert.equal(detail.includes('value="price"'), false);

    // The reminder uses the configured hours and goes to people who can assign in that area.
    const old = new Date(Date.now() - 7 * 3_600_000).toISOString();
    await db.prepare('UPDATE inquiries SET received_at = ? WHERE inquiry_id = ?').run(old, L4);
    resetDueSweepThrottle();
    await generateDueNotifications(db, { force: true });
    assert.deepEqual(await notifs('lead_unassigned', L4), ['usr-lee']);
  });

  await t.test('Users & Roles grant API: admin-only, immediate, hiring roles excluded', async () => {
    assert.equal((await post('/admin/api/users/usr-plain/crm-permissions', { preset: 'sales' }, S['usr-lee'])).status, 403);
    assert.equal((await post('/admin/api/users/usr-hiro/crm-permissions', { preset: 'sales' }, admin)).status, 422);
    assert.equal((await post('/admin/api/users/usr-admin-01/crm-permissions', { preset: 'sales' }, admin)).status, 422);
    const grant = await post('/admin/api/users/usr-plain/crm-permissions', { preset: 'sales' }, admin);
    assert.equal(grant.status, 200, await grant.text());
    assert.equal((await get('/admin/crm', S['usr-plain'])).status, 200, 'grant applies on the next request');
    assert.ok((await html('/admin/', S['usr-plain'])).includes('My CRM work'));
    const custom = await post('/admin/api/users/usr-plain/crm-permissions', { crm_permissions: ['crm_service', 'bogus_perm'] }, admin);
    assert.equal(custom.status, 200);
    assert.deepEqual(JSON.parse((await db.prepare('SELECT crm_permissions_json FROM users WHERE user_id = ?').get('usr-plain')).crm_permissions_json), ['crm_service']);
    const revoke = await post('/admin/api/users/usr-plain/crm-permissions', { preset: 'none' }, admin);
    assert.equal(revoke.status, 200);
    assert.equal((await get('/admin/crm', S['usr-plain'])).status, 403, 'revocation applies immediately');
    const audit = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'update_crm_permissions' AND object_id = 'usr-plain'`).get();
    assert.equal(Number(audit.c), 3);
    // Granting exports signs the user out everywhere (privilege grant rule).
    await post('/admin/api/users/usr-plain/crm-permissions', { crm_permissions: ['crm_sales', 'crm_export'] }, admin);
    assert.equal((await get('/admin/crm', S['usr-plain'])).status, 302, 'session revoked after sensitive grant');
    const usersPage = await html('/admin/users?tab=directory&user=usr-anna', admin);
    assert.ok(usersPage.includes('CRM: Sales leads &amp; pipeline'));
    const roles = (await db.prepare('SELECT DISTINCT role FROM users').all()).map((r) => r.role);
    for (const r of roles) assert.ok(Object.values(ROLES).includes(r), `only existing roles (${r})`);
  });

  await t.test('dashboards are role- and permission-specific', async () => {
    const annaDash = await html('/admin/', S['usr-anna']);
    assert.ok(annaDash.includes('My CRM work'));
    assert.ok(annaDash.includes('href="/admin/crm"'));
    assert.equal(annaDash.includes('Scheduler'), false);
    const annaCrm = await html('/admin/crm', S['usr-anna']);
    assert.ok(annaCrm.includes('My open leads'));
    assert.equal(annaCrm.includes('Team summary'), false, 'figures need crm_reports');
    const leeCrm = await html('/admin/crm', S['usr-lee']);
    assert.ok(leeCrm.includes('Team summary'));
    const adminDash = await html('/admin/', admin);
    assert.ok(adminDash.includes('My CRM work'));
    assert.equal(adminDash.includes('My Role Scope'), false);
    const settings = await html('/admin/settings', admin);
    assert.ok(settings.includes('Backups'));
    assert.ok(settings.includes('id="backup-history"'));
    assert.equal(settings.includes('Role Access Overview'), false, 'moved to Users & Roles');
    assert.equal(settings.includes('Staff Access Summary'), false);
  });

  await t.test('final audit regressions: board owner filter, activity grant, attachments, counts, role changes, settings', async () => {
    const F = {};
    for (const id of ['usr-anna', 'usr-cal', 'usr-lee']) F[id] = await sessionFor(id);
    // Pipeline board owner filter keeps the record scope (was a 500 for every non-admin).
    const benLead = await newLead('new_business', 'usr-ben');
    const benOpp = await post(`/admin/api/crm/leads/${benLead}/opportunity`, { name: 'Ben Private Deal QA', owner_user_id: 'usr-ben' }, admin);
    assert.equal(benOpp.status, 200);
    for (const q of ['owner=me', 'owner=unassigned', 'owner=usr-ben']) {
      const r = await get(`/admin/crm/opportunities?${q}`, F['usr-anna']);
      assert.equal(r.status, 200, q);
      assert.equal((await r.text()).includes('Ben Private Deal QA'), false, `scope kept with ${q}`);
    }
    const leeBoard = await get('/admin/crm/opportunities?owner=usr-ben', F['usr-lee']);
    assert.equal(leeBoard.status, 200);
    assert.ok((await leeBoard.text()).includes('Ben Private Deal QA'), 'team lead sees the filtered owner');
    // Logging calls/emails/notes needs crm_followups.
    const calLead = await newLead('new_business', 'usr-cal');
    assert.equal((await post('/admin/api/crm/activities', { inquiry_id: calLead, activity_type: 'note', summary: 'x' }, F['usr-cal'])).status, 403);
    assert.equal((await html(`/admin/crm/leads/${calLead}`, F['usr-cal'])).includes('Log an activity'), false);
    // Attachments follow lead visibility (granted staff are no longer blocked; out-of-scope leads are 404).
    const boLead = await newLead('existing_service', 'usr-bo');
    assert.equal((await get(`/admin/api/inquiries/${boLead}/attachments/none`, F['usr-anna'])).status, 404);
    assert.equal((await get(`/admin/api/inquiries/${calLead}/attachments/none`, F['usr-anna'])).status, 404, 'other owner');
    const annaLead = await newLead('new_business', 'usr-anna');
    assert.equal((await get(`/admin/api/inquiries/${annaLead}/attachments/none`, F['usr-anna'])).status, 403, 'passes auth, attachment missing');
    // Customer list counts only include visible leads.
    const boAcc = (await db.prepare('SELECT account_id FROM inquiries WHERE inquiry_id = ?').get(boLead)).account_id;
    if (boAcc) {
      const anna = await db.prepare('SELECT * FROM users WHERE user_id = ?').get('usr-anna');
      const name = (await db.prepare('SELECT organization_name FROM accounts WHERE account_id = ?').get(boAcc)).organization_name;
      const scoped = await listCompanies(db, { q: name, scope: crmScopes(crmAccess(anna)) });
      const row = scoped.items.find((c) => c.account_id === boAcc);
      assert.equal(Number(row.inquiry_count), 0, 'service lead not counted for sales staff');
      const all = await listCompanies(db, { q: name });
      assert.ok(Number(all.items.find((c) => c.account_id === boAcc).inquiry_count) >= 1);
    }
    // Stored grants are cleared when a role change makes the user ineligible; they cannot revive later.
    await addUser('usr-hx', 'Hx Former Sales', ROLES.ANALYST, [...LEAD, 'crm_export']);
    const toHiring = await post('/admin/api/users/usr-hx', { role: ROLES.HIRING_OWNER, active: true }, admin);
    assert.equal(toHiring.status, 200);
    assert.equal((await db.prepare('SELECT crm_permissions_json FROM users WHERE user_id = ?').get('usr-hx')).crm_permissions_json, '[]');
    assert.equal((await post('/admin/api/users/usr-hx', { role: ROLES.ANALYST, active: true }, admin)).status, 200);
    const hx = await sessionFor('usr-hx');
    assert.equal((await get('/admin/api/crm/export/leads.csv', hx)).status, 403, 'no revived export grant');
    assert.equal((await get('/admin/crm', hx)).status, 403);
    // Area-based grants need an area; reports-only accounts would only ever see empty pages.
    assert.equal((await post('/admin/api/users/usr-plain/crm-permissions', { crm_permissions: ['crm_reports'] }, admin)).status, 422);
    assert.equal((await post('/admin/api/users/usr-plain/crm-permissions', { crm_permissions: ['crm_customers', 'crm_assign'] }, admin)).status, 422);
    assert.equal((await post('/admin/api/users/usr-plain/crm-permissions', { crm_permissions: ['crm_service', 'crm_reports'] }, admin)).status, 200);
    const rita = await sessionFor('usr-rita');
    assert.ok((await html('/admin/crm/reports', rita)).includes('No reporting area yet'), 'legacy reports-only account gets an explanation');
    // Partial settings requests never blank other business fields (e.g. ROC licence numbers).
    const before = await db.prepare('SELECT * FROM business_settings WHERE id = 1').get();
    assert.equal((await post('/admin/api/settings', { trading_name: before.trading_name }, admin)).status, 200);
    const after = await db.prepare('SELECT * FROM business_settings WHERE id = 1').get();
    assert.equal(after.roc_numbers, before.roc_numbers);
    assert.equal(after.insurance_statement, before.insurance_statement);
  });
});
