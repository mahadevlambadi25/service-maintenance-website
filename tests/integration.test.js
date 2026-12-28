import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { DEMO_USERS } from '../src/db/seed.js';
import { createAppServer } from '../src/server.js';
import { setSimulateStorageFailure } from '../src/routes/api-public.js';
import { setHeicConverter } from '../src/lib/media-processor.js';
import { setCrmFaultMode, setCrmFetch } from '../src/services/crm-adapter.js';
import { clearMailerTokenCache, setMailerFetch } from '../src/services/mailer.js';
import { runScheduleEvaluation } from '../src/services/campaign-engine.js';
import { processDeliveryQueues, waitForBackgroundWork } from '../src/services/delivery-worker.js';
import { setCustomMalwareScanner } from '../src/services/malware-scanner.js';
import { setCustomS3Client } from '../src/services/object-store.js';
import { S3Client } from '@aws-sdk/client-s3';
import { utcIsoToPhoenixInput } from '../src/lib/time.js';

// This suite exercises the preserved, optional Freshsales adapter path, so it opts in explicitly.
// The default (internal CRM, no external delivery) is covered by tests/crm.test.js.
process.env.CRM_PROVIDER = 'freshsales';

// Phoenix "YYYY-MM-DDTHH:MM" relative to the real clock, so schedule tests never expire.
const DAY_MS = 86_400_000;
const phoenixInputFromNow = (offsetMs) => utcIsoToPhoenixInput(new Date(Date.now() + offsetMs).toISOString());

function makePngBytes(width = 800, height = 600, secretText = 'GPS_HIDDEN_EXIF') {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from(`Comment\0${secretText}`, 'ascii')),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const loginCache = new Map();
async function loginAs(baseUrl, email, password = null) {
  const cacheKey = `${baseUrl}|${email}`;
  if (!password && loginCache.has(cacheKey)) {
    return loginCache.get(cacheKey);
  }
  const body = new URLSearchParams({ email, password: password || 'SM-Staff-2026!' });
  const res = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'manual',
  });
  assert.equal(res.status, 302, `Login failed for ${email}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const dashRes = await fetch(`${baseUrl}/admin/`, { headers: { Cookie: cookie } });
  const html = await dashRes.text();
  const csrfMatch = html.match(/data-csrf="([^"]+)"/);
  const result = { cookie, csrf: csrfMatch ? csrfMatch[1] : '' };
  if (!password) loginCache.set(cacheKey, result);
  return result;
}

test('Full PRD P0 Acceptance Register Integration Suite', async (t) => {
  const prevDisableS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-int-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const storageRoot = path.join(tmpDir, 'storage');
  // TEST_USE_PG=1 runs this suite against the (non-production, freshly created) DATABASE_URL instead of SQLite.
  const { server, db } = await createAppServer({ dbPath: process.env.TEST_USE_PG === '1' ? null : dbPath, storageRoot, startWorker: false });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    if (prevDisableS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevDisableS3;
    server.closeAllConnections(); // drop keep-alive sockets left by fetch
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await t.test('BRAND/CONTENT/SEO-01..04: Public pages, legacy redirects, sitemap, truthful empty states', async () => {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.ok(homeHtml.includes('Commercial maintenance. Carefully managed.'));
    assert.ok(homeHtml.includes('Promptitude Inc.'));
    // PRD v1.0 §4.5: the "roots date to 1989" claim is wrong; the catalog's "since 1992" is used instead.
    assert.equal(homeHtml.includes('1989'), false);
    assert.ok(homeHtml.includes('Serving Greater Phoenix since 1992'));
    assert.ok(homeHtml.includes('(480) 423-9196'));
    assert.equal(homeHtml.includes('lowest turnover'), false);

    // Conditional Building Engineer & Insights are hidden until approved live
    const beRes = await fetch(`${baseUrl}/services/building-engineer/`);
    assert.equal(beRes.status, 404);
    const insRes = await fetch(`${baseUrl}/insights/`);
    assert.equal(insRes.status, 404);

    // Projects and Careers truthful empty states
    const projRes = await fetch(`${baseUrl}/projects/`);
    assert.equal(projRes.status, 200);
    assert.ok((await projRes.text()).includes('Approved project case studies are being prepared'));

    const carRes = await fetch(`${baseUrl}/careers/`);
    assert.equal(carRes.status, 200);
    assert.ok((await carRes.text()).includes('No current open positions'));

    // Capabilities PDF
    const pdfRes = await fetch(`${baseUrl}/credentials/capabilities.pdf`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');

    // Legacy 301 Redirects
    for (const [oldPath, expectedDest] of [
      ['/services', '/services/'],
      ['/building-engineering', '/services/commercial-maintenance/'],
      ['/day-porter-services', '/services/day-porter/'],
      ['/special-projects', '/services/tenant-move-outs/'],
      ['/tenant-improvements-1', '/services/tenant-improvements/'],
      ['/contact-us', '/contact/'],
    ]) {
      const r = await fetch(`${baseUrl}${oldPath}`, { redirect: 'manual' });
      assert.equal(r.status, 301);
      assert.equal(r.headers.get('location'), expectedDest);
    }

    // Sitemap excludes admin, thank-you, and drafts
    const smRes = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(smRes.status, 200);
    const smXml = await smRes.text();
    assert.ok(smXml.includes('/services/day-porter/'));
    assert.equal(smXml.includes('/admin/'), false);
    assert.equal(smXml.includes('/thank-you/'), false);
    assert.equal(smXml.includes('/services/building-engineer/'), false);
  });

  await t.test('FORM-01..05 & CRM-01..03: Inquiry durability, idempotency, CRM outage replay & PII-free analytics', async () => {
    const idempKey = 'test-idemp-key-001';
    const payload = {
      idempotency_key: idempKey,
      name: 'Alex Rivera',
      company: 'Desert Logistics LLC',
      preferred_contact_method: 'email',
      email: 'alex@gmail.com',
      service_needed: 'warehouse-repairs',
      property_city_or_zip: 'Phoenix, AZ 85043',
      description: 'Torn scrim near dock 4.',
    };

    // Simulate CRM outage during submission -> Inquiry MUST still persist (201)!
    setCrmFaultMode('outage_503');
    const res1 = await fetch(`${baseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res1.status, 201);
    const j1 = await res1.json();
    assert.ok(j1.inquiry_id);

    // Exhaust retries to verify failed_review queue (after the submission-triggered pass settles)
    await waitForBackgroundWork();
    for (let i = 0; i < 4; i++) {
      await processDeliveryQueues(db, new Date(Date.now() + (i + 1) * 120_000));
    }
    const queueRow = await db.prepare('SELECT * FROM crm_delivery_queue WHERE inquiry_id = ?').get(j1.inquiry_id);
    assert.equal(queueRow.status, 'failed_review');

    // Recover CRM & replay via Platform Admin
    setCrmFaultMode('none');
    const adminAuth = await loginAs(baseUrl, 'admin@smiaz.local');
    const replayRes = await fetch(`${baseUrl}/admin/api/crm/replay/${queueRow.delivery_id}`, {
      method: 'POST',
      headers: { Cookie: adminAuth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': adminAuth.csrf },
      body: JSON.stringify({ csrf_token: adminAuth.csrf }),
    });
    assert.equal(replayRes.status, 200);
    const replayedRow = await db.prepare('SELECT * FROM crm_delivery_queue WHERE inquiry_id = ?').get(j1.inquiry_id);
    assert.equal(replayedRow.status, 'delivered');

    // Idempotency identical retry -> 200 with same inquiry_id
    const resRetry = await fetch(`${baseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(resRetry.status, 200);
    assert.equal((await resRetry.json()).inquiry_id, j1.inquiry_id);

    // Idempotency reused with different payload -> 409 conflict
    const resConflict = await fetch(`${baseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, description: 'Changed scope' }),
    });
    assert.equal(resConflict.status, 409);

    // Storage outage simulation -> 503 no false success
    setSimulateStorageFailure(true);
    const resFail = await fetch(`${baseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, idempotency_key: 'new-key-fail' }),
    });
    assert.equal(resFail.status, 503);
    setSimulateStorageFailure(false);

    // DATA-01 / DATA-02: Analytics contains no PII and only 1 generate_lead for idempotent replay
    const leadEvents = (await db.prepare(`SELECT COUNT(*) as c FROM analytics_events WHERE event_name = 'generate_lead'`).get()).c;
    assert.equal(leadEvents, 1);

    await fetch(`${baseUrl}/api/analytics/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_name: 'phone_click', service_id: 'alex@gmail.com' }),
    });
    const scrubbed = await db.prepare(`SELECT * FROM analytics_events WHERE event_name = 'phone_click'`).get();
    assert.equal(scrubbed.service_id, null);
  });

  await t.test('ADMIN-02 & SEC-01: Server-side RBAC denies unauthorized cross-role access', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const contributor = await loginAs(baseUrl, 'projects@smiaz.local');

    // Content Editor cannot access Hiring or Publish Pages
    const edJobs = await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: editor.cookie } });
    assert.equal(edJobs.status, 403);
    const edPub = await fetch(`${baseUrl}/admin/api/pages/pg-home/publish`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf }),
    });
    assert.equal(edPub.status, 403);

    // Platform Admin has NO hiring data access by default (PRD 16.03)
    const admJobs = await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: admin.cookie } });
    assert.equal(admJobs.status, 403);
    const admExport = await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: admin.cookie } });
    assert.equal(admExport.status, 403);

    // Project Contributor cannot publish projects or access applicants
    const conPub = await fetch(`${baseUrl}/admin/api/projects/proj-private-test-01/publish`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': contributor.csrf },
      body: JSON.stringify({ csrf_token: contributor.csrf }),
    });
    assert.equal(conPub.status, 403);

    // Concurrent edit version check -> 409
    const draft1 = await fetch(`${baseUrl}/admin/api/pages/pg-about/draft`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf, expected_revision: 1, hero_headline: 'Updated v2' }),
    });
    assert.equal(draft1.status, 200);
    const staleDraft = await fetch(`${baseUrl}/admin/api/pages/pg-about/draft`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf, expected_revision: 1, hero_headline: 'Stale overwrite' }),
    });
    assert.equal(staleDraft.status, 409);
  });

  await t.test('HIRE-01..08: Vacancy lifecycle, immutable snapshot, closure race, private resume & CWE-1236 export', async () => {
    const hiringOwner = await loginAs(baseUrl, 'hiring@smiaz.local');

    // Create & Open a genuine vacancy
    const createJob = await fetch(`${baseUrl}/admin/api/jobs`, {
      method: 'POST',
      headers: { Cookie: hiringOwner.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': hiringOwner.csrf },
      body: JSON.stringify({
        csrf_token: hiringOwner.csrf,
        title: 'Commercial Maintenance Technician',
        slug: 'maintenance-tech-phoenix',
        role_family: 'Maintenance',
        employment_type: 'Full-time',
        work_area: 'Phoenix / Tempe',
        schedule_text: 'Mon-Fri 7:00 AM - 3:30 PM (America/Phoenix)',
        pay_info: '$26-$32/hr DOE',
        responsibilities_html: '<p>Perform commercial repairs.</p>',
        qualifications_html: '<p>2+ years commercial experience.</p>',
      }),
    });
    assert.equal(createJob.status, 201);
    const jobCreated = await createJob.json();

    const openRes = await fetch(`${baseUrl}/admin/api/jobs/${jobCreated.requisition_id}/open`, {
      method: 'POST',
      headers: { Cookie: hiringOwner.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': hiringOwner.csrf },
      body: JSON.stringify({ csrf_token: hiringOwner.csrf }),
    });
    assert.equal(openRes.status, 200);

    // Public Job Detail has JobPosting JSON-LD while Open
    const jobPage = await fetch(`${baseUrl}/careers/maintenance-tech-phoenix/`);
    assert.equal(jobPage.status, 200);
    assert.ok((await jobPage.text()).includes('"@type":"JobPosting"'));

    // Submit application with PDF resume & formula-injection name test
    const fd = new FormData();
    fd.append('idempotency_key', 'app-idemp-001');
    fd.append('requisition_id', jobCreated.requisition_id);
    fd.append('opening_cycle_id', jobCreated.opening_cycle_id);
    fd.append('form_revision', '1');
    fd.append('name', '=CMD("bad") Jordan');
    fd.append('preferred_contact_method', 'email');
    fd.append('email', 'jordan@yahoo.com');
    fd.append('city_or_zip', '85281');
    fd.append('relevant_experience', '5 years commercial doors and drywall.');
    fd.append('privacy_ack', 'on');
    fd.append('resume', new Blob([Buffer.from('%PDF-1.4\nResume Content', 'ascii')], { type: 'application/pdf' }), 'jordan_resume.pdf');

    const applyRes = await fetch(`${baseUrl}/api/jobs/maintenance-tech-phoenix/apply`, { method: 'POST', body: fd });
    assert.equal(applyRes.status, 201);
    const applyJson = await applyRes.json();
    assert.ok(applyJson.application_id);

    // Close the role
    await fetch(`${baseUrl}/admin/api/jobs/${jobCreated.requisition_id}/close`, {
      method: 'POST',
      headers: { Cookie: hiringOwner.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': hiringOwner.csrf },
      body: JSON.stringify({ csrf_token: hiringOwner.csrf }),
    });

    // Closed job page removes JobPosting markup
    const closedPage = await fetch(`${baseUrl}/careers/maintenance-tech-phoenix/`);
    assert.equal((await closedPage.text()).includes('"@type":"JobPosting"'), false);

    // Retry of already accepted application still returns 200 receipt even after closure (HIRE-03)
    const retryRes = await fetch(`${baseUrl}/api/jobs/maintenance-tech-phoenix/apply`, { method: 'POST', body: fd });
    assert.equal(retryRes.status, 200);

    // New application while closed returns 409 job_closed (HIRE-04)
    const fdNew = new FormData();
    fdNew.append('idempotency_key', 'app-idemp-002');
    fdNew.append('requisition_id', jobCreated.requisition_id);
    fdNew.append('opening_cycle_id', jobCreated.opening_cycle_id);
    fdNew.append('name', 'Sam');
    fdNew.append('preferred_contact_method', 'telephone');
    fdNew.append('telephone', '480-555-0144');
    fdNew.append('relevant_experience', 'Porter experience');
    fdNew.append('privacy_ack', 'on');
    const closedSubmit = await fetch(`${baseUrl}/api/jobs/maintenance-tech-phoenix/apply`, { method: 'POST', body: fdNew });
    assert.equal(closedSubmit.status, 409);
    assert.equal((await closedSubmit.json()).code, 'job_closed');

    // Reopen creates a NEW opening_cycle_id; stale cycle form still gets 409 job_closed!
    await fetch(`${baseUrl}/admin/api/jobs/${jobCreated.requisition_id}/reopen`, {
      method: 'POST',
      headers: { Cookie: hiringOwner.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': hiringOwner.csrf },
      body: JSON.stringify({ csrf_token: hiringOwner.csrf }),
    });
    const staleCycleSubmit = await fetch(`${baseUrl}/api/jobs/maintenance-tech-phoenix/apply`, { method: 'POST', body: fdNew });
    assert.equal(staleCycleSubmit.status, 409);

    // Verify resume attachment NOT accessible via public /media/ and CWE-1236 protected in CSV export
    const attRow = await db.prepare('SELECT * FROM application_attachments WHERE application_id = ?').get(applyJson.application_id);
    const pubLeakCheck = await fetch(`${baseUrl}/media/${attRow.storage_key}`);
    assert.equal(pubLeakCheck.status, 404);

    const csvRes = await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: hiringOwner.cookie } });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("'=CMD"));
  });

  await t.test('CAMP-01..05: Seasonal campaigns, conflict blocking, Phoenix schedule activation & expiry', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');

    // Create two overlapping campaigns in notice_strip with equal priority
    const c1 = await fetch(`${baseUrl}/admin/api/campaigns`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        internal_title: 'Monsoon Prep Strip A',
        slug: 'monsoon-prep-a',
        placement_slot: 'notice_strip',
        priority: 30,
        start_phoenix: '2026-01-01T00:00',
        end_phoenix: '2027-12-31T23:59',
        heading: 'Monsoon Drainage Checks',
        summary: 'Prepare scuppers and downspouts before storms.',
        cta_label: 'Book review',
        cta_destination: '/request-proposal/',
      }),
    });
    const j1 = await c1.json();

    const c2 = await fetch(`${baseUrl}/admin/api/campaigns`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        internal_title: 'Monsoon Prep Strip B (Conflict)',
        slug: 'monsoon-prep-b',
        placement_slot: 'notice_strip',
        priority: 30,
        start_phoenix: '2026-01-01T00:00',
        end_phoenix: '2027-12-31T23:59',
        heading: 'Conflicting Strip',
        summary: 'Should fail approval conflict check.',
        cta_label: 'Go',
        cta_destination: '/services/',
      }),
    });
    const j2 = await c2.json();

    // Strict workflow: Draft campaign cannot jump straight to publish/schedule (409)
    const directPub = await fetch(`${baseUrl}/admin/api/campaigns/${j1.campaign_id}/approve-schedule`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(directPub.status, 409);

    for (const cid of [j1.campaign_id, j2.campaign_id]) {
      await fetch(`${baseUrl}/admin/api/campaigns/${cid}/submit-review`, {
        method: 'POST',
        headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
        body: JSON.stringify({ csrf_token: editor.csrf }),
      });
      await fetch(`${baseUrl}/admin/api/campaigns/${cid}/approve`, {
        method: 'POST',
        headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
        body: JSON.stringify({ csrf_token: publisher.csrf }),
      });
    }

    const pub1 = await fetch(`${baseUrl}/admin/api/campaigns/${j1.campaign_id}/approve-schedule`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(pub1.status, 200);

    // Equal-priority conflict must be blocked (409)
    const pub2 = await fetch(`${baseUrl}/admin/api/campaigns/${j2.campaign_id}/approve-schedule`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(pub2.status, 409);

    // Active notice strip appears on Home
    const homeLive = await (await fetch(`${baseUrl}/`)).text();
    assert.ok(homeLive.includes('Monsoon Drainage Checks'));

    // Scheduler expiry evaluation past end_at immediately removes notice strip
    await runScheduleEvaluation(db, new Date('2028-06-01T00:00:00Z'));
    const homeAfterExpiry = await (await fetch(`${baseUrl}/`)).text();
    assert.equal(homeAfterExpiry.includes('Monsoon Drainage Checks'), false);
  });

  await t.test('PROJ-01..05 & OPS-01: Photo upload EXIF strip, Before/After pairing, publish, rights withdrawal & backup', async () => {
    const contributor = await loginAs(baseUrl, 'projects@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');

    // Upload before & after PNGs containing hidden metadata text
    const fd = new FormData();
    fd.append('rights_owner', 'Client Approved');
    fd.append('alt_text', 'Warehouse concrete spall repair');
    fd.append('photos', new Blob([makePngBytes(800, 600, 'SECRET_GPS_1')], { type: 'image/png' }), 'before.png');
    fd.append('photos', new Blob([makePngBytes(800, 600, 'SECRET_GPS_2')], { type: 'image/png' }), 'after.png');

    const upRes = await fetch(`${baseUrl}/admin/api/media/upload`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'X-CSRF-Token': contributor.csrf },
      body: fd,
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.equal(upJson.accepted.length, 2);
    const [beforeAsset, afterAsset] = upJson.accepted;

    // Create project, pair images, mark documented & permitted
    const prRes = await fetch(`${baseUrl}/admin/api/projects`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': contributor.csrf },
      body: JSON.stringify({
        csrf_token: contributor.csrf,
        title: 'West Valley Distribution Dock Concrete Repair',
        slug: 'west-valley-dock-concrete',
        property_type: 'Industrial / Warehouse',
        city_region: 'Phoenix / West Valley',
        completion_date: '2026-10-28',
        challenge: 'Spalled expansion joint at dock 7.',
        agreed_scope: 'Saw-cut, dowel, and epoxy mortar pour.',
        completed_work: 'Completed agreed concrete repair around shift hours.',
      }),
    });
    const prId = (await prRes.json()).project_id;

    await fetch(`${baseUrl}/admin/api/projects/${prId}/pairs`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': contributor.csrf },
      body: JSON.stringify({
        csrf_token: contributor.csrf,
        pair_title: 'Dock 7 Apron',
        before_asset_id: beforeAsset.asset_id,
        after_asset_id: afterAsset.asset_id,
        before_caption: 'Damaged concrete apron before saw-cutting.',
        after_caption: 'Repaired level apron ready for forklifts.',
      }),
    });

    await fetch(`${baseUrl}/admin/api/projects/${prId}`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': contributor.csrf },
      body: JSON.stringify({
        csrf_token: contributor.csrf,
        naming_decision: 'anonymized',
        cover_asset_id: afterAsset.asset_id,
        completion_documented: true,
        client_permission_verified: true,
        featured_on_home: true,
        is_private_test: false,
      }),
    });

    // Strict workflow: Draft project must be submitted & approved before publishing (409)
    const pubUnapproved = await fetch(`${baseUrl}/admin/api/projects/${prId}/publish`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(pubUnapproved.status, 409);

    await fetch(`${baseUrl}/admin/api/projects/${prId}/submit-review`, {
      method: 'POST',
      headers: { Cookie: contributor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': contributor.csrf },
      body: JSON.stringify({ csrf_token: contributor.csrf }),
    });
    await fetch(`${baseUrl}/admin/api/projects/${prId}/approve`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });

    // Cannot publish before rights approved on assets
    const pubFail = await fetch(`${baseUrl}/admin/api/projects/${prId}/publish`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(pubFail.status, 422);

    // Approve rights & publish
    for (const a of [beforeAsset, afterAsset]) {
      await fetch(`${baseUrl}/admin/api/media/${a.asset_id}/approve-rights`, {
        method: 'POST',
        headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
        body: JSON.stringify({ csrf_token: publisher.csrf }),
      });
    }
    const pubOk = await fetch(`${baseUrl}/admin/api/projects/${prId}/publish`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(pubOk.status, 200);

    // Public project page & derivative image (stripped of SECRET_GPS_2!)
    const projHtml = await (await fetch(`${baseUrl}/projects/west-valley-dock-concrete/`)).text();
    assert.ok(projHtml.includes('Dock 7 Apron'));
    const imgRes = await fetch(`${baseUrl}/media/${afterAsset.public_derivative_key}`);
    assert.equal(imgRes.status, 200);
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.equal(imgBuf.toString('ascii').includes('SECRET_GPS_2'), false);

    // Withdraw rights -> public derivative immediately returns 404!
    await fetch(`${baseUrl}/admin/api/media/${afterAsset.asset_id}/withdraw`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    const imgAfterWithdraw = await fetch(`${baseUrl}/media/${afterAsset.public_derivative_key}`);
    assert.equal(imgAfterWithdraw.status, 404);

    // OPS-01: Portable backup export
    const bkRes = await fetch(`${baseUrl}/admin/api/backup/export.json`, { headers: { Cookie: admin.cookie } });
    assert.equal(bkRes.status, 200);
    const bkJson = await bkRes.json();
    assert.equal(bkJson.business_settings.legal_entity, 'Promptitude Inc.');
  });

  await t.test('PHASE-1-SEC: Hiring Owner assigned-scope isolation & production fault-mode guard', async () => {
    const { hashPassword } = await import('../src/lib/crypto.js');
    const { ROLES } = await import('../src/config.js');
    const nowIso = new Date().toISOString();

    // Seed a second Hiring Owner and second Hiring Reviewer who are NOT assigned to the earlier job
    await db.prepare(
      `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '[]', '', 0, 1, ?, ?)`
    ).run('usr-hiring-owner-02', 'hiring2@smiaz.local', 'Other Hiring Owner', hashPassword('SM-Staff-2026!'), ROLES.HIRING_OWNER, nowIso, nowIso);
    await db.prepare(
      `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '[]', '', 0, 1, ?, ?)`
    ).run('usr-hiring-reviewer-02', 'reviewer2@smiaz.local', 'Unassigned Reviewer', hashPassword('SM-Staff-2026!'), ROLES.HIRING_REVIEWER, nowIso, nowIso);

    const existingJob = await db.prepare(`SELECT * FROM jobs WHERE slug = 'maintenance-tech-phoenix'`).get();
    const existingApp = await db.prepare(`SELECT * FROM applications WHERE requisition_id = ?`).get(existingJob.requisition_id);
    const existingAtt = await db.prepare(`SELECT * FROM application_attachments WHERE application_id = ?`).get(existingApp.application_id);

    const ho2 = await loginAs(baseUrl, 'hiring2@smiaz.local');
    const hr2 = await loginAs(baseUrl, 'reviewer2@smiaz.local');

    // 1. Unassigned Hiring Owner CANNOT see other owner's job/application in /admin/jobs or direct URL ?app=...
    const ho2List = await (await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: ho2.cookie } })).text();
    assert.equal(ho2List.includes(existingJob.requisition_id), false);
    assert.equal(ho2List.includes(existingApp.application_id), false);

    const ho2DirectUrl = await fetch(`${baseUrl}/admin/jobs?app=${encodeURIComponent(existingApp.application_id)}`, {
      headers: { Cookie: ho2.cookie },
    });
    assert.equal(ho2DirectUrl.status, 403);

    // 2. Unassigned Hiring Owner CANNOT review, download resume, close job, or export other owner's applications
    const ho2Review = await fetch(`${baseUrl}/admin/api/applications/${existingApp.application_id}/review`, {
      method: 'POST',
      headers: { Cookie: ho2.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho2.csrf },
      body: JSON.stringify({ csrf_token: ho2.csrf, stage: 'Interview' }),
    });
    assert.equal(ho2Review.status, 403);

    const ho2Resume = await fetch(`${baseUrl}/admin/api/applications/${existingApp.application_id}/attachments/${existingAtt.attachment_id}`, {
      headers: { Cookie: ho2.cookie },
    });
    assert.equal(ho2Resume.status, 403);

    const ho2Close = await fetch(`${baseUrl}/admin/api/jobs/${existingJob.requisition_id}/close`, {
      method: 'POST',
      headers: { Cookie: ho2.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho2.csrf },
      body: JSON.stringify({ csrf_token: ho2.csrf }),
    });
    assert.equal(ho2Close.status, 404);

    const ho2Csv = await (await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: ho2.cookie } })).text();
    assert.equal(ho2Csv.includes(existingApp.application_id), false);

    // 3. Unassigned Hiring Reviewer also denied direct access
    const hr2Direct = await fetch(`${baseUrl}/admin/jobs?app=${encodeURIComponent(existingApp.application_id)}`, {
      headers: { Cookie: hr2.cookie },
    });
    assert.equal(hr2Direct.status, 403);

    const hr2Resume = await fetch(`${baseUrl}/admin/api/applications/${existingApp.application_id}/attachments/${existingAtt.attachment_id}`, {
      headers: { Cookie: hr2.cookie },
    });
    assert.equal(hr2Resume.status, 403);

    // 4. /admin/api/crm/fault-mode is disabled when NODE_ENV === 'production'
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const faultProdRes = await fetch(`${baseUrl}/admin/api/crm/fault-mode?mode=outage_503`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      });
      assert.equal(faultProdRes.status, 403);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    // 5. Storage isolation check: uploaded assets live inside tmpDir/storage, NOT workspace storage
    assert.ok(fs.existsSync(path.join(storageRoot, 'private', 'resumes', existingAtt.storage_key)));
  });

  await t.test('M365-01: Real Microsoft Graph email delivery fails safely when unconfigured, retries on 500, and succeeds via manual replay', async () => {
    const savedEnv = {
      MS_GRAPH_TENANT_ID: process.env.MS_GRAPH_TENANT_ID,
      MS_GRAPH_CLIENT_ID: process.env.MS_GRAPH_CLIENT_ID,
      MS_GRAPH_CLIENT_SECRET: process.env.MS_GRAPH_CLIENT_SECRET,
      M365_SENDER: process.env.M365_SENDER,
    };
    delete process.env.MS_GRAPH_TENANT_ID;
    delete process.env.MS_GRAPH_CLIENT_ID;
    delete process.env.MS_GRAPH_CLIENT_SECRET;
    delete process.env.M365_SENDER;
    clearMailerTokenCache();

    try {
      // Create a fresh inquiry that queues an email notification
      const inqRes = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: 'm365-test-001',
          name: 'Mail Test User',
          company: 'Mail Test Properties',
          preferred_contact_method: 'email',
          email: 'mailtest@example.org',
          property_city_or_zip: 'Phoenix, AZ 85004',
          service_needed: 'warehouse-repairs',
          description: 'Routine facility maintenance quote.',
        }),
      });
      assert.equal(inqRes.status, 201);
      const { inquiry_id: inquiryId } = await inqRes.json();

      // Without Graph credentials, notification MUST NOT falsely be marked 'sent'
      await waitForBackgroundWork();
      await processDeliveryQueues(db);
      const unconfiguredNotif = await db
        .prepare(`SELECT * FROM notification_queue WHERE reference_id = ? AND domain = 'commercial'`)
        .get(inquiryId);
      assert.equal(unconfiguredNotif.status, 'failed_review');
      assert.match(unconfiguredNotif.last_error, /not configured/i);
      assert.equal(unconfiguredNotif.provider_message_id, null);

      // Configure Graph env vars + mock Entra ID & Graph sendMail endpoints (first transient 500, then 202 Accepted)
      process.env.MS_GRAPH_TENANT_ID = 'tenant-123';
      process.env.MS_GRAPH_CLIENT_ID = 'client-456';
      process.env.MS_GRAPH_CLIENT_SECRET = 'secret-789';
      process.env.M365_SENDER = 'notifications@smiaz.com';
      clearMailerTokenCache();

      let graphMode = 'fail_500';
      const capturedGraphCalls = [];
      setMailerFetch(async (url, opts) => {
        capturedGraphCalls.push({ url, method: opts.method, body: opts.body });
        if (url.includes('login.microsoftonline.com/tenant-123/oauth2/v2.0/token')) {
          return new Response(JSON.stringify({ access_token: 'mock-graph-token', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('graph.microsoft.com/v1.0/users/notifications%40smiaz.com/sendMail')) {
          if (graphMode === 'fail_500') {
            return new Response('Upstream error', { status: 500 });
          }
          return new Response(null, {
            status: 202,
            headers: { 'request-id': 'graph-msg-accepted-001' },
          });
        }
        throw new Error(`Unexpected mailer URL: ${url}`);
      });

      // Reset to pending -> hits 500 transient backoff, stays pending (attempts = 1)
      const admin = await loginAs(baseUrl, 'admin@smiaz.local');
      const replayRetryRes = await fetch(`${baseUrl}/admin/api/notifications/replay/${unconfiguredNotif.notification_id}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      });
      assert.equal(replayRetryRes.status, 200);
      const after500 = await db.prepare(`SELECT * FROM notification_queue WHERE notification_id = ?`).get(unconfiguredNotif.notification_id);
      assert.equal(after500.status, 'pending');
      assert.equal(after500.attempts, 1);
      assert.match(after500.last_error, /500/);

      // Switch mock to 202 Accepted -> manual replay delivers & stores provider_message_id + replyTo
      graphMode = 'ok_202';
      const replayOkRes = await fetch(`${baseUrl}/admin/api/notifications/replay/${unconfiguredNotif.notification_id}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      });
      assert.equal(replayOkRes.status, 200);
      const after202 = await db.prepare(`SELECT * FROM notification_queue WHERE notification_id = ?`).get(unconfiguredNotif.notification_id);
      assert.equal(after202.status, 'sent');
      assert.equal(after202.provider_message_id, 'graph-msg-accepted-001');
      assert.equal(after202.last_error, null);

      const sendCall = capturedGraphCalls.filter((c) => c.url.includes('/sendMail')).pop();
      const sendPayload = JSON.parse(sendCall.body);
      assert.equal(sendPayload.message.toRecipients[0].emailAddress.address, 'sales@smiaz.com');
      assert.equal(sendPayload.message.replyTo[0].emailAddress.address, 'mailtest@example.org');
    } finally {
      setMailerFetch(null);
      clearMailerTokenCache();
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await t.test('CRM-03: Freshsales multi-entity upsert, duplicate prevention, Deal milestones, and analytics events', async () => {
    const savedEnv = {
      FRESHSALES_DOMAIN: process.env.FRESHSALES_DOMAIN,
      FRESHSALES_API_KEY: process.env.FRESHSALES_API_KEY,
      FRESHSALES_DEAL_STAGE_QUALIFIED: process.env.FRESHSALES_DEAL_STAGE_QUALIFIED,
      FRESHSALES_DEAL_STAGE_PROPOSAL: process.env.FRESHSALES_DEAL_STAGE_PROPOSAL,
      FRESHSALES_DEAL_STAGE_WON: process.env.FRESHSALES_DEAL_STAGE_WON,
    };
    process.env.FRESHSALES_DOMAIN = 'acme-test.myfreshworks.com';
    process.env.FRESHSALES_API_KEY = 'fs-test-key';
    process.env.FRESHSALES_DEAL_STAGE_QUALIFIED = '101';
    process.env.FRESHSALES_DEAL_STAGE_PROPOSAL = '102';
    process.env.FRESHSALES_DEAL_STAGE_WON = '103';

    const crmCalls = [];
    setCrmFetch(async (url, opts) => {
      assert.equal(opts.headers.Authorization, 'Token token=fs-test-key');
      const body = JSON.parse(opts.body);
      crmCalls.push({ url, body });

      if (url.endsWith('/crm/sales/api/sales_accounts/upsert')) {
        return new Response(JSON.stringify({ sales_account: { id: 9001, name: body.sales_account.name } }), { status: 200 });
      }
      if (url.endsWith('/crm/sales/api/contacts/upsert') || url.endsWith('/crm/sales/api/contacts')) {
        return new Response(JSON.stringify({ contact: { id: 8001, last_name: body.contact.last_name } }), { status: 200 });
      }
      if (url.endsWith('/crm/sales/api/notes')) {
        const noteId = body.note.targetable_type === 'SalesAccount' ? 7001 : 7002;
        return new Response(JSON.stringify({ note: { id: noteId } }), { status: 201 });
      }
      if (url.endsWith('/crm/sales/api/deals')) {
        return new Response(JSON.stringify({ deal: { id: 6001, name: body.deal.name } }), { status: 201 });
      }
      if (url.endsWith('/crm/sales/api/deals/upsert')) {
        return new Response(JSON.stringify({ deal: { id: body.unique_identifier.id, name: body.deal.name } }), { status: 200 });
      }
      throw new Error(`Unexpected Freshsales URL: ${url}`);
    });

    try {
      const inqRes = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: 'crm03-test-001',
          name: 'Elena Martinez',
          company: 'Copper Creek Plaza LLC',
          preferred_contact_method: 'email',
          email: 'elena@coppercreek.example',
          telephone: '(602) 555-0192',
          property_city_or_zip: 'Phoenix 85016',
          property_type: 'retail',
          service_needed: 'day-porter',
          description: 'Sealcoat and restriping across 3 buildings.',
          acquisition_utms_json: JSON.stringify({
            utm_source: 'google',
            utm_medium: 'cpc',
            utm_campaign: 'az-sealcoat',
          }),
        }),
      });
      assert.equal(inqRes.status, 201);
      const { inquiry_id: inquiryId } = await inqRes.json();

      // Prevent notification queue calls from hitting unconfigured Graph during CRM test
      (await db.prepare(`UPDATE notification_queue SET status = 'sent' WHERE reference_id = ?`).run(inquiryId));

      await waitForBackgroundWork();
      await processDeliveryQueues(db);

      const inqRow = await db.prepare(`SELECT * FROM inquiries WHERE inquiry_id = ?`).get(inquiryId);
      const acctRow = await db.prepare(`SELECT * FROM accounts WHERE account_id = ?`).get(inqRow.account_id);
      const contactRow = await db.prepare(`SELECT * FROM contacts WHERE contact_id = ?`).get(inqRow.contact_id);
      const propRow = await db.prepare(`SELECT * FROM properties WHERE property_id = ?`).get(inqRow.property_id);
      const queueRow = await db.prepare(`SELECT * FROM crm_delivery_queue WHERE inquiry_id = ?`).get(inquiryId);

      assert.equal(queueRow.status, 'delivered');
      assert.equal(acctRow.crm_account_id, '9001');
      assert.equal(contactRow.crm_contact_id, '8001');
      assert.equal(propRow.crm_property_note_id, '7001');
      assert.equal(inqRow.crm_note_id, '7002');

      const notesCountAfterSync = crmCalls.filter((c) => c.url.endsWith('/notes')).length;
      assert.equal(notesCountAfterSync, 2);

      // Replaying delivery uses stored CRM IDs and must NOT duplicate Notes
      const admin = await loginAs(baseUrl, 'admin@smiaz.local');
      await fetch(`${baseUrl}/admin/api/crm/replay/${queueRow.delivery_id}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      });
      const notesCountAfterReplay = crmCalls.filter((c) => c.url.endsWith('/notes')).length;
      assert.equal(notesCountAfterReplay, 2);

      // Advance inquiry milestones: qualified -> qualified (dup guard) -> proposal_sent -> closed_won
      const stageUpdate = async (status, dealValue) => {
        const res = await fetch(`${baseUrl}/admin/api/inquiries/${inquiryId}/status`, {
          method: 'POST',
          headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
          body: JSON.stringify({ csrf_token: admin.csrf, classification: 'valid', status, deal_value: dealValue }),
        });
        assert.equal(res.status, 200);
        return res.json();
      };

      const r1 = await stageUpdate('qualified', 18500);
      assert.equal(r1.milestoneRecorded, 'qualified_lead');
      assert.equal(r1.crmSync.crmDealId, '6001');

      const r1Dup = await stageUpdate('qualified', 18500);
      assert.equal(r1Dup.milestoneRecorded, null);

      const r2 = await stageUpdate('proposal_sent', 19200);
      assert.equal(r2.milestoneRecorded, 'proposal_sent');

      const r3 = await stageUpdate('closed_won', 19200);
      assert.equal(r3.milestoneRecorded, 'closed_won');

      // Verify exactly 1 Deal create (/deals) and 3 updates (/deals/upsert) using crm_deal_id = 6001
      const dealCreateCalls = crmCalls.filter((c) => c.url.endsWith('/crm/sales/api/deals'));
      const dealUpsertCalls = crmCalls.filter((c) => c.url.endsWith('/crm/sales/api/deals/upsert'));
      assert.equal(dealCreateCalls.length, 1);
      assert.equal(dealCreateCalls[0].body.deal.deal_stage_id, 101);
      assert.equal(dealCreateCalls[0].body.deal.amount, 18500);
      assert.equal(dealUpsertCalls.length, 3);
      assert.equal(dealUpsertCalls[2].body.unique_identifier.id, 6001);
      assert.equal(dealUpsertCalls[2].body.deal.deal_stage_id, 103);

      // Verify milestone analytics events recorded with attribution & without duplicating on repeat status save
      const milestoneEvents = await db
        .prepare(
          `SELECT event_name, service_id, acquisition_utm_source, acquisition_utm_campaign
           FROM analytics_events
           WHERE event_name IN ('qualified_lead', 'proposal_sent', 'closed_won') AND service_id = 'day-porter'
           ORDER BY created_at ASC`
        )
        .all();
      assert.deepEqual(
        milestoneEvents.map((e) => e.event_name),
        ['qualified_lead', 'proposal_sent', 'closed_won']
      );
      assert.equal(milestoneEvents[0].acquisition_utm_source, 'google');
      assert.equal(milestoneEvents[2].acquisition_utm_campaign, 'az-sealcoat');

      // Non-valid classification (existing_service) must NOT record Deal milestone analytics events
      const svcRes = await fetch(`${baseUrl}/api/service-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: 'crm03-existing-001',
          name: 'Existing Client',
          company: 'Mesa Office Park',
          preferred_contact_method: 'email',
          email: 'client@mesaoffice.example',
          property: 'Mesa Suite 100',
          urgency: 'routine',
          description: 'Replace lobby door closer.',
        }),
      });
      assert.equal(svcRes.status, 201);
      const { inquiry_id: existingSvcId } = await svcRes.json();
      const nonMilestoneRes = await fetch(`${baseUrl}/admin/api/inquiries/${existingSvcId}/status`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, classification: 'existing_service', status: 'closed_won' }),
      });
      assert.equal(nonMilestoneRes.status, 200);
      const nonMilestoneJson = await nonMilestoneRes.json();
      assert.equal(nonMilestoneJson.milestoneRecorded, null);
      assert.equal(nonMilestoneJson.crmSync, null);
    } finally {
      setCrmFetch(null);
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await t.test('PHASE-3-USERS & UX: Staff user CRUD, role change/deactivation revokes sessions, and no window.alert', async () => {
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');

    // Non-admin denied user creation
    const denyCreate = await fetch(`${baseUrl}/admin/api/users`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        email: 'unauth@smiaz.local',
        full_name: 'Unauth User',
        role: 'Content Editor',
        password: 'StrongPassword#2026',
      }),
    });
    assert.equal(denyCreate.status, 403);

    // Admin creates new staff user with extra role
    const createRes = await fetch(`${baseUrl}/admin/api/users`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({
        csrf_token: admin.csrf,
        email: 'ops.staff@smiaz.local',
        full_name: 'Maya Patel',
        role: 'Content Editor',
        extra_roles: ['Analyst'],
        password: 'StrongPassword#2026',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.user_id);
    assert.equal(created.totp_secret, undefined);
    assert.equal('totp_secret' in created, false);
    assert.equal('mfa_enrolled' in created, false);

    // The new user signs in with email + password only.
    const firstLogin = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'ops.staff@smiaz.local', password: 'StrongPassword#2026' }),
    });
    assert.equal(firstLogin.status, 302);
    assert.equal(firstLogin.headers.get('location'), '/admin/');

    // Admin issues a single-use password reset link; the user chooses a new password through it.
    const tokenIssueRes = await fetch(`${baseUrl}/admin/api/users/${created.user_id}/setup-link`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(tokenIssueRes.status, 200);
    const tokenIssueData = await tokenIssueRes.json();
    assert.equal(tokenIssueData.purpose, 'password_reset');
    assert.ok(tokenIssueData.setup_url.startsWith('/admin/account-setup?token='));
    const setupToken = new URL(tokenIssueData.setup_url, baseUrl).searchParams.get('token');

    const setupGet = await fetch(`${baseUrl}${tokenIssueData.setup_url}`);
    assert.equal(setupGet.status, 200);
    const setupHtml = await setupGet.text();
    assert.ok(setupHtml.includes('Choose a new password'));
    assert.ok(setupHtml.includes('ops.staff@smiaz.local'));
    const setupCookie = (setupGet.headers.getSetCookie?.() || [setupGet.headers.get('set-cookie')]).find((c) => c?.startsWith('sm_setup_csrf=')).split(';')[0];
    const setupCsrf = setupHtml.match(/name="csrf_token" value="([^"]+)"/)[1];
    const setupPost = await fetch(`${baseUrl}/admin/account-setup`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: setupCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf_token: setupCsrf, token: setupToken, new_password: 'ResetViaLink!2026', confirm_password: 'ResetViaLink!2026' }).toString(),
    });
    assert.equal(setupPost.status, 302);
    assert.equal(setupPost.headers.get('location'), '/admin/');
    // The link works only once.
    assert.equal((await fetch(`${baseUrl}${tokenIssueData.setup_url}`)).status, 403);

    // The old password no longer works; the new one does.
    const oldPw = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'ops.staff@smiaz.local', password: 'StrongPassword#2026' }),
    });
    assert.equal(oldPw.status, 401);
    const loginResp = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'ops.staff@smiaz.local', password: 'ResetViaLink!2026' }),
    });
    assert.equal(loginResp.status, 302);
    const staffCookie = loginResp.headers.get('set-cookie').split(';')[0];

    // New user can access /admin/analytics via extra role 'Analyst'
    const anaCheck = await fetch(`${baseUrl}/admin/analytics`, { headers: { Cookie: staffCookie } });
    assert.equal(anaCheck.status, 200);

    // Admin updates role & removes Analyst -> MUST revoke active session immediately!
    const editRes = await fetch(`${baseUrl}/admin/api/users/${created.user_id}`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({
        csrf_token: admin.csrf,
        role: 'Project Contributor',
        extra_roles: [],
        active: true,
      }),
    });
    assert.equal(editRes.status, 200);
    assert.equal((await editRes.json()).sessions_revoked, true);

    const postRevoke = await fetch(`${baseUrl}/admin/analytics`, { headers: { Cookie: staffCookie }, redirect: 'manual' });
    assert.equal(postRevoke.status, 302);

    // Prevent self-deactivation by admin
    const selfDeact = await fetch(`${baseUrl}/admin/api/users/usr-admin-01/deactivate`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(selfDeact.status, 422);

    // Deactivate created staff user + confirm audit entries & inline UX elements (no alert())
    const deactRes = await fetch(`${baseUrl}/admin/api/users/${created.user_id}/deactivate`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(deactRes.status, 200);
    const auditActions = (await db
      .prepare(`SELECT action FROM audit_log WHERE domain = 'users' AND object_id = ? ORDER BY created_at ASC`)
      .all(created.user_id))
      .map((r) => r.action);
    assert.deepEqual(auditActions, ['create_user', 'update_user', 'deactivate_user']);

    const adminJsText = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'admin.js'), 'utf8');
    assert.equal(/\balert\s*\(/.test(adminJsText), false);

    const settingsHtml = await (await fetch(`${baseUrl}/admin/settings`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(settingsHtml.includes('id="admin-inline-alert"'));
    assert.ok(settingsHtml.includes('id="admin-confirm-dialog"'));

    // Redesigned UI/UX: Overview VIEW_CONTENT KPIs + Role-Scoped Expiring Schedules + Progressive Disclosure tabs & Edit User
    const overviewHtml = await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(overviewHtml.includes('Live Public Pages'));
    assert.ok(overviewHtml.includes('Pages In Review'));
    assert.equal(overviewHtml.includes('Expiring Schedules'), false);
    // The role-scope accordion and raw audit table were removed from the dashboard (simplified UI).
    assert.equal(overviewHtml.includes('My Role Scope'), false);
    assert.equal(overviewHtml.includes('Recent Non-Hiring Activity'), false);
    const pubForOverview = await loginAs(baseUrl, 'publisher@smiaz.local');
    const pubOverviewHtml = await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: pubForOverview.cookie } })).text();
    assert.ok(pubOverviewHtml.includes('Expiring Schedules'));

    const usersDefaultHtml = await (
      await fetch(`${baseUrl}/admin/users?user=${encodeURIComponent(created.user_id)}`, { headers: { Cookie: admin.cookie } })
    ).text();
    assert.ok(usersDefaultHtml.includes('+ Add User'));
    assert.ok(usersDefaultHtml.includes('id="edit-user-form"'));
    assert.ok(usersDefaultHtml.includes('Edit User:'));
    assert.equal(usersDefaultHtml.includes('id="create-user-form"'), false);
    assert.equal(usersDefaultHtml.includes('PRD Role Explorer &amp; Server-Side Permission Matrix'), false);
    assert.equal(usersDefaultHtml.includes('Staff Roles &amp; Access Boundaries'), false);

    const usersCreateHtml = await (await fetch(`${baseUrl}/admin/users?action=create`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(usersCreateHtml.includes('id="create-user-form"'));

    const usersRolesTabHtml = await (await fetch(`${baseUrl}/admin/users?tab=roles`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(usersRolesTabHtml.includes('Staff Roles &amp; Access Boundaries'));

    // Edit User form supports full_name + reactivation + new_password
    const renameRes = await fetch(`${baseUrl}/admin/api/users/${created.user_id}`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({
        csrf_token: admin.csrf,
        full_name: 'Updated Contributor Name',
        role: 'Project Contributor',
        extra_roles: [],
        active: true,
        new_password: 'UpdatedPass!2026',
      }),
    });
    assert.equal(renameRes.status, 200);
    const updatedUserHtml = await (
      await fetch(`${baseUrl}/admin/users?user=${encodeURIComponent(created.user_id)}`, { headers: { Cookie: admin.cookie } })
    ).text();
    assert.ok(updatedUserHtml.includes('Updated Contributor Name'));

    const reLoginResp = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      redirect: 'manual',
      body: new URLSearchParams({
        email: 'ops.staff@smiaz.local',
        password: 'UpdatedPass!2026',
      }),
    });
    assert.equal(reLoginResp.status, 302);

    // Module tabs & project filter work cleanly
    const pagesArticlesHtml = await (await fetch(`${baseUrl}/admin/pages?tab=articles`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(pagesArticlesHtml.includes('Insights Articles'));
    assert.equal(pagesArticlesHtml.includes('<h2>Website Pages</h2>'), false);

    const pagesClaimsHtml = await (await fetch(`${baseUrl}/admin/pages?tab=claims`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(pagesClaimsHtml.includes('Fact, Claim &amp; Testimonial Evidence Register'));

    const projectsFilteredResp = await fetch(`${baseUrl}/admin/projects?q=Tempe`, { headers: { Cookie: editor.cookie } });
    assert.equal(projectsFilteredResp.status, 200);
    const projectsFilteredHtml = await projectsFilteredResp.text();
    assert.ok(projectsFilteredHtml.includes('id="prj-q"'));

    const leadsQueuesHtml = await (await fetch(`${baseUrl}/admin/leads?tab=queues`, { headers: { Cookie: admin.cookie } })).text();
    // /admin/leads now redirects to the internal CRM (/admin/crm/queues)
    assert.ok(leadsQueuesHtml.includes('Freshsales delivery history'));
    assert.ok(leadsQueuesHtml.includes('Email notification queue'));
  });

  await t.test('PHASE-3-JOBS: Vacancy edit, Phoenix schedule evaluation, applicant search/pagination & resume replace/delete', async () => {
    const ho = await loginAs(baseUrl, 'hiring@smiaz.local');
    const hr = await loginAs(baseUrl, 'reviewer@smiaz.local');

    // Create vacancy, then edit it and verify immutable requisition_id & opening_cycle_id + form_revision++
    const createJobRes = await fetch(`${baseUrl}/admin/api/jobs`, {
      method: 'POST',
      headers: { Cookie: ho.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho.csrf },
      body: JSON.stringify({
        csrf_token: ho.csrf,
        title: 'Lead Maintenance Tech Phase3',
        slug: 'lead-maint-phase3',
        role_family: 'Maintenance Technician',
        employment_type: 'Full-time',
        work_area: 'Tempe / Phoenix',
        schedule_text: 'M-F 7am-3:30pm',
        pay_info: '$28/hr',
        responsibilities_html: '<p>Preventive maintenance</p>',
        qualifications_html: '<p>3+ years experience</p>',
      }),
    });
    assert.equal(createJobRes.status, 201);
    const { requisition_id: reqId, opening_cycle_id: cycleId } = await createJobRes.json();

    const editJobRes = await fetch(`${baseUrl}/admin/api/jobs/${reqId}`, {
      method: 'POST',
      headers: { Cookie: ho.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho.csrf },
      body: JSON.stringify({
        csrf_token: ho.csrf,
        title: 'Lead Maintenance Tech Phase3 (Updated)',
        pay_info: '$30/hr DOE',
        resume_policy: 'optional',
      }),
    });
    assert.equal(editJobRes.status, 200);
    const editedJob = await db.prepare('SELECT * FROM jobs WHERE requisition_id = ?').get(reqId);
    assert.equal(editedJob.opening_cycle_id, cycleId);
    assert.equal(editedJob.form_revision, 2);
    assert.equal(editedJob.pay_info, '$30/hr DOE');

    // Schedule publish (already due in Phoenix) & auto-close (future Phoenix), verify runScheduleEvaluation opens & closes cleanly
    const schedRes = await fetch(`${baseUrl}/admin/api/jobs/${reqId}/schedule`, {
      method: 'POST',
      headers: { Cookie: ho.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho.csrf },
      body: JSON.stringify({
        csrf_token: ho.csrf,
        publish_phoenix: phoenixInputFromNow(-1 * DAY_MS),
        close_phoenix: phoenixInputFromNow(10 * DAY_MS),
      }),
    });
    assert.equal(schedRes.status, 200);
    await runScheduleEvaluation(db, new Date());
    assert.equal((await db.prepare('SELECT status FROM jobs WHERE requisition_id = ?').get(reqId)).status, 'Open');

    // Submit application with PDF resume to new Open role
    const fd = new FormData();
    fd.append('idempotency_key', 'phase3-app-001');
    fd.append('requisition_id', reqId);
    fd.append('opening_cycle_id', cycleId);
    fd.append('form_revision', '2');
    fd.append('name', 'Carlos Vega');
    fd.append('preferred_contact_method', 'email');
    fd.append('email', 'carlos.vega@example.org');
    fd.append('relevant_experience', '5 years commercial maintenance');
    fd.append('privacy_ack', 'on');
    fd.append('resume', new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF')], { type: 'application/pdf' }), 'vega-v1.pdf');

    const applyRes = await fetch(`${baseUrl}/api/jobs/lead-maint-phase3/apply`, { method: 'POST', body: fd });
    assert.equal(applyRes.status, 201);
    const { application_id: appId } = await applyRes.json();

    // Applicant inbox search & filter by applicant name
    const inboxHtml = await (await fetch(`${baseUrl}/admin/jobs?q=Carlos+Vega&req=${encodeURIComponent(reqId)}`, { headers: { Cookie: ho.cookie } })).text();
    assert.ok(inboxHtml.includes('Carlos Vega'));

    // Replace resume (Hiring Reviewer denied 403, Hiring Owner permitted 200)
    const oldAtt = await db.prepare('SELECT * FROM application_attachments WHERE application_id = ? AND deleted_at IS NULL').get(appId);
    const repFdDeny = new FormData();
    repFdDeny.append('csrf_token', hr.csrf);
    repFdDeny.append('resume', new Blob([Buffer.from('%PDF-1.4\n%%EOF')], { type: 'application/pdf' }), 'vega-v2.pdf');
    const denyRep = await fetch(`${baseUrl}/admin/api/applications/${appId}/attachments/${oldAtt.attachment_id}/replace`, {
      method: 'POST',
      headers: { Cookie: hr.cookie, 'X-CSRF-Token': hr.csrf },
      body: repFdDeny,
    });
    assert.equal(denyRep.status, 403);

    const repFdOk = new FormData();
    repFdOk.append('csrf_token', ho.csrf);
    repFdOk.append('resume', new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')], { type: 'application/pdf' }), 'vega-v2.pdf');
    const okRep = await fetch(`${baseUrl}/admin/api/applications/${appId}/attachments/${oldAtt.attachment_id}/replace`, {
      method: 'POST',
      headers: { Cookie: ho.cookie, 'X-CSRF-Token': ho.csrf },
      body: repFdOk,
    });
    assert.equal(okRep.status, 200);
    const { attachment_id: newAttId } = await okRep.json();
    assert.notEqual(newAttId, oldAtt.attachment_id);

    // Delete new resume
    const delAttRes = await fetch(`${baseUrl}/admin/api/applications/${appId}/attachments/${newAttId}/delete`, {
      method: 'POST',
      headers: { Cookie: ho.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho.csrf },
      body: JSON.stringify({ csrf_token: ho.csrf }),
    });
    assert.equal(delAttRes.status, 200);
    assert.equal((await db.prepare('SELECT COUNT(*) as c FROM application_attachments WHERE application_id = ? AND deleted_at IS NULL').get(appId)).c, 0);

    // Scheduled close transitions role to Closed
    await runScheduleEvaluation(db, new Date(Date.now() + 11 * DAY_MS)); // after the scheduled close
    assert.equal((await db.prepare('SELECT status FROM jobs WHERE requisition_id = ?').get(reqId)).status, 'Closed');
  });

  await t.test('PHASE-3-CAMPAIGNS, PROJECTS, CMS, PREVIEW & LEADS: Full editorial, gallery/focal-point, calendar & inquiry attachments', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');

    // 1. Campaigns: edit existing campaign & archive + calendar view
    const campCreate = await fetch(`${baseUrl}/admin/api/campaigns`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        internal_title: 'Spring Roof Prep',
        slug: 'spring-roof-prep',
        placement_slot: 'notice_strip',
        priority: 30,
        start_phoenix: phoenixInputFromNow(-30 * DAY_MS),
        end_phoenix: phoenixInputFromNow(60 * DAY_MS),
        heading: 'Spring Roof Drain Check',
        summary: 'Schedule drainage clearance.',
        cta_label: 'Request Proposal',
        cta_destination: '/request-proposal/',
      }),
    });
    assert.equal(campCreate.status, 201);
    const { campaign_id: campId } = await campCreate.json();

    const campEdit = await fetch(`${baseUrl}/admin/api/campaigns/${campId}`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        heading: 'Spring Roof Drain Check v2',
        priority: 35,
      }),
    });
    assert.equal(campEdit.status, 200);
    assert.equal((await campEdit.json()).content_revision, 2);

    const calHtml = await (await fetch(`${baseUrl}/admin/campaigns?view=calendar&month=2026-11`, { headers: { Cookie: editor.cookie } })).text();
    assert.ok(calHtml.includes('Phoenix Schedule Calendar: 2026-11'));
    assert.ok(calHtml.includes('Accessible Calendar Schedule List'));

    const campArch = await fetch(`${baseUrl}/admin/api/campaigns/${campId}/archive`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(campArch.status, 200);
    assert.equal((await db.prepare('SELECT activation_state FROM campaigns WHERE campaign_id = ?').get(campId)).activation_state, 'Archived');

    // 2. Projects & Media: focal point, gallery order, edit project narrative, pre-withdraw usage check
    const mediaFd = new FormData();
    mediaFd.append('csrf_token', editor.csrf);
    mediaFd.append('rights_owner', 'Promptitude Photo');
    mediaFd.append('alt_text', 'Warehouse bay door repair');
    mediaFd.append('photos', new Blob([makePngBytes(800, 600)], { type: 'image/png' }), 'gal1.png');
    mediaFd.append('photos', new Blob([makePngBytes(800, 600)], { type: 'image/png' }), 'gal2.png');
    const upRes = await fetch(`${baseUrl}/admin/api/media/upload`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'X-CSRF-Token': editor.csrf },
      body: mediaFd,
    });
    assert.equal(upRes.status, 201);
    const { accepted: upAssets } = await upRes.json();

    const focalRes = await fetch(`${baseUrl}/admin/api/media/${upAssets[0].asset_id}/focal-point`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf, focal_x: 25, focal_y: 75 }),
    });
    assert.equal(focalRes.status, 200);
    const assetUpdated = await db.prepare('SELECT focal_x, focal_y FROM media_assets WHERE asset_id = ?').get(upAssets[0].asset_id);
    assert.equal(assetUpdated.focal_x, 25);
    assert.equal(assetUpdated.focal_y, 75);

    const existingProj = await db.prepare('SELECT * FROM projects LIMIT 1').get();
    const editProjRes = await fetch(`${baseUrl}/admin/api/projects/${existingProj.project_id}`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        agreed_scope: 'Updated Warehouse Concrete & Bollard Scope',
      }),
    });
    assert.equal(editProjRes.status, 200);

    const g1 = await (await fetch(`${baseUrl}/admin/api/projects/${existingProj.project_id}/gallery`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf, asset_id: upAssets[0].asset_id, caption: 'First shot' }),
    })).json();
    const g2 = await (await fetch(`${baseUrl}/admin/api/projects/${existingProj.project_id}/gallery`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf, asset_id: upAssets[1].asset_id, caption: 'Second shot' }),
    })).json();
    await fetch(`${baseUrl}/admin/api/projects/${existingProj.project_id}/gallery/${g2.item_id}/move?dir=up`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf }),
    });
    const galOrder = await db.prepare('SELECT item_id FROM project_gallery_items WHERE project_id = ? ORDER BY sort_order ASC').all(existingProj.project_id);
    assert.equal(galOrder[0].item_id, g2.item_id);

    const usageJson = await (await fetch(`${baseUrl}/admin/api/media/${upAssets[0].asset_id}/usage`, { headers: { Cookie: publisher.cookie } })).json();
    assert.ok(usageJson.totalAffected >= 1);

    // 3. CMS Articles, Claims, Revision Diff & Mobile Preview
    const artRes = await (await fetch(`${baseUrl}/admin/api/articles`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        slug: 'day-porter-checklist',
        title: 'Commercial Day Porter Checklist',
        buyer_target: 'Property managers',
        summary: 'Key daily site tasks for retail centers.',
        body_html: '<p>Inspect walkways and receptacles.</p>',
        sources_note: 'Operations SOP',
      }),
    })).json();
    assert.ok(artRes.article_id);
    await fetch(`${baseUrl}/admin/api/articles/${artRes.article_id}/submit-review`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf }),
    });
    await fetch(`${baseUrl}/admin/api/articles/${artRes.article_id}/approve`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    await fetch(`${baseUrl}/admin/api/articles/${artRes.article_id}/publish`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    const pubInsight = await fetch(`${baseUrl}/insights/day-porter-checklist/`);
    assert.equal(pubInsight.status, 200);

    const clRes = await (await fetch(`${baseUrl}/admin/api/claims`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        claim_type: 'testimonial',
        title: 'Phoenix Retail Manager Quote',
        exact_text: 'Consistent day porter coverage across our retail suite.',
        attribution: 'Regional Property Director',
        evidence_source: 'Signed Client Email 2026-10',
      }),
    })).json();
    await fetch(`${baseUrl}/admin/api/claims/${clRes.claim_id}/approve`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    assert.equal(
      (await db.prepare('SELECT status FROM testimonials_claims WHERE claim_id = ?').get(clRes.claim_id)).status,
      'approved for publication'
    );

    const homePage = await db.prepare(`SELECT page_id, current_revision FROM pages WHERE slug = '/'`).get();
    if (homePage.current_revision >= 2) {
      const cmp = await (await fetch(`${baseUrl}/admin/api/pages/${homePage.page_id}/compare?revA=1&revB=${homePage.current_revision}`, {
        headers: { Cookie: editor.cookie },
      })).json();
      assert.equal(cmp.ok, true);
      assert.ok(Array.isArray(cmp.diffs));
    }
    const mobilePrevHtml = await (await fetch(`${baseUrl}/admin/preview?path=/&viewport=mobile`, { headers: { Cookie: editor.cookie } })).text();
    assert.ok(mobilePrevHtml.includes('Mobile 390px'));
    assert.ok(mobilePrevHtml.includes('preview-viewport-frame'));

    // 4. Leads: Inquiry attachment secure view/download + permission + audit
    const inqFd = new FormData();
    inqFd.append('idempotency_key', 'phase3-inq-att-001');
    inqFd.append('name', 'RFP Sender');
    inqFd.append('company', 'Sonoran Holdings');
    inqFd.append('preferred_contact_method', 'email');
    inqFd.append('email', 'rfp@sonoran.example');
    inqFd.append('service_needed', 'tenant-improvements');
    inqFd.append('property_city_or_zip', 'Scottsdale 85251');
    inqFd.append('description', 'Suite 200 build-out scope.');
    inqFd.append('attachments', new Blob([Buffer.from('%PDF-1.4\n%RFP Scope\n%%EOF')], { type: 'application/pdf' }), 'suite200-rfp.pdf');

    const inqResp = await fetch(`${baseUrl}/api/inquiries`, { method: 'POST', body: inqFd });
    assert.equal(inqResp.status, 201);
    const { inquiry_id: attInqId } = await inqResp.json();
    const inqAtt = await db.prepare('SELECT * FROM inquiry_attachments WHERE inquiry_id = ?').get(attInqId);
    assert.ok(inqAtt);

    // Editor cannot access Lead inquiry attachment (403); Admin downloads & audits (200)
    const denyInqAtt = await fetch(`${baseUrl}/admin/api/inquiries/${attInqId}/attachments/${inqAtt.attachment_id}`, {
      headers: { Cookie: editor.cookie },
    });
    assert.equal(denyInqAtt.status, 403);

    const okInqAtt = await fetch(`${baseUrl}/admin/api/inquiries/${attInqId}/attachments/${inqAtt.attachment_id}`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(okInqAtt.status, 200);
    assert.ok((await okInqAtt.text()).startsWith('%PDF-1.4'));
    const attAudit = await db
      .prepare(`SELECT action FROM audit_log WHERE domain = 'crm' AND object_id = ?`)
      .get(inqAtt.attachment_id);
    assert.equal(attAudit.action, 'download_inquiry_attachment');
  });

  await t.test('PHASE-4-MEDIA: EXIF orientation rotation, responsive WebP/JPEG generation & HEIC conversion', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');

    // 1. Create real JPEG 800x600 with EXIF orientation = 6 (90 deg CW -> must become upright 600x800!) + EXIF metadata
    const exifJpgBuf = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 107, g: 48, b: 38 } },
    })
      .jpeg({ quality: 85 })
      .withMetadata({ orientation: 6, exif: { IFD0: { ImageDescription: 'SENSITIVE_SITE_GPS_XYZ' } } })
      .toBuffer();

    const fd = new FormData();
    fd.append('csrf_token', editor.csrf);
    fd.append('rights_owner', 'Field Supervisor');
    fd.append('alt_text', 'Rotated jobsite photo');
    fd.append('photos', new Blob([exifJpgBuf], { type: 'image/jpeg' }), 'portrait-iphone.jpg');

    const upRes = await fetch(`${baseUrl}/admin/api/media/upload`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'X-CSRF-Token': editor.csrf },
      body: fd,
    });
    assert.equal(upRes.status, 201);
    const { accepted } = await upRes.json();
    assert.equal(accepted.length, 1);
    const asset = accepted[0];

    // Normalized upright dimensions after EXIF orientation 6 rotation: width=600, height=800
    assert.equal(asset.width, 600);
    assert.equal(asset.height, 800);
    assert.equal(asset.orientation, 6);
    assert.equal(asset.normalized_orientation, 1);

    // Responsive desktop, tablet & mobile WebP/JPEG variants exist on disk and metadata is stripped
    for (const sz of ['desktop', 'tablet', 'mobile']) {
      const wKey = asset.variants.webp[sz];
      const jKey = asset.variants.jpeg[sz];
      assert.ok(fs.existsSync(path.join(storageRoot, 'public', 'media', wKey)));
      assert.ok(fs.existsSync(path.join(storageRoot, 'public', 'media', jKey)));
    }
    const cleanDesktopJpg = fs.readFileSync(path.join(storageRoot, 'public', 'media', asset.variants.jpeg.desktop));
    assert.equal(cleanDesktopJpg.toString('latin1').includes('SENSITIVE_SITE_GPS_XYZ'), false);
    const cleanMeta = await sharp(cleanDesktopJpg).metadata();
    assert.equal(cleanMeta.exif, undefined);

    // 2. HEIC conversion pipeline -> produces clean WebP/JPEG responsive derivatives
    const heicFakeContainer = Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heic'), Buffer.alloc(32)]);
    const cleanTargetJpg = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: { r: 244, g: 240, b: 232 } },
    })
      .jpeg()
      .toBuffer();

    setHeicConverter(async () => cleanTargetJpg);
    try {
      const hFd = new FormData();
      hFd.append('csrf_token', editor.csrf);
      hFd.append('rights_owner', 'Field Lead');
      hFd.append('alt_text', 'HEIC facility photo');
      hFd.append('photos', new Blob([heicFakeContainer], { type: 'image/heic' }), 'iphone-capture.heic');

      const hRes = await fetch(`${baseUrl}/admin/api/media/upload`, {
        method: 'POST',
        headers: { Cookie: editor.cookie, 'X-CSRF-Token': editor.csrf },
        body: hFd,
      });
      assert.equal(hRes.status, 201);
      const hJson = await hRes.json();
      assert.equal(hJson.accepted[0].derivative_mime, 'image/jpeg');
      assert.equal(hJson.accepted[0].width, 1200);
      assert.ok(hJson.accepted[0].variants.webp.mobile);
    } finally {
      setHeicConverter(null);
    }

    // 3. Corrupt PNG rejected strictly (never falsely accepted)
    const badFd = new FormData();
    badFd.append('csrf_token', editor.csrf);
    badFd.append('rights_owner', 'Test');
    badFd.append('alt_text', 'Corrupt');
    badFd.append('photos', new Blob([Buffer.from('\x89PNG\r\n\x1a\nCORRUPT_BODY_BYTES')], { type: 'image/png' }), 'broken.png');
    const badRes = await fetch(`${baseUrl}/admin/api/media/upload`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'X-CSRF-Token': editor.csrf },
      body: badFd,
    });
    assert.equal(badRes.status, 422);

    // 4. Approve asset, publish on project & verify public <picture> WebP variant delivery + 404 after withdrawal
    await fetch(`${baseUrl}/admin/api/media/${asset.asset_id}/approve-rights`, {
      method: 'POST',
      headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
      body: JSON.stringify({ csrf_token: publisher.csrf }),
    });
    const proj = await db.prepare(`SELECT * FROM projects WHERE editorial_state = 'Approved' LIMIT 1`).get();
    await db.prepare(`UPDATE projects SET cover_asset_id = ? WHERE project_id = ?`).run(asset.asset_id, proj.project_id);
    await db.prepare(`UPDATE media_assets SET is_public_published = 1 WHERE asset_id = ?`).run(asset.asset_id);

    const archiveHtml = await (await fetch(`${baseUrl}/projects/`)).text();
    assert.ok(archiveHtml.includes(`<source type="image/webp"`));
    assert.ok(archiveHtml.includes(asset.variants.webp.mobile));

    const webpFetch = await fetch(`${baseUrl}/media/${asset.variants.webp.mobile}`);
    assert.equal(webpFetch.status, 200);
    assert.equal(webpFetch.headers.get('content-type'), 'image/webp');
  });

  await t.test('PHASE-4-SCAN: Fail-closed malware scanning blocks EICAR and scanner outages', async () => {
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');

    // 1. EICAR test string inside uploaded PDF -> quarantined, download denied (403)
    const eicarPdf = Buffer.from(
      '%PDF-1.4\n% X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF',
      'ascii'
    );
    const inqFd = new FormData();
    inqFd.append('idempotency_key', 'phase4-eicar-001');
    inqFd.append('name', 'Test Sender');
    inqFd.append('company', 'Security QA');
    inqFd.append('preferred_contact_method', 'email');
    inqFd.append('email', 'qa@example.org');
    inqFd.append('service_needed', 'warehouse-repairs');
    inqFd.append('property_city_or_zip', 'Phoenix 85004');
    inqFd.append('description', 'Check scan quarantine');
    inqFd.append('attachments', new Blob([eicarPdf], { type: 'application/pdf' }), 'eicar.pdf');

    const eicarResp = await fetch(`${baseUrl}/api/inquiries`, { method: 'POST', body: inqFd });
    assert.equal(eicarResp.status, 201);
    const { inquiry_id: eInqId } = await eicarResp.json();
    const eAtt = await db.prepare('SELECT * FROM inquiry_attachments WHERE inquiry_id = ?').get(eInqId);
    assert.equal(eAtt.scan_state, 'quarantined');

    const dlBlocked = await fetch(`${baseUrl}/admin/api/inquiries/${eInqId}/attachments/${eAtt.attachment_id}`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(dlBlocked.status, 403);

    // 2. External scanner outage -> fails CLOSED (NEVER marks clean)
    setCustomMalwareScanner(async () => {
      throw new Error('clamd connection refused');
    });
    try {
      const cleanLookingPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF', 'ascii');
      const failFd = new FormData();
      failFd.append('idempotency_key', 'phase4-failclosed-001');
      failFd.append('name', 'FailClosed Sender');
      failFd.append('company', 'Security QA');
      failFd.append('preferred_contact_method', 'email');
      failFd.append('email', 'qa2@example.org');
      failFd.append('service_needed', 'day-porter');
      failFd.append('property_city_or_zip', 'Tempe 85281');
      failFd.append('description', 'Check scanner failure isolation');
      failFd.append('attachments', new Blob([cleanLookingPdf], { type: 'application/pdf' }), 'doc.pdf');

      const failResp = await fetch(`${baseUrl}/api/inquiries`, { method: 'POST', body: failFd });
      assert.equal(failResp.status, 201);
      const { inquiry_id: fInqId } = await failResp.json();
      const fAtt = await db.prepare('SELECT * FROM inquiry_attachments WHERE inquiry_id = ?').get(fInqId);
      assert.equal(fAtt.scan_state, 'quarantined');
    } finally {
      setCustomMalwareScanner(null);
    }
  });

  await t.test('PHASE-4-BACKUP & RETENTION: Verified full backup/restore, tamper rejection & client-gated retention', async () => {
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
    const ho = await loginAs(baseUrl, 'hiring@smiaz.local');

    // Content editor denied backup endpoints (403)
    const denyBak = await fetch(`${baseUrl}/admin/api/backups/create`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({ csrf_token: editor.csrf }),
    });
    assert.equal(denyBak.status, 403);

    // Prepare state before backup: approved campaign expiring in past when restored + open job + sent notification + approved asset
    const expCampId = 'cmp-restore-exp-01';
    await db.prepare(
      `INSERT INTO campaigns (
        campaign_id, slug, internal_title, service_family, owner_name, placement_slot,
        heading, summary, cta_label, cta_destination, priority, start_at, end_at,
        editorial_state, activation_state, updated_at
      ) VALUES (?, 'restore-exp-camp', 'Expiring Campaign', 'general', 'Editor', 'notice_strip',
        'Temp Offer', 'Summary', 'Contact', '/contact/', 5, '2026-01-01T00:00:00Z', '2026-01-05T00:00:00Z',
        'Approved', 'Live', ?)`
    ).run(expCampId, new Date().toISOString());

    // Admin creates full verified backup
    const bakCreateRes = await fetch(`${baseUrl}/admin/api/backups/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(bakCreateRes.status, 201);
    const bakJson = await bakCreateRes.json();
    assert.equal(bakJson.ok, true);
    // SQLite backups copy the database file; PostgreSQL backups write a JSON table snapshot.
    const backupDbFile = db.dialect === 'sqlite' ? 'database.sqlite' : 'database.snapshot.json';
    assert.ok(fs.existsSync(path.join(bakJson.backup_dir, backupDbFile)));
    assert.ok(fs.existsSync(path.join(bakJson.backup_dir, 'manifest.json')));

    // Verify backup SHA-256 passes
    const verOk = await fetch(`${baseUrl}/admin/api/backups/${bakJson.backup_id}/verify`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(verOk.status, 200);

    // Post-backup events: close a job, withdraw a media asset, mark a notification sent, and receive a new inquiry!
    const existingJob = await db.prepare(`SELECT * FROM jobs WHERE status = 'Open' LIMIT 1`).get();
    if (existingJob) {
      await fetch(`${baseUrl}/admin/api/jobs/${existingJob.requisition_id}/close`, {
        method: 'POST',
        headers: { Cookie: ho.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': ho.csrf },
        body: JSON.stringify({ csrf_token: ho.csrf }),
      });
    }
    const approvedMedia = await db.prepare(`SELECT * FROM media_assets WHERE rights_status = 'approved' LIMIT 1`).get();
    if (approvedMedia) {
      await fetch(`${baseUrl}/admin/api/media/${approvedMedia.asset_id}/withdraw`, {
        method: 'POST',
        headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
        body: JSON.stringify({ csrf_token: publisher.csrf }),
      });
    }
    const postInq = await fetch(`${baseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotency_key: 'post-backup-inq-001',
        name: 'Post Backup Client',
        company: 'Saguaro Plaza',
        preferred_contact_method: 'email',
        email: 'postbak@example.org',
        service_needed: 'day-porter',
        property_city_or_zip: 'Phoenix 85012',
        description: 'Must survive restore!',
      }),
    });
    assert.equal(postInq.status, 201);
    const { inquiry_id: postInqId } = await postInq.json();
    await db.prepare(`UPDATE notification_queue SET status = 'sent' WHERE reference_id = ?`).run(postInqId);

    // Restore from backup -> preserves postInq, preserves sent notification, keeps expired campaign Ended, keeps closed job Closed, keeps withdrawn rights!
    const restoreRes = await fetch(`${baseUrl}/admin/api/backups/${bakJson.backup_id}/restore`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(restoreRes.status, 200);

    assert.equal((await db.prepare('SELECT activation_state FROM campaigns WHERE campaign_id = ?').get(expCampId)).activation_state, 'Ended');
    if (existingJob) {
      assert.equal((await db.prepare('SELECT status FROM jobs WHERE requisition_id = ?').get(existingJob.requisition_id)).status, 'Closed');
    }
    if (approvedMedia) {
      assert.equal((await db.prepare('SELECT rights_status FROM media_assets WHERE asset_id = ?').get(approvedMedia.asset_id)).rights_status, 'withdrawn');
    }
    assert.ok(await db.prepare('SELECT inquiry_id FROM inquiries WHERE inquiry_id = ?').get(postInqId));
    assert.equal((await db.prepare(`SELECT status FROM notification_queue WHERE reference_id = ?`).get(postInqId)).status, 'sent');

    // Tamper backup DB file -> verify & restore MUST reject fail-closed!
    const tamperedDir = bakJson.backup_dir;
    fs.appendFileSync(path.join(tamperedDir, backupDbFile), Buffer.from('TAMPERED'));
    const verFail = await fetch(`${baseUrl}/admin/api/backups/${bakJson.backup_id}/verify`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(verFail.status, 422);

    // Retention sweep BEFORE client approval skips ALL categories cleanly (does not delete!)
    const preSweep = await (
      await fetch(`${baseUrl}/admin/api/retention/run`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      })
    ).json();
    assert.equal(preSweep.skippedPendingApproval.length, 5);

    // Seed an old unheld spam inquiry + attachment (60 days old) and a legal_hold spam inquiry (60 days old)
    const oldDate = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const spamInqId = 'inq-old-spam-01';
    const heldInqId = 'inq-held-spam-02';
    await db.prepare(
      `INSERT INTO inquiries (inquiry_id, idempotency_key, payload_hash, inquiry_kind, classification, service_family, routing_queue, assigned_owner, status, payload_json, attribution_json, received_at, updated_at, legal_hold)
       VALUES (?, 'old-spam-1', 'h1', 'new_business', 'spam', 'day-porter', 'q', 'o', 'disqualified', '{}', '{}', ?, ?, 0)`
    ).run(spamInqId, oldDate, oldDate);
    await db.prepare(
      `INSERT INTO inquiries (inquiry_id, idempotency_key, payload_hash, inquiry_kind, classification, service_family, routing_queue, assigned_owner, status, payload_json, attribution_json, received_at, updated_at, legal_hold)
       VALUES (?, 'held-spam-2', 'h2', 'new_business', 'spam', 'day-porter', 'q', 'o', 'disqualified', '{}', '{}', ?, ?, 1)`
    ).run(heldInqId, oldDate, oldDate);

    // Approve 365-day unqualified_prospects rule (leave recruiting_applicants_and_resumes unapproved!)
    const approveRetRes = await fetch(`${baseUrl}/admin/api/retention/policies/unqualified_prospects`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf, retention_days: 365, approved: true }),
    });
    assert.equal(approveRetRes.status, 200);

    const sweepRes = await (
      await fetch(`${baseUrl}/admin/api/retention/run`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      })
    ).json();
    assert.equal(sweepRes.purged.unqualified_prospects, 1);
    assert.equal(await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(spamInqId), undefined);
    assert.ok(await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(heldInqId));
    assert.ok(sweepRes.skippedPendingApproval.some((s) => s.policy_key === 'recruiting_applicants_and_resumes'));
  });

  await t.test('VERCEL-S3-01: Neon Object Storage S3 persistence, large >4.5MB presigned inquiry/media, and S3 backups', async () => {
    const s3Objects = new Map();
    const mockS3 = new S3Client({
      region: 'ap-southeast-1',
      endpoint: 'https://mock-neon-storage.local',
      forcePathStyle: true,
      credentials: { accessKeyId: 'testkey', secretAccessKey: 'testsecret' },
    });
    mockS3.send = async (cmd) => {
      const name = cmd.constructor?.name || '';
      const key = `${cmd.input.Bucket}/${cmd.input.Key}`;
      if (name === 'PutObjectCommand') {
        s3Objects.set(key, { Body: Buffer.from(cmd.input.Body), ContentType: cmd.input.ContentType });
        return {};
      }
      if (name === 'GetObjectCommand') {
        const obj = s3Objects.get(key);
        if (!obj) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return { Body: { transformToByteArray: async () => new Uint8Array(obj.Body) }, ContentType: obj.ContentType };
      }
      if (name === 'HeadObjectCommand') {
        if (!s3Objects.has(key)) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        return { ContentLength: s3Objects.get(key).Body.length };
      }
      if (name === 'DeleteObjectCommand') {
        s3Objects.delete(key);
        return {};
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = `${cmd.input.Bucket}/${cmd.input.Prefix || ''}`;
        const Contents = [];
        for (const [fullK, val] of s3Objects.entries()) {
          if (fullK.startsWith(prefix)) {
            Contents.push({ Key: fullK.slice(cmd.input.Bucket.length + 1), Size: val.Body.length });
          }
        }
        return { Contents, IsTruncated: false };
      }
      throw new Error(`Unsupported S3 cmd in test: ${name}`);
    };

    setCustomS3Client(mockS3);
    try {
      // 1. Forged upload token is rejected
      const forgedRes = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 's3-forged-1' },
        body: JSON.stringify({
          name: 'Taylor Brooks',
          company: 'Pacific Facilities LLC',
          preferred_contact_method: 'email',
          email: 'taylor@pacificfacilities.com',
          service_needed: 'day-porter',
          property_city_or_zip: 'Phoenix, AZ 85004',
          description: 'Testing forged upload token rejection.',
          staged_uploads: ['forged.invalid_sig'],
        }),
      });
      assert.equal(forgedRes.status, 422);

      // 2. Presigned large >4.5 MB PDF inquiry upload (5.1 MB)
      const largePdf = Buffer.concat([Buffer.from('%PDF-1.4\n%large\n'), Buffer.alloc(5.1 * 1024 * 1024, 0x20)]);
      const presignRes = await fetch(`${baseUrl}/api/uploads/presign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'inquiry',
          files: [{ name: 'site-plans.pdf', size: largePdf.length, type: 'application/pdf' }],
        }),
      });
      assert.equal(presignRes.status, 200);
      const presignJson = await presignRes.json();
      assert.equal(presignJson.mode, 's3_presigned_put');
      assert.ok(presignJson.uploads[0].url.includes('X-Amz-Signature'));

      // Simulate browser PUT directly into mock Neon Object Storage staging key
      const stagedKey = presignJson.uploads[0].stagingKey;
      s3Objects.set(`${presignJson.uploads[0].bucket}/staging/${stagedKey}`, { Body: largePdf, ContentType: 'application/pdf' });

      const inqRes = await fetch(`${baseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 's3-large-pdf-1' },
        body: JSON.stringify({
          name: 'Taylor Brooks',
          company: 'Pacific Facilities LLC',
          preferred_contact_method: 'email',
          email: 'taylor@pacificfacilities.com',
          service_needed: 'day-porter',
          property_city_or_zip: 'Phoenix, AZ 85004',
          description: 'Large 5.1 MB drawing upload via S3 presigned URL.',
          staged_uploads: [presignJson.uploads[0].upload_token],
        }),
      });
      assert.equal(inqRes.status, 201);
      const inqJson = await inqRes.json();
      // Staging object deleted after move to quarantine
      assert.equal(s3Objects.has(`${presignJson.uploads[0].bucket}/staging/${stagedKey}`), false);

      const admin = await loginAs(baseUrl, 'admin@smiaz.local');
      const attRow = await db.prepare('SELECT * FROM inquiry_attachments WHERE inquiry_id = ?').get(inqJson.inquiry_id);
      assert.equal(attRow.byte_size, largePdf.length);
      const dlRes = await fetch(`${baseUrl}/admin/api/inquiries/${inqJson.inquiry_id}/attachments/${attRow.attachment_id}`, {
        headers: { Cookie: admin.cookie },
      });
      assert.equal(dlRes.status, 200);
      const dlBuf = Buffer.from(await dlRes.arrayBuffer());
      assert.equal(dlBuf.length, largePdf.length);

      // 3. Admin Media presign + finalize + public /media/<key> serving from S3
      const pub = await loginAs(baseUrl, 'publisher@smiaz.local');
      const pngBytes = await sharp({
        create: { width: 320, height: 240, channels: 3, background: { r: 70, g: 90, b: 110 } },
      })
        .png()
        .toBuffer();

      const mPre = await fetch(`${baseUrl}/admin/api/media/presign`, {
        method: 'POST',
        headers: { Cookie: pub.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': pub.csrf },
        body: JSON.stringify({ csrf_token: pub.csrf, files: [{ name: 'exterior.png', size: pngBytes.length, type: 'image/png' }] }),
      });
      assert.equal(mPre.status, 200);
      const mPreJson = await mPre.json();
      assert.equal(mPreJson.mode, 's3_presigned_put');
      s3Objects.set(`${mPreJson.uploads[0].bucket}/staging/${mPreJson.uploads[0].stagingKey}`, {
        Body: pngBytes,
        ContentType: 'image/png',
      });

      const mFin = await fetch(`${baseUrl}/admin/api/media/finalize`, {
        method: 'POST',
        headers: { Cookie: pub.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': pub.csrf },
        body: JSON.stringify({
          csrf_token: pub.csrf,
          alt_text: 'S3 Finalized Photo',
          rights_owner: 'Service Maintenance',
          staged_files: [{ stagingKey: mPreJson.uploads[0].stagingKey, originalName: 'exterior.png' }],
        }),
      });
      assert.equal(mFin.status, 201);
      const mFinJson = await mFin.json();
      const assetId = mFinJson.accepted[0].asset_id;
      const derKey = mFinJson.accepted[0].public_derivative_key;

      await fetch(`${baseUrl}/admin/api/media/${assetId}/approve-rights`, {
        method: 'POST',
        headers: { Cookie: pub.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': pub.csrf },
        body: JSON.stringify({ csrf_token: pub.csrf }),
      });
      await db.prepare('UPDATE media_assets SET is_public_published = 1 WHERE asset_id = ?').run(assetId);
      const mediaServe = await fetch(`${baseUrl}/media/${derKey}`);
      assert.equal(mediaServe.status, 200);
      assert.equal(mediaServe.headers.get('content-type'), 'image/jpeg');

      // 4. S3 Backup & Integrity Verify
      const bakRes = await (
        await fetch(`${baseUrl}/admin/api/backups/create`, {
          method: 'POST',
          headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
          body: JSON.stringify({ csrf_token: admin.csrf }),
        })
      ).json();
      assert.equal(bakRes.ok, true);
      assert.ok(bakRes.backup_dir.startsWith('s3:backup-'));
      const verRes = await (
        await fetch(`${baseUrl}/admin/api/backups/${bakRes.backup_id}/verify`, {
          method: 'POST',
          headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
          body: JSON.stringify({ csrf_token: admin.csrf }),
        })
      ).json();
      assert.equal(verRes.ok, true);
    } finally {
      setCustomS3Client(null);
    }
  });

  await t.test('VERCEL-CRON-02: /api/health and /api/cron/worker require valid CRON_SECRET', async () => {
    const prevCron = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'cron-test-secret-xyz-123456';
    try {
      const health = await (await fetch(`${baseUrl}/api/health`)).json();
      assert.equal(health.ok, true);
      assert.equal(health.dialect, db.dialect);

      const unauth = await fetch(`${baseUrl}/api/cron/worker`);
      assert.equal(unauth.status, 401);

      const authRes = await fetch(`${baseUrl}/api/cron/worker`, {
        headers: { Authorization: 'Bearer cron-test-secret-xyz-123456' },
      });
      assert.equal(authRes.status, 200);
      const authJson = await authRes.json();
      assert.equal(authJson.ok, true);
      assert.equal(authJson.schedule.ok, true);
    } finally {
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
  });

  await t.test('PHASE-4-RBAC: Granular 7-role matrix, multi-role reviewer fix, last_login_at, Return to Draft & escalation audit', async () => {
    const { resetRateLimitBuckets } = await import('../src/services/auth.js');
    resetRateLimitBuckets();
    loginCache.clear();

    try {
      const admin = await loginAs(baseUrl, 'admin@smiaz.local');
      const editor = await loginAs(baseUrl, 'editor@smiaz.local');
      const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
      const hiringOwner = await loginAs(baseUrl, 'hiring@smiaz.local');
      const reviewer = await loginAs(baseUrl, 'reviewer@smiaz.local');
      const contributor = await loginAs(baseUrl, 'projects@smiaz.local');
      const analyst = await loginAs(baseUrl, 'analyst@smiaz.local');

      // 1. last_login_at persisted cleanly on login + readable via GET /admin/api/users/:id without leaking secrets
      const usersApiRes = await fetch(`${baseUrl}/admin/api/users`, { headers: { Cookie: admin.cookie } });
      assert.equal(usersApiRes.status, 200);
      const usersApiJson = await usersApiRes.json();
      assert.ok(Array.isArray(usersApiJson.users) && usersApiJson.users.length >= 7);
      const editorRow = usersApiJson.users.find((u) => u.email === 'editor@smiaz.local');
      assert.ok(editorRow && editorRow.last_login_at);
      assert.equal(editorRow.password_hash, undefined);
      assert.equal(editorRow.totp_secret, undefined);

      // Non-admins strictly denied GET /admin/api/users & GET /admin/api/users/:id & /admin/users
      for (const nonAdmin of [editor, publisher, hiringOwner, reviewer, contributor, analyst]) {
        assert.equal((await fetch(`${baseUrl}/admin/users`, { headers: { Cookie: nonAdmin.cookie } })).status, 403);
        assert.equal((await fetch(`${baseUrl}/admin/api/users`, { headers: { Cookie: nonAdmin.cookie } })).status, 403);
        assert.equal((await fetch(`${baseUrl}/admin/api/users/usr-editor-01`, { headers: { Cookie: nonAdmin.cookie } })).status, 403);
      }

      // 2. All 7 roles enforced server-side on pages + granular APIs
      // Platform Admin: can view /admin/pages & compare read-only, denied draft/publish/return-draft & denied hiring & denied analytics mutation
      assert.equal((await fetch(`${baseUrl}/admin/pages`, { headers: { Cookie: admin.cookie } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/admin/api/pages/pg-home/compare?revA=1&revB=1`, { headers: { Cookie: admin.cookie } })).status, 200);
      assert.equal(
        (await fetch(`${baseUrl}/admin/api/pages/pg-home/draft`, {
          method: 'POST',
          headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
          body: JSON.stringify({ csrf_token: admin.csrf, expected_revision: 1, title: 'Blocked Admin Edit' }),
        })).status,
        403
      );
      assert.equal((await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: admin.cookie } })).status, 403);
      assert.equal((await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: admin.cookie } })).status, 403);

      // Analyst: ONLY /admin/ & /admin/analytics allowed; denied pages, projects, campaigns, leads, jobs, reviews, settings, users
      assert.equal((await fetch(`${baseUrl}/admin/analytics`, { headers: { Cookie: analyst.cookie } })).status, 200);
      for (const blockedPath of ['/admin/pages', '/admin/projects', '/admin/campaigns', '/admin/leads', '/admin/jobs', '/admin/reviews', '/admin/settings', '/admin/users']) {
        assert.equal((await fetch(`${baseUrl}${blockedPath}`, { headers: { Cookie: analyst.cookie } })).status, 403, `Analyst must get 403 on ${blockedPath}`);
      }

      // Project Contributor: denied pages/preview & hiring, allowed projects upload/draft, denied project publish
      assert.equal((await fetch(`${baseUrl}/admin/pages`, { headers: { Cookie: contributor.cookie } })).status, 403);
      assert.equal((await fetch(`${baseUrl}/admin/preview?path=/`, { headers: { Cookie: contributor.cookie } })).status, 403);
      assert.equal((await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: contributor.cookie } })).status, 403);

      // Hiring Reviewer: allowed /admin/jobs (scoped), strictly denied CSV export, vacancy creation, and CMS/CRM/Settings
      assert.equal((await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: reviewer.cookie } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: reviewer.cookie } })).status, 403);
      assert.equal(
        (await fetch(`${baseUrl}/admin/api/jobs`, {
          method: 'POST',
          headers: { Cookie: reviewer.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': reviewer.csrf },
          body: JSON.stringify({ csrf_token: reviewer.csrf, title: 'Blocked', slug: 'blocked' }),
        })).status,
        403
      );
      assert.equal((await fetch(`${baseUrl}/admin/pages`, { headers: { Cookie: reviewer.cookie } })).status, 403);

      // Hiring Owner: allowed /admin/jobs & export CSV, denied CMS/CRM/Settings
      assert.equal((await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: hiringOwner.cookie } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: hiringOwner.cookie } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/admin/leads`, { headers: { Cookie: hiringOwner.cookie } })).status, 403);

      // 3. Return to Draft workflow with review comments + audit logging
      const pageBefore = await db.prepare('SELECT current_revision, published_revision FROM pages WHERE page_id = ?').get('pg-about');
      const submitRes = await fetch(`${baseUrl}/admin/api/pages/pg-about/submit-review`, {
        method: 'POST',
        headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
        body: JSON.stringify({ csrf_token: editor.csrf }),
      });
      assert.equal(submitRes.status, 200);

      // Content Editor cannot invoke return-draft (403)
      const edReturn = await fetch(`${baseUrl}/admin/api/pages/pg-about/return-draft`, {
        method: 'POST',
        headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
        body: JSON.stringify({ csrf_token: editor.csrf, review_comment: 'Unauthorized' }),
      });
      assert.equal(edReturn.status, 403);

      // Publisher missing review_comment rejected (422)
      const emptyReturn = await fetch(`${baseUrl}/admin/api/pages/pg-about/return-draft`, {
        method: 'POST',
        headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
        body: JSON.stringify({ csrf_token: publisher.csrf, review_comment: '   ' }),
      });
      assert.equal(emptyReturn.status, 422);

      // Publisher valid return-draft succeeds, preserves published_revision, persists review_comment & audit entry
      const okReturn = await fetch(`${baseUrl}/admin/api/pages/pg-about/return-draft`, {
        method: 'POST',
        headers: { Cookie: publisher.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': publisher.csrf },
        body: JSON.stringify({ csrf_token: publisher.csrf, review_comment: 'Please clarify 1989 vs 2020 transition wording.' }),
      });
      assert.equal(okReturn.status, 200);
      const pgAfter = await db.prepare('SELECT editorial_state, published_revision FROM pages WHERE page_id = ?').get('pg-about');
      assert.equal(pgAfter.editorial_state, 'Draft');
      assert.equal(pgAfter.published_revision, pageBefore.published_revision);
      const revRow = await db.prepare('SELECT editorial_state, review_comment FROM page_revisions WHERE page_id = ? AND revision_number = ?').get('pg-about', pageBefore.current_revision);
      assert.equal(revRow.editorial_state, 'Draft');
      assert.ok(revRow.review_comment.includes('1989 vs 2020'));
      const retAudit = await db.prepare(`SELECT * FROM audit_log WHERE domain = 'content' AND action = 'return_page_draft' AND object_id = 'pg-about' ORDER BY created_at DESC LIMIT 1`).get();
      assert.ok(retAudit);

      // 4. Role validation + multi-role Hiring Reviewer bug fix + hiring_privilege_granted audit
      const badRoleRes = await fetch(`${baseUrl}/admin/api/users/usr-analyst-01`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, role: 'Analyst', extra_roles: ['SuperUser999'] }),
      });
      assert.equal(badRoleRes.status, 422);

      // Grant Hiring Reviewer as extra role to Priya Nair (Analyst) -> MUST appear in /admin/jobs reviewer dropdown & log hiring_privilege_granted!
      const grantHrRes = await fetch(`${baseUrl}/admin/api/users/usr-analyst-01`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, role: 'Analyst', extra_roles: ['Hiring Reviewer'] }),
      });
      assert.equal(grantHrRes.status, 200);

      const jobsPageHtml = await (await fetch(`${baseUrl}/admin/jobs?job=REQ-TEST-01&app=${(await db.prepare('SELECT application_id FROM applications LIMIT 1').get())?.application_id || ''}`, {
        headers: { Cookie: hiringOwner.cookie },
      })).text();
      if (jobsPageHtml.includes('id="app-rev"')) {
        assert.ok(jobsPageHtml.includes('Priya Nair'));
      }

      const privAudit = await db.prepare(`SELECT details_json FROM audit_log WHERE domain = 'users' AND action = 'update_user' AND object_id = 'usr-analyst-01' ORDER BY created_at DESC LIMIT 1`).get();
      assert.ok(privAudit && privAudit.details_json.includes('"hiring_privilege_granted":true'));

      // Non-admin escalation attempt blocked
      const escAttempt = await fetch(`${baseUrl}/admin/api/users/usr-editor-01`, {
        method: 'POST',
        headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
        body: JSON.stringify({ csrf_token: editor.csrf, role: 'Platform Administrator', extra_roles: ['Hiring Owner'] }),
      });
      assert.equal(escAttempt.status, 403);

      // Restore Analyst role cleanly for downstream tests
      await fetch(`${baseUrl}/admin/api/users/usr-analyst-01`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, role: 'Analyst', extra_roles: [] }),
      });
    } finally {
      loginCache.clear();
    }
  });

  await t.test('AUTH-01: Email + password only (no MFA), lockout, rate limit, sessions, setup links and no MFA endpoints', async () => {
    const { resetRateLimitBuckets, LOGIN_LOCKOUT } = await import('../src/services/auth.js');
    const { hashPassword } = await import('../src/lib/crypto.js');
    const { ROLES } = await import('../src/config.js');
    resetRateLimitBuckets();
    const form = (o) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
    const NO_MFA = /\b(MFA|TOTP|two-step|two-factor|2FA|authenticator|recovery codes?)\b/i; // closing \b: random hex IDs such as "-2fa2" are not wording

    // 1. Login page: branding, email, password, show/hide, Sign in. Nothing else, and no MFA wording.
    const loginHtml = await (await fetch(`${baseUrl}/admin/login`)).text();
    assert.ok(loginHtml.includes('Service Maintenance'));
    assert.ok(loginHtml.includes('name="email"'));
    assert.ok(loginHtml.includes('name="password"'));
    assert.ok(loginHtml.includes('data-toggle-password="login-pass"'));
    assert.ok(loginHtml.includes('>Sign in</button>'));
    assert.equal((loginHtml.match(/<input /g) || []).length, 2, 'only email and password inputs');
    assert.equal(NO_MFA.test(loginHtml.replace(/<[^>]*>/g, ' ')), false);
    assert.equal(loginHtml.includes('SM-Staff-2026'), false);

    // 2. No MFA endpoints remain.
    assert.equal((await fetch(`${baseUrl}/admin/mfa-setup`, { redirect: 'manual' })).status, 302, 'unauthenticated: treated as any unknown admin URL');
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    assert.equal((await fetch(`${baseUrl}/admin/mfa-setup`, { headers: { Cookie: admin.cookie } })).status, 404);
    const oldTokenRes = await fetch(`${baseUrl}/admin/api/users/usr-editor-01/mfa-recovery-token`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf }),
    });
    assert.equal(oldTokenRes.status, 404);
    for (const page of ['/admin/', '/admin/users', '/admin/users?tab=roles', '/admin/settings?section=system', '/admin/users?tab=directory&user=usr-editor-01']) {
      const html = await (await fetch(`${baseUrl}${page}`, { headers: { Cookie: admin.cookie } })).text();
      // Visible text only: random tokens in attributes (CSRF, ids) must not cause false matches.
      const visible = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ');
      assert.equal(NO_MFA.test(visible), false, `no MFA wording on ${page}: ${(visible.match(NO_MFA) || [])[0]}`);
    }

    // 3. Failed sign-ins: same generic message for unknown accounts and wrong passwords; all are audited.
    const unknown = await fetch(`${baseUrl}/admin/login`, form({ email: 'nobody@smiaz.local', password: 'whatever-123' }));
    const wrong = await fetch(`${baseUrl}/admin/login`, form({ email: 'editor@smiaz.local', password: 'wrong-password' }));
    assert.equal(unknown.status, 401);
    assert.equal(wrong.status, 401);
    assert.ok((await unknown.text()).includes('Invalid email or password.'));
    assert.ok((await wrong.text()).includes('Invalid email or password.'));
    const empty = await fetch(`${baseUrl}/admin/login`, form({ email: '', password: '' }));
    assert.equal(empty.status, 400);
    const failures = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'login_failed'`).get();
    assert.ok(Number(failures.c) >= 2);
    const failRow = await db.prepare(`SELECT * FROM audit_log WHERE action = 'login_failed' ORDER BY created_at DESC LIMIT 1`).get();
    assert.equal(String(failRow.details_json).includes('wrong-password'), false, 'passwords never logged');
    assert.equal(String(failRow.object_id).includes('@'), false, 'email stored hashed in the lockout key');

    // 4. Successful sign-in: HttpOnly SameSite cookie, redirect to the dashboard; /admin/login then redirects too.
    resetRateLimitBuckets();
    const ok = await fetch(`${baseUrl}/admin/login`, form({ email: 'analyst@smiaz.local', password: 'SM-Staff-2026!' }));
    assert.equal(ok.status, 302);
    assert.equal(ok.headers.get('location'), '/admin/');
    const setCookie = ok.headers.get('set-cookie');
    assert.ok(setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
    const analystCookie = setCookie.split(';')[0];
    const again = await fetch(`${baseUrl}/admin/login`, { headers: { Cookie: analystCookie }, redirect: 'manual' });
    assert.equal(again.status, 302);
    assert.equal(again.headers.get('location'), '/admin/');
    assert.equal((await fetch(`${baseUrl}/admin/users`, { headers: { Cookie: analystCookie } })).status, 403, 'RBAC unchanged');

    // 5. Per-account lockout after repeated wrong passwords (durable, survives the in-memory IP limiter).
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
         VALUES ('usr-lockout-01', 'lockout@smiaz.local', 'Lockout Test', ?, ?, '[]', '', 0, 1, ?, ?)`
      )
      .run(hashPassword('Correct-Pass-2026'), ROLES.ANALYST, nowIso, nowIso);
    for (let i = 0; i < LOGIN_LOCKOUT.maxFailures; i += 1) {
      resetRateLimitBuckets();
      assert.equal((await fetch(`${baseUrl}/admin/login`, form({ email: 'lockout@smiaz.local', password: `bad-${i}` }))).status, 401);
    }
    resetRateLimitBuckets();
    const locked = await fetch(`${baseUrl}/admin/login`, form({ email: 'lockout@smiaz.local', password: 'Correct-Pass-2026' }));
    assert.equal(locked.status, 429, 'correct password refused while locked');
    assert.ok((await locked.text()).includes('Too many failed sign-in attempts'));
    assert.ok(await db.prepare(`SELECT 1 FROM audit_log WHERE action = 'login_locked'`).get());
    // Other accounts are unaffected.
    assert.equal((await fetch(`${baseUrl}/admin/login`, form({ email: 'reviewer@smiaz.local', password: 'SM-Staff-2026!' }))).status, 302);
    // After the window passes the account works again.
    await db.prepare(`UPDATE audit_log SET created_at = ? WHERE action = 'login_failed'`).run(new Date(Date.now() - (LOGIN_LOCKOUT.windowMinutes + 1) * 60_000).toISOString());
    resetRateLimitBuckets();
    assert.equal((await fetch(`${baseUrl}/admin/login`, form({ email: 'lockout@smiaz.local', password: 'Correct-Pass-2026' }))).status, 302);

    // 6. Per-IP burst limit.
    resetRateLimitBuckets();
    const statuses = [];
    for (let i = 0; i < 16; i += 1) statuses.push((await fetch(`${baseUrl}/admin/login`, form({ email: `burst${i}@smiaz.local`, password: 'x-x-x-x-x' }))).status);
    assert.equal(statuses[15], 429);
    resetRateLimitBuckets();

    // 7. Sessions: expiry, logout (CSRF required), and access after logout.
    const exp = await fetch(`${baseUrl}/admin/login`, form({ email: 'projects@smiaz.local', password: 'SM-Staff-2026!' }));
    const expCookie = exp.headers.get('set-cookie').split(';')[0];
    const sid = decodeURIComponent(expCookie.split('=')[1]);
    await db.prepare('UPDATE sessions SET expires_at = ? WHERE session_id = ?').run(new Date(Date.now() - 1000).toISOString(), sid);
    const expRes = await fetch(`${baseUrl}/admin/`, { headers: { Cookie: expCookie }, redirect: 'manual' });
    assert.equal(expRes.status, 302);
    assert.equal(await db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sid), undefined, 'expired session deleted');
    const live = await fetch(`${baseUrl}/admin/login`, form({ email: 'projects@smiaz.local', password: 'SM-Staff-2026!' }));
    const liveCookie = live.headers.get('set-cookie').split(';')[0];
    const liveCsrf = (await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: liveCookie } })).text()).match(/data-csrf="([^"]+)"/)[1];
    const noCsrfLogout = await fetch(`${baseUrl}/admin/logout`, { method: 'POST', headers: { Cookie: liveCookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'csrf_token=wrong', redirect: 'manual' });
    assert.equal(noCsrfLogout.status, 403);
    const logout = await fetch(`${baseUrl}/admin/logout`, { method: 'POST', headers: { Cookie: liveCookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `csrf_token=${encodeURIComponent(liveCsrf)}`, redirect: 'manual' });
    assert.equal(logout.status, 302);
    assert.equal(logout.headers.get('location'), '/admin/login?signed_out=1');
    assert.equal((await fetch(`${baseUrl}/admin/`, { headers: { Cookie: liveCookie }, redirect: 'manual' })).status, 302);
    assert.ok((await (await fetch(`${baseUrl}/admin/login?signed_out=1`)).text()).includes('You have been signed out.'));

    // 8. New staff set their own password through a single-use account setup link.
    const created = await (
      await fetch(`${baseUrl}/admin/api/users`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, email: 'newhire.auth@smiaz.local', full_name: 'New Hire', role: 'Analyst', onboarding_mode: 'manual' }),
      })
    ).json();
    assert.ok(created.setup_url.startsWith('/admin/account-setup?token='));
    const token = new URL(created.setup_url, baseUrl).searchParams.get('token');
    const page = await fetch(`${baseUrl}${created.setup_url}`);
    const pageHtml = await page.text();
    assert.equal(page.status, 200);
    assert.ok(pageHtml.includes('Set up your account'));
    assert.equal(NO_MFA.test(pageHtml.replace(/<[^>]*>/g, ' ')), false);
    const cookie = (page.headers.getSetCookie?.() || [page.headers.get('set-cookie')]).find((c) => c?.startsWith('sm_setup_csrf=')).split(';')[0];
    const csrf = pageHtml.match(/name="csrf_token" value="([^"]+)"/)[1];
    const post = (body, ck = cookie) => fetch(`${baseUrl}/admin/account-setup`, { ...form(body), headers: { Cookie: ck, 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal((await post({ csrf_token: 'forged', token, new_password: 'NewHire-Pass-2026', confirm_password: 'NewHire-Pass-2026' })).status, 403, 'CSRF checked');
    assert.equal((await post({ csrf_token: csrf, token, new_password: 'short', confirm_password: 'short' })).status, 422);
    assert.equal((await post({ csrf_token: csrf, token, new_password: 'NewHire-Pass-2026', confirm_password: 'Different-2026!' })).status, 422);
    const setupOk = await post({ csrf_token: csrf, token, new_password: 'NewHire-Pass-2026', confirm_password: 'NewHire-Pass-2026' });
    assert.equal(setupOk.status, 302);
    assert.equal(setupOk.headers.get('location'), '/admin/');
    assert.equal((await post({ csrf_token: csrf, token, new_password: 'Another-Pass-2026', confirm_password: 'Another-Pass-2026' })).status, 403, 'single use');
    assert.equal((await fetch(`${baseUrl}/admin/account-setup?token=${token}`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/admin/account-setup?token=not-a-real-token-value`)).status, 403);
    resetRateLimitBuckets();
    assert.equal((await fetch(`${baseUrl}/admin/login`, form({ email: 'newhire.auth@smiaz.local', password: 'NewHire-Pass-2026' }))).status, 302);
    const setupAudit = await db.prepare(`SELECT 1 FROM audit_log WHERE action = 'account_setup_completed'`).get();
    assert.ok(setupAudit);

    // 9. Historical two-step sign-in audit entries stay in the database but never appear on screen.
    const legacyRows = [
      ['auth', 'mfa_enrollment_completed', 'user', 'usr-editor-01', '{"method":"totp"}'],
      ['auth', 'mfa_setup_token_issued', 'mfa_recovery_token', 'usr-editor-01', '{}'],
      ['auth', 'auth_policy_changed', 'auth_policy', 'global', '{"mfa_required":false,"sessions_invalidated":true}'],
      ['auth', 'login_success', 'session', 'legacy-session-01', '{"mfa_required":false,"mfa_verified":false}'],
      ['users', 'create_user', 'user', 'usr-editor-01', '{"role":"Content Editor","mfa_enrolled":false,"note":"MFA setup link issued"}'],
    ];
    const legacyTime = new Date().toISOString();
    for (const [i, [domain, action, objectType, objectId, details]] of legacyRows.entries()) {
      await db
        .prepare(`INSERT INTO audit_log (audit_id, actor_id, actor_name, actor_role, domain, action, object_type, object_id, details_json, created_at) VALUES (?, 'usr-editor-01', 'Marcus Chen', 'Content Editor', ?, ?, ?, ?, ?, ?)`)
        .run(`legacy-hist-audit-${i}`, domain, action, objectType, objectId, details, legacyTime);
    }
    const visibleText = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ');
    for (const page of ['/admin/reviews', '/admin/reviews?q=mfa', '/admin/reviews?domain=auth', '/admin/users?tab=directory&user=usr-editor-01']) {
      const html = await (await fetch(`${baseUrl}${page}`, { headers: { Cookie: admin.cookie } })).text();
      const text = visibleText(html);
      assert.equal(NO_MFA.test(text), false, `no MFA wording in activity on ${page}: ${(text.match(NO_MFA) || [])[0]}`);
    }
    const activityHtml = await (await fetch(`${baseUrl}/admin/reviews?domain=auth`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(activityHtml.includes('login_success'), 'ordinary sign-in entries are still listed');
    const detailJson = await (await fetch(`${baseUrl}/admin/api/users/usr-editor-01`, { headers: { Cookie: admin.cookie } })).json();
    const detailText = JSON.stringify(detailJson);
    assert.equal(NO_MFA.test(detailText), false, `user API: ${(detailText.match(new RegExp(`.{0,80}${NO_MFA.source}.{0,40}`, "i")) || [])[0]}`);
    const kept = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE audit_id LIKE 'legacy-hist-audit-%'`).get();
    assert.equal(Number(kept.c), legacyRows.length, 'historical records are not deleted');
    const keptDetails = await db.prepare(`SELECT details_json FROM audit_log WHERE audit_id = 'legacy-hist-audit-3'`).get();
    assert.ok(keptDetails.details_json.includes('mfa_required'), 'historical records are not modified');
    loginCache.clear();
  });

  await t.test('HIRE-WORKFLOW-01: owner/reviewer separation, assignment, review, decision, reassignment and revocation', async () => {
    const { resetRateLimitBuckets, hasPermission } = await import('../src/services/auth.js');
    const { hashPassword } = await import('../src/lib/crypto.js');
    const { ROLES } = await import('../src/config.js');
    resetRateLimitBuckets();
    loginCache.clear();
    const nowIso = new Date().toISOString();
    const addUser = (id, email, name, role, active = 1) =>
      db
        .prepare(
          `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '[]', '', 0, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING`
        )
        .run(id, email, name, hashPassword('SM-Staff-2026!'), role, active, nowIso, nowIso);
    await addUser('usr-hw-rev-b', 'hw-rev-b@smiaz.local', 'Workflow Reviewer B', ROLES.HIRING_REVIEWER);
    await addUser('usr-hw-rev-c', 'hw-rev-c@smiaz.local', 'Workflow Reviewer C', ROLES.HIRING_REVIEWER);
    await addUser('usr-hw-rev-off', 'hw-rev-off@smiaz.local', 'Workflow Reviewer Off', ROLES.HIRING_REVIEWER, 0);
    await addUser('usr-hw-owner-2', 'hw-owner-2@smiaz.local', 'Workflow Owner 2', ROLES.HIRING_OWNER);

    const owner = await loginAs(baseUrl, 'hiring@smiaz.local');
    const revA = await loginAs(baseUrl, 'reviewer@smiaz.local'); // usr-hiring-reviewer-01
    const revB = await loginAs(baseUrl, 'hw-rev-b@smiaz.local');
    const revC = await loginAs(baseUrl, 'hw-rev-c@smiaz.local');
    const owner2 = await loginAs(baseUrl, 'hw-owner-2@smiaz.local');
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const post = (who, url, body = {}) =>
      fetch(`${baseUrl}${url}`, {
        method: 'POST',
        headers: { Cookie: who.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': who.csrf },
        body: JSON.stringify({ csrf_token: who.csrf, ...body }),
      });
    const page = async (who, url) => {
      const r = await fetch(`${baseUrl}${url}`, { headers: { Cookie: who.cookie }, redirect: 'manual' });
      return { status: r.status, html: r.status === 200 ? await r.text() : '' };
    };
    const jobFields = {
      title: 'Workflow Porter Tempe',
      slug: 'workflow-porter-tempe',
      role_family: 'Day Porter',
      employment_type: 'Full-time',
      work_area: 'Tempe',
      schedule_text: 'M-F 6:30 AM - 3 PM',
      pay_info: '$19/hr',
      responsibilities_html: '<p>Keep common areas clean.</p>',
      qualifications_html: '<p>Porter experience preferred.</p>',
    };

    // 1. Create: validation, no hard-coded reviewer, reviewers must be active Hiring Reviewers.
    const missing = await post(owner, '/admin/api/jobs', { ...jobFields, title: '' });
    assert.equal(missing.status, 422);
    assert.ok((await missing.json()).errors.title);
    const badRev = await post(owner, '/admin/api/jobs', { ...jobFields, reviewer_ids: ['usr-hw-rev-off'] });
    assert.equal(badRev.status, 422, 'inactive reviewer rejected');
    const notReviewer = await post(owner, '/admin/api/jobs', { ...jobFields, reviewer_ids: ['usr-hw-owner-2'] });
    assert.equal(notReviewer.status, 422, 'non-reviewer rejected');
    assert.equal((await post(revA, '/admin/api/jobs', jobFields)).status, 403, 'reviewer cannot create jobs');
    const created = await post(owner, '/admin/api/jobs', jobFields);
    assert.equal(created.status, 201);
    const { requisition_id: reqId } = await created.json();
    assert.equal((await db.prepare('SELECT assigned_reviewers_json FROM jobs WHERE requisition_id = ?').get(reqId)).assigned_reviewers_json, '[]', 'no default reviewer');
    const dupSlug = await post(owner, '/admin/api/jobs', jobFields);
    assert.equal(dupSlug.status, 422);
    assert.ok((await dupSlug.json()).errors.slug);

    // 2. Draft is private; the owner can preview it, nobody else can.
    assert.equal((await fetch(`${baseUrl}/careers/workflow-porter-tempe/`)).status, 404);
    const preview = await page(owner, `/admin/preview?job=${reqId}`);
    assert.equal(preview.status, 200);
    assert.ok(preview.html.includes('Workflow Porter Tempe') && preview.html.includes('Job preview'));
    assert.equal((await page(revA, `/admin/preview?job=${reqId}`)).status, 403);
    assert.equal((await page(owner2, `/admin/preview?job=${reqId}`)).status, 403);
    const ownerJobs = await page(owner, `/admin/jobs?job=${reqId}`);
    assert.ok(ownerJobs.html.includes('No reviewer assigned. Assign a reviewer to begin application reviews.'));
    assert.ok(ownerJobs.html.includes('Draft Jobs') && ownerJobs.html.includes('Completed Reviews'));

    // 3. Reviewers cannot publish, edit, close or assign.
    for (const url of [`/admin/api/jobs/${reqId}/open`, `/admin/api/jobs/${reqId}/close`, `/admin/api/jobs/${reqId}`, `/admin/api/jobs/${reqId}/reviewers`, `/admin/api/jobs/${reqId}/archive`]) {
      assert.equal((await post(revA, url, { title: 'x', reviewer_ids: ['usr-hiring-reviewer-01'] })).status, 403, `reviewer blocked: ${url}`);
    }
    assert.equal((await post(owner2, `/admin/api/jobs/${reqId}/reviewers`, { reviewer_ids: [] })).status, 404, 'other owner cannot assign');
    assert.equal((await post(editor, `/admin/api/jobs/${reqId}/reviewers`, { reviewer_ids: [] })).status, 403);
    assert.equal((await page(editor, '/admin/jobs')).status, 403);

    // 4. Publish; invalid transitions are refused.
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/pause`)).status, 409, 'cannot pause a draft');
    const pub = await post(owner, `/admin/api/jobs/${reqId}/open`);
    assert.equal(pub.status, 200);
    assert.match((await pub.json()).message, /Assign a reviewer/);
    assert.equal((await fetch(`${baseUrl}/careers/workflow-porter-tempe/`)).status, 200);

    const job = await db.prepare('SELECT * FROM jobs WHERE requisition_id = ?').get(reqId);
    const apply = async (key, name, withResume = false) => {
      resetRateLimitBuckets();
      const fd = new FormData();
      fd.append('idempotency_key', key);
      fd.append('requisition_id', reqId);
      fd.append('opening_cycle_id', job.opening_cycle_id);
      fd.append('form_revision', String(job.form_revision));
      fd.append('name', name);
      fd.append('preferred_contact_method', 'email');
      fd.append('email', `${key}@example.com`);
      fd.append('city_or_zip', '85281');
      fd.append('relevant_experience', 'Three years of porter work in office buildings.');
      fd.append('privacy_ack', 'on');
      if (withResume) fd.append('resume', new Blob([Buffer.from('%PDF-1.4\nResume', 'ascii')], { type: 'application/pdf' }), 'resume.pdf');
      const r = await fetch(`${baseUrl}/api/jobs/workflow-porter-tempe/apply`, { method: 'POST', body: fd });
      assert.equal(r.status, 201);
      return (await r.json()).application_id;
    };
    const appRow = (id) => db.prepare('SELECT * FROM applications WHERE application_id = ?').get(id);

    // 5. Application before any reviewer: unassigned; owner notified in-app.
    const app1 = await apply('hw-app-1', 'Alex Workflow');
    assert.equal((await appRow(app1)).assigned_reviewer_id, null);
    assert.ok(await db.prepare(`SELECT 1 FROM crm_notifications WHERE user_id = 'usr-hiring-owner-01' AND notification_type = 'hiring_application_received'`).get());

    // 6. Assign reviewers A + B: waiting application is shared out; both notified.
    const assign = await post(owner, `/admin/api/jobs/${reqId}/reviewers`, { reviewer_ids: ['usr-hiring-reviewer-01', 'usr-hw-rev-b'] });
    assert.equal(assign.status, 200);
    assert.equal((await appRow(app1)).assigned_reviewer_id, 'usr-hiring-reviewer-01');
    for (const uid of ['usr-hiring-reviewer-01', 'usr-hw-rev-b']) {
      assert.ok(await db.prepare(`SELECT 1 FROM crm_notifications WHERE user_id = ? AND notification_type = 'hiring_job_assigned'`).get(uid));
    }
    // New applications go to the least busy reviewer.
    const app2 = await apply('hw-app-2', 'Blair Workflow', true);
    const app3 = await apply('hw-app-3', 'Casey Workflow');
    assert.equal((await appRow(app2)).assigned_reviewer_id, 'usr-hw-rev-b');
    assert.equal((await appRow(app3)).assigned_reviewer_id, 'usr-hiring-reviewer-01');
    const app2Att = await db.prepare('SELECT attachment_id FROM application_attachments WHERE application_id = ?').get(app2);

    // 7. Reviewer dashboards: only assigned jobs and applications.
    const aJobs = await page(revA, '/admin/jobs');
    assert.equal(aJobs.status, 200);
    assert.ok(aJobs.html.includes('My Assigned Jobs') && aJobs.html.includes('Workflow Porter Tempe'));
    assert.equal(aJobs.html.includes('Create new job'), false);
    const cJobs = await page(revC, '/admin/jobs');
    assert.equal(cJobs.html.includes('Workflow Porter Tempe'), false, 'unassigned reviewer does not see the job');
    assert.ok(cJobs.html.includes('No jobs assigned to you yet. Contact the Hiring Owner if you need access.'));
    const cInbox = await page(revC, '/admin/jobs?tab=applications');
    assert.ok(cInbox.html.includes('No applications assigned to you yet. Contact the Hiring Owner if you need access.'));
    const aInbox = await page(revA, '/admin/jobs?tab=applications');
    assert.ok(aInbox.html.includes('Alex Workflow') && aInbox.html.includes('Casey Workflow'));
    assert.equal(aInbox.html.includes('Blair Workflow'), false, "B's application hidden from A");
    assert.equal((await page(revA, `/admin/jobs?app=${app2}`)).status, 403);
    assert.equal((await page(revC, `/admin/jobs?app=${app1}`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/admin/api/applications/${app2}/attachments/${app2Att.attachment_id}`, { headers: { Cookie: revA.cookie } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/admin/api/applications/${app2}/attachments/${app2Att.attachment_id}`, { headers: { Cookie: revB.cookie } })).status, 200, 'assigned reviewer downloads resume');
    assert.equal((await fetch(`${baseUrl}/admin/api/applications/export.csv`, { headers: { Cookie: revA.cookie } })).status, 403);

    // 8. Reviewer: no status decisions; notes and a submitted review with recommendation.
    assert.equal((await post(revA, `/admin/api/applications/${app1}/review`, { stage: 'Hired' })).status, 403);
    assert.equal((await post(revA, `/admin/api/applications/${app1}/review`, { note_text: 'Called references.' })).status, 200);
    assert.equal((await appRow(app1)).stage, 'Under review');
    const midA = await page(revA, '/admin/jobs?tab=applications');
    assert.ok(midA.html.includes('In progress'));
    const noRec = await post(revA, `/admin/api/applications/${app1}/feedback`, { evaluation_notes: 'Solid experience in offices.' });
    assert.equal(noRec.status, 422);
    assert.ok((await noRec.json()).errors.recommendation);
    assert.equal((await post(revA, `/admin/api/applications/${app2}/feedback`, { recommendation: 'reject', evaluation_notes: 'Not mine to review.' })).status, 403);
    const fb = await post(revA, `/admin/api/applications/${app1}/feedback`, { recommendation: 'shortlist', evaluation_notes: 'Solid experience in occupied offices; available immediately.' });
    assert.equal(fb.status, 200);
    assert.ok(await db.prepare(`SELECT 1 FROM crm_notifications WHERE user_id = 'usr-hiring-owner-01' AND notification_type = 'hiring_review_submitted'`).get());

    // 9. Owner sees the review and decides; reviewer is notified; invalid input refused.
    const ownerApp = await page(owner, `/admin/jobs?app=${app1}`);
    assert.ok(ownerApp.html.includes('Recommend shortlist') && ownerApp.html.includes('Solid experience in occupied offices'));
    assert.ok(ownerApp.html.includes('Submitted a review'), 'activity history');
    assert.equal((await post(owner, `/admin/api/applications/${app1}/review`, { stage: 'Promoted' })).status, 422);
    assert.equal((await post(owner, `/admin/api/applications/${app2}/review`, { assigned_reviewer_id: 'usr-hw-rev-c' })).status, 422, 'only job reviewers');
    assert.equal((await post(owner, `/admin/api/applications/${app1}/review`, { stage: 'Interview', note_text: 'Invite to interview.' })).status, 200);
    assert.ok(await db.prepare(`SELECT 1 FROM crm_notifications WHERE user_id = 'usr-hiring-reviewer-01' AND notification_type = 'hiring_status_changed'`).get());
    const ownerKpi = await page(owner, '/admin/jobs?tab=applications');
    assert.ok(ownerKpi.html.includes('Review completed'));

    // 10. Remove reviewer A: access revoked at once, open applications move to B, A notified.
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/reviewers`, { reviewer_ids: ['usr-hw-rev-b'] })).status, 200);
    assert.equal((await page(revA, `/admin/jobs?app=${app1}`)).status, 403);
    assert.equal((await page(revA, '/admin/jobs')).html.includes('Workflow Porter Tempe'), false);
    assert.equal((await appRow(app1)).assigned_reviewer_id, 'usr-hw-rev-b');
    assert.equal((await appRow(app3)).assigned_reviewer_id, 'usr-hw-rev-b');
    assert.ok(await db.prepare(`SELECT 1 FROM crm_notifications WHERE user_id = 'usr-hiring-reviewer-01' AND notification_type = 'hiring_reassigned'`).get());
    const bInbox = await page(revB, '/admin/jobs?tab=applications');
    assert.ok(bInbox.html.includes('Alex Workflow') && bInbox.html.includes('Blair Workflow') && bInbox.html.includes('Casey Workflow'));
    // Earlier review stays on record for the owner.
    assert.ok((await page(owner, `/admin/jobs?app=${app1}`)).html.includes('Recommend shortlist'));
    const jobDetail = await page(owner, `/admin/jobs?job=${reqId}`);
    assert.ok(jobDetail.html.includes('Changed the job reviewers') && jobDetail.html.includes('Published the job'));

    // 11. Close and archive: hidden from reviewers, kept for the owner; restore works.
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/close`)).status, 200);
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/archive`)).status, 200);
    assert.equal((await page(revB, `/admin/jobs?app=${app2}`)).status, 403);
    assert.equal((await page(revB, '/admin/jobs')).html.includes('Workflow Porter Tempe'), false);
    assert.equal((await page(owner, `/admin/jobs?app=${app2}`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/careers/workflow-porter-tempe/`)).status, 404);
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/open`)).status, 409, 'archived job must be restored first');
    assert.equal((await post(owner, `/admin/api/jobs/${reqId}/reviewers`, { reviewer_ids: [] })).status, 409);
    assert.equal((await page(owner, '/admin/jobs?tab=vacancies')).html.includes('Workflow Porter Tempe'), false, 'archived hidden by default');
    assert.ok((await page(owner, '/admin/jobs?tab=vacancies&jstatus=Archived')).html.includes('Workflow Porter Tempe'));
    const restore = await post(owner, `/admin/api/jobs/${reqId}/unarchive`);
    assert.equal(restore.status, 200);
    assert.equal((await db.prepare('SELECT status FROM jobs WHERE requisition_id = ?').get(reqId)).status, 'Closed');
    assert.equal((await page(revB, `/admin/jobs?app=${app2}`)).status, 200, 'restored job visible to its reviewer again');

    // 12. Notifications: listed in the hiring workspace, opening one marks it read; not shown as CRM notifications.
    const notifs = await page(revA, '/admin/jobs?tab=notifications');
    assert.ok(notifs.html.includes('You are no longer a reviewer for'));
    const nRow = await db.prepare(`SELECT notification_id FROM crm_notifications WHERE user_id = 'usr-hiring-reviewer-01' AND read_at IS NULL AND notification_type LIKE 'hiring_%' LIMIT 1`).get();
    const open = await fetch(`${baseUrl}/admin/jobs/notifications/${nRow.notification_id}`, { headers: { Cookie: revA.cookie }, redirect: 'manual' });
    assert.equal(open.status, 302);
    assert.ok(open.headers.get('location').startsWith('/admin/jobs'));
    assert.ok((await db.prepare('SELECT read_at FROM crm_notifications WHERE notification_id = ?').get(nRow.notification_id)).read_at);
    const { countUnreadNotifications } = await import('../src/services/crm.js');
    assert.equal(await countUnreadNotifications(db, 'usr-hiring-reviewer-01'), 0, 'hiring notifications are not CRM notifications');
    assert.equal(hasPermission({ role: ROLES.HIRING_REVIEWER, active: 1, extra_roles_json: '[]' }, 'manage_vacancies'), false);

    // 13. History kept: no application or review was deleted.
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM applications WHERE requisition_id = ?').get(reqId)).c, 3);
    assert.ok((await db.prepare(`SELECT COUNT(*) AS c FROM application_notes WHERE application_id = ? AND note_kind = 'review'`).get(app1)).c >= 1);
  });

  await t.test('SEC-SESSION-01: activity views never expose session IDs, CSRF tokens or setup links', async () => {
    const { resetRateLimitBuckets } = await import('../src/services/auth.js');
    const { referenceFor } = await import('../src/lib/audit-display.js');
    resetRateLimitBuckets();
    loginCache.clear();
    const form = (o) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
    // Real sign-ins (and one sign-out) by several roles create session entries in the activity log.
    const signIn = async (email) => {
      const r = await fetch(`${baseUrl}/admin/login`, form({ email, password: 'SM-Staff-2026!' }));
      const cookie = r.headers.get('set-cookie').split(';')[0];
      const html = await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: cookie } })).text();
      return { cookie, csrf: html.match(/data-csrf="([^"]+)"/)[1] };
    };
    const editor = await signIn('editor@smiaz.local');
    const analyst = await signIn('analyst@smiaz.local');
    await fetch(`${baseUrl}/admin/logout`, { method: 'POST', redirect: 'manual', headers: { Cookie: analyst.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `csrf_token=${encodeURIComponent(analyst.csrf)}` });
    const admin = await signIn('admin@smiaz.local');

    // Secrets that must never appear: every session ID ever logged or live, other users' CSRF tokens, and a setup link.
    const loggedSessions = (await db.prepare(`SELECT DISTINCT object_id FROM audit_log WHERE object_type = 'session'`).all()).map((r) => r.object_id);
    const liveSessions = (await db.prepare('SELECT session_id, csrf_token FROM sessions').all());
    const linkRes = await (
      await fetch(`${baseUrl}/admin/api/users/usr-editor-01/setup-link`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf }),
      })
    ).json();
    const rawLink = new URL(linkRes.setup_url, baseUrl).searchParams.get('token');
    const secrets = [...new Set([...loggedSessions, ...liveSessions.map((s) => s.session_id), ...liveSessions.map((s) => s.csrf_token).filter((c) => c !== admin.csrf), rawLink])];
    assert.ok(loggedSessions.length >= 3, 'sign-ins were logged');
    assert.ok(loggedSessions.includes(decodeURIComponent(editor.cookie.split('=')[1])), 'the stored record keeps the real session ID (not modified)');
    const leaked = (body) => secrets.find((s) => body.includes(s) || body.includes(encodeURIComponent(s)) || body.includes(s.slice(0, 12)));

    const pages = ['/admin/reviews', '/admin/reviews?domain=auth', '/admin/reviews?page=2', '/admin/users', '/admin/'];
    const users = (await db.prepare('SELECT user_id FROM users').all()).map((u) => u.user_id);
    for (const id of users) pages.push(`/admin/users?tab=directory&user=${id}`);
    for (const page of pages) {
      const body = await (await fetch(`${baseUrl}${page}`, { headers: { Cookie: admin.cookie } })).text();
      assert.equal(leaked(body), undefined, `secret exposed on ${page}`);
    }
    for (const id of users) {
      const body = await (await fetch(`${baseUrl}/admin/api/users/${id}`, { headers: { Cookie: admin.cookie } })).text();
      assert.equal(leaked(body), undefined, `secret exposed by /admin/api/users/${id}`);
    }

    // Sign-in entries are still listed, with a reference in place of the session ID.
    const editorSid = decodeURIComponent(editor.cookie.split('=')[1]);
    const authHtml = await (await fetch(`${baseUrl}/admin/reviews?domain=auth`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(authHtml.includes('login_success'));
    assert.ok(authHtml.includes(`session:${referenceFor(editorSid)}`), 'session entries show a reference');

    // Search cannot be used to guess a session ID piece by piece.
    for (const fragment of [editorSid.slice(0, 6), editorSid.slice(10, 20), editorSid]) {
      const html = await (await fetch(`${baseUrl}/admin/reviews?q=${encodeURIComponent(fragment)}`, { headers: { Cookie: admin.cookie } })).text();
      assert.equal(html.includes(referenceFor(editorSid)), false, 'searching for part of a session ID finds nothing');
    }
    // Searching for the shown reference does find the entries.
    const refHtml = await (await fetch(`${baseUrl}/admin/reviews?q=${referenceFor(editorSid)}`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(refHtml.includes(referenceFor(editorSid)));

    // Approver and Publisher can also open the activity log: they must not see anyone's session ID, including
    // the administrator's live session.
    const publisher = await signIn('publisher@smiaz.local');
    const adminSid = decodeURIComponent(admin.cookie.split('=')[1]);
    for (const page of ['/admin/reviews', '/admin/reviews?domain=auth', '/admin/reviews?page=2']) {
      const res = await fetch(`${baseUrl}${page}`, { headers: { Cookie: publisher.cookie } });
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.equal(body.includes(adminSid.slice(0, 12)), false, `administrator session exposed to publisher on ${page}`);
      assert.equal(leaked(body.replace(publisher.csrf, '')), undefined, `secret exposed to publisher on ${page}`);
    }
    // Roles without activity-log access are still refused.
    assert.equal((await fetch(`${baseUrl}/admin/reviews`, { headers: { Cookie: editor.cookie } })).status, 403);
    loginCache.clear();
  });

  await t.test('STAGE-5-7-UX-REGRESSION: PDF URL, scoped overview/analytics, jobs tabs, plain headings & public copy', async () => {
    // 1. Capabilities PDF never prints undefined/credentials/
    const pdfRes = await fetch(`${baseUrl}/credentials/capabilities.pdf`);
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.toString('latin1').includes('undefined/credentials/'), false);

    // 2. Public homepage & about page have no internal PRD scaffolding leaks
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.equal(homeHtml.includes('7. Operating Practices'), false);
    assert.equal(homeHtml.includes('9. Procurement Proof'), false);

    const aboutHtml = await (await fetch(`${baseUrl}/about/`)).text();
    assert.equal(aboutHtml.includes('Draft Mission'), false);
    assert.equal(aboutHtml.includes('Draft Vision'), false);

    // 3. Hiring Reviewer overview KPIs & /admin/jobs default tab are scoped and plain-language
    const reviewer = await loginAs(baseUrl, 'reviewer@smiaz.local');
    const revOverviewHtml = await (await fetch(`${baseUrl}/admin/`, { headers: { Cookie: reviewer.cookie } })).text();
    assert.ok(revOverviewHtml.includes('Your daily priorities, work awaiting review, and quick shortcuts for your role.'));

    const revJobsRes = await fetch(`${baseUrl}/admin/jobs`, { headers: { Cookie: reviewer.cookie } });
    assert.equal(revJobsRes.status, 200);
    const revJobsHtml = await revJobsRes.text();
    assert.ok(revJobsHtml.includes('Applicant Inbox'));
    assert.equal(revJobsHtml.includes('Vacancies (Isolated Recruiting Domain)'), false);

    // 4. Analytics: Hiring Owner sees Role-Scoped Hiring Activity; Analyst does NOT
    const hiringOwner = await loginAs(baseUrl, 'hiring@smiaz.local');
    const hiringAnaRes = await fetch(`${baseUrl}/admin/analytics?range=30d`, { headers: { Cookie: hiringOwner.cookie } });
    assert.equal(hiringAnaRes.status, 200);
    const hiringAnaHtml = await hiringAnaRes.text();
    assert.ok(hiringAnaHtml.includes('Role-Scoped Hiring Activity'));
    assert.ok(hiringAnaHtml.includes('Avg Review Hours'));

    const analyst = await loginAs(baseUrl, 'analyst@smiaz.local');
    const analystAnaHtml = await (await fetch(`${baseUrl}/admin/analytics?range=30d`, { headers: { Cookie: analyst.cookie } })).text();
    assert.equal(analystAnaHtml.includes('Role-Scoped Hiring Activity'), false);
    assert.ok(analystAnaHtml.includes('Inquiry Funnel by Service'));

    // 5. Settings page uses plain-language business headings
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const settingsHtml = await (await fetch(`${baseUrl}/admin/settings`, { headers: { Cookie: admin.cookie } })).text();
    assert.ok(settingsHtml.includes('Business details'));
    assert.equal(settingsHtml.includes('Canonical Business Settings'), false);
  });

  await t.test('PHASE-5-INTEGRATIONS: Campaign automation, S3 resume security, Freshsales & M365 hardening', async () => {
    // 1. /api/health reports non-secret integration readiness
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.integrations);
    assert.equal(typeof health.integrations.freshsales, 'string');
    assert.equal(typeof health.integrations.m365_mail, 'string');

    // 2. Campaign & job scheduler records audit logs on job auto-open and auto-close
    const schedJobId = 'job-sched-audit-01';
    const pastIso = new Date(Date.now() - 120_000).toISOString();
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    await db.prepare(
      `INSERT INTO jobs (
        requisition_id, opening_cycle_id, slug, title, role_family, employment_type, work_area,
        schedule_text, pay_info, benefits_info, responsibilities_html, qualifications_html,
        status, publish_at, close_at, hiring_owner_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?, ?, 'usr-hiring-owner-01', ?)`
    ).run(
      schedJobId, 'CYC-AUDIT-01', 'scheduled-audit-tech', 'Scheduled Audit Tech',
      'Maintenance Technician', 'Full-time', 'Greater Phoenix',
      'Mon-Fri 7am-3:30pm', '$24/hr', 'Standard', '<p>Maintain</p>', '<p>2 yrs</p>',
      pastIso, futureIso, pastIso
    );
    await runScheduleEvaluation(db, new Date());
    const openedJob = await db.prepare('SELECT status FROM jobs WHERE requisition_id = ?').get(schedJobId);
    assert.equal(openedJob.status, 'Open');
    const openAudit = await db.prepare(`SELECT action FROM audit_log WHERE object_id = ? AND action = 'job_auto_opened'`).get(schedJobId);
    assert.ok(openAudit);

    // 3. S3 / private resume security: quarantined file is isolated in quarantine area and blocked from download
    const { buildStoragePaths } = await import('../src/config.js');
    const { createObjectStore } = await import('../src/services/object-store.js');
    const { sendEmailViaMicrosoftGraph, clearMailerTokenCache } = await import('../src/services/mailer.js');
    const testStoragePaths = buildStoragePaths(storageRoot);
    const store = createObjectStore(testStoragePaths);

    // Seed a stale staging object and verify cleanupStaleStagingObjects removes it while keeping fresh objects
    const staleKey = 'public/resume/stale-abandoned.pdf';
    const freshKey = 'public/resume/fresh-pending.pdf';
    await store.putObject({ area: 'staging', key: staleKey, buffer: Buffer.from('%PDF-1.4 stale') });
    await store.putObject({ area: 'staging', key: freshKey, buffer: Buffer.from('%PDF-1.4 fresh') });
    const staleFp = path.join(testStoragePaths.privateRoot, 'staging', staleKey);
    const oldTime = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(staleFp, oldTime, oldTime);

    const cleanupRes = await store.cleanupStaleStagingObjects({ nowDate: new Date() });
    assert.ok(cleanupRes.deleted >= 1);
    assert.equal(await store.existsObject({ area: 'staging', key: staleKey }), false);
    assert.equal(await store.existsObject({ area: 'staging', key: freshKey }), true);
    await store.deleteObject({ area: 'staging', key: freshKey });

    // Clean resume download enforces strict security headers + sanitized Content-Disposition
    const hiringOwner = await loginAs(baseUrl, 'hiring@smiaz.local');
    const appWithResume = await db
      .prepare(`SELECT a.application_id, att.attachment_id, att.original_display_name FROM applications a JOIN application_attachments att ON att.application_id = a.application_id WHERE att.scan_state = 'clean' AND att.deleted_at IS NULL LIMIT 1`)
      .get();
    if (appWithResume) {
      const dlRes = await fetch(
        `${baseUrl}/admin/api/applications/${appWithResume.application_id}/attachments/${appWithResume.attachment_id}`,
        { headers: { Cookie: hiringOwner.cookie } }
      );
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(dlRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
      assert.equal(dlRes.headers.get('cache-control'), 'no-store');

      // Cross-role access (Admin / Content Editor) must still be denied 403
      const editor = await loginAs(baseUrl, 'editor@smiaz.local');
      const deniedDl = await fetch(
        `${baseUrl}/admin/api/applications/${appWithResume.application_id}/attachments/${appWithResume.attachment_id}`,
        { headers: { Cookie: editor.cookie } }
      );
      assert.equal(deniedDl.status, 403);
    }

    // 4. M365 Mailer header/recipient hardening with mocked Graph API
    const prevTenant = process.env.MS_GRAPH_TENANT_ID;
    const prevClient = process.env.MS_GRAPH_CLIENT_ID;
    const prevSecret = process.env.MS_GRAPH_CLIENT_SECRET;
    try {
      process.env.MS_GRAPH_TENANT_ID = 'mock-tenant';
      process.env.MS_GRAPH_CLIENT_ID = 'mock-client';
      process.env.MS_GRAPH_CLIENT_SECRET = 'mock-secret';
      clearMailerTokenCache();

      const badTo = await sendEmailViaMicrosoftGraph({ to: 'invalid-email', subject: 'Test', bodyText: 'Hi' });
      assert.equal(badTo.ok, false);
      assert.equal(badTo.transient, false);

      let capturedSubject = '';
      setMailerFetch(async (url, opts) => {
        if (String(url).includes('oauth2/v2.0/token')) {
          return new Response(JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }), { status: 200 });
        }
        const payload = JSON.parse(opts.body);
        capturedSubject = payload.message.subject;
        return new Response('', { status: 202, headers: { 'request-id': 'req-m365-1' } });
      });
      const mailOk = await sendEmailViaMicrosoftGraph({
        to: 'ops@smiaz.com',
        subject: "Line1\r\nBcc: evil@attacker.com",
        bodyText: 'Safe body',
      });
      assert.equal(mailOk.ok, true);
      assert.equal(capturedSubject.includes('\r'), false);
      assert.equal(capturedSubject.includes('\n'), false);
    } finally {
      setMailerFetch(null);
      clearMailerTokenCache();
      if (prevTenant === undefined) delete process.env.MS_GRAPH_TENANT_ID;
      else process.env.MS_GRAPH_TENANT_ID = prevTenant;
      if (prevClient === undefined) delete process.env.MS_GRAPH_CLIENT_ID;
      else process.env.MS_GRAPH_CLIENT_ID = prevClient;
      if (prevSecret === undefined) delete process.env.MS_GRAPH_CLIENT_SECRET;
      else process.env.MS_GRAPH_CLIENT_SECRET = prevSecret;
    }
  });

  await t.test('PHASE-6-ONBOARDING: Manual + M365 Email Onboarding, Self-Set Password, Resend & Security', async () => {
    const { sendEmailViaMicrosoftGraph, clearMailerTokenCache } = await import('../src/services/mailer.js');
    const admin = await loginAs(baseUrl, 'admin@smiaz.local');
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');

    // 1. Non-admin denied user creation
    const denyCreate = await fetch(`${baseUrl}/admin/api/users`, {
      method: 'POST',
      headers: { Cookie: editor.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': editor.csrf },
      body: JSON.stringify({
        csrf_token: editor.csrf,
        email: 'unauth.invite@smiaz.local',
        full_name: 'Unauth Invite',
        role: 'Content Editor',
        onboarding_mode: 'manual',
      }),
    });
    assert.equal(denyCreate.status, 403);

    // 2. When M365 is unconfigured, UI shows Email option disabled/unavailable and API rejects email mode (422)
    const usersCreateHtml = await (
      await fetch(`${baseUrl}/admin/users?tab=directory&action=create`, { headers: { Cookie: admin.cookie } })
    ).text();
    assert.ok(usersCreateHtml.includes('Manual Invitation (Copy Setup Link)'));
    assert.ok(usersCreateHtml.includes('Microsoft 365 email is not configured'));

    const denyEmailUnconf = await fetch(`${baseUrl}/admin/api/users`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({
        csrf_token: admin.csrf,
        email: 'email.unconf@smiaz.local',
        full_name: 'Email Unconf',
        role: 'Content Editor',
        onboarding_mode: 'email',
      }),
    });
    assert.equal(denyEmailUnconf.status, 422);

    // 3. Manual Invitation creates user with must_set_password=1 & returns copyable single-use link
    const manualRes = await fetch(`${baseUrl}/admin/api/users`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({
        csrf_token: admin.csrf,
        email: 'manual.onboard@smiaz.local',
        full_name: 'Manual Onboard',
        role: 'Content Editor',
        onboarding_mode: 'manual',
      }),
    });
    assert.equal(manualRes.status, 201);
    const manualData = await manualRes.json();
    assert.ok(manualData.setup_url.startsWith('/admin/account-setup?token='));
    const firstToken = new URL(manualData.setup_url, baseUrl).searchParams.get('token');

    // User cannot sign in before completing onboarding
    const preOnboardLogin = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'manual.onboard@smiaz.local', password: 'anything-123' }).toString(),
    });
    assert.equal(preOnboardLogin.status, 401);

    // 4. Resend invalidates previous unused token
    const resendRes = await fetch(`${baseUrl}/admin/api/users/${manualData.user_id}/setup-link`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ csrf_token: admin.csrf, delivery_method: 'manual' }),
    });
    assert.equal(resendRes.status, 200);
    const resendData = await resendRes.json();
    const secondToken = new URL(resendData.setup_url, baseUrl).searchParams.get('token');
    assert.notEqual(secondToken, firstToken);

    const oldTokenGet = await fetch(`${baseUrl}/admin/account-setup?token=${encodeURIComponent(firstToken)}`);
    assert.equal(oldTokenGet.status, 403);

    // 5. Invited user sets their own password through the newest link (no two-step setup)
    const getSetup = await fetch(`${baseUrl}/admin/account-setup?token=${encodeURIComponent(secondToken)}`);
    assert.equal(getSetup.status, 200);
    const setupHtml = await getSetup.text();
    assert.ok(setupHtml.includes('name="new_password"'));
    assert.ok(setupHtml.includes('name="confirm_password"'));
    const csrfCookie = (getSetup.headers.getSetCookie?.() || [getSetup.headers.get('set-cookie')])
      .find((c) => c?.startsWith('sm_setup_csrf='))
      .split(';')[0];
    const setupCsrf = setupHtml.match(/name="csrf_token" value="([^"]+)"/)[1];
    const postSetup = (pw, confirm) =>
      fetch(`${baseUrl}/admin/account-setup`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: csrfCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ csrf_token: setupCsrf, token: secondToken, new_password: pw, confirm_password: confirm }).toString(),
      });

    // Mismatched password rejected (422) and the link stays usable
    assert.equal((await postSetup('NewStaffPassword#2026', 'DifferentPassword#2026')).status, 422);
    const setupDone = await postSetup('NewStaffPassword#2026', 'NewStaffPassword#2026');
    assert.equal(setupDone.status, 302);
    assert.equal(setupDone.headers.get('location'), '/admin/');

    // Reusing token after completion is denied (403)
    const reuseRes = await fetch(`${baseUrl}/admin/account-setup?token=${encodeURIComponent(secondToken)}`);
    assert.equal(reuseRes.status, 403);

    // Invited user can now sign in with their own password
    const loginOk = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'manual.onboard@smiaz.local', password: 'NewStaffPassword#2026' }).toString(),
    });
    assert.equal(loginOk.status, 302);

    // 6. Microsoft 365 Email Invitation (success + failure fallback) & zero secrets in audit_log
    const prevTenant = process.env.MS_GRAPH_TENANT_ID;
    const prevClient = process.env.MS_GRAPH_CLIENT_ID;
    const prevSecret = process.env.MS_GRAPH_CLIENT_SECRET;
    try {
      process.env.MS_GRAPH_TENANT_ID = 'mock-tenant';
      process.env.MS_GRAPH_CLIENT_ID = 'mock-client';
      process.env.MS_GRAPH_CLIENT_SECRET = 'mock-secret';
      clearMailerTokenCache();

      let mailedLink = '';
      setMailerFetch(async (url, opts) => {
        if (String(url).includes('oauth2/v2.0/token')) {
          return new Response(JSON.stringify({ access_token: 'tok-onb', expires_in: 3600 }), { status: 200 });
        }
        const payload = JSON.parse(opts.body);
        const match = payload.message.body.content.match(/\/admin\/account-setup\?token=[A-Za-z0-9_-]+/);
        mailedLink = match ? match[0] : '';
        return new Response('', { status: 202, headers: { 'request-id': 'req-onb-1' } });
      });

      const emailCreate = await fetch(`${baseUrl}/admin/api/users`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({
          csrf_token: admin.csrf,
          email: 'email.onboard@smiaz.local',
          full_name: 'Email Onboard',
          role: 'Analyst',
          onboarding_mode: 'email',
        }),
      });
      assert.equal(emailCreate.status, 201);
      const emailData = await emailCreate.json();
      assert.equal(emailData.onboarding_mode, 'email');
      assert.equal('setup_url' in emailData, false);
      assert.ok(mailedLink.startsWith('/admin/account-setup?token='));

      // Verify M365 email delivery failure returns 502 with manual fallback link
      setMailerFetch(async (url) => {
        if (String(url).includes('oauth2/v2.0/token')) {
          return new Response(JSON.stringify({ access_token: 'tok-onb', expires_in: 3600 }), { status: 200 });
        }
        return new Response('Graph unavailable', { status: 500 });
      });
      const failEmailRes = await fetch(`${baseUrl}/admin/api/users/${emailData.user_id}/setup-link`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf },
        body: JSON.stringify({ csrf_token: admin.csrf, delivery_method: 'email' }),
      });
      assert.equal(failEmailRes.status, 502);
      const failData = await failEmailRes.json();
      assert.equal(failData.email_failed, true);
      assert.ok(failData.setup_url.startsWith('/admin/account-setup?token='));

      // Verify audit_log never contains raw onboarding tokens or passwords
      const mailedTok = new URL(mailedLink, baseUrl).searchParams.get('token');
      const fallbackTok = new URL(failData.setup_url, baseUrl).searchParams.get('token');
      const leakCheck = await db
        .prepare(`SELECT COUNT(*) as cnt FROM audit_log WHERE details_json LIKE ? OR details_json LIKE ? OR details_json LIKE '%NewStaffPassword%'`)
        .get(`%${mailedTok}%`, `%${fallbackTok}%`);
      assert.equal(leakCheck.cnt, 0);
    } finally {
      setMailerFetch(null);
      clearMailerTokenCache();
      if (prevTenant === undefined) delete process.env.MS_GRAPH_TENANT_ID;
      else process.env.MS_GRAPH_TENANT_ID = prevTenant;
      if (prevClient === undefined) delete process.env.MS_GRAPH_CLIENT_ID;
      else process.env.MS_GRAPH_CLIENT_ID = prevClient;
      if (prevSecret === undefined) delete process.env.MS_GRAPH_CLIENT_SECRET;
      else process.env.MS_GRAPH_CLIENT_SECRET = prevSecret;
    }
  });
});
