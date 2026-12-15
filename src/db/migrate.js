import { ENV, isProductionDatabaseTarget, isProductionEnvironment } from '../config.js';
import { getDb, closeDb } from './database.js';
import { applyContentMigrations, seedDatabase } from './seed.js';

// The ONLY way content migrations run (application startup never runs them).
// Production targets require --confirm-production on the command line.
function describeTarget() {
  if (!ENV.DATABASE_URL) return `local SQLite (${ENV.DB_PATH})`;
  let endpoint = '?';
  try {
    endpoint = new URL(ENV.DATABASE_URL).hostname.split('.')[0].replace(/-pooler$/, '');
  } catch {}
  return `Postgres branch=${process.env.NEON_BRANCH || 'unknown'} endpoint=${endpoint}`;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const productionTarget = isProductionEnvironment() || isProductionDatabaseTarget();
  console.log(`Migration target: ${describeTarget()}${productionTarget ? ' [PRODUCTION]' : ''}`);
  if (productionTarget && !args.has('--confirm-production')) {
    console.error('REFUSED: production target. Re-run with --confirm-production after taking a recovery point (Neon branch).');
    process.exit(2);
  }
  const db = await getDb(null, undefined, { forceMigrate: true });
  const existingSettings = await db.prepare('SELECT id FROM business_settings WHERE id = 1').get();
  if (existingSettings) {
    // Existing database: never re-run the full seed (it holds demo/QA content and accounts).
    await applyContentMigrations(db);
    console.log(`Schema migration + content migrations (catalog drafts, content corrections) complete (dialect=${db.dialect}).`);
  } else {
    await seedDatabase(db);
    console.log(`Schema migration + initial seed complete (dialect=${db.dialect}).`);
  }
  await closeDb();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
