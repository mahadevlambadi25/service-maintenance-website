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

    // Lead detail page renders simplified header, guided workflow progress, Current Step NBA, requirements & timeline
    const detailHtml = await (await get(`/admin/crm/leads/${leadId}`, rep)).text();
    assert.ok(detailHtml.includes('Back to Leads'));
    assert.ok(detailHtml.includes('Current Step'));
    assert.ok(detailHtml.includes('Workflow Progress:'));
    assert.ok(detailHtml.includes('What you need to do'));
    assert.ok(detailHtml.includes('After completion'));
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
    assert.ok(missingReqHtml.includes('Verify Requirements'), 'contacted lead with missing fields shows Verify Requirements NBA');
    const reqV = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(reqLead)).crm_version;
    const updReq = await post(`/admin/api/crm/leads/${reqLead}/update`, { version: reqV, update_requirements: '1', property_details: 'Apex Tower Suite 400', site_count: '3', desired_timing: 'Within 30 days', budget: '$18,000', description: 'Quarterly PM across 3 suites.' }, rep);
    assert.equal(updReq.status, 200);
    const completeReqHtml = await (await get(`/admin/crm/leads/${reqLead}`, rep)).text();
    assert.ok(completeReqHtml.includes('Apex Tower Suite 400'));
    assert.ok(completeReqHtml.includes('$18,000'));
    assert.ok(completeReqHtml.includes('Step 5 — Qualify Lead'), 'complete requirements lead guides to explicit Qualify Lead step');

    // Qualify -> Step 6 Create Opportunity
    const reqV2 = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(reqLead)).crm_version;
    assert.equal((await post(`/admin/api/crm/leads/${reqLead}/update`, { version: reqV2, status: 'qualified' }, rep)).status, 200);
    const qualifiedHtml = await (await get(`/admin/crm/leads/${reqLead}`, rep)).text();
    assert.ok(qualifiedHtml.includes('Step 6 — Create Opportunity'), 'qualified lead guides to Create Opportunity');
  } finally {
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Guided CRM Workflow: Lead to Service Completion (Steps 1–13, Revisions, Acceptance & Service Jobs)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-guided-wf-'));
  const { server, db } = await createAppServer({
    dbPath: path.join(tmpDir, 'guided.db'),
    storageRoot: path.join(tmpDir, 'storage'),
    startWorker: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const pass = 'Guided-2026!';
  const nowIso = new Date().toISOString();

  const staff = [
    ['g-admin', 'g-admin@test.local', 'Admin Boss', 'Platform Administrator', []],
    ['g-mgr', 'g-mgr@test.local', 'Morgan Mgr', 'Content Editor', ['crm_sales', 'crm_customers', 'crm_followups', 'crm_team', 'crm_assign', 'crm_reports']],
    ['g-rep', 'g-rep@test.local', 'Sam Sales', 'Content Editor', ['crm_sales', 'crm_customers', 'crm_followups']],
    ['g-ops', 'g-ops@test.local', 'Olive Ops', 'Content Editor', ['crm_service', 'crm_customers', 'crm_followups']],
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

  try {
    const admin = await login('g-admin@test.local');
    const mgr = await login('g-mgr@test.local');
    const rep = await login('g-rep@test.local');
    const ops = await login('g-ops@test.local');

    // Admin sees Workflow Control Overview; regular rep does not
    const adminOverview = await (await get('/admin/crm', admin)).text();
    const repOverview = await (await get('/admin/crm', rep)).text();
    assert.ok(adminOverview.includes('Workflow Control Overview'));
    assert.ok(!repOverview.includes('Workflow Control Overview'));

    // Step 1: New Lead
    const fd = new FormData();
    for (const [k, v] of Object.entries({
      idempotency_key: 'guided-001',
      name: 'Taylor Reed',
      company: 'Canyon Medical Plaza',
      email: 'taylor@canyonmed.example',
      telephone: '(480) 555-0144',
      preferred_contact_method: 'telephone',
      service_needed: 'hvac-mechanical',
      property_city_or_zip: 'Scottsdale, AZ 85251',
      property_type: 'office',
      description: 'Quarterly RTU preventive maintenance.',
      privacy_ack: 'on',
    })) fd.append(k, v);
    const created = await (await fetch(`${base}/api/inquiries`, { method: 'POST', body: fd })).json();
    const leadId = created.inquiry_id;

    // Step 2: Assign Lead
    assert.ok((await (await get(`/admin/crm/leads/${leadId}`, mgr)).text()).includes('Step 2 — Assign Lead'));
    assert.equal((await post(`/admin/api/crm/leads/${leadId}/assign`, { owner_user_id: 'g-rep' }, mgr)).status, 200);

    // Step 3: No Answer -> guides to Schedule Follow-up (does NOT jump ahead)
    assert.equal((await post('/admin/api/crm/activities', { inquiry_id: leadId, activity_type: 'call', outcome: 'no_answer', subject: 'First dial', body: 'Left voicemail.' }, rep)).status, 200);
    const noAnsHtml = await (await get(`/admin/crm/leads/${leadId}`, rep)).text();
    assert.ok(noAnsHtml.includes('Step 3 — Schedule Follow-up'), 'no_answer guides to Schedule Follow-up');

    // Step 3 connected -> Step 4 Verify Requirements
    assert.equal((await post('/admin/api/crm/activities', { inquiry_id: leadId, activity_type: 'call', outcome: 'connected', subject: 'Callback connected', body: 'Confirmed 2 buildings.' }, rep)).status, 200);
    assert.ok((await (await get(`/admin/crm/leads/${leadId}`, rep)).text()).includes('Step 4 — Verify Requirements'));

    // Step 4 complete requirements -> Step 5 Qualify Lead
    const v1 = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(leadId)).crm_version;
    assert.equal((await post(`/admin/api/crm/leads/${leadId}/update`, { version: v1, update_requirements: '1', site_count: '2', desired_timing: 'Within 14 days', property_details: 'Canyon Plaza North & South', description: 'Quarterly PM for 6 RTUs.' }, rep)).status, 200);
    assert.ok((await (await get(`/admin/crm/leads/${leadId}`, rep)).text()).includes('Step 5 — Qualify Lead'));

    // Step 5 Qualify -> Step 6 Create Opportunity
    const v2 = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(leadId)).crm_version;
    assert.equal((await post(`/admin/api/crm/leads/${leadId}/update`, { version: v2, status: 'qualified' }, rep)).status, 200);
    assert.ok((await (await get(`/admin/crm/leads/${leadId}`, rep)).text()).includes('Step 6 — Create Opportunity'));

    // Step 6 Create Opportunity -> Step 7 Create Proposal
    const oppRes = await (await post(`/admin/api/crm/leads/${leadId}/opportunity`, { name: 'Canyon Medical RTU Plan', estimated_value: 15000 }, rep)).json();
    const oppId = oppRes.opportunity_id;
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 7 — Create Proposal'));

    // Step 7: Cannot create proposal directly as Accepted; line items auto-calculate amount
    assert.equal((await post('/admin/api/crm/proposals', { opportunity_id: oppId, title: 'Auto Accept Blocked', amount: 15000, status: 'accepted' }, rep)).status, 400);
    const prop1 = await (await post('/admin/api/crm/proposals', {
      opportunity_id: oppId,
      title: 'RTU Preventive Maintenance',
      status: 'pending_approval',
      item_desc_1: 'RTU Inspection',
      item_qty_1: '6',
      item_price_1: '500',
      item_desc_2: 'Filter Replacement',
      item_qty_2: '6',
      item_price_2: '150',
      terms_and_conditions: 'Net 30, quarterly invoicing.',
    }, rep)).json();
    assert.equal(prop1.ok, true);
    assert.equal(prop1.version_number, 1);
    const p1Row = await db.prepare('SELECT amount FROM crm_proposals WHERE proposal_id = ?').get(prop1.proposal_id);
    assert.equal(Number(p1Row.amount), 3900, 'line items auto-calculate total (6*500 + 6*150)');
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 7 — Proposal Pending Approval'));

    // Regular rep cannot self-approve pending_approval -> sent (403); manager approves & sends (200)
    assert.equal((await post(`/admin/api/crm/proposals/${prop1.proposal_id}`, { status: 'sent' }, rep)).status, 403, 'rep cannot self-approve pending proposal');
    assert.equal((await post(`/admin/api/crm/proposals/${prop1.proposal_id}`, { status: 'sent' }, mgr)).status, 200, 'manager approves and sends pending proposal');
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 8 — Track Customer Response'));

    // Step 8: Customer requests changes -> Create Revised Proposal (v2 preserves v1; rep cannot bypass approval with status='sent')
    assert.equal((await post(`/admin/api/crm/proposals/${prop1.proposal_id}`, { customer_response: 'changes_requested', customer_feedback: 'Please include condenser coil wash.' }, rep)).status, 200);
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 8 — Create Revised Proposal'));
    assert.equal((await post(`/admin/api/crm/proposals/${prop1.proposal_id}/revise`, { amount: 4600, status: 'sent', terms_and_conditions: 'Includes annual coil wash. Net 30.' }, rep)).status, 403, 'rep cannot send revised proposal directly without manager approval');
    const prop2 = await (await post(`/admin/api/crm/proposals/${prop1.proposal_id}/revise`, { amount: 4600, status: 'pending_approval', terms_and_conditions: 'Includes annual coil wash. Net 30.' }, rep)).json();
    assert.equal(prop2.ok, true);
    assert.equal(prop2.version_number, 2);
    // Duplicate revise click does not create duplicate proposal or duplicate revise_proposal audit row
    const prop2Dup = await (await post(`/admin/api/crm/proposals/${prop1.proposal_id}/revise`, { amount: 4600, status: 'pending_approval', terms_and_conditions: 'Includes annual coil wash. Net 30.' }, rep)).json();
    assert.equal(prop2Dup.proposal_id, prop2.proposal_id);
    assert.equal(prop2Dup.duplicate, true);
    const revAudits = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'revise_proposal' AND object_id = ?`).get(prop2.proposal_id);
    assert.equal(Number(revAudits.c), 1, 'duplicate revise does not write duplicate audit entry');
    // Manager approves & sends v2
    assert.equal((await post(`/admin/api/crm/proposals/${prop2.proposal_id}`, { status: 'sent' }, rep)).status, 403, 'rep cannot self-approve revised proposal');
    assert.equal((await post(`/admin/api/crm/proposals/${prop2.proposal_id}`, { status: 'sent' }, mgr)).status, 200, 'manager approves and sends revised proposal');
    const allProps = await db.prepare('SELECT version_number, parent_proposal_id FROM crm_proposals WHERE opportunity_id = ? ORDER BY version_number').all(oppId);
    assert.equal(allProps.length, 2);
    assert.equal(allProps[1].parent_proposal_id, prop1.proposal_id);

    // Step 9 & 10: Negotiation + Won requires acceptance confirmation
    const oppRow1 = await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.equal((await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'negotiation', negotiation_notes: 'Agreed to $4,500 annual with Net 30.', version: oppRow1.version }, rep)).status, 200);
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 9 — Negotiation &amp; Deal Outcome'));
    const oppRow2 = await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(oppId);
    assert.equal((await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_won', estimated_value: 4500, version: oppRow2.version }, rep)).status, 400, 'Won blocked without acceptance confirmation');
    const won = await (await post(`/admin/api/crm/opportunities/${oppId}`, { stage: 'closed_won', estimated_value: 4500, acceptance_note: 'Signed PDF received via email Dec 21.', version: oppRow2.version }, rep)).json();
    assert.equal(won.ok, true);
    assert.equal(won.handoverCreated, true);
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, rep)).text()).includes('Step 12 — Service Handover'));

    // Step 12 & 13: Handover -> Service Job (sales rep blocked from creating/managing service jobs!)
    assert.equal((await post('/admin/api/crm/service-jobs', { opportunity_id: oppId, title: 'Unauthorized Job' }, rep)).status, 403);
    assert.equal((await post(`/admin/api/crm/opportunities/${oppId}/handover`, { status: 'acknowledged', ops_contact_user_id: 'g-ops' }, ops)).status, 200);
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, ops)).text()).includes('Step 13 — Start Service Delivery'));

    const jobRes = await (await post('/admin/api/crm/service-jobs', { opportunity_id: oppId, title: 'Canyon RTU Q1 Service', assigned_user_id: 'g-ops', scheduled_date: '2026-12-28', status: 'in_progress' }, ops)).json();
    assert.equal(jobRes.ok, true);
    const jobPage = await (await get('/admin/crm/service-jobs', ops)).text();
    assert.ok(jobPage.includes('Canyon RTU Q1 Service'));

    // Step 13: Service Job completion requires completion note
    assert.equal((await post(`/admin/api/crm/service-jobs/${jobRes.service_job_id}`, { status: 'completed' }, ops)).status, 400);
    assert.equal((await post(`/admin/api/crm/service-jobs/${jobRes.service_job_id}`, { status: 'completed', completion_note: 'All 6 RTUs serviced and filters replaced.' }, ops)).status, 200);
    assert.ok((await (await get(`/admin/crm/opportunities/${oppId}`, ops)).text()).includes('Step 13 — Service Completed'));
    assert.ok((await (await get(`/admin/crm/leads/${leadId}`, rep)).text()).includes('Step 13 — Service Completed'));

    // --- Regression tests for ALL production-readiness review findings ---
    // Finding #1: Other sales rep (no crm_team/admin) cannot view Rep1's handovers or service jobs
    await db
      .prepare(
        `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, crm_permissions_json, totp_secret, mfa_enabled, active, created_at, updated_at)
         VALUES ('g-rep2', 'g-rep2@test.local', 'Second Rep', ?, 'Content Editor', '[]', ?, '', 0, 1, ?, ?)`
      )
      .run(hashPassword(pass), JSON.stringify(['crm_sales', 'crm_customers', 'crm_followups']), nowIso, nowIso);
    const rep2 = await login('g-rep2@test.local');
    assert.ok(!(await (await get('/admin/crm/handovers', rep2)).text()).includes('Canyon Medical Plaza'), 'rep2 cannot see rep1 handover');
    assert.ok(!(await (await get('/admin/crm/service-jobs', rep2)).text()).includes('Canyon RTU Q1 Service'), 'rep2 cannot see rep1 service job');

    // Finding #2: Accepted proposal is immutable (409) — must create revised version instead
    assert.equal((await post(`/admin/api/crm/proposals/${prop2.proposal_id}`, { status: 'accepted', customer_response: 'accepted' }, rep)).status, 200);
    assert.equal((await post(`/admin/api/crm/proposals/${prop2.proposal_id}`, { status: 'draft', amount: 1 }, rep)).status, 409, 'accepted proposal cannot be mutated');
    const prop3 = await (await post(`/admin/api/crm/proposals/${prop2.proposal_id}/revise`, { amount: 4700, status: 'draft' }, rep)).json();
    assert.equal(prop3.ok, true);
    assert.equal(prop3.version_number, 3);

    // Finding #3: Service job cannot be created for open (non-Won, no-handover) opportunity
    const fdOpen = new FormData();
    for (const [k, v] of Object.entries({
      idempotency_key: 'guided-open-002', name: 'Open Lead', company: 'Open Co', email: 'open@co.example',
      telephone: '(480) 555-0188', preferred_contact_method: 'telephone', service_needed: 'hvac-mechanical',
      property_city_or_zip: 'Mesa, AZ 85201', property_type: 'office', description: 'Open deal.', privacy_ack: 'on',
    })) fdOpen.append(k, v);
    const openLead = (await (await fetch(`${base}/api/inquiries`, { method: 'POST', body: fdOpen })).json()).inquiry_id;
    await post(`/admin/api/crm/leads/${openLead}/assign`, { owner_user_id: 'g-rep' }, mgr);
    const openOpp = (await (await post(`/admin/api/crm/leads/${openLead}/opportunity`, { name: 'Open Deal', estimated_value: 2000 }, rep)).json()).opportunity_id;
    assert.equal((await post('/admin/api/crm/service-jobs', { opportunity_id: openOpp, title: 'Premature Job' }, ops)).status, 409, 'cannot create service job for open deal');

    // Finding #4: Duplicate proposal submissions are deduplicated (explicit key + identical rapid repeat)
    const dupA = await (await post('/admin/api/crm/proposals', { opportunity_id: openOpp, title: 'Idem Prop', amount: 900, idempotency_key: 'idem-prop-1' }, rep)).json();
    const dupB = await (await post('/admin/api/crm/proposals', { opportunity_id: openOpp, title: 'Idem Prop', amount: 900, idempotency_key: 'idem-prop-1' }, rep)).json();
    assert.equal(dupA.proposal_id, dupB.proposal_id, 'explicit idempotency_key prevents duplicate proposal');
    assert.equal(dupB.duplicate, true);
    const rapidA = await (await post('/admin/api/crm/proposals', { opportunity_id: openOpp, title: 'Rapid Prop', amount: 1100, status: 'draft' }, rep)).json();
    const rapidB = await (await post('/admin/api/crm/proposals', { opportunity_id: openOpp, title: 'Rapid Prop', amount: 1100, status: 'draft' }, rep)).json();
    assert.equal(rapidA.proposal_id, rapidB.proposal_id, 'identical rapid repeat deduplicated');

    // Finding #6: Disqualifying a lead requires a reason
    const fdDq = new FormData();
    for (const [k, v] of Object.entries({
      idempotency_key: 'guided-dq-003', name: 'DQ Lead', company: 'DQ Co', email: 'dq@co.example',
      telephone: '(480) 555-0177', preferred_contact_method: 'telephone', service_needed: 'hvac-mechanical',
      property_city_or_zip: 'Mesa, AZ 85201', property_type: 'office', description: 'Test dq.', privacy_ack: 'on',
    })) fdDq.append(k, v);
    const dqLead = (await (await fetch(`${base}/api/inquiries`, { method: 'POST', body: fdDq })).json()).inquiry_id;
    await post(`/admin/api/crm/leads/${dqLead}/assign`, { owner_user_id: 'g-rep' }, mgr);
    const dqV = (await db.prepare('SELECT crm_version FROM inquiries WHERE inquiry_id = ?').get(dqLead)).crm_version;
    assert.equal((await post(`/admin/api/crm/leads/${dqLead}/update`, { version: dqV, status: 'disqualified' }, rep)).status, 400, 'disqualified requires reason');
    assert.equal((await post(`/admin/api/crm/leads/${dqLead}/update`, { version: dqV, status: 'disqualified', note: 'Outside service area.' }, rep)).status, 200, 'disqualified succeeds with reason');

    // --- Regression tests for all 4 PR #6 pre-merge review findings ---
    // PR6-1: New proposal blocked on closed_won/closed_lost (409) & consistent manager approval for status='sent' (403 for rep)
    assert.equal((await post('/admin/api/crm/proposals', { opportunity_id: openOpp, title: 'Rep Direct Send Blocked', amount: 500, status: 'sent' }, rep)).status, 403, 'rep cannot create v1 proposal directly as sent');
    assert.equal((await post('/admin/api/crm/proposals', { opportunity_id: oppId, title: 'New On Won Blocked', amount: 500, status: 'draft' }, mgr)).status, 409, 'cannot create new proposal on closed_won opp');
    const fdLost = new FormData();
    for (const [k, v] of Object.entries({
      idempotency_key: 'guided-lost-004', name: 'Lost Lead', company: 'Lost Co', email: 'lost@co.example',
      telephone: '(480) 555-0166', preferred_contact_method: 'telephone', service_needed: 'hvac-mechanical',
      property_city_or_zip: 'Mesa, AZ 85201', property_type: 'office', description: 'Lost test.', privacy_ack: 'on',
    })) fdLost.append(k, v);
    const lostLead = (await (await fetch(`${base}/api/inquiries`, { method: 'POST', body: fdLost })).json()).inquiry_id;
    await post(`/admin/api/crm/leads/${lostLead}/assign`, { owner_user_id: 'g-rep' }, mgr);
    const lostOpp = (await (await post(`/admin/api/crm/leads/${lostLead}/opportunity`, { name: 'Lost Deal', estimated_value: 1000 }, rep)).json()).opportunity_id;
    const lostV = (await db.prepare('SELECT version FROM crm_opportunities WHERE opportunity_id = ?').get(lostOpp)).version;
    await post(`/admin/api/crm/opportunities/${lostOpp}`, { stage: 'closed_lost', lost_reason: 'price', version: lostV }, rep);
    assert.equal((await post('/admin/api/crm/proposals', { opportunity_id: lostOpp, title: 'New On Lost Blocked', amount: 500, status: 'draft' }, mgr)).status, 409, 'cannot create proposal on closed_lost opp');

    // PR6-2: Proposal state transition map (Accepted allowed ONLY from Sent or Viewed; Draft -> Accepted blocked 409)
    assert.equal((await post(`/admin/api/crm/proposals/${rapidA.proposal_id}`, { status: 'accepted' }, rep)).status, 409, 'draft cannot jump directly to accepted');
    assert.equal((await post(`/admin/api/crm/proposals/${rapidA.proposal_id}`, { status: 'pending_approval' }, rep)).status, 200, 'draft can move to pending_approval');
    assert.equal((await post(`/admin/api/crm/proposals/${rapidA.proposal_id}`, { status: 'accepted' }, mgr)).status, 409, 'pending_approval cannot jump directly to accepted');
    assert.equal((await post(`/admin/api/crm/proposals/${rapidA.proposal_id}`, { status: 'sent' }, mgr)).status, 200, 'manager moves pending_approval to sent');
    assert.equal((await post(`/admin/api/crm/proposals/${rapidA.proposal_id}`, { status: 'accepted' }, rep)).status, 200, 'sent can move to accepted');

    // PR6-3: Service job rejects mismatched handover_id / opportunity_id (400)
    const wonHo = await db.prepare('SELECT handover_id FROM crm_handovers WHERE opportunity_id = ?').get(oppId);
    assert.equal((await post('/admin/api/crm/service-jobs', { handover_id: wonHo.handover_id, opportunity_id: openOpp, title: 'Mismatch Job' }, ops)).status, 400, 'mismatched handover and opportunity rejected');

    // PR6-4: Completed service job cannot revert without admin; admin reopen syncs handover status
    assert.equal((await post(`/admin/api/crm/service-jobs/${jobRes.service_job_id}`, { status: 'scheduled' }, ops)).status, 403, 'ops cannot revert completed job');
    assert.equal((await post(`/admin/api/crm/service-jobs/${jobRes.service_job_id}`, { status: 'scheduled' }, admin)).status, 200, 'admin can reopen completed job');
    const reopenedHo = await db.prepare('SELECT status FROM crm_handovers WHERE handover_id = ?').get(wonHo.handover_id);
    assert.equal(reopenedHo.status, 'acknowledged', 'handover status synced back to acknowledged when job reopened');
  } finally {
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
