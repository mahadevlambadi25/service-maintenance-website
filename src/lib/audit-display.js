// Display-only filtering of audit log entries.
//
// Two-step sign-in was removed from the Admin Panel. Historical audit entries about it are kept unchanged in the
// database and in backups (they are security records), but they are not shown on screen: entries that exist only
// because of the retired feature are hidden, and retired-feature fields are removed from the details shown for
// other entries (for example older sign-in entries). Nothing here writes to the database.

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

// Returns the entries to show on screen: retired-feature entries removed, details cleaned. Input rows are not changed.
export function presentAuditEntries(rows) {
  return (rows || [])
    .filter((row) => !isRetiredAuthAuditEntry(row))
    .map((row) => ('details_json' in row ? { ...row, details_json: scrubAuditDetails(row.details_json) } : { ...row }));
}
