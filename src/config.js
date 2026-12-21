import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_SERVICE_FAMILIES, GENERAL_SERVICE_FAMILIES, LEGACY_SERVICE_FAMILIES } from './content/service-catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

function parseDotEnvLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx === -1) return null;
  const key = trimmed.slice(0, eqIdx).trim();
  let val = trimmed.slice(eqIdx + 1).trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  return { key, val };
}

export function loadLocalEnvFiles(rootDir = ROOT_DIR) {
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const parsed = parseDotEnvLine(line);
      if (parsed && parsed.key && process.env[parsed.key] === undefined) {
        process.env[parsed.key] = parsed.val;
      }
    }
  }
}

loadLocalEnvFiles();

export function getValidatedNeonPostgresEnv() {
  if (!process.env.DATABASE_URL) return null;
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  const databaseUrlUnpooled = String(process.env.DATABASE_URL_UNPOOLED || databaseUrl).trim();
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    throw new Error('Invalid DATABASE_URL: expected a PostgreSQL connection string.');
  }
  return { databaseUrl, databaseUrlUnpooled };
}

function resolveDefaultBaseUrl() {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://127.0.0.1:${process.env.PORT || 3000}`;
}

export const DEV_FALLBACK_SESSION_SECRET = 'dev-session-secret-change-in-production-32chars';

/**
 * True for ANY production-like runtime: NODE_ENV=production (includes every Vercel deployment,
 * preview and production), VERCEL_ENV=production, or APP_ENV=production. Used to hard-block
 * demo/QA accounts with published credentials.
 */
export function isProductionEnvironment(env = process.env) {
  return (
    String(env.NODE_ENV || '').toLowerCase() === 'production' ||
    String(env.VERCEL_ENV || '').toLowerCase() === 'production' ||
    String(env.APP_ENV || '').toLowerCase() === 'production'
  );
}

function endpointIdFromUrl(url) {
  try {
    return new URL(url).hostname.split('.')[0].replace(/-pooler$/, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * True when the configured DATABASE_URL points at a production database: the Neon branch name is
 * "production"/"main", or the endpoint id is listed in PRODUCTION_DATABASE_HOSTS (comma-separated
 * Neon endpoint ids, e.g. "ep-xxxx-yyyy"). A local SQLite database is never a production target.
 */
export function isProductionDatabaseTarget(env = process.env) {
  const url = String(env.DATABASE_URL || '').trim();
  if (!url) return false;
  const branch = String(env.NEON_BRANCH || '').trim().toLowerCase();
  if (branch === 'production' || branch === 'main') return true;
  const listed = String(env.PRODUCTION_DATABASE_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/-pooler$/, ''))
    .filter(Boolean);
  const urls = [url, String(env.DATABASE_URL_UNPOOLED || '').trim()].filter(Boolean);
  return urls.some((u) => listed.includes(endpointIdFromUrl(u)));
}

/**
 * Blocks a non-production runtime (local npm start / npm run dev / scripts) from connecting to a
 * production database unless ALLOW_PRODUCTION_DATABASE=true is set explicitly for that one command.
 */
export function assertSafeDatabaseTarget(purpose, env = process.env) {
  // Vercel preview deployments run with NODE_ENV=production but must NEVER use a production database
  // (no override). Preview DATABASE_URL must point at a staging/preview Neon branch.
  if (String(env.VERCEL_ENV || '').toLowerCase() === 'preview' && isProductionDatabaseTarget(env)) {
    throw new Error(`REFUSED (${purpose}): Vercel PREVIEW deployment is configured with a PRODUCTION database (NEON_BRANCH=${env.NEON_BRANCH || 'unset'}).`);
  }
  if (isProductionEnvironment(env)) return;
  if (!isProductionDatabaseTarget(env)) return;
  if (String(env.ALLOW_PRODUCTION_DATABASE || '').toLowerCase() === 'true') return;
  throw new Error(
    `REFUSED (${purpose}): this non-production runtime is configured with a PRODUCTION database (NEON_BRANCH=${env.NEON_BRANCH || 'unset'}). Point DATABASE_URL at a development branch (neon checkout dev-local), or set ALLOW_PRODUCTION_DATABASE=true for a deliberate one-off operation.`
  );
}

/**
 * Kill switch for staging/preview: when DISABLE_EXTERNAL_DELIVERY=true, Freshsales and Microsoft Graph
 * credentials are treated as absent, so no real CRM request, email or notification can be sent.
 */
export function isExternalDeliveryDisabled(env = process.env) {
  return String(env.DISABLE_EXTERNAL_DELIVERY || '').trim().toLowerCase() === 'true';
}

/**
 * CRM system of record. The internal Admin Panel CRM is the default and authoritative store.
 * External Freshsales delivery is OFF unless CRM_PROVIDER=freshsales is set deliberately; the
 * adapter, queue table and historical queue rows are preserved but no new rows are queued and
 * existing rows are never replayed automatically while the internal CRM is active.
 */
export function getCrmProvider(env = process.env) {
  return String(env.CRM_PROVIDER || '').trim().toLowerCase() === 'freshsales' ? 'freshsales' : 'internal';
}

export function isExternalCrmEnabled(env = process.env) {
  return getCrmProvider(env) === 'freshsales';
}

export function validateSecurityConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const secret = env.SESSION_SECRET || '';
  if (nodeEnv === 'production') {
    if (!secret || secret === DEV_FALLBACK_SESSION_SECRET || secret.length < 32) {
      throw new Error(
        'FATAL SECURITY ERROR: SESSION_SECRET must be explicitly configured with a strong secret (>= 32 characters) when NODE_ENV=production.'
      );
    }
  }
}

validateSecurityConfig(process.env);

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT || 3000),
  HOST: process.env.HOST || '127.0.0.1',
  BASE_URL: resolveDefaultBaseUrl(),
  IS_VERCEL: process.env.VERCEL === '1',
  DB_PATH: process.env.DB_PATH || path.join(ROOT_DIR, 'storage', 'private', 'service_maintenance.db'),
  DATABASE_URL: process.env.DATABASE_URL || '',
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED || '',
  NEON_BRANCH: process.env.NEON_BRANCH || '',
  NEON_BRANCH_ID: process.env.NEON_BRANCH_ID || '',
  NEON_FUNCTION_HOST_SUFFIX: process.env.NEON_FUNCTION_HOST_SUFFIX || '',
  AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID || '',
  AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY || '',
  AWS_ENDPOINT_URL_S3: process.env.AWS_ENDPOINT_URL_S3 || '',
  AWS_REGION: process.env.AWS_REGION || 'ap-southeast-1',
  S3_BUCKET: process.env.S3_BUCKET || process.env.NEON_STORAGE_BUCKET || 'storage',
  CRON_SECRET: process.env.CRON_SECRET || '',
  SESSION_SECRET: process.env.SESSION_SECRET || DEV_FALLBACK_SESSION_SECRET,
  IS_STAGING: process.env.APP_ENV === 'staging',
  FRESHSALES_DOMAIN: process.env.FRESHSALES_DOMAIN || '',
  FRESHSALES_API_KEY: process.env.FRESHSALES_API_KEY || '',
  FRESHSALES_DEAL_STAGE_QUALIFIED: process.env.FRESHSALES_DEAL_STAGE_QUALIFIED || '',
  FRESHSALES_DEAL_STAGE_PROPOSAL: process.env.FRESHSALES_DEAL_STAGE_PROPOSAL || '',
  FRESHSALES_DEAL_STAGE_WON: process.env.FRESHSALES_DEAL_STAGE_WON || '',
  M365_SENDER: process.env.M365_SENDER || 'notifications@smiaz.com',
  MS_GRAPH_TENANT_ID: process.env.MS_GRAPH_TENANT_ID || '',
  MS_GRAPH_CLIENT_ID: process.env.MS_GRAPH_CLIENT_ID || '',
  MS_GRAPH_CLIENT_SECRET: process.env.MS_GRAPH_CLIENT_SECRET || '',
  CLAMAV_HOST: process.env.CLAMAV_HOST || '',
  CLAMAV_PORT: Number(process.env.CLAMAV_PORT || 3310),
  MALWARE_SCAN_FAIL_CLOSED: process.env.MALWARE_SCAN_FAIL_CLOSED === 'true' || process.env.NODE_ENV === 'production',
  BACKUP_INTERVAL_HOURS: Number(process.env.BACKUP_INTERVAL_HOURS || 24),
  BACKUP_KEEP_COUNT: Number(process.env.BACKUP_KEEP_COUNT || 14),
};

export function buildStoragePaths(
  storageRoot = process.env.VERCEL === '1'
    ? path.join(os.tmpdir(), 'sm-runtime-storage')
    : path.join(ROOT_DIR, 'storage')
) {
  return {
    privateRoot: path.join(storageRoot, 'private'),
    resumes: path.join(storageRoot, 'private', 'resumes'),
    originals: path.join(storageRoot, 'private', 'originals'),
    quarantine: path.join(storageRoot, 'private', 'quarantine'),
    backups: path.join(storageRoot, 'private', 'backups'),
    publicMedia: path.join(storageRoot, 'public', 'media'),
  };
}

export const STORAGE_PATHS = buildStoragePaths();

export const BRAND_TOKENS = {
  limestone: '#F4F0E8',
  bone: '#E4DCCE',
  carbon: '#24251F',
  oxide: '#6B3026',
  bronze: '#9B815D',
  mutedStone: '#625F55',
};

export const BUSINESS_TZ = 'America/Phoenix';
export const DEFAULT_DISPLAY_TZ = 'Asia/Kolkata';

export function resolveDisplayTimeZone(env = process.env) {
  const candidate = String(env.ADMIN_DISPLAY_TZ || env.DISPLAY_TZ || DEFAULT_DISPLAY_TZ).trim();
  if (!candidate) return DEFAULT_DISPLAY_TZ;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_DISPLAY_TZ;
  }
}

export const ADMIN_DISPLAY_TZ = resolveDisplayTimeZone();

export const ROLES = {
  PLATFORM_ADMIN: 'Platform Administrator',
  CONTENT_EDITOR: 'Content Editor',
  APPROVER_PUBLISHER: 'Approver and Publisher',
  HIRING_OWNER: 'Hiring Owner',
  HIRING_REVIEWER: 'Hiring Reviewer',
  PROJECT_CONTRIBUTOR: 'Project Contributor',
  ANALYST: 'Analyst',
};

export const UPLOAD_LIMITS = {
  inquiry: {
    maxFiles: 5,
    maxFileBytes: 10 * 1024 * 1024,
    maxTotalBytes: 25 * 1024 * 1024,
    allowedTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  },
  resume: {
    maxFiles: 1,
    maxFileBytes: 10 * 1024 * 1024,
    allowedTypes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
  projectMedia: {
    maxFiles: 20,
    maxFileBytes: 20 * 1024 * 1024,
    maxBatchBytes: 200 * 1024 * 1024,
    maxMegapixels: 64,
    allowedTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
  },
};

// Every service id the platform accepts: the 15 Master Service Catalog categories, the
// pre-catalog (legacy) services that remain the public structure until the catalog launches and
// remain valid afterwards for existing records, plus general routing options.
export const SERVICE_FAMILIES = [...CATALOG_SERVICE_FAMILIES, ...LEGACY_SERVICE_FAMILIES, ...GENERAL_SERVICE_FAMILIES];

export const CONSENT_VERSION = '2026-11-24-v1';
export const PRIVACY_NOTICE_VERSION = '2026-11-24-v1';
