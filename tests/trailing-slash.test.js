// Production review item D1: public page addresses typed without the final "/" redirect once to
// the slashed URL (query string kept) instead of returning 404. Isolated temp database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CATALOG_PAGE_IDS } from '../src/content/service-catalog.js';

test('TRAILING SLASH: missing final "/" redirects once; everything else unchanged', async (t) => {
  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const { createAppServer } = await import('../src/server.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-slash-'));
  const { server, db } = await createAppServer({ dbPath: path.join(tmp, 's.db'), storageRoot: path.join(tmp, 'storage'), startWorker: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    if (prevS3 === undefined) delete process.env.DISABLE_S3_STORAGE;
    else process.env.DISABLE_S3_STORAGE = prevS3;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // Same state as production: Master Service Catalog launched.
  for (const id of CATALOG_PAGE_IDS) {
    const rev = await db.prepare('SELECT MAX(revision_number) AS n FROM page_revisions WHERE page_id = ?').get(id);
    await db.prepare(`UPDATE pages SET editorial_state = 'Approved', activation_state = 'Live', published_revision = ? WHERE page_id = ?`).run(rev?.n ?? 1, id);
  }

  const raw = (p, method = 'GET') => fetch(`${base}${p}`, { method, redirect: 'manual' });
  // Exact request path, bypassing URL normalisation in fetch (for "//host" style paths).
  const rawPath = (p) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); });
    req.on('error', reject);
    req.end();
  });

  await t.test('public pages without the final slash 301 to the slashed page, which loads', async () => {
    const pages = ['/about', '/contact', '/projects', '/careers', '/credentials', '/properties', '/request-proposal', '/request-service', '/service-area', '/privacy', '/accessibility', '/search', '/services/hvac-mechanical', '/properties/retail-centers'];
    for (const p of pages) {
      const r = await raw(p);
      assert.equal(r.status, 301, `${p} -> ${r.status}`);
      assert.equal(r.headers.get('location'), `${p}/`, p);
      const target = await raw(`${p}/`);
      assert.equal(target.status, 200, `${p}/ loads (${target.status})`);
    }
  });

  await t.test('query parameters are kept', async () => {
    const r = await raw('/request-proposal?service=hvac-mechanical&utm_source=email');
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/request-proposal/?service=hvac-mechanical&utm_source=email');
    const s = await raw('/search?q=roof%20cleaning');
    assert.equal(s.headers.get('location'), '/search/?q=roof%20cleaning');
    const page = await (await fetch(`${base}/request-proposal?service=hvac-mechanical`)).text();
    assert.match(page, /<option value="hvac-mechanical"[^>]*selected/, 'followed redirect keeps the preselected service');
  });

  await t.test('no redirect loops: slashed URLs never redirect, one hop at most', async () => {
    for (const p of ['/', '/about/', '/contact/', '/services/', '/services/hvac-mechanical/', '/request-proposal/?service=hvac-mechanical']) {
      assert.equal((await raw(p)).status, 200, p);
    }
    const first = await raw('/no-such-page');
    assert.equal(first.status, 301);
    assert.equal(first.headers.get('location'), '/no-such-page/');
    const second = await raw('/no-such-page/');
    assert.equal(second.status, 404, 'unknown pages end in a single 404, not another redirect');
  });

  await t.test('existing redirects, files and technical routes are unchanged', async () => {
    const svc = await raw('/services');
    assert.equal(svc.status, 301);
    assert.equal(svc.headers.get('location'), '/services/');
    const legacy = await raw('/services/day-porter/');
    assert.equal(legacy.status, 301, 'retired service URL still goes to its catalog page');
    assert.equal(legacy.headers.get('location'), '/services/day-porter-janitorial-cleaning/');
    for (const p of ['/robots.txt', '/sitemap.xml', '/css/main.css', '/css/theme.css', '/js/app.js', '/favicon.ico', '/credentials/capabilities.pdf']) {
      const r = await raw(p);
      assert.equal(r.status, 200, `${p} -> ${r.status}`);
    }
    for (const p of ['/contact.php', '/assets/missing.png', '/about/team.html']) {
      assert.equal((await raw(p)).status, 404, `${p}: file-like paths are not redirected`);
    }
  });

  await t.test('admin, API and non-GET requests are not redirected by this rule', async () => {
    assert.notEqual((await raw('/admin')).headers.get('location'), '/admin/');
    assert.notEqual((await raw('/api/search')).status, 301);
    assert.notEqual((await raw('/api')).headers.get('location'), '/api/');
    const post = await raw('/contact', 'POST');
    assert.notEqual(post.status, 301, 'POST is never turned into a redirect');
    const head = await raw('/contact', 'HEAD');
    assert.equal(head.status, 301);
    assert.equal(head.headers.get('location'), '/contact/');
  });

  await t.test('no open redirects to other sites', async () => {
    for (const p of ['//evil.example.com', '//evil.example.com/path', '/\\evil.example.com', '/%2F%2Fevil.example.com', '/contact%0d%0aSet-Cookie:x=1']) {
      const r = await rawPath(p);
      // A redirect, if any, must stay on this site: a single leading "/" and no other host.
      if (r.location) {
        assert.ok(r.location.startsWith('/') && !r.location.startsWith('//') && !r.location.startsWith('/\\'), `${p}: ${r.location}`);
        assert.equal(r.location.includes('evil'), false, `${p}: ${r.location}`);
      }
    }
  });
});
