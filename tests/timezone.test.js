import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ADMIN_DISPLAY_TZ, BUSINESS_TZ, DEFAULT_DISPLAY_TZ, resolveDisplayTimeZone } from '../src/config.js';
import { hashPassword } from '../src/lib/crypto.js';
import {
  formatDateTimeInTz,
  formatDualDateTime,
  formatDualTimeHeader,
  getDateKeyInTz,
  getTimeZoneAbbr,
  isValidTimeZone,
  normalizeUtcIso,
  parseUtcDate,
  phoenixLocalToUtcIso,
  tzDayBoundsToUtc,
  utcIsoToPhoenixInput,
  zonedLocalToUtcIso,
} from '../src/lib/time.js';
import { createAppServer } from '../src/server.js';
import { buildExport, listLeads, resolveDateRange } from '../src/services/crm.js';

test('1. Dec 21, 2026 11:52 AM IST converts accurately to Dec 20, 2026 11:22 PM MST via UTC', () => {
  const fromIst = zonedLocalToUtcIso('2026-12-21T11:52', 'Asia/Kolkata');
  assert.equal(fromIst, '2026-12-21T06:22:00.000Z');

  const dual = formatDualDateTime(fromIst, {
    primaryTz: 'Asia/Kolkata',
    secondaryTz: 'America/Phoenix',
  });
  assert.equal(dual.empty, false);
  assert.equal(dual.utcIso, '2026-12-21T06:22:00.000Z');
  assert.equal(dual.primary, 'Dec 21, 2026, 11:52 AM IST');
  assert.equal(dual.secondary, 'Dec 20, 2026, 11:22 PM MST');
  assert.equal(dual.primaryAbbr, 'IST');
  assert.equal(dual.secondaryAbbr, 'MST');
  assert.equal(dual.sameZone, false);

  // Reverse check from Phoenix wall clock
  assert.equal(phoenixLocalToUtcIso('2026-12-20T23:22'), '2026-12-21T06:22:00.000Z');
});

test('2. UTC timestamps format cleanly with explicit labels and configurable display TZ', () => {
  assert.equal(DEFAULT_DISPLAY_TZ, 'Asia/Kolkata');
  assert.equal(BUSINESS_TZ, 'America/Phoenix');
  assert.equal(resolveDisplayTimeZone({}), 'Asia/Kolkata');
  assert.equal(resolveDisplayTimeZone({ ADMIN_DISPLAY_TZ: 'America/New_York' }), 'America/New_York');
  assert.equal(resolveDisplayTimeZone({ ADMIN_DISPLAY_TZ: 'Invalid/Zone' }), 'Asia/Kolkata');
  assert.equal(isValidTimeZone('Asia/Kolkata'), true);
  assert.equal(isValidTimeZone('Not/A_Zone'), false);

  assert.equal(formatDateTimeInTz('2026-12-21T06:22:00.000Z', 'Asia/Kolkata'), 'Dec 21, 2026, 11:52 AM IST');
  assert.equal(formatDateTimeInTz('2026-12-21T06:22:00.000Z', 'America/Phoenix'), 'Dec 20, 2026, 11:22 PM MST');
  assert.equal(formatDualTimeHeader('Asia/Kolkata', 'America/Phoenix'), 'IST / MST');
  assert.equal(formatDualTimeHeader('America/Phoenix', 'America/Phoenix'), 'MST');
  assert.ok(isValidTimeZone(ADMIN_DISPLAY_TZ));
});

test('3. Midnight timezone boundaries resolve exact half-open UTC intervals', () => {
  // Dec 21, 2026 00:00 IST == Dec 20, 2026 18:30:00.000Z
  // Dec 22, 2026 00:00 IST == Dec 21, 2026 18:30:00.000Z
  const istDay = tzDayBoundsToUtc('2026-12-21', 'Asia/Kolkata');
  assert.equal(istDay.startIso, '2026-12-20T18:30:00.000Z');
  assert.equal(istDay.endIso, '2026-12-21T18:30:00.000Z');

  // Dec 21, 2026 00:00 MST == Dec 21, 2026 07:00:00.000Z
  const phxDay = tzDayBoundsToUtc('2026-12-21', 'America/Phoenix');
  assert.equal(phxDay.startIso, '2026-12-21T07:00:00.000Z');
  assert.equal(phxDay.endIso, '2026-12-22T07:00:00.000Z');

  // 1 ms before IST midnight belongs to Dec 20 in IST, not Dec 21
  assert.equal(getDateKeyInTz('2026-12-20T18:29:59.999Z', 'Asia/Kolkata'), '2026-12-20');
  assert.equal(getDateKeyInTz('2026-12-20T18:30:00.000Z', 'Asia/Kolkata'), '2026-12-21');

  // 2026-12-21 06:22 UTC is Dec 21 in IST and Dec 20 in Phoenix
  assert.equal(getDateKeyInTz('2026-12-21T06:22:00.000Z', 'Asia/Kolkata'), '2026-12-21');
  assert.equal(getDateKeyInTz('2026-12-21T06:22:00.000Z', 'America/Phoenix'), '2026-12-20');

  const rIst = resolveDateRange({ from: '2026-12-21', to: '2026-12-21', timeZone: 'Asia/Kolkata' });
  assert.equal(rIst.fromIso, '2026-12-20T18:30:00.000Z');
  assert.equal(rIst.toIso, '2026-12-21T18:30:00.000Z');
  assert.match(rIst.label, /IST/);
});

test('4. Daylight-saving transitions use IANA rules without manual offset drift', () => {
  // America/New_York: 2026 DST starts Sun Mar 8 (EST UTC-5 -> EDT UTC-4), ends Sun Nov 1 (EDT -> EST)
  assert.equal(zonedLocalToUtcIso('2026-03-08T01:30', 'America/New_York'), '2026-03-08T06:30:00.000Z');
  assert.equal(zonedLocalToUtcIso('2026-03-08T03:30', 'America/New_York'), '2026-03-08T07:30:00.000Z');
  assert.equal(getTimeZoneAbbr('2026-01-15T12:00:00.000Z', 'America/New_York'), 'EST');
  assert.equal(getTimeZoneAbbr('2026-07-15T12:00:00.000Z', 'America/New_York'), 'EDT');
  assert.equal(formatDateTimeInTz('2026-07-15T16:30:00.000Z', 'America/New_York'), 'Jul 15, 2026, 12:30 PM EDT');
  assert.equal(formatDateTimeInTz('2026-12-21T06:22:00.000Z', 'America/New_York'), 'Dec 21, 2026, 1:22 AM EST');

  // America/Phoenix NEVER observes DST
  assert.equal(zonedLocalToUtcIso('2026-01-15T09:30', 'America/Phoenix'), '2026-01-15T16:30:00.000Z');
  assert.equal(zonedLocalToUtcIso('2026-07-15T09:30', 'America/Phoenix'), '2026-07-15T16:30:00.000Z');
  assert.equal(utcIsoToPhoenixInput('2026-07-15T16:30:00.000Z'), '2026-07-15T09:30');
});

test('5. Missing or invalid timestamps fail safely without throwing', () => {
  for (const bad of [null, undefined, '', '   ', 'not-a-date', '2026-99-99T00:00:00Z']) {
    assert.equal(parseUtcDate(bad), null, `parseUtcDate(${String(bad)})`);
    assert.equal(normalizeUtcIso(bad), null, `normalizeUtcIso(${String(bad)})`);
    assert.equal(formatDateTimeInTz(bad, 'Asia/Kolkata'), '—');
    const dual = formatDualDateTime(bad);
    assert.equal(dual.empty, true);
    assert.equal(dual.primary, '—');
    assert.equal(dual.secondary, '');
    assert.equal(dual.utcIso, '');
  }
  // Invalid calendar date rollover rejected
  assert.equal(zonedLocalToUtcIso('2026-02-30T10:00', 'Asia/Kolkata'), null);
});

test('6. SQLite and PostgreSQL timestamp representations normalize consistently to UTC', () => {
  // All four formats represent the exact same UTC instant: 2026-12-21T06:22:00.000Z
  const formats = [
    '2026-12-21T06:22:00.000Z',
    '2026-12-21T06:22:00Z',
    '2026-12-21T11:52:00+05:30',
    '2026-12-20T23:22:00-07:00',
    '2026-12-21 06:22:00', // bare SQL UTC timestamp without Z
  ];
  for (const f of formats) {
    assert.equal(normalizeUtcIso(f), '2026-12-21T06:22:00.000Z', `format: ${f}`);
    const dual = formatDualDateTime(f, { primaryTz: 'Asia/Kolkata', secondaryTz: 'America/Phoenix' });
    assert.equal(dual.primary, 'Dec 21, 2026, 11:52 AM IST');
    assert.equal(dual.secondary, 'Dec 20, 2026, 11:22 PM MST');
  }
});

test('7. End-to-end CRM Leads table, detail view, timeline, date filters, CSV export & historical records', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-tz-'));
  const { server, db } = await createAppServer({
    dbPath: path.join(tmpDir, 'tz.db'),
    storageRoot: path.join(tmpDir, 'storage'),
    startWorker: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const adminPass = 'TzTestPass-2026!';
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, active, created_at, updated_at)
         VALUES ('tz-admin', 'tz-admin@smiaz.test', 'TZ Admin', ?, 'Platform Administrator', '[]', '', 0, 1, ?, ?)`
      )
      .run(hashPassword(adminPass), nowIso, nowIso);

    // Seed two historical leads across midnight IST / Phoenix boundary
    const dec21IstIso = '2026-12-21T06:22:00.000Z'; // Dec 21 11:52 AM IST / Dec 20 11:22 PM MST
    const dec20IstIso = '2026-12-20T18:29:00.000Z'; // Dec 20 11:59 PM IST / Dec 20 11:29 AM MST
    for (const [id, co, iso] of [
      ['11111111-1111-4111-8111-111111111111', 'Desert IST Boundary Corp', dec21IstIso],
      ['22222222-2222-4222-8222-222222222222', 'Previous IST Day LLC', dec20IstIso],
    ]) {
      const accId = `acc-${id.slice(0, 8)}`;
      const conId = `con-${id.slice(0, 8)}`;
      const propId = `prop-${id.slice(0, 8)}`;
      await db.prepare(`INSERT INTO accounts (account_id, organization_name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(accId, co, iso, iso);
      await db.prepare(`INSERT INTO contacts (contact_id, account_id, name, email, preferred_method, consent_marketing, created_at) VALUES (?, ?, 'Jane Doe', 'jane@example.com', 'email', 0, ?)`).run(conId, accId, iso);
      await db.prepare(`INSERT INTO properties (property_id, account_id, site_label, city_or_zip, property_type, created_at) VALUES (?, ?, 'Main Site', 'Phoenix, AZ', 'commercial', ?)`).run(propId, accId, iso);
      await db
        .prepare(
          `INSERT INTO inquiries (inquiry_id, idempotency_key, payload_hash, inquiry_kind, classification, account_id, contact_id, property_id, service_family, routing_queue, assigned_owner, status, payload_json, attribution_json, sla_target_at, received_at, updated_at, source, priority)
           VALUES (?, ?, ?, 'new_business', 'valid', ?, ?, ?, 'hvac-mechanical', 'sales', 'Sales Queue', 'received', '{}', '{}', ?, ?, ?, 'website_quote_form', 'normal')`
        )
        .run(id, `idem-${id}`, `hash-${id}`, accId, conId, propId, '2026-12-22T06:22:00.000Z', iso, iso);
    }

    // Verify historical DB timestamps stayed exact UTC ISO
    const stored = await db.prepare(`SELECT received_at FROM inquiries WHERE inquiry_id = ?`).get('11111111-1111-4111-8111-111111111111');
    assert.equal(stored.received_at, dec21IstIso);

    // Date filter in IST: only Dec 21 IST lead matches
    const istFiltered = await listLeads(db, { from: '2026-12-21', to: '2026-12-21', tz: 'Asia/Kolkata' });
    assert.equal(istFiltered.total, 1);
    assert.equal(istFiltered.items[0].inquiry_id, '11111111-1111-4111-8111-111111111111');

    // Date filter in Phoenix: BOTH leads are on Dec 20 in MST!
    const phxFiltered = await listLeads(db, { from: '2026-12-20', to: '2026-12-20', tz: 'America/Phoenix' });
    assert.equal(phxFiltered.total, 2);

    // CSV export includes IST, MST, and UTC ISO 8601 columns and exact values
    const exp = await buildExport(db, 'leads', {
      range: resolveDateRange({ from: '2026-12-21', to: '2026-12-21', timeZone: 'Asia/Kolkata' }),
      displayTz: 'Asia/Kolkata',
    });
    assert.equal(exp.headers[1], 'Received (IST - Asia/Kolkata)');
    assert.equal(exp.headers[2], 'Received (MST - America/Phoenix)');
    assert.equal(exp.headers[3], 'Received (UTC ISO 8601)');
    assert.equal(exp.rows.length, 1);
    assert.equal(exp.rows[0][1], 'Dec 21, 2026, 11:52 AM IST');
    assert.equal(exp.rows[0][2], 'Dec 20, 2026, 11:22 PM MST');
    assert.equal(exp.rows[0][3], '2026-12-21T06:22:00.000Z');

    // Sign in and inspect live rendered HTML views
    const loginRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'tz-admin@smiaz.test', password: adminPass }).toString(),
      redirect: 'manual',
    });
    assert.equal(loginRes.status, 302);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const leadsHtml = await (await fetch(`${base}/admin/crm/leads`, { headers: { Cookie: cookie } })).text();
    assert.ok(leadsHtml.includes('Received (IST / MST) &amp; source'));
    assert.ok(leadsHtml.includes('Dec 21, 2026, 11:52 AM IST'));
    assert.ok(leadsHtml.includes('Dec 20, 2026, 11:22 PM MST'));
    assert.ok(leadsHtml.includes('UTC: 2026-12-21T06:22:00.000Z'));
    assert.ok(leadsHtml.includes('Received from (IST)'));

    const detailHtml = await (
      await fetch(`${base}/admin/crm/leads/11111111-1111-4111-8111-111111111111`, { headers: { Cookie: cookie } })
    ).text();
    assert.ok(detailHtml.includes('Dec 21, 2026, 11:52 AM IST'));
    assert.ok(detailHtml.includes('Dec 20, 2026, 11:22 PM MST'));
    assert.ok(detailHtml.includes('UTC: 2026-12-21T06:22:00.000Z'));

    const reviewsHtml = await (await fetch(`${base}/admin/reviews`, { headers: { Cookie: cookie } })).text();
    assert.ok(reviewsHtml.includes('Time (IST / MST)'));
  } finally {
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
