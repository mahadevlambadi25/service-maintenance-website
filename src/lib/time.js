import { ADMIN_DISPLAY_TZ, BUSINESS_TZ } from '../config.js';

const CANONICAL_TZ_ABBR = {
  'Asia/Kolkata': 'IST',
  'Asia/Calcutta': 'IST',
  'America/Phoenix': 'MST',
};

/**
 * Returns true if the given string is a valid IANA timezone identifier supported by Intl.
 */
export function isValidTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses a Date or ISO/SQL timestamp into a valid Date representing a UTC instant.
 * Bare "YYYY-MM-DD HH:MM(:SS)" timestamps without a timezone designator are interpreted as UTC
 * (never browser/server local time) so PostgreSQL and SQLite behave consistently.
 */
export function parseUtcDate(isoOrDate) {
  if (!isoOrDate) return null;
  if (isoOrDate instanceof Date) {
    return Number.isNaN(isoOrDate.getTime()) ? null : new Date(isoOrDate.getTime());
  }
  const raw = String(isoOrDate).trim();
  if (!raw) return null;
  let candidate = raw;
  // Normalize space-separated UTC timestamps (e.g. "2026-12-21 06:22:00") to explicit ISO UTC.
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?$/.test(raw)) {
    candidate = `${raw.replace(' ', 'T')}Z`;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    // Reject ambiguous bare calendar dates for instant formatting; callers should use formatDate* helpers explicitly.
    candidate = `${raw}T00:00:00Z`;
  }
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Normalizes a Date or timestamp string to canonical UTC ISO 8601 ("...Z"), or null if invalid.
 */
export function normalizeUtcIso(isoOrDate) {
  const d = parseUtcDate(isoOrDate);
  return d ? d.toISOString() : null;
}

/**
 * Returns the short timezone abbreviation (e.g. "IST", "MST", "EST", "EDT") using IANA rules.
 * Maps Asia/Kolkata explicitly to "IST" because some ICU builds format it as "GMT+5:30".
 */
export function getTimeZoneAbbr(isoOrDate, timeZone = BUSINESS_TZ) {
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  if (CANONICAL_TZ_ABBR[tz]) return CANONICAL_TZ_ABBR[tz];
  const d = parseUtcDate(isoOrDate) || new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    timeZoneName: 'short',
  }).formatToParts(d);
  return parts.find((p) => p.type === 'timeZoneName')?.value || tz;
}

/**
 * Formats an instant into any valid IANA timezone with an explicit short label by default.
 * Example: formatDateTimeInTz('2026-12-21T06:22:00.000Z', 'Asia/Kolkata') -> "Dec 21, 2026, 11:52 AM IST"
 */
export function formatDateTimeInTz(isoOrDate, timeZone = BUSINESS_TZ, { includeTz = true, includeSeconds = false } = {}) {
  const d = parseUtcDate(isoOrDate);
  if (!d) return '—';
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  const opts = {
    timeZone: tz,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...(includeSeconds ? { second: '2-digit' } : {}),
  };
  const formatted = new Intl.DateTimeFormat('en-US', opts).format(d);
  if (!includeTz) return formatted;
  return `${formatted} ${getTimeZoneAbbr(d, tz)}`;
}

export function formatDateInTz(isoOrDate, timeZone = BUSINESS_TZ, { includeTz = false } = {}) {
  const d = parseUtcDate(isoOrDate);
  if (!d) return '—';
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(d);
  if (!includeTz) return formatted;
  return `${formatted} ${getTimeZoneAbbr(d, tz)}`;
}

/**
 * Formats a UTC instant into both the admin display timezone (default Asia/Kolkata / IST)
 * and the Phoenix business timezone (America/Phoenix / MST), returning safe strings and UTC ISO.
 */
export function formatDualDateTime(
  isoOrDate,
  { primaryTz = ADMIN_DISPLAY_TZ, secondaryTz = BUSINESS_TZ, includeSeconds = false } = {}
) {
  const d = parseUtcDate(isoOrDate);
  const pTz = isValidTimeZone(primaryTz) ? primaryTz : ADMIN_DISPLAY_TZ;
  const sTz = isValidTimeZone(secondaryTz) ? secondaryTz : BUSINESS_TZ;
  if (!d) {
    return {
      empty: true,
      primary: '—',
      secondary: '',
      primaryTz: pTz,
      secondaryTz: sTz,
      primaryAbbr: getTimeZoneAbbr(new Date(), pTz),
      secondaryAbbr: getTimeZoneAbbr(new Date(), sTz),
      utcIso: '',
      sameZone: pTz === sTz,
    };
  }
  const primaryAbbr = getTimeZoneAbbr(d, pTz);
  const secondaryAbbr = getTimeZoneAbbr(d, sTz);
  const primary = formatDateTimeInTz(d, pTz, { includeTz: true, includeSeconds });
  const secondary = formatDateTimeInTz(d, sTz, { includeTz: true, includeSeconds });
  return {
    empty: false,
    primary,
    secondary,
    primaryTz: pTz,
    secondaryTz: sTz,
    primaryAbbr,
    secondaryAbbr,
    utcIso: d.toISOString(),
    sameZone: pTz === sTz,
  };
}

/**
 * Returns a concise dual-timezone header suffix such as "IST / MST".
 */
export function formatDualTimeHeader(primaryTz = ADMIN_DISPLAY_TZ, secondaryTz = BUSINESS_TZ, refDate = new Date()) {
  const pTz = isValidTimeZone(primaryTz) ? primaryTz : ADMIN_DISPLAY_TZ;
  const sTz = isValidTimeZone(secondaryTz) ? secondaryTz : BUSINESS_TZ;
  const pAbbr = getTimeZoneAbbr(refDate, pTz);
  const sAbbr = getTimeZoneAbbr(refDate, sTz);
  return pTz === sTz ? pAbbr : `${pAbbr} / ${sAbbr}`;
}

/**
 * Formats an ISO UTC timestamp or Date into explicit America/Phoenix local representation.
 * Arizona does not observe DST, remaining UTC-07:00 year-round.
 */
export function formatPhoenixDateTime(isoOrDate, includeTz = true) {
  const d = parseUtcDate(isoOrDate);
  if (!d) return '—';
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TZ,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return includeTz ? `${formatted} (America/Phoenix)` : formatted;
}

export function formatPhoenixDate(isoOrDate) {
  return formatDateInTz(isoOrDate, BUSINESS_TZ, { includeTz: false });
}

function getZonedParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(hour),
    minute: Number(map.minute),
    second: Number(map.second),
    ymd: `${map.year}-${map.month}-${map.day}`,
    input: `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`,
  };
}

/**
 * Returns the calendar date key "YYYY-MM-DD" in any IANA timezone (DST-safe).
 */
export function getDateKeyInTz(isoOrDate, timeZone = ADMIN_DISPLAY_TZ) {
  const d = parseUtcDate(isoOrDate);
  if (!d) return '';
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  return getZonedParts(d, tz).ymd;
}

/**
 * Converts a UTC instant to "YYYY-MM-DDTHH:MM" in any IANA timezone for HTML datetime-local inputs.
 */
export function formatIsoForTzInput(isoOrDate, timeZone = BUSINESS_TZ) {
  const d = parseUtcDate(isoOrDate);
  if (!d) return '';
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  return getZonedParts(d, tz).input;
}

/**
 * Computes the UTC offset in milliseconds (local - UTC) for an instant inside an IANA timezone.
 */
function tzOffsetMs(utcMs, timeZone) {
  const p = getZonedParts(new Date(utcMs), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Converts a wall-clock string ("YYYY-MM-DDTHH:MM" or "YYYY-MM-DDTHH:MM:SS") in any IANA timezone
 * into a canonical UTC ISO 8601 string using two-pass IANA offset resolution (DST-safe, no manual offsets).
 * If the input already carries "Z" or an explicit offset, normalizes directly to UTC ISO.
 */
export function zonedLocalToUtcIso(localStr, timeZone = BUSINESS_TZ) {
  if (!localStr) return null;
  const trimmed = String(localStr).trim();
  if (!trimmed) return null;
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  const [, y, mo, da, h, mi, s = '00'] = m;
  const wallAsUtc = Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(h), Number(mi), Number(s));
  // Guard against invalid calendar dates like 2026-02-30 that Date.UTC silently rolls over.
  const checkDate = new Date(wallAsUtc);
  if (
    checkDate.getUTCFullYear() !== Number(y) ||
    checkDate.getUTCMonth() !== Number(mo) - 1 ||
    checkDate.getUTCDate() !== Number(da) ||
    checkDate.getUTCHours() !== Number(h) ||
    checkDate.getUTCMinutes() !== Number(mi) ||
    checkDate.getUTCSeconds() !== Number(s)
  ) {
    return null;
  }
  // Two-pass resolution handles DST transitions accurately without hardcoded offsets.
  const off1 = tzOffsetMs(wallAsUtc, tz);
  const guess = wallAsUtc - off1;
  const off2 = tzOffsetMs(guess, tz);
  return new Date(wallAsUtc - off2).toISOString();
}

/**
 * Returns the half-open UTC ISO interval [startIso, endIso) covering the calendar day YYYY-MM-DD
 * in the specified IANA timezone.
 */
export function tzDayBoundsToUtc(ymd, timeZone = ADMIN_DISPLAY_TZ) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return { startIso: null, endIso: null };
  const tz = isValidTimeZone(timeZone) ? timeZone : BUSINESS_TZ;
  const next = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(next.getTime())) return { startIso: null, endIso: null };
  next.setUTCDate(next.getUTCDate() + 1);
  const nextYmd = next.toISOString().slice(0, 10);
  return {
    startIso: zonedLocalToUtcIso(`${ymd}T00:00:00`, tz),
    endIso: zonedLocalToUtcIso(`${nextYmd}T00:00:00`, tz),
  };
}

/**
 * Converts a Phoenix wall-clock datetime-local string ("YYYY-MM-DDTHH:MM" or "YYYY-MM-DDTHH:MM:SS")
 * explicitly to a UTC ISO string using IANA America/Phoenix rules. Rejects invalid formats.
 */
export function phoenixLocalToUtcIso(localStr) {
  return zonedLocalToUtcIso(localStr, BUSINESS_TZ);
}

/**
 * Converts a UTC ISO string to "YYYY-MM-DDTHH:MM" in America/Phoenix for HTML datetime-local inputs.
 */
export function utcIsoToPhoenixInput(isoStr) {
  return formatIsoForTzInput(isoStr, BUSINESS_TZ);
}

export function addBusinessDaysPhoenix(startDate, businessDays = 1, holidays = []) {
  const holidaySet = new Set(holidays);
  let cur = new Date(startDate);
  let added = 0;
  while (added < businessDays) {
    cur = new Date(cur.getTime() + 86_400_000);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    }).formatToParts(cur);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const ymd = `${map.year}-${map.month}-${map.day}`;
    if (map.weekday !== 'Sat' && map.weekday !== 'Sun' && !holidaySet.has(ymd)) {
      added++;
    }
  }
  return cur.toISOString();
}
