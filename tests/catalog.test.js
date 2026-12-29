// Master Service Catalog: draft-first rollout, launch gating, backward compatibility, HOA,
// catalog-driven admin pickers, Freshsales payload compatibility and demo-account safety.
// Runs on its own isolated temporary database and server (never a shared/production database).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEMO_USERS, applyServiceCatalogMigration, seedDatabase } from '../src/db/seed.js';
import { createAppServer } from '../src/server.js';
import { setCrmFetch } from '../src/services/crm-adapter.js';
import { processDeliveryQueues, waitForBackgroundWork } from '../src/services/delivery-worker.js';
import { rollUpLeadsByCatalogCategory } from '../src/services/analytics.js';
import { sanitizeServiceIdList, sanitizeServicePageSlugList } from '../src/routes/api-admin.js';
import {
  CATALOG_PAGE_IDS,
  PROPERTIES_SERVED,
  PROPERTY_TYPE_OPTIONS,
  SERVICE_CATEGORIES,
  equivalentServiceSlugs,
  resolveServiceId,
  serviceIdsMatch,
} from '../src/content/service-catalog.js';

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
  const csrfMatch = html.match(/data-csrf="([^"]+)"/);
  return { cookie, csrf: csrfMatch ? csrfMatch[1] : '' };
}

const postJson = (baseUrl, route, auth, body = {}) =>
  fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { Cookie: auth.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
    body: JSON.stringify({ csrf_token: auth.csrf, ...body }),
  });

test('catalog helpers: legacy mapping, equivalence, roll-up and admin sanitizers', () => {
  assert.equal(SERVICE_CATEGORIES.length, 15);
  assert.equal(new Set(SERVICE_CATEGORIES.map((c) => c.slug)).size, 15);
  assert.equal(resolveServiceId('day-porter'), 'cleaning-day-porter');
  assert.equal(resolveServiceId('electrical-lighting'), 'electrical-lighting');
  assert.ok(serviceIdsMatch('warehouse-repairs', 'property-maintenance-engineering'));
  assert.equal(serviceIdsMatch('day-porter', 'hvac-mechanical'), false);
  assert.ok(equivalentServiceSlugs('/services/day-porter-janitorial-cleaning/').includes('/services/day-porter/'));
  assert.ok(equivalentServiceSlugs('/services/exterior-site-maintenance/').includes('/services/pressure-washing-exterior-cleaning/'));

  const rolled = rollUpLeadsByCatalogCategory([
    { service_family: 'day-porter', total_inquiries: '2', closed_won: 1 },
    { service_family: 'cleaning-day-porter', total_inquiries: 3, closed_won: '0' },
    { service_family: 'not-sure', total_inquiries: 1 },
  ]);
  const cleaning = rolled.find((r) => r.category_id === 'cleaning-day-porter');
  assert.equal(cleaning.total_inquiries, 5);
  assert.equal(cleaning.closed_won, 1);
  assert.deepEqual(cleaning.source_service_families.sort(), ['cleaning-day-porter', 'day-porter']);

  assert.deepEqual(sanitizeServiceIdList(['hvac-mechanical', 'bogus', 'day-porter']), ['hvac-mechanical', 'day-porter']);
  assert.deepEqual(sanitizeServiceIdList('hvac-mechanical, legacy-custom', ['legacy-custom']), ['hvac-mechanical', 'legacy-custom']);
  assert.deepEqual(sanitizeServicePageSlugList(['/services/hvac-mechanical/', '/evil/']), ['/services/hvac-mechanical/']);
});

test('Master Service Catalog rollout (isolated database)', async (t) => {
  const prevDisableS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-catalog-'));
  const { server, db } = await createAppServer({
    // TEST_USE_PG=1 runs against the (non-production, freshly created) DATABASE_URL instead of SQLite.
    dbPath: process.env.TEST_USE_PG === '1' ? null : path.join(tmpDir, 'test.db'),
    storageRoot: path.join(tmpDir, 'storage'),
    startWorker: false,
  });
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
  const get = (route) => fetch(`${baseUrl}${route}`, { redirect: 'manual' });
  const text = async (route) => (await get(route)).text();

  await t.test('SECURITY: re-seeding never resurrects deleted demo accounts; catalog migration is idempotent', async () => {
    const victim = DEMO_USERS.find((u) => u.email === 'analyst@smiaz.local');
    await db.prepare('DELETE FROM users WHERE user_id = ?').run(victim.user_id);
    await seedDatabase(db);
    await applyServiceCatalogMigration(db);
    await applyServiceCatalogMigration(db);
    assert.equal(await db.prepare('SELECT user_id FROM users WHERE user_id = ?').get(victim.user_id), undefined);
    const placeholders = CATALOG_PAGE_IDS.map(() => '?').join(',');
    const catalogPages = await db.prepare(`SELECT * FROM pages WHERE page_id IN (${placeholders})`).all(...CATALOG_PAGE_IDS);
    assert.equal(catalogPages.length, 15);
    for (const pg of catalogPages) {
      assert.equal(pg.editorial_state, 'Draft');
      assert.equal(pg.activation_state, 'Unpublished');
      assert.equal(pg.published_revision, null);
    }
  });

  await t.test('PRE-LAUNCH: existing public site unchanged; catalog drafts not public', async () => {
    const home = await text('/');
    assert.ok(home.includes('Three core pillars'));
    // Pre-launch home keeps the approved pre-catalog closing banner (catalog text hidden until launch)
    assert.equal(home.includes('One Company. Comprehensive Property Solutions.'), false);
    assert.equal(home.includes('submenu-services'), false);
    assert.equal(home.includes('/services/electrical-lighting/'), false);

    assert.equal((await get('/services/electrical-lighting/')).status, 404);
    assert.equal((await get('/services/day-porter/')).status, 200);
    assert.equal((await get('/services/building-engineer/')).status, 404); // still conditional, as before

    const overview = await text('/services/');
    assert.ok(overview.includes('Pillar 01'));
    assert.equal(overview.includes('recurring-programs'), false);

    const sitemap = await text('/sitemap.xml');
    assert.ok(sitemap.includes('/services/day-porter/'));
    assert.equal(sitemap.includes('/services/hvac-mechanical/'), false);

    const form = await text('/request-proposal/?service=warehouse-repairs');
    assert.ok(form.includes('<option value="warehouse-repairs" selected'));
    assert.equal(form.includes('value="hvac-mechanical"'), false);
    assert.ok(form.includes('<option value="hoa">'));

    // Request a Quote on every (current) service page
    for (const slug of ['/services/day-porter/', '/services/tenant-improvements/', '/services/warehouse-repairs/']) {
      assert.ok((await text(slug)).includes('Request a Quote'), `Request a Quote missing on ${slug}`);
    }

    // HOA in the Properties We Serve section
    const props = await text('/properties/');
    assert.ok(props.includes('Homeowners associations (HOAs)'));
    // Five separate property-type cards, each with the document's exact coverage line and a CTA
    const grid = props.slice(props.indexOf('properties-grid--five'), props.indexOf('<!-- Property Management Portfolios'));
    assert.equal((grid.match(/<article class="prop-card-pro"/g) || []).length, 5);
    assert.ok(!grid.includes('role="listitem"'), 'property cards keep their native article role');
    for (const t of ['Retail Properties &amp; Shopping Centers', 'Commercial Offices &amp; Business Parks', 'Warehouses &amp; Distribution Centers', 'Industrial &amp; Manufacturing Facilities', 'HOAs &amp; Housing Community Common Areas']) {
      assert.ok(grid.includes(t), `missing card ${t}`);
    }
    for (const line of PROPERTIES_SERVED) assert.ok(grid.includes(line.replace(/&/g, '&amp;')), `missing coverage ${line}`);
    for (const href of ['/properties/retail-centers/', '/properties/commercial-offices/', '/properties/industrial-warehouses/', '/request-proposal/']) {
      assert.ok(grid.includes(`href="${href}"`), `missing CTA ${href}`);
    }
    // Portfolio offering kept, but as its own section (not one of the five cards)
    assert.equal(grid.includes('Property Management Portfolios'), false);
    assert.ok(props.includes('href="/property-managers/"') && props.includes('href="/request-proposal/?multiple=true"'));
    const portfolioSection = props.slice(props.indexOf('class="prop-portfolio"'), props.indexOf('prop-ops-section'));
    assert.equal(/landscap|irrigation/i.test(grid + portfolioSection), false);

    const pdf = await get('/credentials/capabilities.pdf');
    assert.equal(pdf.status, 200);
    assert.ok(Buffer.from(await pdf.arrayBuffer()).toString('latin1').includes('Three Core Service Pillars'));
  });

  await t.test('FORMS + CRM: HOA property type and catalog/legacy ids stored as submitted; Freshsales payload shape', async () => {
    const saved = { d: process.env.FRESHSALES_DOMAIN, k: process.env.FRESHSALES_API_KEY, p: process.env.CRM_PROVIDER };
    process.env.CRM_PROVIDER = 'freshsales'; // optional external adapter path (internal CRM is the default)
    process.env.FRESHSALES_DOMAIN = 'catalog-test.myfreshworks.com';
    process.env.FRESHSALES_API_KEY = 'fs-catalog-key';
    const calls = [];
    setCrmFetch(async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, body });
      if (url.endsWith('/sales_accounts/upsert')) return new Response(JSON.stringify({ sales_account: { id: 1 } }), { status: 200 });
      if (url.includes('/contacts')) return new Response(JSON.stringify({ contact: { id: 2 } }), { status: 200 });
      if (url.endsWith('/notes')) return new Response(JSON.stringify({ note: { id: 3 } }), { status: 201 });
      return new Response(JSON.stringify({ deal: { id: 4 } }), { status: 201 });
    });
    try {
      const submit = (key, service, propertyType) =>
        fetch(`${baseUrl}/api/inquiries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idempotency_key: key,
            name: 'Dana Ortiz',
            company: 'Saguaro Ridge HOA',
            preferred_contact_method: 'email',
            email: `${key}@example.com`,
            property_city_or_zip: 'Mesa 85201',
            property_type: propertyType,
            service_needed: service,
            description: 'Common area lighting and pressure washing.',
          }),
        });

      const catalogRes = await submit('cat-hoa-001', 'electrical-lighting', 'hoa');
      assert.equal(catalogRes.status, 201);
      const { inquiry_id: catalogInquiry } = await catalogRes.json();
      const legacyRes = await submit('cat-legacy-001', 'warehouse-repairs', 'warehouse-industrial');
      assert.equal(legacyRes.status, 201); // retired combined value still accepted (existing data / open forms)
      const { inquiry_id: legacyInquiry } = await legacyRes.json();
      // Split warehouse / industrial values are accepted and stored as submitted
      for (const [key, pt] of [['cat-wh-001', 'warehouse-distribution'], ['cat-ind-001', 'industrial-manufacturing']]) {
        const r = await submit(key, 'electrical-lighting', pt);
        assert.equal(r.status, 201, `property type ${pt} rejected`);
        const stored = await db.prepare(
          `SELECT p.property_type FROM inquiries i JOIN properties p ON p.property_id = i.property_id WHERE i.inquiry_id = ?`
        ).get((await r.json()).inquiry_id);
        assert.equal(stored?.property_type, pt);
      }
      const keptLegacy = await db.prepare(
        `SELECT p.property_type FROM inquiries i JOIN properties p ON p.property_id = i.property_id WHERE i.inquiry_id = ?`
      ).get(legacyInquiry);
      assert.equal(keptLegacy?.property_type, 'warehouse-industrial');
      assert.equal((await submit('cat-bad-001', 'landscaping', 'hoa')).status, 422);
      assert.equal((await submit('cat-bad-002', 'electrical-lighting', 'castle')).status, 422);

      const catRow = await db.prepare('SELECT service_family, routing_queue FROM inquiries WHERE inquiry_id = ?').get(catalogInquiry);
      assert.equal(catRow.service_family, 'electrical-lighting');
      assert.equal(catRow.routing_queue, 'sales_estimating');
      const legRow = await db.prepare('SELECT service_family FROM inquiries WHERE inquiry_id = ?').get(legacyInquiry);
      assert.equal(legRow.service_family, 'warehouse-repairs'); // stored exactly as submitted

      await db.prepare(`UPDATE notification_queue SET status = 'sent' WHERE reference_id IN (?, ?)`).run(catalogInquiry, legacyInquiry);
      await waitForBackgroundWork();
      await processDeliveryQueues(db, new Date(Date.now() + 60_000));
      await waitForBackgroundWork();
      const contactBodies = calls.filter((c) => c.url.includes('/contacts')).map((c) => c.body.contact.custom_field);
      const families = contactBodies.map((cf) => cf.cf_sm_service_family);
      assert.ok(families.includes('electrical-lighting'));
      assert.ok(families.includes('warehouse-repairs'));
      for (const value of families) {
        assert.equal(typeof value, 'string');
        assert.ok(value.length <= 32, `cf_sm_service_family value too long: ${value}`);
      }
      const notes = calls.filter((c) => c.url.endsWith('/notes')).map((c) => c.body.note.description).join('\n');
      assert.ok(notes.includes('(hoa)') || notes.includes('Property Type: hoa'));
    } finally {
      setCrmFetch(null);
      if (saved.d === undefined) delete process.env.FRESHSALES_DOMAIN; else process.env.FRESHSALES_DOMAIN = saved.d;
      if (saved.k === undefined) delete process.env.FRESHSALES_API_KEY; else process.env.FRESHSALES_API_KEY = saved.k;
      if (saved.p === undefined) delete process.env.CRM_PROVIDER; else process.env.CRM_PROVIDER = saved.p;
    }
  });

  await t.test('ADMIN: catalog pickers, validation, previews and role boundaries', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');

    const projEdit = await (await fetch(`${baseUrl}/admin/projects?view=edit&id=proj-private-test-01`, { headers: { Cookie: editor.cookie } })).text();
    assert.ok(projEdit.includes('class="service-picker"'));
    assert.ok(projEdit.includes('value="electrical-lighting"'));
    assert.equal(projEdit.includes('placeholder="warehouse-repairs, day-porter"'), false);

    // Unknown service ids are dropped; values already stored on the record are kept
    const upd = await postJson(baseUrl, '/admin/api/projects/proj-private-test-01', editor, {
      related_services: ['hvac-mechanical', 'warehouse-repairs', 'not-a-service'],
    });
    assert.equal(upd.status, 200);
    const stored = JSON.parse((await db.prepare('SELECT related_services_json FROM projects WHERE project_id = ?').get('proj-private-test-01')).related_services_json);
    assert.deepEqual(stored, ['hvac-mechanical', 'warehouse-repairs']);

    // Content Editor cannot publish catalog pages (7-role permissions preserved)
    const denied = await postJson(baseUrl, `/admin/api/pages/${CATALOG_PAGE_IDS[0]}/publish`, editor);
    assert.equal(denied.status, 403);

    // Draft catalog page previews in its post-launch form; ?catalog=launched previews the home page
    const pv = await (await fetch(`${baseUrl}/admin/preview?path=${encodeURIComponent('/services/electrical-lighting/')}`, { headers: { Cookie: publisher.cookie } })).text();
    assert.ok(pv.includes('EV charging station installation; emergency electrical repairs'));
    const homePv = await (await fetch(`${baseUrl}/admin/preview?path=/&catalog=launched`, { headers: { Cookie: publisher.cookie } })).text();
    assert.ok(homePv.includes('recurring-programs'));
    assert.ok(homePv.includes('submenu-services'));
  });

  await t.test('PARTIAL PUBLISH: individually published catalog pages are reachable but the site stays pre-catalog', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
    // Strict workflow: unapproved Draft cannot be published directly (409)
    assert.equal((await postJson(baseUrl, `/admin/api/pages/${CATALOG_PAGE_IDS[5]}/publish`, publisher)).status, 409);
    assert.equal((await postJson(baseUrl, `/admin/api/pages/${CATALOG_PAGE_IDS[5]}/submit-review`, editor)).status, 200);
    assert.equal((await postJson(baseUrl, `/admin/api/pages/${CATALOG_PAGE_IDS[5]}/approve`, publisher)).status, 200);
    assert.equal((await postJson(baseUrl, `/admin/api/pages/${CATALOG_PAGE_IDS[5]}/publish`, publisher)).status, 200);
    assert.equal((await get('/services/electrical-lighting/')).status, 200);
    const home = await text('/');
    assert.ok(home.includes('Three core pillars'));
    assert.equal((await get('/services/day-porter/')).status, 200);
  });

  await t.test('LAUNCH: all 15 published -> catalog navigation, redirects, sitemap, associations', async () => {
    const editor = await loginAs(baseUrl, 'editor@smiaz.local');
    const publisher = await loginAs(baseUrl, 'publisher@smiaz.local');
    for (const pageId of CATALOG_PAGE_IDS) {
      const row = await db.prepare('SELECT editorial_state, activation_state FROM pages WHERE page_id = ?').get(pageId);
      if (row.activation_state === 'Live' && row.editorial_state === 'Approved') continue;
      if (row.editorial_state === 'Draft') {
        assert.equal((await postJson(baseUrl, `/admin/api/pages/${pageId}/submit-review`, editor)).status, 200);
      }
      if (row.editorial_state !== 'Approved') {
        assert.equal((await postJson(baseUrl, `/admin/api/pages/${pageId}/approve`, publisher)).status, 200);
      }
      assert.equal((await postJson(baseUrl, `/admin/api/pages/${pageId}/publish`, publisher)).status, 200);
    }

    // Approved project tagged with a pre-catalog id shows on its catalog page
    await db.prepare(
      `UPDATE projects SET editorial_state = 'Approved', activation_state = 'Live', is_private_test = 0,
       related_services_json = '["warehouse-repairs"]' WHERE project_id = 'proj-private-test-01'`
    ).run();

    const home = await text('/');
    // PRD v1.0 home page: Smart Search hero, concise About Us, featured services (recurring programs live on /services/)
    assert.ok(home.includes('data-smart-search'), 'smart search on home');
    assert.ok(home.includes('What can we help you with?'));
    assert.ok(home.includes('href="/services/" class="btn btn--secondary">View All Services'));
    assert.equal(/>\s*\d{2}\s+(Day Porter|HVAC)/.test(home), false, 'no numbered service listings on home');
    assert.ok(home.includes('submenu-services'));
    assert.ok(home.includes('nav-sub-toggle'));
    assert.equal(home.includes('Three core pillars'), false);
    assert.equal(/landscaping|irrigation/i.test(home), false);
    // Client catalog: closing statement and the five confirmed property types appear on the home page
    assert.ok(home.includes('One Company. Comprehensive Property Solutions.'), 'closing statement missing on home');
    for (const t of PROPERTIES_SERVED) assert.ok(home.includes(t.replace(/&/g, '&amp;')), `home missing property type: ${t}`);
    const quoteForm = await text('/request-proposal/');
    for (const o of PROPERTY_TYPE_OPTIONS) assert.ok(quoteForm.includes(`value="${o.value}"`), `quote form missing property type ${o.value}`);
    assert.ok(quoteForm.includes('Homeowners association (HOA) or community common area'));
    // Warehouses and industrial properties are separate choices; the retired combined option is not offered
    assert.ok(quoteForm.includes('>Warehouse or distribution center<'));
    assert.ok(quoteForm.includes('>Industrial property, manufacturing facility or industrial flex space<'));
    assert.equal(quoteForm.includes('value="warehouse-industrial"'), false);

    const overview = await text('/services/');
    assert.ok(overview.includes('One Company. Comprehensive Property Solutions.'));
    for (const c of SERVICE_CATEGORIES) assert.ok(overview.includes(c.slug), `overview missing ${c.slug}`);

    for (const c of SERVICE_CATEGORIES) {
      const res = await get(c.slug);
      assert.equal(res.status, 200, c.slug);
      const html = await res.text();
      assert.ok(html.includes(`/request-proposal/?service=${c.id}`), `quote link missing on ${c.slug}`);
      assert.ok(html.includes(c.sections[0].items[0]), `first service item missing on ${c.slug}`);
      assert.equal(/landscaping|irrigation/i.test(html), false, `landscaping text on ${c.slug}`);
    }

    const engineering = await text('/services/property-maintenance-building-engineer/');
    assert.ok(engineering.includes('Industrial Bay Scrim'));

    for (const [oldPath, dest] of [
      ['/services/day-porter/', '/services/day-porter-janitorial-cleaning/'],
      ['/services/recurring-property-care/', '/services/#recurring-programs'],
      ['/services/building-engineer/', '/services/property-maintenance-building-engineer/'],
      ['/services/tenant-move-outs/', '/services/construction-tenant-improvements/'],
      ['/day-porter-services', '/services/day-porter-janitorial-cleaning/'], // stored redirect, no chain
      ['/tenant-improvements-1', '/services/construction-tenant-improvements/'],
    ]) {
      const r = await get(oldPath);
      assert.equal(r.status, 301, oldPath);
      assert.equal(r.headers.get('location'), dest, oldPath);
    }

    const sitemap = await text('/sitemap.xml');
    assert.ok(sitemap.includes('/services/hvac-mechanical/'));
    assert.equal(sitemap.includes('/services/day-porter/'), false);

    const form = await text('/request-proposal/?service=warehouse-repairs');
    assert.ok(form.includes('<option value="property-maintenance-engineering" selected'));

    const projects = await text('/projects/');
    assert.ok(projects.includes('>General Property Maintenance &amp; Building Engineer Services<'));
    assert.equal(projects.includes('04 General Property Maintenance'), false, 'no numbered labels in public project filter');

    const pdf = Buffer.from(await (await get('/credentials/capabilities.pdf')).arrayBuffer()).toString('latin1');
    assert.ok(pdf.includes('2. Service Categories'));

    // Legacy CMS records are retained, only no longer served
    const legacy = await db.prepare(`SELECT activation_state FROM pages WHERE page_id = 'pg-day-porter'`).get();
    assert.equal(legacy.activation_state, 'Live');
  });

  await t.test('ROLLBACK: unpublishing one catalog page restores the pre-catalog site', async () => {
    await db.prepare(`UPDATE pages SET activation_state = 'Unpublished' WHERE page_id = ?`).run(CATALOG_PAGE_IDS[0]);
    assert.ok((await text('/')).includes('Three core pillars'));
    assert.equal((await get('/services/day-porter/')).status, 200);
  });
});
