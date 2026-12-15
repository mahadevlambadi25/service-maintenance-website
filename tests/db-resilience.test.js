// PostgreSQL connection resilience: dropped idle / checked-out connections must be logged (without
// credentials) instead of crashing the process, and later queries must reconnect.
// Part 1 runs everywhere (simulated errors). Part 2 runs only with TEST_USE_PG=1 against a
// freshly created, NON-production database (DATABASE_URL should be the direct, unpooled URL).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import {
  attachPoolErrorHandler,
  guardCheckedOutClient,
  logDbEvent,
  redactDbErrorMessage,
} from '../src/db/database.js';

const SECRET_URL = 'postgresql://neondb_owner:npg_TopSecret123@ep-quiet-lake-a1b2c3d4-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

function captureConsole() {
  const lines = [];
  const orig = { warn: console.warn, error: console.error };
  console.warn = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  return { lines, restore: () => Object.assign(console, orig) };
}

test('redaction removes connection strings, passwords, credentials and Neon hosts', () => {
  const out = redactDbErrorMessage(`connect ${SECRET_URL} failed; password=hunter2; user:pw@db; getaddrinfo ENOTFOUND ep-quiet-lake-a1b2c3d4.c-5.ap-southeast-1.aws.neon.tech`);
  for (const leak of ['npg_TopSecret123', 'hunter2', 'neondb_owner:', 'ep-quiet-lake', 'postgresql://', 'user:pw@']) {
    assert.equal(out.includes(leak), false, `leaked ${leak}: ${out}`);
  }
  assert.equal(redactDbErrorMessage('read ECONNRESET'), 'read ECONNRESET');
});

test('an unhandled pool error would crash; with the handler it is logged as structured JSON', () => {
  const bare = new EventEmitter();
  assert.throws(() => bare.emit('error', new Error('read ECONNRESET')), /ECONNRESET/); // the original crash

  const pool = new EventEmitter();
  pool.totalCount = 3;
  pool.idleCount = 2;
  pool.waitingCount = 0;
  attachPoolErrorHandler(pool, 'runtime');
  attachPoolErrorHandler(pool, 'runtime'); // idempotent: one listener only
  assert.equal(pool.listenerCount('error'), 1);
  const cap = captureConsole();
  try {
    const err = Object.assign(new Error(`terminating connection due to administrator command (${SECRET_URL})`), { code: '57P01' });
    assert.doesNotThrow(() => pool.emit('error', err, {}));
  } finally {
    cap.restore();
  }
  assert.equal(cap.lines.length, 1);
  const entry = JSON.parse(cap.lines[0]);
  assert.equal(entry.component, 'db');
  assert.equal(entry.event, 'pg_idle_client_error');
  assert.equal(entry.code, '57P01');
  assert.equal(entry.pool, 'runtime');
  assert.equal(entry.idleCount, 2);
  assert.ok(entry.ts && entry.level === 'warn');
  assert.equal(cap.lines[0].includes('npg_TopSecret123'), false);
  assert.equal(cap.lines[0].includes('postgresql://'), false);
});

test('a checked-out client error is logged and the client is destroyed (not reused) on release', () => {
  const client = new EventEmitter();
  let releasedWith = 'not-called';
  client.release = (arg) => { releasedWith = arg; };
  const cap = captureConsole();
  let guard;
  try {
    guard = guardCheckedOutClient(client, 'runtime');
    assert.doesNotThrow(() => client.emit('error', Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' })));
  } finally {
    cap.restore();
  }
  assert.ok(guard.broken);
  guard.release();
  assert.ok(releasedWith instanceof Error, 'broken client must be released with an error so pg-pool destroys it');
  assert.equal(client.listenerCount('error'), 0, 'guard listener removed after release');
  assert.equal(JSON.parse(cap.lines[0]).event, 'pg_checked_out_client_error');

  const healthy = new EventEmitter();
  let healthyArg = 'not-called';
  healthy.release = (arg) => { healthyArg = arg; };
  guardCheckedOutClient(healthy, 'runtime').release();
  assert.equal(healthyArg, undefined, 'healthy client returns to the pool');
});

test('logDbEvent never includes credentials even for non-Error inputs', () => {
  const cap = captureConsole();
  try {
    logDbEvent('error', 'request_error', `failed ${SECRET_URL}`, { path: '/x' });
  } finally {
    cap.restore();
  }
  assert.equal(cap.lines[0].includes('npg_TopSecret123'), false);
  assert.equal(JSON.parse(cap.lines[0]).path, '/x');
});

const usePg = process.env.TEST_USE_PG === '1';

test('PostgreSQL: process survives server-side connection kills and reconnects', { skip: !usePg && 'set TEST_USE_PG=1 with a fresh non-production DATABASE_URL' }, async (t) => {
  const pg = createRequire(import.meta.url)('pg');
  const { getDb, closeDb } = await import('../src/db/database.js');
  const { createAppServer } = await import('../src/server.js');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const killer = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL });
  await killer.connect();
  const killOthers = async () =>
    (await killer.query(
      `SELECT COUNT(pg_terminate_backend(pid))::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND usename = current_user AND pid <> pg_backend_pid()`
    )).rows[0].n;

  const prevS3 = process.env.DISABLE_S3_STORAGE;
  process.env.DISABLE_S3_STORAGE = '1';
  const { server } = await createAppServer({ startWorker: false }); // seeds the fresh database
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const db = await getDb();
  const cap = captureConsole();
  t.after(async () => {
    cap.restore();
    if (prevS3 === undefined) delete process.env.DISABLE_S3_STORAGE; else process.env.DISABLE_S3_STORAGE = prevS3;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await closeDb();
    await killer.end();
  });

  await t.test('idle pooled connections killed -> logged, next query reconnects', async () => {
    await Promise.all(Array.from({ length: 4 }, () => db.prepare('SELECT pg_sleep(0.05)').get()));
    assert.ok(db.pool.idleCount >= 1, 'pool holds idle connections');
    const killed = await killOthers();
    assert.ok(killed >= 1, `terminated ${killed} backend(s)`);
    await sleep(1500);
    assert.ok(cap.lines.some((l) => l.includes('"pg_idle_client_error"')), 'idle-client error logged');
    const row = await db.prepare('SELECT 1 AS ok').get();
    assert.equal(Number(row.ok), 1);
  });

  await t.test('connection killed inside a transaction -> transaction fails cleanly, pool recovers', async () => {
    await assert.rejects(
      db.transaction(async (tx) => {
        const { pid } = await tx.prepare('SELECT pg_backend_pid() AS pid').get();
        await killer.query('SELECT pg_terminate_backend($1)', [pid]);
        await sleep(1000); // connection drops while the client is idle inside the transaction
        await tx.prepare('SELECT 1').get();
      })
    );
    assert.ok(cap.lines.some((l) => l.includes('"pg_checked_out_client_error"')), 'checked-out client error logged');
    const row = await db.prepare('SELECT 2 AS ok').get();
    assert.equal(Number(row.ok), 2);
  });

  await t.test('HTTP requests keep working after all connections are killed', async () => {
    assert.equal((await fetch(`${base}/services/day-porter/`)).status, 200);
    await killOthers();
    await sleep(1500);
    for (const route of ['/', '/services/', '/services/day-porter/', '/api/health']) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 200, route);
    }
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
  });

  await t.test('logs contain no credentials or connection strings', () => {
    const all = cap.lines.join('\n');
    assert.equal(/postgres(ql)?:\/\//i.test(all), false);
    assert.equal(/npg_[A-Za-z0-9]+/.test(all), false);
    for (const l of cap.lines.filter((x) => x.startsWith('{'))) assert.doesNotThrow(() => JSON.parse(l));
  });
});
