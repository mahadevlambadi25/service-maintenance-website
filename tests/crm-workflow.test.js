import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hashPassword } from '../src/lib/crypto.js';
import { utcIsoToPhoenixInput } from '../src/lib/time.js';
import { createAppServer } from '../src/server.js';
import { generateDueNotifications, resetDueSweepThrottle } from '../src/services/crm.js';

const phx = (offsetMs) => utcIsoToPhoenixInput(new Date(Date.now() + offsetMs).toISOString());

test('Complete CRM Workflow Simplification (Phases 1–13 E2E)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-crm-wf-'));
  const { server, db } = await createAppServer({
    dbPath: path.join(tmpDir, 'crm-wf.db'),
    storageRoot: path.join(tmpDir, 'storage'),
    startWorker: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const pass = 'CrmWf-2026!';
  const nowIso = new Date().toISOString();

  // Seed admin + 2 sales employees (1 manager w/ crm_assign, 1 regular rep) + 1 ops user
  const staff = [
    ['wf-admin', 'wf-admin@test.local', 'Admin User', 'Platform Administrator', []],
    ['wf-mgr', 'wf-mgr@test.local', 'Maya Manager', 'Content Editor', ['crm_sales', 'crm_customers', 'crm_followups', 'crm_team', 'crm_assign', 'crm_reports']],
    ['wf-rep', 'wf-rep@test.local', 'Ravi Rep', 'Content Editor', ['crm_sales', 'crm_customers', 'crm_followups']],
    ['wf-ops', 'wf-ops@test.local', 'Omar Ops', 'Content Editor', ['crm_service', 'crm_customers', 'crm_followups']],
  ];
  for (const [id, email, name, role, grants] of staff) {
    await db
      .prepare(
        `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, crm_permissions_json, totp_secret, mfa_enabled, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, '', 0, 1, ?, ?)`
      )
      .run(id, email, name, hashPassword(pass), role, JSON.stringify(grants), nowIso, nowIso);
  }

  async function login(email) {
    const res = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: pass }).toString(),
      redirect: 'manual',
    });
    assert.equal(res.status, 302);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const html = await (await fetch(`${base}/admin/`, { headers: { Cookie: cookie } })).text();
    const csrf = (html.match(/data-csrf="([^"]+)"/) || [])[1] || '';
    return { cookie, csrf };
  }
  const post = (route, body, auth) =>
    fetch(`${base}${route}`, {
      method: 'POST',
      headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
      body: JSON.stringify({ csrf_token: auth.csrf, ...body }),
    });
  const get = (route, auth) => fetch(`${base}${route}`, { headers: { Cookie: auth.cookie } });
  const submitProposal = (overrides = {}) => {
    const fd = new FormData();
    const data = {
      idempotency_key: `wf-${Math.random().toString(36).slice(2)}`,
      name: 'Priya Sharma',
      company: 'Desert Peaks Plaza',
      email: 'priya@desertpeaks.example',
      telephone: '(480) 555-0199',
      preferred_contact_method: 'email',
      service_needed: 'hvac-mechanical',
      property_city_or_zip: 'Tempe, AZ 85281',
      property_type: 'office',
      description: 'Need commercial rooftop HVAC maintenance proposal.',
      privacy_ack: 'on',
      ...overrides,
    };
    for (const [k, v] of Object.entries(data)) fd.append(k, v);
    return fetch(`${base}/api/inquiries`, { method: 'POST', body: fd });
  };

  try {
    const admin = await login('wf-admin@test.local');
    const mgr = await login('wf-mgr@test.local');
    const rep = await login('wf-rep@test.local');
    const ops = await login('wf-ops@test.local');

    // Phase 1: Customer submission creates New, Unassigned lead + dedupe
    const s1 = await (await submitProposal({ idempotency_key: 'wf-dup-1' })).json();
    assert.equal(s1.ok, true);
    const leadId = s1.inquiry_id;
    const s1Dup = await (await submitProposal({ idempotency_key: 'wf-dup-1' })).json();
    assert.equal(s1Dup.inquiry_id, leadId, 'duplicate submission returns same lead');
    const leadRow = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(leadRow.status, 'received');
    assert.equal(leadRow.owner_user_id, null, 'admin is NOT automatically assigned as owner');

    // Second lead for bulk assignment
    const s2 = await (await submitProposal({ company: 'Mesa Tech Park', email: 'lee@mesatech.example', idempotency_key: 'wf-lead-2' })).json();
    const lead2Id = s2.inquiry_id;

    // Phase 2: Bulk assignment (rep blocked 403, mgr allowed 200)
    assert.equal((await post('/admin/api/crm/leads/bulk-assign', { inquiry_ids: [leadId], owner_user_id: 'wf-rep' }, rep)).status, 403);
    const bulkRes = await (await post('/admin/api/crm/leads/bulk-assign', { inquiry_ids: [leadId, lead2Id], owner_user_id: 'wf-rep' }, mgr)).json();
    assert.equal(bulkRes.ok, true);
    assert.equal(bulkRes.assigned.length, 2);
    const afterAssign = await db.prepare('SELECT owner_user_id, assigned_by_name FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(afterAssign.owner_user_id, 'wf-rep');
    assert.equal(afterAssign.assigned_by_name, 'Maya Manager');
    assert.ok(await db.prepare(`SELECT notification_id FROM crm_notifications WHERE user_id = 'wf-rep' AND notification_type = 'lead_assigned'`).get());

    // Phase 3: My Work 7 sections render cleanly for assigned rep
    const myWorkHtml = await (await get('/admin/crm', rep)).text();
    for (const heading of ['My open leads', 'Requiring first contact', 'Follow-ups due today', 'Overdue follow-ups', 'Proposals awaiting response', 'Recently updated leads', 'Completed / closed leads']) {
      assert.ok(myWorkHtml.includes(heading), `My Work missing section: ${heading}`);
    }

    // Phase 5: Record contact outcome (never auto-advances status!)
    const actRes = await post('/admin/api/crm/activities', { inquiry_id: leadId, activity_type: 'call', outcome: 'connected', subject: 'Intro call', body: 'Confirmed 4 rooftop units need quarterly service.' }, rep);
    assert.equal(actRes.status, 200);
    const afterCall = await db.prepare('SELECT status, contacted_at FROM inquiries WHERE inquiry_id = ?').get(leadId);
    assert.equal(afterCall.status, 'received', 'logging call must NOT silently advance status');
    assert.ok(afterCall.contacted_at, 'contacted_at timestamp recorded');

    // Phase 6: Follow-up scheduling, due_today filter, reschedule, note & deduped notification
    const taskRes = await (await post('/admin/api/crm/tasks', { inquiry_id: leadId, title: 'Send revised quote', task_type: 'proposal', priority: 'high', due_at: phx(60 * 60_000), assigned_user_id: 'wf-rep' }, rep)).json();
    assert.equal(taskRes.ok, true);
    const fuPage = await (await get('/admin/crm/follow-ups?status=due_today&assignee=me', rep)).text();
    assert.ok(fuPage.includes('Due Today ('));
    assert.equal((await post(`/admin/api/crm/tasks/${taskRes.task_id}/note`, { note: 'Checking condenser pricing' }, rep)).status, 200);
    assert.equal((await post(`/admin/api/crm/tasks/${taskRes.task_id}/reschedule`, { due_at: phx(2 * 3600_000), note: 'Customer requested afternoon call' }, rep)).status, 200);
    resetDueSweepThrottle();
    await generateDueNotifications(db, { force: true });
    resetDueSweepThrottle();
    await generateDueNotifications(db, { force: true });
    const dueNotifs = await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = 'wf-rep' AND notification_type = 'task_due_soon'`).get();
    assert.equal(Number(dueNotifs.c), 1, 'duplicate due notification prevented');

    // Phase 7 & 8: Qualify -> Create Proposal -> Mark Sent -> Move to Won (validates value > 0)
    const oppRes = await (await post(`/admin/api/crm/leads/${leadId}/opportunity`, { name: 'Desert Peaks HVAC Contract', estimated_value: '' }, rep)).json();
    assert.equal(oppRes.ok, true);
    const oppId = oppRes.opportunity_id;
    const badProp = await post('/admin/api/crm/proposals', { opportunity_id: oppId, title: 'Bad Dates', amount: 12000, proposal_date: '2026-12-25', valid_until: '2026-12-20' }, rep);
    assert.equal(badProp.status, 400, 'expiry before proposal date rejected');
    const propRes = await (await post('/admin/api/crm/proposals', { opportunity_id: oppId, title: 'Quarterly HVAC Plan', amount: 24000, services_summary: '4 RTUs quarterly PM', proposal_date: '2026-12-21', valid_until: '2027-01-20', status: 'draft' }, rep)).json();
    assert.equal(propRes.ok, true);
    const propId = propRes.proposal_id;
    const draftPropHtml = await (await get(`/admin/crm/leads/${leadId}`, rep)).text();
    assert.ok(draftPropHtml.includes('Send Proposal'), 'draft proposal shows Send Proposal NBA');
    assert.ok(draftPropHtml.includes('Review Draft Proposal'), 'draft proposal shows Review Draft Proposal CTA');
    const sentRes = await post(`/admin/api/crm/proposals/${propId}`, { status: 'sent' }, rep);
    assert.equal(sentRes.status, 200);
    let opp = await db.prepare('SELECT stage, version FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.equal(opp.stage, 'proposal_sent', 'marking proposal sent advances qualified opp to proposal_sent');

    // Closing Won without positive deal value blocked
    const wonNoVal = await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_won', estimated_value: 0, version: opp.version }, rep);
    assert.equal(wonNoVal.status, 400, 'Won requires deal value > 0');

    // Phase 9 & 10: Close Won -> Customer converted + idempotent Service Handover created (no fake projects!)
    const projectsBefore = Number((await db.prepare('SELECT COUNT(*) AS c FROM projects').get()).c);
    const wonRes = await (await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_won', estimated_value: 24000, version: opp.version, note: 'Signed annual agreement' }, rep)).json();
    assert.equal(wonRes.ok, true);
    assert.equal(wonRes.handoverCreated, true);
    const projectsAfter = Number((await db.prepare('SELECT COUNT(*) AS c FROM projects').get()).c);
    assert.equal(projectsAfter, projectsBefore, 'NEVER creates fake completed projects on deal win');
    const acct = await db.prepare(`SELECT converted_from_inquiry_id, converted_at, final_deal_value FROM accounts WHERE organization_name = 'Desert Peaks Plaza'`).get();
    assert.equal(acct.converted_from_inquiry_id, leadId);
    assert.equal(acct.final_deal_value, 24000);
    assert.ok(acct.converted_at);

    // Direct stage change out of Closed Won blocked
    opp = await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.equal((await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'negotiation', version: opp.version }, rep)).status, 409);

    // Update Service Handover as Operations user
    const hoRes = await post(`/admin/api/crm/opportunities/${oppId}/handover`, { status: 'acknowledged', ops_contact_user_id: 'wf-ops', special_requirements: 'Roof hatch key with building manager.' }, ops);
    assert.equal(hoRes.status, 200);
    const hoPage = await (await get('/admin/crm/handovers', ops)).text();
    assert.ok(hoPage.includes('Desert Peaks Plaza') && hoPage.includes('Acknowledged'));

    // Phase 11: Lost lead requires reason; only manager can reopen
    const opp2Res = await (await post(`/admin/api/crm/leads/${lead2Id}/opportunity`, { name: 'Mesa Tech Deal', estimated_value: 9000 }, rep)).json();
    const opp2Id = opp2Res.opportunity_id;
    let opp2 = await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(opp2Id);
    assert.equal((await post(`/admin/api/crm/opportunities/${opp2Id}`, { stage: 'closed_lost', version: opp2.version }, rep)).status, 400);
    assert.equal((await post(`/admin/api/crm/opportunities/${opp2Id}`, { stage: 'closed_lost', lost_reason: 'price', lost_reason_detail: 'Budget cut', version: opp2.version }, rep)).status, 200);
    assert.equal((await post(`/admin/api/crm/opportunities/${opp2Id}/reopen`, { target_stage: 'negotiation' }, rep)).status, 403, 'regular rep cannot reopen closed deal');
    assert.equal((await post(`/admin/api/crm/opportunities/${opp2Id}/reopen`, { target_stage: 'negotiation', note: 'Revised scope requested' }, mgr)).status, 200, 'manager can reopen closed deal');

    // Phase 12: Reports render employee-wise & lead source performance
    const reportsHtml = await (await get('/admin/crm/reports', admin)).text();
    assert.ok(reportsHtml.includes('Employee-wise performance'));
    assert.ok(reportsHtml.includes('Lead source performance'));
    assert.ok(reportsHtml.includes('Ravi Rep'));

    // Lead detail page renders simplified header, Next Best Action, requirements & timeline
    const detailHtml = await (await get(`/admin/crm/leads/${leadId}`, rep)).text();
    assert.ok(detailHtml.includes('Back to Leads'));
    assert.ok(detailHtml.includes('Next Best Action'));
    assert.ok(detailHtml.includes('Call Customer'));
    assert.ok(detailHtml.includes('Create Proposal'));
    assert.ok(detailHtml.includes('Connected'));
    assert.ok(detailHtml.includes('Assigned by Maya Manager'));
    assert.ok(detailHtml.includes('Service Handover'));

    // Requirements update persists without assuming budget when blank
    const reqLead = (await (await submitProposal({ company: 'Apex Offices', email: 'kim@apex.example', idempotency_key: 'wf-req-1' })).json()).inquiry_id;
    const unassignedHtml = await (await get(`/admin/crm/leads/${reqLead}`, mgr)).text();
    assert.ok(unassignedHtml.includes('Assign Lead'), 'unassigned lead shows Assign Lead NBA');
    assert.ok(!unassignedHtml.includes('<dt>Budget</dt>'), 'budget hidden when not provided');
    await post(`/admin/api/crm/leads/${reqLead}/assign`, { owner_user_id: 'wf-rep' }, mgr);
    const assignedHtml = await (await get(`/admin/crm/leads/${reqLead}`, rep)).text();
    assert.ok(assignedHtml.includes('Contact Customer'), 'assigned lead shows Contact Customer NBA');
    await post('/admin/api/crm/activities', { inquiry_id: reqLead, activity_type: 'call', outcome: 'connected', subject: 'First call', body: 'Needs pricing.' }, rep);
    const missingReqHtml = await (await get(`/admin/crm/leads/${reqLead}`, rep)).text();
    assert.ok(missingReqHtml.includes('Complete Requirements'), 'contacted lead with missing fields shows Complete Requirements NBA');
    const reqV = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(reqLead)).crm_version;
    const updReq = await post(`/admin/api/crm/leads/${reqLead}/update`, { version: reqV, update_requirements: '1', property_details: 'Apex Tower Suite 400', site_count: '3', desired_timing: 'Within 30 days', budget: '$18,000', description: 'Quarterly PM across 3 suites.' }, rep);
    assert.equal(updReq.status, 200);
    const completeReqHtml = await (await get(`/admin/crm/leads/${reqLead}`, rep)).text();
    assert.ok(completeReqHtml.includes('Apex Tower Suite 400'));
    assert.ok(completeReqHtml.includes('$18,000'));
    assert.ok(completeReqHtml.includes('Create Opportunity'), 'complete requirements lead shows Create Opportunity NBA');
  } finally {
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
