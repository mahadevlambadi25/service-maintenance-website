// Internal CRM: end-to-end workflow, routing, duplicate prevention, security/IDOR, concurrency,
// notifications, reports and CSV exports. Runs with the DEFAULT configuration (no CRM_PROVIDER,
// no Freshsales or Microsoft credentials) on an isolated temporary SQLite database.
// TEST_USE_PG=1 runs it against a freshly created, empty, NON-production Postgres DATABASE_URL instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateTotpCode } from '../src/lib/crypto.js';
import { utcIsoToPhoenixInput } from '../src/lib/time.js';
import { DEMO_USERS } from '../src/db/seed.js';
import { createAppServer } from '../src/server.js';
import { setSimulateStorageFailure } from '../src/routes/api-public.js';
import { waitForBackgroundWork, processDeliveryQueues } from '../src/services/delivery-worker.js';
import {
  createManualLead,
  generateDueNotifications,
  getDashboardMetrics,
  getReports,
  resolveDateRange,
} from '../src/services/crm.js';

delete process.env.CRM_PROVIDER;
delete process.env.FRESHSALES_DOMAIN;
delete process.env.FRESHSALES_API_KEY;

const HOUR = 3_600_000;
const phx = (offsetMs) => utcIsoToPhoenixInput(new Date(Date.now() + offsetMs).toISOString());

async function loginAs(baseUrl, email) {
  const user = DEMO_USERS.find((u) => u.email === email);
  const body = new URLSearchParams({ email, password: 'SM-Staff-2026!', totp_code: generateTotpCode(user.totp_secret) });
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

test('Internal CRM (system of record, no external CRM dependency)', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-crm-'));
  const { server, db } = await createAppServer({ dbPath: process.env.TEST_USE_PG === '1' ? null : path.join(tmp, 'crm.db'), storageRoot: path.join(tmp, 'storage'), startWorker: false });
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

  // A second CRM user (same existing Platform Administrator role; no new roles or permissions).
  const nowIso = new Date().toISOString();
  const adminRow = await db.prepare(`SELECT * FROM users WHERE user_id = 'usr-admin-01'`).get();
  await db
    .prepare(
      `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
       VALUES ('usr-sales-02', 'sales2@smiaz.local', 'Sam Ortiz (Sales Admin)', ?, ?, '[]', ?, 1, 1, ?, ?)`
    )
    .run(adminRow.password_hash, adminRow.role, adminRow.totp_secret, nowIso, nowIso);

  const admin = await loginAs(base, 'admin@smiaz.local');
  const post = (url, body, auth = admin) =>
    fetch(`${base}${url}`, {
      method: 'POST',
      headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
      body: JSON.stringify({ csrf_token: auth.csrf, ...body }),
    });
  const getPage = (url, auth = admin) => fetch(`${base}${url}`, { headers: { Cookie: auth.cookie }, redirect: 'manual' });
  const submitQuote = (overrides = {}) =>
    fetch(`${base}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotency_key: `q-${Math.random().toString(36).slice(2)}`,
        name: 'Dana Whitfield',
        company: 'Sonoran Retail Partners',
        preferred_contact_method: 'email',
        email: 'dana@sonoranretail.example',
        telephone: '480-555-0101',
        service_needed: 'not-sure',
        property_type: 'retail',
        property_city_or_zip: 'Mesa, AZ 85201',
        description: 'Parking lot lighting repairs and quarterly pressure washing.',
        ...overrides,
      }),
    });

  let leadId;
  let oppId;

  await t.test('1-4: website inquiry is validated, stored in the internal CRM and notifies CRM staff (no Freshsales)', async () => {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.integrations.crm, 'internal');
    assert.equal(health.integrations.freshsales, 'disabled');

    const invalid = await submitQuote({ email: 'not-an-email', name: '' });
    assert.equal(invalid.status, 422);

    const res = await submitQuote({ idempotency_key: 'crm-e2e-001' });
    assert.equal(res.status, 201);
    leadId = (await res.json()).inquiry_id;
    await waitForBackgroundWork();

    const lead = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(lead.status, 'received');
    assert.equal(lead.source, 'website_quote_form');
    assert.equal(lead.owner_user_id, null);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM crm_delivery_queue').get()).c), 0, 'no external CRM queue rows');
    assert.ok(await db.prepare(`SELECT activity_id FROM crm_activities WHERE inquiry_id = ? AND activity_type = 'system'`).get(leadId));
    const notes = await db.prepare(`SELECT user_id FROM crm_notifications WHERE dedupe_key = ?`).all(`new_inquiry:${leadId}`);
    assert.deepEqual(notes.map((n) => n.user_id).sort(), ['usr-admin-01', 'usr-sales-02']);

    // Duplicate submission (same idempotency key + payload) is a replay, not a new lead or notification.
    const replay = await submitQuote({ idempotency_key: 'crm-e2e-001' });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).inquiry_id, leadId);
    assert.equal(Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE dedupe_key = ?`).get(`new_inquiry:${leadId}`)).c), 2);

    const list = await getPage('/admin/crm/leads');
    assert.equal(list.status, 200);
    const listHtml = await list.text();
    assert.ok(listHtml.includes('Sonoran Retail Partners'));
    assert.ok(listHtml.includes('Unassigned'));
    const detail = await getPage(`/admin/crm/leads/${leadId}`);
    assert.equal(detail.status, 200);
    const detailHtml = await detail.text();
    assert.ok(detailHtml.includes('Parking lot lighting repairs'));
    assert.ok(detailHtml.includes('Qualify &amp; create opportunity'));
    assert.ok(/Notifications <span class="badge badge--warn">1<\/span>/.test(detailHtml), 'unread count shown');
  });

  await t.test('5-7: assignment with concurrency protection, contact/company/property association, contacted & qualified', async () => {
    const lead = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    const bad = await post(`/admin/api/crm/leads/${leadId}/assign`, { owner_user_id: 'usr-hiring-owner-01', version: lead.crm_version });
    assert.equal(bad.status, 400, 'non-CRM users cannot own leads');

    const ok = await post(`/admin/api/crm/leads/${leadId}/assign`, { owner_user_id: 'usr-sales-02', version: lead.crm_version });
    assert.equal(ok.status, 200);
    assert.ok(await db.prepare(`SELECT notification_id FROM crm_notifications WHERE user_id = 'usr-sales-02' AND notification_type = 'lead_assigned'`).get());

    const stale = await post(`/admin/api/crm/leads/${leadId}/assign`, { owner_user_id: 'usr-admin-01', version: lead.crm_version });
    assert.equal(stale.status, 409, 'stale version is rejected');

    const fresh = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(fresh.owner_user_id, 'usr-sales-02');
    const contact = await db.prepare('SELECT * FROM contacts WHERE contact_id = ?').get(fresh.contact_id);
    const property = await db.prepare('SELECT * FROM properties WHERE property_id = ?').get(fresh.property_id);
    assert.equal(contact.account_id, fresh.account_id);
    assert.equal(property.account_id, fresh.account_id);
    assert.equal(property.property_type, 'retail');

    const contacted = await post(`/admin/api/crm/leads/${leadId}/update`, { status: 'contacted', classification: 'valid', priority: 'high', version: fresh.crm_version, note: 'Left voicemail' });
    assert.equal(contacted.status, 200);
    const afterContact = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(afterContact.status, 'contacted');
    assert.ok(afterContact.contacted_at);
    assert.equal(afterContact.priority, 'high');

    const badStatus = await post(`/admin/api/crm/leads/${leadId}/update`, { status: 'closed_won', version: afterContact.crm_version });
    assert.equal(badStatus.status, 400, 'won/lost are set on the opportunity, not the lead');
  });

  await t.test('8: qualification creates exactly one opportunity (repeat and concurrent requests)', async () => {
    const res = await post(`/admin/api/crm/leads/${leadId}/opportunity`, { estimated_value: '18500', expected_close_date: '2027-02-15' });
    assert.equal(res.status, 200);
    const body = await res.json();
    oppId = body.opportunity_id;
    assert.ok(body.redirect_url.endsWith(oppId));
    const again = await (await post(`/admin/api/crm/leads/${leadId}/opportunity`, {})).json();
    assert.equal(again.existing, true);
    assert.equal(again.opportunity_id, oppId);

    const lead = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(lead.status, 'qualified');
    assert.ok(lead.milestone_qualified_at);
    const opp = await db.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.equal(opp.owner_user_id, 'usr-sales-02', 'deal owner defaults to the lead owner');
    assert.equal(opp.estimated_value, 18500);

    const second = await (await submitQuote({ idempotency_key: 'crm-e2e-002', email: 'ops@sonoranretail.example', name: 'Lee Park' })).json();
    const results = await Promise.all([1, 2, 3].map(() => post(`/admin/api/crm/leads/${second.inquiry_id}/opportunity`, {}).then((r) => r.json())));
    assert.equal(new Set(results.map((r) => r.opportunity_id)).size, 1);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM crm_opportunities WHERE inquiry_id = ?').get(second.inquiry_id)).c), 1);
  });

  await t.test('9-11: pipeline progression, follow-up scheduling/completion, lost-reason rule, closed won', async () => {
    let opp = await db.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    const prop = await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'proposal_sent', version: opp.version });
    assert.equal(prop.status, 200);
    assert.equal((await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'negotiation', version: opp.version })).status, 409, 'concurrent stale update rejected');
    let lead = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(lead.status, 'proposal_sent');
    assert.ok(lead.milestone_proposal_at);

    const task = await post('/admin/api/crm/tasks', { opportunity_id: oppId, title: 'Call to review proposal', due_at: phx(-2 * HOUR), assigned_user_id: 'usr-sales-02', priority: 'high' });
    assert.equal(task.status, 200);
    const taskId = (await task.json()).task_id;
    const taskRow = await db.prepare('SELECT * FROM crm_tasks WHERE task_id = ?').get(taskId);
    assert.equal(taskRow.inquiry_id, leadId, 'follow-up inherits the lead/company context');
    assert.ok(taskRow.account_id);
    assert.equal((await post('/admin/api/crm/tasks', { opportunity_id: oppId, title: 'x', due_at: 'tomorrow' })).status, 400);

    await generateDueNotifications(db, { force: true });
    await generateDueNotifications(db, { force: true });
    const overdue = await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'usr-sales-02' AND notification_type = 'task_overdue'`).get();
    assert.equal(Number(overdue.c), 1, 'reminders are de-duplicated');
    const metricsBefore = await getDashboardMetrics(db, resolveDateRange({ preset: 'all' }));
    assert.equal(metricsBefore.overdueFollowUps, 1);

    assert.equal((await post(`/admin/api/crm/tasks/${taskId}/complete`, { completion_note: 'Customer reviewing' })).status, 200);
    assert.equal((await post(`/admin/api/crm/tasks/${taskId}/complete`, {})).status, 409);
    assert.equal((await post('/admin/api/crm/activities', { opportunity_id: oppId, activity_type: 'call', subject: 'Proposal walkthrough', body: 'Walked through scope and schedule.' })).status, 200);
    assert.equal((await post('/admin/api/crm/activities', { opportunity_id: oppId, activity_type: 'call', body: 'Future call', occurred_at: phx(48 * HOUR) })).status, 400);

    opp = await db.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    const lostNoReason = await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_lost', version: opp.version });
    assert.equal(lostNoReason.status, 400);
    const won = await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_won', version: opp.version, note: 'Signed agreement' });
    assert.equal(won.status, 200);
    opp = await db.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.ok(opp.closed_at);
    lead = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(lead.status, 'closed_won');
    assert.ok(lead.milestone_won_at);
    assert.ok(await db.prepare(`SELECT notification_id FROM crm_notifications WHERE notification_type = 'deal_stage' AND user_id = 'usr-sales-02'`).get());
    const events = await db.prepare(`SELECT event_name FROM analytics_events WHERE page_type = 'crm_pipeline'`).all();
    for (const name of ['qualified_lead', 'proposal_sent', 'closed_won']) assert.ok(events.some((ev) => ev.event_name === name), name);
  });

  await t.test('12-13: dashboard, reports, CSV export and audit/activity history reflect the workflow', async () => {
    const m = await getDashboardMetrics(db, resolveDateRange({ preset: 'all' }));
    assert.equal(m.wonDeals, 1);
    assert.equal(m.wonValue, 18500);
    assert.equal(m.overdueFollowUps, 0);
    assert.equal(m.openOpportunities, 1);
    assert.ok(m.totalInquiries >= 2);
    const r = await getReports(db, { range: resolveDateRange({ preset: 'all' }) });
    assert.equal(r.wonLost.won, 1);
    assert.equal(r.followUpPerformance.find((x) => x.assignee.startsWith('Sam')).completed, 1);
    assert.ok(r.leadsByService.length > 0);

    for (const url of ['/admin/crm', '/admin/crm?preset=7d', '/admin/crm/reports?preset=custom&from=2026-01-01&to=2030-01-01', '/admin/crm/opportunities?view=board', '/admin/crm/opportunities', `/admin/crm/opportunities/${oppId}`, '/admin/crm/follow-ups?status=all&assignee=all', '/admin/crm/notifications', '/admin/crm/settings', '/admin/crm/contacts', '/admin/crm/companies', '/admin/crm/properties', '/admin/crm/leads/new', '/admin/crm/companies/new', '/admin/crm/contacts/new', '/admin/crm/properties/new']) {
      const res = await getPage(url);
      assert.equal(res.status, 200, url);
      const html = await res.text();
      assert.ok(html.includes('aria-label="CRM sections"'), url);
      assert.equal(/undefined|\[object Object\]|NaN/.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), false, `no rendering artefacts on ${url}`);
    }
    const overviewHtml = await (await getPage('/admin/crm?preset=all')).text();
    assert.ok(overviewHtml.includes('My open leads'));
    assert.ok(overviewHtml.includes('Team summary'));
    const reportsHtml = await (await getPage('/admin/crm/reports?preset=all')).text();
    assert.ok(reportsHtml.includes('$18,500'));
    assert.ok(reportsHtml.includes('not collected revenue'));
    // Delivery history moved to Settings & Backups.
    const queues = await getPage('/admin/crm/queues');
    assert.equal(queues.status, 302);
    assert.equal(queues.headers.get('location'), '/admin/settings?section=delivery#delivery-history');
    const settingsHtml = await (await getPage('/admin/settings?section=delivery')).text();
    assert.ok(settingsHtml.includes('id="delivery-history" open'));

    const csv = await getPage('/admin/api/crm/export/leads.csv');
    assert.equal(csv.status, 200);
    assert.ok(csv.headers.get('content-type').includes('text/csv'));
    const csvText = await csv.text();
    assert.ok(csvText.includes('Sonoran Retail Partners'));
    assert.ok(await db.prepare(`SELECT audit_id FROM audit_log WHERE action = 'export_crm_csv'`).get());

    const actions = (await db.prepare(`SELECT action FROM audit_log WHERE domain = 'crm'`).all()).map((a) => a.action);
    for (const a of ['assign_lead', 'update_lead', 'create_opportunity', 'update_opportunity', 'create_follow_up', 'complete_follow_up', 'log_activity']) {
      assert.ok(actions.includes(a), `audit ${a}`);
    }
    const leadHistory = await db.prepare(`SELECT to_stage FROM crm_stage_history WHERE entity_type = 'lead' AND entity_id = ? ORDER BY created_at`).all(leadId);
    assert.deepEqual(leadHistory.map((h) => h.to_stage), ['contacted', 'qualified', 'proposal_sent', 'closed_won']);
    const timeline = await db.prepare('SELECT COUNT(*) AS c FROM crm_activities WHERE inquiry_id = ?').get(leadId);
    assert.ok(Number(timeline.c) >= 6);
    const auditDetails = (await db.prepare(`SELECT details_json FROM audit_log WHERE domain = 'crm'`).all()).map((a) => a.details_json).join(' ');
    assert.equal(auditDetails.includes('dana@sonoranretail.example'), false, 'no PII in audit details');
  });

  await t.test('Routing: service requests go to Operations, reuse contact/property and never become opportunities', async () => {
    const send = (key, property) =>
      fetch(`${base}/api/service-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotency_key: key, name: 'Rita Gomez', company: 'Camelback Office Holdings', preferred_contact_method: 'email', email: 'rita@camelback.example', property, urgency: 'time-sensitive', description: 'Restroom leak on floor 2.' }),
      });
    const a = await (await send('sr-1', 'Camelback Tower')).json();
    const b = await (await send('sr-2', 'Camelback Tower')).json();
    const c = await (await send('sr-3', 'Biltmore Suites')).json();
    const rows = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id IN (?, ?, ?)').all(a.inquiry_id, b.inquiry_id, c.inquiry_id);
    assert.equal(rows.length, 3, 'each genuine request is preserved');
    assert.ok(rows.every((r) => r.inquiry_kind === 'existing_service' && r.routing_queue === 'service_operations' && r.priority === 'urgent'));
    assert.equal(new Set(rows.map((r) => r.contact_id)).size, 1, 'same person = one contact');
    assert.equal(new Set(rows.map((r) => r.property_id)).size, 2, 'new site = new property, existing site reused');
    const opp = await post(`/admin/api/crm/leads/${a.inquiry_id}/opportunity`, {});
    assert.equal(opp.status, 400);
    const opsList = await (await getPage('/admin/crm/leads?team=operations')).text();
    assert.ok(opsList.includes('Camelback Office Holdings'));
    assert.equal(opsList.includes('Sonoran Retail Partners'), false);
    const resolved = await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(a.inquiry_id);
    assert.equal((await post(`/admin/api/crm/leads/${a.inquiry_id}/update`, { status: 'resolved', version: resolved.crm_version })).status, 200);
    assert.equal((await post(`/admin/api/crm/leads/${b.inquiry_id}/update`, { status: 'qualified' })).status, 400);
    const appCount = await db.prepare(`SELECT COUNT(*) AS c FROM inquiries WHERE payload_json LIKE '%resume%'`).get();
    assert.equal(Number(appCount.c), 0, 'no recruitment data in CRM leads');
  });

  await t.test('Duplicates: existing customer + new property, contact/company/property rules, manual lead idempotency', async () => {
    const newSite = await (await submitQuote({ idempotency_key: 'crm-dup-1', property_city_or_zip: 'Gilbert, AZ 85233' })).json();
    const first = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    const second = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(newSite.inquiry_id);
    assert.equal(second.account_id, first.account_id);
    assert.equal(second.contact_id, first.contact_id);
    assert.notEqual(second.property_id, first.property_id, 'new property does not overwrite the existing one');
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM properties WHERE account_id = ?').get(first.account_id)).c), 2);

    const dupEmail = await post('/admin/api/crm/contacts', { name: 'Someone Else', email: 'DANA@sonoranretail.example', preferred_method: 'email' });
    assert.equal(dupEmail.status, 409);
    const sameDomain = await post('/admin/api/crm/contacts', { name: 'Chris Diaz', email: 'chris@sonoranretail.example', preferred_method: 'email', account_id: first.account_id });
    assert.equal(sameDomain.status, 200, 'same email domain is a different person');
    const missing = await post('/admin/api/crm/contacts', { name: '', preferred_method: 'telephone' });
    assert.equal(missing.status, 422);
    assert.ok((await missing.json()).errors.name);

    assert.equal((await post('/admin/api/crm/companies', { organization_name: 'sonoran retail partners' })).status, 409);
    const co = await (await post('/admin/api/crm/companies', { organization_name: 'Tempe Industrial Group', website: 'https://tempe-industrial.example', owner_user_id: 'usr-admin-01' })).json();
    assert.ok(co.redirect_url);
    assert.equal((await post('/admin/api/crm/companies', { organization_name: 'X', website: 'javascript:alert(1)' })).status, 422);
    const prop = await post('/admin/api/crm/properties', { account_id: co.account_id, site_label: 'Plant 2', city_or_zip: 'Tempe', property_type: 'industrial-manufacturing' });
    assert.equal(prop.status, 200);
    assert.equal((await post('/admin/api/crm/properties', { account_id: co.account_id, site_label: 'plant 2', city_or_zip: 'TEMPE', property_type: 'industrial-manufacturing' })).status, 409);

    const manual = { idempotency_key: 'manual-abc', company: 'Tempe Industrial Group', name: 'Jo Reyes', email: 'jo@tempe-industrial.example', preferred_contact_method: 'email', property_city_or_zip: 'Tempe', property_type: 'industrial-manufacturing', service_family: 'not-sure', description: 'Called about dock door repairs.', source: 'phone', priority: 'normal' };
    const m1 = await (await post('/admin/api/crm/leads', manual)).json();
    const m2 = await (await post('/admin/api/crm/leads', manual)).json();
    assert.equal(m1.inquiry_id, m2.inquiry_id);
    assert.equal(m2.replay, true);
    const manualRow = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(m1.inquiry_id);
    assert.equal(manualRow.account_id, co.account_id, 'manual lead links to the existing company');
    assert.equal(manualRow.source, 'phone');
    assert.equal(manualRow.created_by, 'usr-admin-01');
    const badManual = await post('/admin/api/crm/leads', { ...manual, idempotency_key: 'manual-bad', source: '', description: '' });
    assert.equal(badManual.status, 422);
    const errs = (await badManual.json()).errors;
    assert.ok(errs.source && errs.description);

    // CSV formula injection protection
    await submitQuote({ idempotency_key: 'crm-csv-1', company: '=HYPERLINK("http://evil.example","x")', email: 'csv@evil.example' });
    const csvText = await (await getPage('/admin/api/crm/export/leads.csv')).text();
    assert.ok(csvText.includes(`"'=HYPERLINK(""http://evil.example"",""x"")"`));
  });

  await t.test('Security: role isolation, IDOR, CSRF, unauthenticated access, legacy routes', async () => {
    const hiring = await loginAs(base, 'hiring@smiaz.local');
    const analyst = await loginAs(base, 'analyst@smiaz.local');
    for (const auth of [hiring, analyst]) {
      assert.equal((await getPage('/admin/crm', auth)).status, 403);
      assert.equal((await getPage(`/admin/crm/leads/${leadId}`, auth)).status, 403);
      assert.equal((await getPage('/admin/api/crm/export/contacts.csv', auth)).status, 403);
      assert.equal((await post(`/admin/api/crm/leads/${leadId}/assign`, { owner_user_id: '' }, auth)).status, 403);
      const dash = await (await getPage('/admin/', auth)).text();
      assert.equal(dash.includes('href="/admin/crm"'), false, 'no CRM navigation for non-CRM roles');
    }
    assert.equal((await fetch(`${base}/admin/api/crm/leads`, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await fetch(`${base}/admin/crm`, { redirect: 'manual' })).status, 302);
    const noCsrf = await fetch(`${base}/admin/api/crm/companies`, { method: 'POST', headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ organization_name: 'NoCsrf Inc' }) });
    assert.equal(noCsrf.status, 403);

    assert.equal((await getPage('/admin/crm/leads/00000000-0000-0000-0000-000000000000')).status, 404);
    assert.equal((await post('/admin/api/crm/opportunities/00000000-0000-0000-0000-000000000000', { stage: 'qualified' })).status, 404);
    const sales2Note = await db.prepare(`SELECT notification_id FROM crm_notifications WHERE user_id = 'usr-sales-02' LIMIT 1`).get();
    assert.equal((await post(`/admin/api/crm/notifications/${sales2Note.notification_id}/read`, {})).status, 404, "cannot read another user's notification");
    const allRead = await post('/admin/api/crm/notifications/read-all', {});
    assert.equal(allRead.status, 200);
    assert.equal(Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'usr-admin-01' AND read_at IS NULL`).get()).c), 0);
    assert.ok(Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'usr-sales-02' AND read_at IS NULL`).get()).c) > 0);

    const legacy = await getPage('/admin/leads?tab=queues');
    assert.equal(legacy.status, 302);
    assert.equal(legacy.headers.get('location'), '/admin/settings?section=delivery#delivery-history');
    const replay = await post('/admin/api/crm/replay/anything-1234', {});
    assert.equal(replay.status, 409, 'Freshsales replay is disabled while the internal CRM is the system of record');
    const xss = await post('/admin/api/crm/activities', { inquiry_id: leadId, activity_type: 'note', body: '<script>alert(1)</script>' });
    assert.equal(xss.status, 200);
    const html = await (await getPage(`/admin/crm/leads/${leadId}`)).text();
    assert.equal(html.includes('<script>alert(1)</script>'), false);
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  });

  await t.test('Resilience: storage failure, external delivery disabled, worker never touches preserved CRM queue rows', async () => {
    const before = Number((await db.prepare('SELECT COUNT(*) AS c FROM inquiries').get()).c);
    setSimulateStorageFailure(true);
    try {
      assert.equal((await submitQuote({ idempotency_key: 'crm-fail-1' })).status, 503);
    } finally {
      setSimulateStorageFailure(false);
    }
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM inquiries').get()).c), before);
    assert.equal((await submitQuote({ idempotency_key: 'crm-fail-1' })).status, 201, 'retry after recovery succeeds');

    // Historical Freshsales rows (e.g. placeholder sandbox ids) are preserved and never processed automatically.
    const now = new Date().toISOString();
    await db.prepare(`INSERT INTO crm_delivery_queue (delivery_id, inquiry_id, target_system, status, attempts, max_attempts, next_attempt_at, created_at, updated_at) VALUES ('hist-1', ?, 'freshsales', 'pending', 0, 3, ?, ?, ?)`).run(leadId, now, now, now);
    await processDeliveryQueues(db, new Date(Date.now() + 60_000));
    const hist = await db.prepare(`SELECT * FROM crm_delivery_queue WHERE delivery_id = 'hist-1'`).get();
    assert.equal(hist.status, 'pending');
    assert.equal(hist.attempts, 0);

    process.env.DISABLE_EXTERNAL_DELIVERY = 'true';
    try {
      const res = await submitQuote({ idempotency_key: 'crm-kill-1', company: 'Kill Switch LLC', email: 'k@killswitch.example' });
      assert.equal(res.status, 201);
      const id = (await res.json()).inquiry_id;
      assert.ok(await db.prepare('SELECT inquiry_id FROM inquiries WHERE inquiry_id = ?').get(id));
      assert.equal(Number((await db.prepare('SELECT COUNT(*) AS c FROM crm_delivery_queue WHERE inquiry_id = ?').get(id)).c), 0);
    } finally {
      delete process.env.DISABLE_EXTERNAL_DELIVERY;
    }
  });

  await t.test('Search, filters and pagination', async () => {
    for (let i = 0; i < 23; i++) {
      const r = await createManualLead(db, { user_id: 'usr-admin-01', full_name: 'Admin' }, {
        idempotency_key: `bulk-${i}`,
        company: `Bulk Customer ${String(i).padStart(2, '0')}`,
        name: `Person ${i}`,
        telephone: `602555${String(1000 + i)}`,
        preferred_contact_method: 'telephone',
        property_city_or_zip: 'Phoenix',
        property_type: 'office',
        service_family: 'not-sure',
        description: 'Bulk test',
        source: i % 2 ? 'referral' : 'phone',
        priority: 'low',
      });
      assert.equal(r.ok, true);
    }
    const p1 = await (await getPage('/admin/crm/leads?priority=low')).text();
    assert.ok(p1.includes('Page 1 of 2 (23 total)'));
    const p2 = await (await getPage('/admin/crm/leads?priority=low&page=2')).text();
    assert.ok(p2.includes('Page 2 of 2'));
    const ref = await (await getPage('/admin/crm/leads?q=Bulk%20Customer%2007')).text();
    assert.ok(ref.includes('Bulk Customer 07'));
    assert.equal(ref.includes('Bulk Customer 08'), false);
    const bySource = await (await getPage('/admin/crm/leads?source=referral&priority=low')).text();
    assert.ok(bySource.includes('Showing 11 record(s).') || bySource.includes('(11 total)'));
    const unassigned = await (await getPage('/admin/crm/leads?owner=unassigned')).text();
    assert.equal(unassigned.includes('Sonoran Retail Partners</a><br><small class="muted">Dana'), false, 'assigned lead hidden from unassigned filter');
    const contacts = await (await getPage('/admin/crm/contacts?q=rita')).text();
    assert.ok(contacts.includes('Rita Gomez'));
    const board = await (await getPage('/admin/crm/opportunities?view=board')).text();
    assert.ok(board.includes('Bulk Customer'), 'new leads appear in the New column');
  });
});
