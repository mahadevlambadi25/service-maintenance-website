import { ROLES, loadLocalEnvFiles } from '../src/config.js';
import { closeDb, getDb } from '../src/db/database.js';
import { generateTotpSecret, generateUuid, hashPassword, randomToken } from '../src/lib/crypto.js';
import { isValidEmail } from '../src/lib/validation.js';
import { encryptMfaSecret, issueMfaSetupToken, recordAudit, revokeUserSessions } from '../src/services/auth.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith('--')) continue;
    const eq = item.indexOf('=');
    if (eq !== -1) {
      args[item.slice(2, eq)] = item.slice(eq + 1);
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      args[item.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      args[item.slice(2)] = true;
    }
  }
  return args;
}

function generateStrongPassword() {
  return `Sm-${randomToken(12)}!9`;
}

// Creates the first (or an additional) Platform Administrator without any demo credentials.
// Password comes only from an environment variable; MFA is enrolled through a single-use link.
async function createAdmin(args) {
  const email = String(args.email || '').trim().toLowerCase();
  const fullName = String(args.name || '').trim();
  const passEnvName = String(args['password-env'] || '');
  if (!email || !isValidEmail(email) || !fullName || !passEnvName || !args['confirm-create']) {
    console.log(
      [
        'Create Platform Administrator',
        '',
        'Usage:',
        '  npm run admin:create -- --email admin@company.com --name "Full Name" --password-env NEW_ADMIN_PASSWORD --confirm-create',
        '',
        'The password is read from the named environment variable (min 12 characters) and never printed.',
        'A single-use /admin/mfa-setup link is printed for Google Authenticator enrollment.',
        '',
        'No database records were modified.',
      ].join('\n')
    );
    process.exit(1);
  }
  const password = String(process.env[passEnvName] || '');
  if (password.length < 12) throw new Error(`Environment variable ${passEnvName} must contain a password of at least 12 characters.`);
  if (password === 'SM-Staff-2026!') throw new Error('The published demo password cannot be used.');

  const db = await getDb();
  try {
    const existing = await db.prepare('SELECT user_id FROM users WHERE email = ?').get(email);
    if (existing) throw new Error(`A staff account already exists for ${email}; use --confirm-reset to recover it instead.`);
    const nowIso = new Date().toISOString();
    const userId = `usr-${generateUuid()}`;
    await db
      .prepare(
        `INSERT INTO users (user_id, email, full_name, password_hash, role, extra_roles_json, totp_secret, mfa_enabled, mfa_enrolled, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, 1, 0, 1, ?, ?)`
      )
      .run(userId, email, fullName, hashPassword(password), ROLES.PLATFORM_ADMIN, encryptMfaSecret(generateTotpSecret()), nowIso, nowIso);
    await recordAudit(
      db,
      { user_id: 'operator-cli', full_name: 'Operator Recovery CLI', role: 'Operator' },
      'auth',
      'operator_create_platform_admin',
      'user',
      userId,
      { email }
    );
    const tokenRes = await issueMfaSetupToken(db, { userId, purpose: 'first_time_enroll', issuedBy: 'operator-cli', ttlMinutes: 15 });
    console.log(`Created Platform Administrator ${email}. Password set from ${passEnvName} (not printed).`);
    console.log(`Open /admin/mfa-setup?token=${tokenRes.rawToken} to pair Google Authenticator (expires ${tokenRes.expiresAt}).`);
  } finally {
    await closeDb();
  }
}

async function main() {
  loadLocalEnvFiles();
  const args = parseArgs(process.argv.slice(2));
  if (args['create-admin']) {
    await createAdmin(args);
    return;
  }
  const email = String(args.email || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const newEmailRaw = String(args['new-email'] || process.env.ADMIN_NEW_EMAIL || '').trim().toLowerCase();

  if (!email || !args['confirm-reset']) {
    console.log(
      [
        'Operator Staff Password & MFA Recovery Utility',
        '',
        'Usage:',
        '  node scripts/admin-recovery.mjs --email admin@smiaz.local --confirm-reset [--new-email admin@company.com] [--rotate-mfa] [--password-env NEW_ADMIN_PASSWORD]',
        '',
        'Options:',
        '  --email <email>              Existing target staff account email (required unless ADMIN_EMAIL is set)',
        '  --new-email <email>          Optional replacement email address for this user',
        '  --confirm-reset              Required explicit confirmation flag before modifying any database row',
        '  --password-env <VAR>         Read the new password (min 12 chars) from process.env[VAR]',
        '  --rotate-mfa                 Reset MFA enrollment state & issue a single-use /admin/mfa-setup recovery URL',
        '',
        'No database records were modified.',
      ].join('\n')
    );
    process.exit(email ? 1 : 0);
  }

  if (newEmailRaw && !isValidEmail(newEmailRaw)) {
    throw new Error(`Invalid replacement email address: ${newEmailRaw}`);
  }

  let newPassword = '';
  const passEnvName = args['password-env'] ? String(args['password-env']) : (process.env.NEW_ADMIN_PASSWORD ? 'NEW_ADMIN_PASSWORD' : '');
  if (passEnvName) {
    newPassword = String(process.env[passEnvName] || '');
    if (newPassword.length < 12) {
      throw new Error(`Environment variable ${passEnvName} must contain a password of at least 12 characters.`);
    }
  } else {
    newPassword = generateStrongPassword();
  }

  const db = await getDb();
  try {
    const user = await db.prepare('SELECT user_id, email, full_name, role, totp_secret, mfa_enabled, mfa_enrolled, active FROM users WHERE email = ?').get(email);
    if (!user) {
      throw new Error(`No staff account found for email: ${email}`);
    }

    const nextEmail = newEmailRaw || user.email;
    if (nextEmail !== user.email) {
      const collision = await db.prepare('SELECT user_id FROM users WHERE email = ? AND user_id != ?').get(nextEmail, user.user_id);
      if (collision) {
        throw new Error(`Another account already uses email: ${nextEmail}`);
      }
    }

    const nowIso = new Date().toISOString();
    const nextPasswordHash = hashPassword(newPassword);
    const rotateMfa = Boolean(args['rotate-mfa']);
    const nextTotpSecret = rotateMfa ? encryptMfaSecret(generateTotpSecret()) : user.totp_secret;
    const nextMfaEnrolled = rotateMfa ? 0 : (user.mfa_enrolled || 0);

    await db
      .prepare(
        `UPDATE users
         SET email = ?, password_hash = ?, totp_secret = ?, mfa_enabled = 1, mfa_enrolled = ?, mfa_pending_secret = NULL, active = 1, updated_at = ?
         WHERE user_id = ?`
      )
      .run(nextEmail, nextPasswordHash, nextTotpSecret, nextMfaEnrolled, nowIso, user.user_id);

    await revokeUserSessions(db, user.user_id);
    await recordAudit(
      db,
      { user_id: 'operator-cli', full_name: 'Operator Recovery CLI', role: 'Operator' },
      'auth',
      'operator_credential_recovery',
      'user',
      user.user_id,
      { email_changed: nextEmail !== user.email, rotated_mfa: rotateMfa, sessions_revoked: true }
    );

    console.log(`Updated credentials for ${nextEmail} (${user.role}) and revoked all active sessions.`);
    console.log(passEnvName ? `Password updated from ${passEnvName} (secret value not printed).` : 'Password rotated to a newly generated random secret (not printed).');
    if (rotateMfa) {
      const tokenRes = await issueMfaSetupToken(db, {
        userId: user.user_id,
        purpose: 'first_time_enroll',
        issuedBy: 'operator-cli',
        ttlMinutes: 15,
      });
      console.log(`MFA enrollment reset; open /admin/mfa-setup?token=${tokenRes.rawToken} to pair Google Authenticator (expires ${tokenRes.expiresAt}).`);
    } else {
      console.log('Existing MFA secret preserved (pass --rotate-mfa to issue a single-use QR enrollment link).');
    }
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
