// Display-only filtering of audit log entries.
//
// Two-step sign-in was removed from the Admin Panel. Historical audit entries about it are kept unchanged in the
// database and in backups (they are security records), but they are not shown on screen: entries that exist only
// because of the retired feature are hidden, and retired-feature fields are removed from the details shown for
// other entries (for example older sign-in entries). Nothing here writes to the database.

import { sha256Hex } from './crypto.js';

const RETIRED_AUTH_PATTERN = /(mfa|totp|two[-_ ]?step|two[-_ ]?factor|multi[-_ ]?factor|authenticator|recovery[-_ ]?codes?|auth[-_ ]?policy)/i;

function mentionsRetiredAuth(value) {
  return RETIRED_AUTH_PATTERN.test(String(value ?? ''));
}

export function isRetiredAuthAuditEntry(entry) {
  return mentionsRetiredAuth(entry?.action) || mentionsRetiredAuth(entry?.object_type);
}

function scrubValue(value) {
  if (Array.isArray(value)) {
    return value.filter((v) => !(typeof v === 'string' && mentionsRetiredAuth(v))).map(scrubValue);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      if (mentionsRetiredAuth(key)) continue;
      if (typeof v === 'string' && mentionsRetiredAuth(v)) continue;
      out[key] = scrubValue(v);
    }
    return out;
  }
  return value;
}

export function scrubAuditDetails(detailsJson) {
  if (detailsJson === null || detailsJson === undefined || detailsJson === '') return detailsJson;
  let parsed;
  try {
    parsed = JSON.parse(String(detailsJson));
  } catch {
    return mentionsRetiredAuth(detailsJson) ? '' : detailsJson;
  }
  if (typeof parsed === 'string') return mentionsRetiredAuth(parsed) ? '' : detailsJson;
  const scrubbed = scrubValue(parsed);
  return JSON.stringify(scrubbed);
}

// ---- Credentials are never shown on screen ----
//
// Sign-in and sign-out entries store the session ID as their object ID. A session ID works like the sign-in
// cookie, so it is replaced on screen by a short reference derived from a one-way hash: no characters of the real
// ID are shown, but the sign-in and sign-out entries of one session still share the same reference.
// Detail fields whose names suggest a secret are hidden, and any random token-shaped string is masked wherever it
// appears (a safety net for older entries). The stored records are not changed.

const SECRET_OBJECT_TYPE = /(session|token|csrf|credential|cookie)/i;
const SECRET_KEY = /(session[_-]?id|^sid$|token|csrf|secret|password|passwd|cookie|authorization|bearer|api[_-]?key|credential)/i;
// Session IDs and setup links are 32 random bytes and CSRF tokens 24 random bytes, base64url-encoded (43 / 32
// characters). Random tokens mix upper and lower case; slugs (lower case), UUID segments and hex hashes do not.
const TOKEN_LENGTHS = new Set([32, 43]);
const TOKEN_CANDIDATE = /[A-Za-z0-9_-]{32,}/g;
const isTokenShaped = (s) => TOKEN_LENGTHS.has(s.length) && /[A-Z]/.test(s) && /[a-z]/.test(s);

export const HIDDEN_VALUE = '[hidden]';

export function referenceFor(secret) {
  return `ref-${sha256Hex(`audit-display:${String(secret)}`).slice(0, 8)}`;
}

function maskTokenShapedText(text) {
  return String(text).replace(TOKEN_CANDIDATE, (m) => (isTokenShaped(m) ? HIDDEN_VALUE : m));
}

function maskSecretValues(value) {
  if (Array.isArray(value)) return value.map(maskSecretValues);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      // Yes/no flags and counts such as sessions_revoked or password_initialized are not secrets.
      if (SECRET_KEY.test(key) && (typeof v === 'string' || (v && typeof v === 'object'))) out[key] = HIDDEN_VALUE;
      else out[key] = maskSecretValues(v);
    }
    return out;
  }
  if (typeof value === 'string') return maskTokenShapedText(value);
  return value;
}

export function maskAuditObjectId(objectType, objectId) {
  if (objectId === null || objectId === undefined || objectId === '') return objectId;
  const id = String(objectId);
  if (SECRET_OBJECT_TYPE.test(String(objectType || ''))) return referenceFor(id);
  return isTokenShaped(id) && /^[A-Za-z0-9_-]+$/.test(id) ? referenceFor(id) : maskTokenShapedText(id);
}

export function maskAuditDetails(detailsJson) {
  if (detailsJson === null || detailsJson === undefined || detailsJson === '') return detailsJson;
  try {
    const parsed = JSON.parse(String(detailsJson));
    if (parsed && typeof parsed === 'object') return JSON.stringify(maskSecretValues(parsed));
  } catch {
    // not JSON: fall through to plain-text masking
  }
  return maskTokenShapedText(detailsJson);
}

// Returns the entries to show on screen: retired-feature entries removed, details cleaned, credentials masked.
// Input rows are not changed and nothing is written to the database.
export function presentAuditEntries(rows) {
  return (rows || [])
    .filter((row) => !isRetiredAuthAuditEntry(row))
    .map((row) => {
      const out = { ...row };
      if ('object_id' in row) out.object_id = maskAuditObjectId(row.object_type, row.object_id);
      if ('details_json' in row) out.details_json = maskAuditDetails(scrubAuditDetails(row.details_json));
      return out;
    });
}
