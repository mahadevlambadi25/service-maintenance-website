// PRD v1.0 §4.1–4.2: Smart Search (context-aware, catalog-only, conversion routing) and the
// home page / navigation changes that go with it. Isolated temp database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchServices, normalizeQuery, MAX_QUERY_LENGTH } from '../src/services/smart-search.js';
import { SERVICE_CATEGORIES, CATALOG_PAGE_IDS, publicServiceLabel } from '../src/content/service-catalog.js';

const ids = (r) => r.results.map((x) => x.id);

test('SMART SEARCH engine: PRD examples, broad vs specific, urgent, not offered', async (t) => {
  await t.test('broad query "cleaning" returns all cleaning-related services, day porter first', () => {
    for (const q of ['cleaning', 'Cleaning services']) {
      const r = searchServices(q);
      assert.equal(r.kind, 'match', q);
      assert.equal(r.results[0].id, 'cleaning-day-porter', q);
      assert.ok(ids(r).includes('roofing-waterproofing'), `${q}: roof cleaning included`);
      assert.ok(ids(r).includes('pressure-washing'), `${q}: pressure washing included`);
      assert.ok(r.results.length >= 4, `${q}: broad`);
    }
  });

  await t.test('specific queries narrow to the matching service only', () => {
    const cases = {
      'roof cleaning': 'roofing-waterproofing',
      carport: 'welding-fencing-structures',
      'carport repair': 'welding-fencing-structures',
      "my AC isn't working": 'hvac-mechanical',
      'AC not working': 'hvac-mechanical',
      'a/c broken': 'hvac-mechanical',
      'swamp cooler': 'hvac-mechanical',
      'toilet clogged': 'plumbing-sewer-drainage',
      'parking lot sweeping': 'parking-lot-garage',
      'pest control': 'fire-safety-pest-specialty',
      'window cleaning': 'cleaning-day-porter',
      pothole: 'asphalt-concrete-masonry',
      'ev charger': 'electrical-lighting',
      'tenant improvements': 'construction-tenant-improvements',
    };
    for (const [q, id] of Object.entries(cases)) {
      const r = searchServices(q);
      assert.equal(r.kind, 'match', q);
      assert.deepEqual(ids(r), [id], `${q} -> ${ids(r).join(',')}`);
      assert.ok(r.results[0].matchedItems.length > 0, `${q}: shows the matching catalog lines`);
    }
    assert.match(searchServices('roof cleaning').results[0].matchedItems[0], /roof cleaning/i);
    assert.match(searchServices('carport').results[0].matchedItems[0], /carport/i);
  });

  await t.test('urgent wording is detected (call, no form)', () => {
    for (const q of ["my AC isn't working", 'emergency roof leak', 'water leaking from ceiling', 'no power in suite 4', 'toilet overflowing']) {
      assert.equal(searchServices(q).urgent, true, q);
    }
    for (const q of ['roof cleaning', 'carport', 'cleaning services', 'pressure washing']) assert.equal(searchServices(q).urgent, false, q);
  });

  await t.test('"emergency" returns the Emergency Services category first (review item D2)', () => {
    const catalogIds = new Set(SERVICE_CATEGORIES.map((c) => c.id));
    for (const q of ['emergency', 'Emergency', 'EMERGENCY!', 'emergencies', 'emergency services', 'emergency repair', 'I need emergency help']) {
      const r = searchServices(q);
      assert.equal(r.kind, 'match', q);
      assert.equal(r.urgent, true, `${q}: still tells the visitor to call`);
      assert.equal(r.results[0].id, 'bulk-trash-restoration-emergency', `${q} -> ${ids(r).join(',')}`);
      assert.equal(r.results[0].label, 'emergency property repairs and response', q);
      assert.ok(r.results.length <= 8, q);
      for (const res of r.results) {
        assert.ok(catalogIds.has(res.id), `${q}: ${res.id} is a catalog category`);
        assert.equal(res.quoteUrl, `/request-proposal/?service=${res.id}`);
      }
      // every other result is there because its own catalog lines list emergency work
      for (const res of r.results.slice(1)) assert.ok(res.matchedItems.some((i) => /emergenc/i.test(i)), `${q}: ${res.id}`);
    }
    const all = ids(searchServices('emergency'));
    for (const id of ['hvac-mechanical', 'plumbing-sewer-drainage', 'electrical-lighting', 'roofing-waterproofing']) assert.ok(all.includes(id), `emergency includes ${id}`);
    assert.equal(all.includes('cleaning-day-porter'), false, 'no unrelated categories');
    // a specific emergency still narrows to its own service, exactly as before
    assert.deepEqual(ids(searchServices('emergency plumbing')), ['plumbing-sewer-drainage']);
    assert.deepEqual(ids(searchServices('emergency roof leak')), ['roofing-waterproofing']);
    assert.deepEqual(ids(searchServices('emergency AC repair')), ['hvac-mechanical']);
    assert.equal(searchServices('emergency xyzzy').kind, 'none', 'unknown words still give the honest no-match answer');
    // other urgent-only wording is unchanged
    assert.equal(searchServices('urgent').kind, 'none');
    assert.equal(searchServices('urgent').urgent, true);
  });

  await t.test('services that are not offered, or not services, are answered honestly', () => {
    const land = searchServices('landscaping');
    assert.equal(land.kind, 'not_offered');
    assert.match(land.notOffered.message, /not services we offer/);
    for (const q of ['dog grooming', 'jobs', 'careers', 'hiring', 'pizza delivery']) {
      assert.equal(searchServices(q).kind, 'none', q);
    }
    assert.equal(searchServices('').kind, 'empty');
    assert.equal(searchServices('   ').kind, 'empty');
  });

  await t.test('results come only from the company service catalog, each with a quote link', () => {
    const catalogIds = new Set(SERVICE_CATEGORIES.map((c) => c.id));
    for (const q of ['cleaning', 'repairs', 'graffiti', 'water damage', 'fence gate', 'lights out']) {
      for (const r of searchServices(q).results) {
        assert.ok(catalogIds.has(r.id), `${q}: ${r.id}`);
        assert.equal(r.quoteUrl, `/request-proposal/?service=${r.id}`);
      }
    }
  });

  await t.test('input is bounded and normalised', () => {
    assert.equal(normalizeQuery('x'.repeat(500)).length, MAX_QUERY_LENGTH);
    assert.equal(normalizeQuery("My A/C isn't WORKING!!"), 'my ac isnt working');
    assert.equal(publicServiceLabel('hvac-mechanical'), 'HVAC & Mechanical');
    assert.equal(publicServiceLabel('warehouse-repairs').startsWith('0'), false);
  });
});

test('SMART SEARCH routes, home page and navigation (PRD v1.0 §4.1–4.2)', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const { createAppServer } = await import('../src/server.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-search-'));
  const { server, db } = await createAppServer({ dbPath: path.join(tmp, 's.db'), storageRoot: path.join(tmp, 'storage'), startWorker: false });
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
  const text = async (p) => (await fetch(`${base}${p}`)).text();

  // Launch the catalog in this temp database (every catalog page Approved + Live with its latest revision).
  for (const id of CATALOG_PAGE_IDS) {
    const rev = await db.prepare('SELECT MAX(revision_number) AS n FROM page_revisions WHERE page_id = ?').get(id);
    await db.prepare(`UPDATE pages SET editorial_state = 'Approved', activation_state = 'Live', published_revision = ? WHERE page_id = ?`).run(rev?.n ?? 1, id);
  }

  await t.test('home: search hero, urgent call card, concise About Us, featured services; no clutter', async () => {
    const home = await text('/');
    assert.ok(home.includes('What can we help you with?'));
    assert.ok(home.includes('data-smart-search') && home.includes('action="/search/"') && home.includes('name="q"'));
    assert.ok(home.includes('Urgent property issue?') && /href="tel:[^"]+"[^>]*>Call /.test(home));
    assert.ok(home.includes('One Company. Comprehensive Property Solutions.'));
    for (const id of ['cleaning-day-porter', 'hvac-mechanical', 'plumbing-sewer-drainage', 'roofing-waterproofing', 'welding-fencing-structures']) {
      assert.ok(home.includes(`/request-proposal/?service=${id}`), `featured ${id}`);
    }
    for (const gone of ['A simple, transparent work process', 'Real work. Verified', 'Common questions', 'Verified, ready-to-use information', 'Scheduled care, customized to each property', 'Carefully managed']) {
      assert.equal(home.includes(gone), false, `home should not include: ${gone}`);
    }
    assert.equal(home.includes('1989'), false);
  });

  await t.test('navigation: View All Services, Completed Projects, no numbered service labels', async () => {
    const home = await text('/');
    const nav = home.slice(home.indexOf('id="primary-navigation"'), home.indexOf('</nav>', home.indexOf('id="primary-navigation"')));
    assert.ok(nav.includes('>View All Services<'));
    assert.ok(nav.includes('>Completed Projects<'));
    assert.ok(nav.includes('>HVAC &amp; Mechanical<'));
    assert.equal(/>\s*\d{2}\s+[A-Z]/.test(nav), false, 'no numbered menu items');
    const services = await text('/services/');
    assert.equal(/class="catalog-(card|link)__num"/.test(services), false);
    const css = await text('/css/main.css');
    assert.ok(/\.nav-dropdown-menu::before\s*\{[^}]*top:\s*-12px/.test(css), 'dropdown hover bridge present');
  });

  await t.test('/search/ works without JavaScript and is not indexed', async () => {
    const html = await text('/search/?q=roof%20cleaning');
    assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'));
    assert.ok(html.includes('Roofing, Waterproofing &amp; Caulking'));
    assert.ok(html.includes('/request-proposal/?service=roofing-waterproofing'));
    assert.ok(html.includes('value="roof cleaning"'));
    const urgent = await text('/search/?q=my%20AC%20isn%27t%20working');
    assert.ok(urgent.includes('This sounds urgent.') && urgent.includes('HVAC &amp; Mechanical'));
    const none = await text('/search/?q=dog%20grooming');
    assert.ok(none.includes('We could not find'));
    const emergency = await text('/search/?q=emergency');
    assert.ok(emergency.includes('This sounds urgent.'), 'emergency: call-now notice');
    assert.ok(emergency.includes('Yes, we offer emergency property repairs and response.'));
    assert.ok(emergency.includes('Bulk Trash, Restoration, Monsoon &amp; Emergency Services'));
    assert.equal(emergency.includes('We could not find'), false, 'emergency is no longer "not found"');
    const empty = await text('/search/');
    assert.ok(empty.includes('What can we help you with?') && !empty.includes('class="search-results"'));
  });

  await t.test('/api/search returns conversion-ready results and escapes input', async () => {
    const res = await fetch(`${base}/api/search?q=carport`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    assert.equal(data.kind, 'match');
    assert.deepEqual(data.results.map((r) => r.id), ['welding-fencing-structures']);
    assert.equal(data.results[0].url, '/services/welding-fencing-gates-structures/');
    assert.ok(data.html.includes('Yes, we offer carports and shade structures.'));
    assert.ok(data.html.includes('Request a Quote') && data.html.includes('href="tel:'));
    const evil = await (await fetch(`${base}/api/search?q=${encodeURIComponent('<script>alert(1)</script>')}`)).json();
    assert.equal(evil.html.includes('<script>'), false);
    assert.ok(evil.html.includes('&lt;script&gt;'));
    const page = await text(`/search/?q=${encodeURIComponent('"><img src=x onerror=alert(1)>')}`);
    assert.equal(page.includes('<img src=x'), false);
  });

  await t.test('UI: highlighted matches, no-match suggestions, related services, quote + call actions', async () => {
    const roof = await (await fetch(`${base}/api/search?q=roof%20cleaning`)).json();
    assert.match(roof.html, /<mark>cleaning<\/mark>/i, 'matching words are highlighted');
    assert.match(roof.html, /View Details/);
    const amp = await (await fetch(`${base}/api/search?q=amp`)).json();
    assert.equal(/&<mark>|<mark>amp;/.test(amp.html), false, 'highlighting never breaks HTML entities');
    const none = await (await fetch(`${base}/api/search?q=dog%20grooming`)).json();
    assert.ok(none.html.includes('data-search-suggestion="AC not working"'), 'no-match answer suggests searches');
    const hvac = await text('/services/hvac-mechanical/');
    assert.ok(hvac.includes('Often requested together') && hvac.includes('/services/electrical-lighting/'), 'related services');
    assert.ok(hvac.includes('service-aside__call') && hvac.includes('href="tel:'), 'service sidebar has a Call button');
    const home = await text('/');
    assert.ok(home.includes('quote-call-band') && home.includes('Request a Quote'), 'home closes with quote + call');
    const services = await text('/services/');
    assert.ok(services.includes('catalog-jump') && (services.match(/View Details/g) || []).length >= 15, 'catalog: jump bar + View Details');
  });
});
