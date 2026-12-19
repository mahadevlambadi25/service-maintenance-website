import { ENV, ROLES } from '../config.js';
import { generateUuid, hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto.js';
import { redactForLog } from '../lib/sanitize.js';

export const PERMISSIONS = {
  MANAGE_USERS: 'manage_users',
  MANAGE_SETTINGS: 'manage_settings',
  VIEW_CONTENT: 'view_content',
  EDIT_CONTENT: 'edit_content',
  APPROVE_CONTENT: 'approve_content',
  PUBLISH_CONTENT: 'publish_content',
  MANAGE_CAMPAIGNS: 'manage_campaigns',
  PUBLISH_CAMPAIGNS: 'publish_campaigns',
  EDIT_PROJECTS: 'edit_projects',
  UPLOAD_PROJECT_MEDIA: 'upload_project_media',
  PUBLISH_PROJECTS: 'publish_projects',
  MANAGE_VACANCIES: 'manage_vacancies',
  REVIEW_APPLICATIONS: 'review_applications',
  EXPORT_APPLICATIONS: 'export_applications',
  MANAGE_LEADS_CRM: 'manage_leads_crm',
  VIEW_ANALYTICS: 'view_analytics',
  VIEW_AUDIT: 'view_audit',
  MANAGE_BACKUPS: 'manage_backups',
  // Granular CRM permissions. No role holds these: a Platform Administrator grants them to individual users
  // (users.crm_permissions_json). Platform Administrators already have full CRM access via MANAGE_LEADS_CRM.
  CRM_SALES: 'crm_sales',
  CRM_SERVICE: 'crm_service',
  CRM_CUSTOMERS: 'crm_customers',
  CRM_FOLLOWUPS: 'crm_followups',
  CRM_TEAM: 'crm_team',
  CRM_ASSIGN: 'crm_assign',
  CRM_REPORTS: 'crm_reports',
  CRM_EXPORT: 'crm_export',
  CRM_SETTINGS: 'crm_settings',
};

/** CRM permissions an administrator can grant per user, in display order. */
export const CRM_GRANTABLE_PERMISSIONS = [
  { key: 'crm_sales', label: 'Sales leads & pipeline', help: 'New-business leads and opportunities.' },
  { key: 'crm_service', label: 'Service requests', help: 'Existing-customer service requests.' },
  { key: 'crm_customers', label: 'Customer records', help: 'Create and edit companies, contacts and properties.' },
  { key: 'crm_followups', label: 'Follow-ups & activity', help: 'Schedule follow-ups and log calls, emails and notes.' },
  { key: 'crm_team', label: 'Team-wide view', help: "See every lead in their area, not only their own and unassigned ones. Needs Sales or Service." },
  { key: 'crm_assign', label: 'Assign leads', help: 'Assign or reassign leads and follow-ups to other people. Needs Sales or Service.' },
  { key: 'crm_reports', label: 'CRM reports', help: 'Reports and figures for their area (no customer exports). Needs Sales or Service.' },
  { key: 'crm_export', label: 'Export customer data', help: 'Download CSV files containing personal data.' },
  { key: 'crm_settings', label: 'CRM settings', help: 'Edit lost reasons and the unassigned-lead reminder.' },
];
const CRM_GRANT_KEYS = new Set(CRM_GRANTABLE_PERMISSIONS.map((p) => p.key));

/** One-click starting points in the grant editor; administrators can still tick boxes individually. */
export const CRM_GRANT_PRESETS = {
  sales: { label: 'Sales staff', keys: ['crm_sales', 'crm_customers', 'crm_followups'] },
  service: { label: 'Service coordinator', keys: ['crm_service', 'crm_customers', 'crm_followups'] },
  lead: { label: 'Team lead (sales + service)', keys: ['crm_sales', 'crm_service', 'crm_customers', 'crm_followups', 'crm_team', 'crm_assign', 'crm_reports'] },
};

export const ROLE_PERMISSION_MAP = {
  [ROLES.PLATFORM_ADMIN]: [
    PERMISSIONS.VIEW_CONTENT,
    PERMISSIONS.MANAGE_USERS,
    PERMISSIONS.MANAGE_SETTINGS,
    PERMISSIONS.MANAGE_LEADS_CRM,
    PERMISSIONS.VIEW_ANALYTICS,
    PERMISSIONS.VIEW_AUDIT,
    PERMISSIONS.MANAGE_BACKUPS,
    // Explicitly NO hiring-data access and NO publish/edit content by default per PRD 16.03!
  ],
  [ROLES.CONTENT_EDITOR]: [
    PERMISSIONS.VIEW_CONTENT,
    PERMISSIONS.EDIT_CONTENT,
    PERMISSIONS.MANAGE_CAMPAIGNS,
    PERMISSIONS.EDIT_PROJECTS,
    PERMISSIONS.UPLOAD_PROJECT_MEDIA,
  ],
  [ROLES.APPROVER_PUBLISHER]: [
    PERMISSIONS.VIEW_CONTENT,
    PERMISSIONS.EDIT_CONTENT,
    PERMISSIONS.APPROVE_CONTENT,
    PERMISSIONS.PUBLISH_CONTENT,
    PERMISSIONS.MANAGE_CAMPAIGNS,
    PERMISSIONS.PUBLISH_CAMPAIGNS,
    PERMISSIONS.EDIT_PROJECTS,
    PERMISSIONS.UPLOAD_PROJECT_MEDIA,
    PERMISSIONS.PUBLISH_PROJECTS,
    PERMISSIONS.VIEW_AUDIT,
  ],
  [ROLES.HIRING_OWNER]: [
    PERMISSIONS.MANAGE_VACANCIES,
    PERMISSIONS.REVIEW_APPLICATIONS,
    PERMISSIONS.EXPORT_APPLICATIONS,
  ],
  [ROLES.HIRING_REVIEWER]: [
    PERMISSIONS.REVIEW_APPLICATIONS,
  ],
  [ROLES.PROJECT_CONTRIBUTOR]: [
    PERMISSIONS.EDIT_PROJECTS,
    PERMISSIONS.UPLOAD_PROJECT_MEDIA,
  ],
  [ROLES.ANALYST]: [
    PERMISSIONS.VIEW_ANALYTICS,
  ],
};

export function getUserRoles(user) {
  if (!user) return [];
  let extra = [];
  try {
    extra = JSON.parse(user.extra_roles_json || '[]');
  } catch {
    extra = [];
  }
  return Array.from(new Set([user.role, ...extra].filter(Boolean)));
}

export function hasPermission(user, perm) {
  if (!user || !user.active) return false;
  const roles = getUserRoles(user);
  for (const r of roles) {
    const perms = ROLE_PERMISSION_MAP[r] || [];
    if (perms.includes(perm)) return true;
  }
  // Per-user CRM grants: only the CRM permissions above, never anything else, and never for hiring roles.
  if (CRM_GRANT_KEYS.has(perm) && isCrmGrantEligible(user)) return getCrmGrants(user).includes(perm);
  return false;
}

/** Hiring Owner / Hiring Reviewer accounts cannot hold CRM permissions (client decision D2). */
export function isCrmGrantEligible(user) {
  if (!user) return false;
  const roles = getUserRoles(user);
  return !roles.includes(ROLES.HIRING_OWNER) && !roles.includes(ROLES.HIRING_REVIEWER);
}

/** The user's granted CRM permission keys (unknown keys are ignored). */
export function getCrmGrants(user) {
  let list = [];
  try {
    list = JSON.parse(user?.crm_permissions_json || '[]');
  } catch {
    list = [];
  }
  return Array.isArray(list) ? Array.from(new Set(list.filter((k) => CRM_GRANT_KEYS.has(k)))) : [];
}

/** Normalises a submitted grant list: known keys only, stable order. */
export function normalizeCrmGrants(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(',');
  const wanted = new Set(raw.map((k) => String(k).trim()));
  return CRM_GRANTABLE_PERMISSIONS.map((p) => p.key).filter((k) => wanted.has(k));
}

export function canAccessJobRecord(user, job) {
  if (!user || !user.active || !job) return false;
  const roles = getUserRoles(user);
  if (roles.includes(ROLES.HIRING_OWNER)) {
    if (job.hiring_owner_id === user.user_id || job.backup_owner_id === user.user_id) {
      return true;
    }
  }
  if (roles.includes(ROLES.HIRING_REVIEWER)) {
    // Archived jobs are hidden from reviewers; the Hiring Owner keeps them.
    if (job.status === 'Archived') return false;
    let assigned = [];
    try {
      assigned = JSON.parse(job.assigned_reviewers_json || '[]');
    } catch {
      assigned = [];
    }
    return assigned.includes(user.user_id);
  }
  return false;
}

export async function canAccessApplicationRecord(db, user, application) {
  if (!user || !user.active || !application) return false;
  const roles = getUserRoles(user);
  if (!roles.includes(ROLES.HIRING_OWNER) && !roles.includes(ROLES.HIRING_REVIEWER)) {
    return false;
  }
  const job = await db.prepare('SELECT * FROM jobs WHERE requisition_id = ?').get(application.requisition_id);
  if (!job) return false;
  if (roles.includes(ROLES.HIRING_OWNER)) {
    if (job.hiring_owner_id === user.user_id || job.backup_owner_id === user.user_id) {
      return true;
    }
  }
  if (roles.includes(ROLES.HIRING_REVIEWER)) {
    // A reviewer sees only applications assigned to them, and only while they remain a reviewer on the job:
    // removing a reviewer from a job revokes their access to its applications immediately.
    if (job.status === 'Archived') return false;
    let assigned = [];
    try {
      assigned = JSON.parse(job.assigned_reviewers_json || '[]');
    } catch {
      assigned = [];
    }
    return assigned.includes(user.user_id) && application.assigned_reviewer_id === user.user_id;
  }
  return false;
}

export async function recordAudit(db, actor, domain, action, objectType, objectId, details = {}) {
  await db.prepare(
    `INSERT INTO audit_log (audit_id, actor_id, actor_name, actor_role, domain, action, object_type, object_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateUuid(),
    actor?.user_id || 'system',
    actor?.full_name || 'System',
    actor?.role || 'System',
    domain,
    action,
    objectType,
    String(objectId || ''),
    JSON.stringify(redactForLog(details)),
    new Date().toISOString()
  );
}

// Simple in-memory sliding window rate limiter
const rateBuckets = new Map();
export function resetRateLimitBuckets() {
  if (process.env.NODE_ENV !== 'production') {
    rateBuckets.clear();
  }
}
export function checkRateLimit(key, maxRequests = 20, windowMs = 60_000) {
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.ceil((windowMs - (now - list[0])) / 1000) };
  }
  list.push(now);
  rateBuckets.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export const SESSION_COOKIE_NAME = 'sm_staff_session';

export function buildSessionCookie(sessionId, maxAgeSec = 28_800) {
  const isHttps = ENV.BASE_URL.startsWith('https://');
  const flags = [`${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isHttps) flags.push('Secure');
  return flags.join('; ');
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function authenticateSession(db, req) {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return null;

  const row = await db
    .prepare(
      `SELECT s.*, u.email, u.full_name, u.role, u.extra_roles_json, u.crm_permissions_json, u.last_login_at, u.active
       FROM sessions s
       JOIN users u ON u.user_id = s.user_id
       WHERE s.session_id = ?`
    )
    .get(sid);

  if (!row) return null;
  if (!row.active || new Date(row.expires_at).getTime() <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sid);
    return null;
  }
  return row;
}

// ---- Email + password sign-in ---------------------------------------------------------------------------------
// Brute-force protection has two layers: a per-IP burst limit in the login route (checkRateLimit) and this durable
// per-account lockout, which is stored in the audit log so it holds across server instances.
export const LOGIN_LOCKOUT = { maxFailures: 8, windowMinutes: 15 };
const GENERIC_LOGIN_ERROR = 'Invalid email or password.';

function loginSubject(email) {
  return sha256Hex(`login:${String(email || '').trim().toLowerCase()}`);
}

async function recentLoginFailures(db, email, sinceIso) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE domain = 'auth' AND action = 'login_failed' AND object_id = ? AND created_at > ?`)
    .get(loginSubject(email), sinceIso);
  return Number(row?.c || 0);
}

async function recordLoginFailure(db, email, user, reason, ip) {
  await recordAudit(db, user || null, 'auth', 'login_failed', 'login', loginSubject(email), {
    reason,
    ip_hash: sha256Hex(ip || 'unknown'),
  });
}

export async function createStaffSession(db, { email, password, ip }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    return { ok: false, status: 400, error: 'Enter your email address and password.' };
  }
  const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);

  // Failures are counted per account since the later of the lockout window start and the last successful sign-in.
  const windowStart = new Date(Date.now() - LOGIN_LOCKOUT.windowMinutes * 60_000).toISOString();
  const since = user?.last_login_at && user.last_login_at > windowStart ? user.last_login_at : windowStart;
  if ((await recentLoginFailures(db, normalizedEmail, since)) >= LOGIN_LOCKOUT.maxFailures) {
    await recordAudit(db, user || null, 'auth', 'login_locked', 'login', loginSubject(normalizedEmail), { ip_hash: sha256Hex(ip || 'unknown') });
    return {
      ok: false,
      status: 429,
      error: `Too many failed sign-in attempts for this account. Try again in ${LOGIN_LOCKOUT.windowMinutes} minutes or ask an administrator for a password reset link.`,
    };
  }

  if (!user || !user.active) {
    // Same message and the same hashing cost as a wrong password, so unknown accounts cannot be told apart.
    verifyPassword(String(password), 'aa:' + '0'.repeat(128));
    await recordLoginFailure(db, normalizedEmail, null, user ? 'inactive' : 'unknown_account', ip);
    return { ok: false, status: 401, error: GENERIC_LOGIN_ERROR };
  }
  if (!verifyPassword(String(password), user.password_hash)) {
    await recordLoginFailure(db, normalizedEmail, user, 'wrong_password', ip);
    return { ok: false, status: 401, error: GENERIC_LOGIN_ERROR };
  }
  if (user.must_set_password) {
    return {
      ok: false,
      status: 403,
      error: 'Your account is not set up yet. Open the single-use setup link from your administrator to create your password.',
    };
  }

  const sessionId = randomToken(32);
  const csrfToken = randomToken(24);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 8 * 3600 * 1000).toISOString();
  await db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE user_id = ?').run(nowIso, nowIso, user.user_id);
  await db
    .prepare(`INSERT INTO sessions (session_id, user_id, csrf_token, expires_at, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, user.user_id, csrfToken, expiresAt, nowIso, sha256Hex(ip || 'unknown'));
  await recordAudit(db, user, 'auth', 'login_success', 'session', sessionId, { method: 'password' });
  return { ok: true, sessionId, csrfToken, user };
}

export async function revokeUserSessions(db, userId) {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

// ---- Single-use account setup / password reset links ----------------------------------------------------------
// Tokens are stored hashed (SHA-256) in the existing `mfa_recovery_tokens` table, kept for its single-use token
// columns. Older purposes map as: first_time_enroll -> account_setup, recovery -> password_reset.
const SETUP_PURPOSES = { account_setup: 'account_setup', first_time_enroll: 'account_setup', password_reset: 'password_reset', recovery: 'password_reset' };
export const PASSWORD_MIN_LENGTH = 10;

export async function issueAccountSetupToken(db, { userId, purpose, issuedBy = 'operator', ttlMinutes = 60 }) {
  const user = await db.prepare('SELECT user_id, email, full_name, role, must_set_password, active FROM users WHERE user_id = ?').get(userId);
  if (!user || !user.active) {
    return { ok: false, status: 404, error: 'Active staff account not found.' };
  }
  const normalizedPurpose = SETUP_PURPOSES[purpose] || (user.must_set_password ? 'account_setup' : 'password_reset');
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + Math.max(5, Math.min(1440, Number(ttlMinutes) || 60)) * 60_000).toISOString();
  const rawToken = randomToken(32);
  const tokenId = generateUuid();

  // Only the newest link works: earlier unused links for this user are retired.
  await db.prepare('UPDATE mfa_recovery_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(nowIso, user.user_id);
  await db
    .prepare(
      `INSERT INTO mfa_recovery_tokens (token_id, user_id, token_hash, purpose, issued_by, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    )
    .run(tokenId, user.user_id, sha256Hex(rawToken), normalizedPurpose, String(issuedBy || 'operator'), expiresAt, nowIso);
  await recordAudit(
    db,
    { user_id: issuedBy, full_name: issuedBy, role: 'Administrator' },
    'auth',
    'account_link_issued',
    'user',
    user.user_id,
    { token_id: tokenId, purpose: normalizedPurpose, expires_at: expiresAt }
  );
  return { ok: true, tokenId, rawToken, expiresAt, purpose: normalizedPurpose, user, path: `/admin/account-setup?token=${rawToken}` };
}

export async function validateAccountSetupToken(db, rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean || clean.length < 16) {
    return { ok: false, status: 403, error: 'This link is missing or incomplete. Ask your administrator for a new one.' };
  }
  const row = await db
    .prepare(
      `SELECT t.*, u.email, u.full_name, u.role, u.must_set_password, u.active
       FROM mfa_recovery_tokens t
       JOIN users u ON u.user_id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(sha256Hex(clean));
  if (!row || !row.active || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 403, error: 'This link is invalid, has expired or has already been used. Ask your administrator for a new one.' };
  }
  return { ok: true, tokenRow: { ...row, purpose: SETUP_PURPOSES[row.purpose] || 'password_reset' } };
}

/** Sets the password from a single-use link, consumes the link, signs out other devices and starts a session. */
export async function completeAccountSetup(db, { token, newPassword, confirmPassword, ip }) {
  const rl = checkRateLimit(`account_setup:${ip || 'unknown'}`, 15, 60_000);
  if (!rl.allowed) {
    return { ok: false, status: 429, error: `Too many attempts. Wait ${rl.retryAfterSec} seconds and try again.` };
  }
  const check = await validateAccountSetupToken(db, token);
  if (!check.ok) return check;
  const row = check.tokenRow;
  const pass = String(newPassword || '');
  if (pass.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, status: 422, error: `Your password must be at least ${PASSWORD_MIN_LENGTH} characters.`, tokenRow: row };
  }
  if (pass !== String(confirmPassword || '')) {
    return { ok: false, status: 422, error: 'The two passwords do not match.', tokenRow: row };
  }
  const now = new Date();
  const nowIso = now.toISOString();
  // Consume the link atomically first, so a link can only ever be used once.
  const consumed = await db.prepare('UPDATE mfa_recovery_tokens SET used_at = ? WHERE token_id = ? AND used_at IS NULL').run(nowIso, row.token_id);
  if (!consumed.changes) {
    return { ok: false, status: 403, error: 'This link has already been used. Ask your administrator for a new one.' };
  }
  await db
    .prepare('UPDATE users SET password_hash = ?, must_set_password = 0, last_login_at = ?, updated_at = ? WHERE user_id = ?')
    .run(hashPassword(pass), nowIso, nowIso, row.user_id);
  await revokeUserSessions(db, row.user_id);
  const sessionId = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(now.getTime() + 8 * 3600 * 1000).toISOString();
  await db
    .prepare(`INSERT INTO sessions (session_id, user_id, csrf_token, expires_at, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, row.user_id, csrfToken, expiresAt, nowIso, sha256Hex(ip || 'unknown'));
  const actor = { user_id: row.user_id, full_name: row.full_name, role: row.role };
  await recordAudit(db, actor, 'auth', row.purpose === 'account_setup' ? 'account_setup_completed' : 'password_reset_completed', 'user', row.user_id, {
    token_id: row.token_id,
    sessions_revoked: true,
  });
  return { ok: true, sessionId, user: row };
}
