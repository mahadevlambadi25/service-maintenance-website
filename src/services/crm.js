// Internal CRM domain service (system of record for commercial CRM data).
//
// Reuses the existing customer tables (accounts = companies, contacts, properties, inquiries = leads)
// and adds opportunities, stage history, activities, follow-up tasks and in-app notifications.
// Every function here is dialect-neutral (SQLite in tests, Neon Postgres in staging/production).
import { ADMIN_DISPLAY_TZ, BUSINESS_TZ, SERVICE_FAMILIES } from '../config.js';
import { LEGACY_PROPERTY_TYPE_VALUES, PROPERTY_TYPE_OPTIONS, serviceLabel } from '../content/service-catalog.js';
import { generateUuid, sha256Hex } from '../lib/crypto.js';
import {
  addBusinessDaysPhoenix,
  formatDateTimeInTz,
  getDateKeyInTz,
  getTimeZoneAbbr,
  isValidTimeZone,
  normalizeUtcIso,
  phoenixLocalToUtcIso,
  tzDayBoundsToUtc,
  utcIsoToPhoenixInput,
} from '../lib/time.js';
import { cleanText, isValidEmail, isValidPhone, normalizePhone } from '../lib/validation.js';
import { recordAnalyticsEvent } from './analytics.js';
import { AREA_KIND, crmAccess, isEligibleForArea, leadArea } from './crm-access.js';

// ------------------------------------------------------------------
// Vocabulary
// ------------------------------------------------------------------
export const LEAD_STATUS_LABELS = {
  received: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  proposal_sent: 'Proposal Sent',
  negotiation: 'Negotiation',
  closed_won: 'Closed Won',
  closed_lost: 'Closed Lost',
  disqualified: 'Disqualified',
  resolved: 'Resolved',
};
export const ALL_LEAD_STATUSES = Object.keys(LEAD_STATUS_LABELS);
// Statuses a user may set directly on a lead. Later stages are driven by the opportunity.
export const MANUAL_LEAD_STATUSES = {
  new_business: ['received', 'contacted', 'qualified', 'disqualified'],
  existing_service: ['received', 'contacted', 'resolved'],
};
export const OPP_STAGES = ['qualified', 'proposal_sent', 'negotiation', 'closed_won', 'closed_lost'];
export const OPEN_OPP_STAGES = ['qualified', 'proposal_sent', 'negotiation'];
export const OPP_STAGE_LABELS = Object.fromEntries(OPP_STAGES.map((s) => [s, LEAD_STATUS_LABELS[s]]));

export const CLASSIFICATIONS = {
  valid: 'Valid Lead',
  existing_service: 'Existing Service',
  spam: 'Spam',
  job: 'Job Inquiry',
  vendor: 'Vendor',
  out_of_area: 'Out of Area',
  test: 'Test',
};
export const PRIORITIES = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const LEAD_SOURCES = {
  website_quote_form: 'Website: Request a Proposal',
  website_service_request: 'Website: Service Request',
  phone: 'Phone call',
  email: 'Email',
  referral: 'Referral',
  walk_in: 'In person',
  existing_customer: 'Existing customer',
  other: 'Other',
};
export const MANUAL_LEAD_SOURCES = ['phone', 'email', 'referral', 'walk_in', 'existing_customer', 'other'];
export const KIND_LABELS = { new_business: 'New Business', existing_service: 'Service Request' };
export const TEAM_LABELS = { sales: 'Sales', operations: 'Operations', review: 'Review Queue' };
export const LOST_REASONS = {
  price: 'Price Too High',
  competitor: 'Competitor Selected',
  not_interested: 'Customer Not Interested',
  no_response: 'No Response',
  service_unavailable: 'Service Not Available',
  timing: 'Timing / postponed',
  other: 'Other',
};
export const LEGACY_LOST_REASON_LABELS = {
  scope: 'Scope not a fit',
  not_qualified: 'Not qualified',
};
export const CONTACT_OUTCOMES = {
  connected: 'Connected',
  no_answer: 'No Answer',
  call_back_requested: 'Call Back Requested',
  email_sent: 'Email Sent',
  not_interested: 'Customer Not Interested',
};
export const PROPOSAL_STATUSES = ['draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired'];
export const PROPOSAL_STATUS_LABELS = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  accepted: 'Accepted',
  rejected: 'Rejected',
  expired: 'Expired',
};
export const HANDOVER_STATUSES = ['pending', 'acknowledged', 'completed'];
export const HANDOVER_STATUS_LABELS = {
  pending: 'Pending Ops Review',
  acknowledged: 'Acknowledged',
  completed: 'Handed Over',
};
export const ACTIVITY_TYPES = { note: 'Note', call: 'Phone call', meeting: 'Meeting', email: 'Email', system: 'System' };
export const MANUAL_ACTIVITY_TYPES = ['note', 'call', 'meeting', 'email'];
export const TASK_TYPES = { follow_up: 'Follow-up', call: 'Call', meeting: 'Meeting', email: 'Email', site_visit: 'Site visit', proposal: 'Proposal' };
export const CRM_PROPERTY_TYPES = [
  ...PROPERTY_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  { value: 'commercial', label: 'Commercial (unspecified)' },
  { value: 'not-sure', label: 'Not sure' },
  ...LEGACY_PROPERTY_TYPE_VALUES.map((v) => ({ value: v, label: 'Warehouse or industrial (legacy)' })),
];
const CRM_PROPERTY_TYPE_SET = new Set(CRM_PROPERTY_TYPES.map((o) => o.value));
const SERVICE_ID_SET = new Set(SERVICE_FAMILIES.map((s) => s.id));
const QUEUE_TEAM = {
  sales_estimating: 'sales',
  day_porter_sales: 'sales',
  operations_admin: 'operations',
  service_operations: 'operations',
  general_monitored: 'review',
};
export const TEAM_QUEUES = {
  sales: ['sales_estimating', 'day_porter_sales'],
  operations: ['operations_admin', 'service_operations'],
  review: ['general_monitored'],
};

export function resolveRouting(serviceFamily) {
  const found = SERVICE_FAMILIES.find((s) => s.id === serviceFamily);
  if (!found) return { queue: 'general_monitored', owner: 'Operations Administrator' };
  if (found.queue === 'day_porter_sales') return { queue: 'day_porter_sales', owner: 'Day Porter Manager / Sales' };
  if (found.queue === 'operations_admin') return { queue: 'operations_admin', owner: 'Operations Administrator' };
  if (found.queue === 'sales_estimating') return { queue: 'sales_estimating', owner: 'Sales / Estimating Queue' };
  return { queue: 'general_monitored', owner: 'Operations Administrator' };
}

export function leadTeam(inq) {
  if (inq.inquiry_kind === 'existing_service') return 'operations';
  return QUEUE_TEAM[inq.routing_queue] || 'review';
}

export function displayRef(prefix, id) {
  return `${prefix}-${String(id || '').replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function leadSource(inq) {
  if (inq.source) return inq.source;
  return inq.inquiry_kind === 'existing_service' ? 'website_service_request' : 'website_quote_form';
}

const SOURCE_SQL = `COALESCE(i.source, CASE WHEN i.inquiry_kind = 'existing_service' THEN 'website_service_request' ELSE 'website_quote_form' END)`;

export function parsePayload(inq) {
  try {
    return JSON.parse(inq?.payload_json || '{}') || {};
  } catch {
    return {};
  }
}

function fail(status, message, extra = {}) {
  return { ok: false, status, message, ...extra };
}

export function isUniqueViolation(err) {
  return String(err?.code || '') === '23505' || /UNIQUE constraint failed/i.test(String(err?.message || ''));
}

function str(v, max = 500) {
  return cleanText(v ?? '', max);
}

function optionalNumber(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: true, value: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 1e10) return { ok: false };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

function validDateOnly(raw) {
  const v = String(raw || '').trim();
  if (!v) return { ok: true, value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T12:00:00Z`).getTime())) return { ok: false };
  return { ok: true, value: v };
}

export function phoenixToday(now = new Date()) {
  return getDateKeyInTz(now, BUSINESS_TZ);
}

function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Resolves a date-range filter (calendar days in the target IANA timezone) into a UTC half-open interval. */
export function resolveDateRange({ preset = '', from = '', to = '', timeZone = ADMIN_DISPLAY_TZ } = {}, now = new Date()) {
  const tz = isValidTimeZone(timeZone) ? timeZone : ADMIN_DISPLAY_TZ;
  const tzAbbr = getTimeZoneAbbr(now, tz);
  const today = getDateKeyInTz(now, tz);
  let f = validDateOnly(from).value && /^\d{4}-\d{2}-\d{2}$/.test(String(from).trim()) ? String(from).trim() : '';
  let t = validDateOnly(to).value && /^\d{4}-\d{2}-\d{2}$/.test(String(to).trim()) ? String(to).trim() : '';
  let p = String(preset || '');
  if (!f && !t) {
    if (p === '7d') f = addDaysYmd(today, -6);
    else if (p === '30d') f = addDaysYmd(today, -29);
    else if (p === '90d') f = addDaysYmd(today, -89);
    else if (p === 'ytd') f = `${today.slice(0, 4)}-01-01`;
    else p = 'all';
    if (f) t = today;
  } else {
    p = 'custom';
  }
  if (f && t && f > t) [f, t] = [t, f];
  return {
    preset: p,
    from: f,
    to: t,
    timeZone: tz,
    tzAbbr,
    fromIso: f ? tzDayBoundsToUtc(f, tz).startIso : null,
    toIso: t ? tzDayBoundsToUtc(t, tz).endIso : null,
    label: f || t ? `${f || 'start'} to ${t || 'today'} (${tzAbbr} · ${tz})` : 'All time',
  };
}

function inRange(iso, range) {
  const norm = normalizeUtcIso(iso);
  if (!norm) return false;
  if (range.fromIso && norm < range.fromIso) return false;
  if (range.toIso && norm >= range.toIso) return false;
  return true;
}

// ------------------------------------------------------------------
// Users, audit-friendly helpers, activity, history, notifications
// ------------------------------------------------------------------
async function loadActiveStaff(db) {
  return db
    .prepare('SELECT user_id, full_name, email, role, extra_roles_json, crm_permissions_json, active FROM users WHERE active = 1 ORDER BY full_name')
    .all();
}

function worksAnyArea(u) {
  const a = crmAccess(u);
  return a.admin || a.areas.length > 0;
}

/**
 * Staff who can own CRM work. With an area ('sales' | 'service') only people allowed to work that area are returned
 * (Platform Administrators always qualify); without one, anyone who can work at least one area.
 */
export async function listCrmUsers(db, { area = null } = {}) {
  const rows = await loadActiveStaff(db);
  return rows
    .filter((u) => (area ? isEligibleForArea(u, area) : worksAnyArea(u)))
    .map((u) => {
      const a = crmAccess(u);
      return { user_id: u.user_id, full_name: u.full_name, admin: a.admin, areas: a.admin ? ['sales', 'service'] : a.areas };
    });
}

/**
 * Notification recipients for an area (client decision D6): people granted that area, optionally only those who may
 * assign leads. If nobody holds such a grant, Platform Administrators receive it so nothing is missed.
 */
export async function areaRecipients(db, area, { requireAssign = false } = {}) {
  const rows = await loadActiveStaff(db);
  const granted = rows.filter((u) => {
    const a = crmAccess(u);
    return !a.admin && a.areas.includes(area) && (!requireAssign || a.assign);
  });
  if (granted.length) return granted.map((u) => u.user_id);
  return rows.filter((u) => crmAccess(u).admin).map((u) => u.user_id);
}

/** System failures go to Platform Administrators only. */
export async function adminRecipients(db) {
  return (await loadActiveStaff(db)).filter((u) => crmAccess(u).admin).map((u) => u.user_id);
}

async function resolveAssignee(db, userId, area = null) {
  const id = String(userId || '').trim();
  if (!id) return { ok: true, user: null };
  const users = await listCrmUsers(db, { area });
  const user = users.find((u) => u.user_id === id);
  if (!user) return { ok: false };
  return { ok: true, user };
}

export async function logActivity(db, { type = 'system', subject, body = null, outcome = null, ctx = {}, actor = null, occurredAt = null }) {
  const nowIso = new Date().toISOString();
  const id = generateUuid();
  await db
    .prepare(
      `INSERT INTO crm_activities (activity_id, activity_type, subject, body, outcome, account_id, contact_id, property_id, inquiry_id, opportunity_id, actor_id, actor_name, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      type,
      String(subject).slice(0, 200),
      body ? String(body).slice(0, 4000) : null,
      outcome || null,
      ctx.account_id || null,
      ctx.contact_id || null,
      ctx.property_id || null,
      ctx.inquiry_id || null,
      ctx.opportunity_id || null,
      actor?.user_id || 'system',
      actor?.full_name || 'System',
      occurredAt || nowIso,
      nowIso
    );
  return id;
}

async function recordStageChange(db, { entityType, entityId, from, to, actor, note = null }) {
  if (from === to) return;
  await db
    .prepare(
      `INSERT INTO crm_stage_history (history_id, entity_type, entity_id, from_stage, to_stage, actor_id, actor_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(generateUuid(), entityType, entityId, from || null, to, actor?.user_id || 'system', actor?.full_name || 'System', note, new Date().toISOString());
}

/** Inserts one in-app notification per recipient; the (user_id, dedupe_key) unique key prevents duplicates. */
export async function notifyUsers(db, userIds, { type, title, body = null, link = null, dedupeKey }) {
  const nowIso = new Date().toISOString();
  const unique = Array.from(new Set((userIds || []).filter(Boolean)));
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO crm_notifications (notification_id, user_id, notification_type, title, body, link, dedupe_key, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  );
  for (const uid of unique) {
    await stmt.run(generateUuid(), uid, type, String(title).slice(0, 200), body ? String(body).slice(0, 500) : null, link, dedupeKey, nowIso);
  }
}


/** Records a funnel milestone once per lead (analytics event + milestone column), as before. */
export async function recordLeadMilestone(db, inquiry, stage, nowIso = new Date().toISOString()) {
  const map = {
    qualified: { eventName: 'qualified_lead', column: 'milestone_qualified_at' },
    proposal_sent: { eventName: 'proposal_sent', column: 'milestone_proposal_at' },
    closed_won: { eventName: 'closed_won', column: 'milestone_won_at' },
  };
  const info = map[stage];
  if (!info || inquiry.classification !== 'valid' || inquiry.inquiry_kind !== 'new_business') return null;
  const current = await db.prepare(`SELECT ${info.column} AS m FROM inquiries WHERE inquiry_id = ?`).get(inquiry.inquiry_id);
  if (!current || current.m) return null;
  let attr = {};
  try {
    attr = inquiry.attribution_json ? JSON.parse(inquiry.attribution_json) : {};
  } catch {
    attr = {};
  }
  const acq = attr.acquisition_utms && typeof attr.acquisition_utms === 'object' ? attr.acquisition_utms : attr;
  await recordAnalyticsEvent(db, {
    event_name: info.eventName,
    page_type: 'crm_pipeline',
    service_id: inquiry.service_family,
    acquisition_utm_source: acq.utm_source || null,
    acquisition_utm_medium: acq.utm_medium || null,
    acquisition_utm_campaign: acq.utm_campaign || null,
    acquisition_utm_content: acq.utm_content || null,
    consent_mode: 'first_party_crm',
  });
  await db.prepare(`UPDATE inquiries SET ${info.column} = ? WHERE inquiry_id = ?`).run(nowIso, inquiry.inquiry_id);
  return info.eventName;
}

/** Called inside the submission transaction: timeline entry + in-app notifications for a new lead. */
export async function onLeadCreated(db, { inquiryId, actor = null }) {
  const inq = await db
    .prepare(
      `SELECT i.inquiry_id, i.inquiry_kind, i.classification, i.account_id, i.contact_id, i.property_id, i.service_family, i.routing_queue, i.owner_user_id, i.source, a.organization_name
       FROM inquiries i LEFT JOIN accounts a ON a.account_id = i.account_id WHERE i.inquiry_id = ?`
    )
    .get(inquiryId);
  if (!inq) return;
  const ctx = { account_id: inq.account_id, contact_id: inq.contact_id, property_id: inq.property_id, inquiry_id: inq.inquiry_id };
  const src = LEAD_SOURCES[leadSource(inq)] || leadSource(inq);
  await logActivity(db, {
    type: 'system',
    subject: `${KIND_LABELS[inq.inquiry_kind] || 'Lead'} received (${src})`,
    body: `Routed to ${TEAM_LABELS[leadTeam(inq)]}: ${serviceLabel(inq.service_family)}.`,
    ctx,
    actor,
  });
  if (inq.classification === 'spam' || inq.classification === 'test') return;
  const ref = displayRef('L', inq.inquiry_id);
  // Unassigned leads go to the people responsible for that area; an assigned lead only to its owner.
  if (!inq.owner_user_id) {
    const recipients = (await areaRecipients(db, leadArea(inq))).filter((id) => id !== actor?.user_id);
    await notifyUsers(db, recipients, {
      type: 'new_inquiry',
      title: `New ${inq.inquiry_kind === 'existing_service' ? 'service request' : 'inquiry'} ${ref} (unassigned)`,
      body: `${inq.organization_name || 'Unknown company'} · ${serviceLabel(inq.service_family)} · ${TEAM_LABELS[leadTeam(inq)]}`,
      link: `/admin/crm/leads/${inq.inquiry_id}`,
      dedupeKey: `new_inquiry:${inq.inquiry_id}`,
    });
  }
  if (inq.owner_user_id && inq.owner_user_id !== actor?.user_id) {
    await notifyUsers(db, [inq.owner_user_id], {
      type: 'lead_assigned',
      title: `Lead ${ref} assigned to you`,
      body: inq.organization_name || '',
      link: `/admin/crm/leads/${inq.inquiry_id}`,
      dedupeKey: `lead_assigned:${inq.inquiry_id}:${inq.owner_user_id}`,
    });
  }
}

// ------------------------------------------------------------------
// Customer record resolution (validated matching; never merges by email domain)
// ------------------------------------------------------------------
export async function resolveCustomerRecords(
  tx,
  { company, verifiedOwnership = 0, name, email, phone, preferredMethod, siteLabel, cityOrZip, propertyType, propertyMatch = 'city_type', nowIso }
) {
  // Company: exact organization name (case-insensitive).
  let account = await tx.prepare('SELECT * FROM accounts WHERE LOWER(organization_name) = LOWER(?)').get(company);
  if (!account) {
    account = { account_id: generateUuid(), organization_name: company };
    await tx
      .prepare('INSERT INTO accounts (account_id, organization_name, verified_ownership, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(account.account_id, company, verifiedOwnership ? 1 : 0, nowIso, nowIso);
  }

  // Contact: exact validated email within the company, otherwise exact normalized phone within the company.
  const normPhone = normalizePhone(phone || '');
  let contact = null;
  if (email) {
    contact = await tx.prepare('SELECT * FROM contacts WHERE account_id = ? AND LOWER(email) = LOWER(?)').get(account.account_id, email);
  } else if (normPhone) {
    contact = await tx.prepare('SELECT * FROM contacts WHERE account_id = ? AND phone = ?').get(account.account_id, normPhone);
  }
  let contactCreated = false;
  if (!contact) {
    contact = { contact_id: generateUuid() };
    contactCreated = true;
    await tx
      .prepare(
        `INSERT INTO contacts (contact_id, account_id, name, email, phone, preferred_method, consent_marketing, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(contact.contact_id, account.account_id, name, email || null, normPhone || null, preferredMethod, nowIso, nowIso);
  }

  // Property: a new location never overwrites an existing property of the same customer.
  let property;
  if (propertyMatch === 'label') {
    property = await tx.prepare('SELECT * FROM properties WHERE account_id = ? AND LOWER(site_label) = LOWER(?)').get(account.account_id, siteLabel);
  } else {
    property = await tx
      .prepare('SELECT * FROM properties WHERE account_id = ? AND LOWER(city_or_zip) = LOWER(?) AND property_type = ?')
      .get(account.account_id, cityOrZip, propertyType);
  }
  if (!property) {
    property = { property_id: generateUuid() };
    await tx
      .prepare(
        `INSERT INTO properties (property_id, account_id, site_label, city_or_zip, property_type, primary_contact_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(property.property_id, account.account_id, siteLabel || cityOrZip, cityOrZip, propertyType, contact.contact_id, nowIso, nowIso);
  }
  return { account, contact, property, contactCreated, normPhone };
}

// ------------------------------------------------------------------
// Leads
// ------------------------------------------------------------------
const LEAD_SELECT = `SELECT i.*, a.organization_name AS org_name, c.name AS contact_name, c.email AS contact_email, c.phone AS contact_phone,
  p.site_label AS prop_label, p.city_or_zip AS prop_loc, p.property_type AS prop_type, u.full_name AS owner_name,
  o.opportunity_id AS opp_id, o.stage AS opp_stage
  FROM inquiries i
  LEFT JOIN accounts a ON a.account_id = i.account_id
  LEFT JOIN contacts c ON c.contact_id = i.contact_id
  LEFT JOIN properties p ON p.property_id = i.property_id
  LEFT JOIN users u ON u.user_id = i.owner_user_id
  LEFT JOIN crm_opportunities o ON o.inquiry_id = i.inquiry_id`;

function buildLeadWhere(filters = {}) {
  const where = [];
  const params = [];
  const q = String(filters.q || '').trim().toLowerCase();
  if (q) {
    const like = `%${q}%`;
    where.push(
      `(LOWER(i.inquiry_id) LIKE ? OR LOWER(COALESCE(a.organization_name, '')) LIKE ? OR LOWER(COALESCE(c.name, '')) LIKE ? OR LOWER(COALESCE(c.email, '')) LIKE ? OR COALESCE(c.phone, '') LIKE ? OR LOWER(COALESCE(p.city_or_zip, '')) LIKE ? OR LOWER(COALESCE(p.site_label, '')) LIKE ? OR LOWER(i.service_family) LIKE ?)`
    );
    const refQ = q.replace(/^l-/, '');
    params.push(`${refQ}%`, like, like, like, `%${q.replace(/[^0-9+]/g, '') || q}%`, like, like, like);
  }
  if (filters.status && ALL_LEAD_STATUSES.includes(filters.status)) {
    where.push('i.status = ?');
    params.push(filters.status);
  }
  if (filters.kind && KIND_LABELS[filters.kind]) {
    where.push('i.inquiry_kind = ?');
    params.push(filters.kind);
  }
  if (filters.team && TEAM_QUEUES[filters.team]) {
    if (filters.team === 'operations') {
      where.push(`(i.inquiry_kind = 'existing_service' OR i.routing_queue IN (?, ?))`);
      params.push(...TEAM_QUEUES.operations);
    } else {
      where.push(`i.inquiry_kind = 'new_business' AND i.routing_queue IN (${TEAM_QUEUES[filters.team].map(() => '?').join(', ')})`);
      params.push(...TEAM_QUEUES[filters.team]);
    }
  }
  if (filters.owner === 'unassigned') {
    where.push('i.owner_user_id IS NULL');
  } else if (filters.owner) {
    where.push('i.owner_user_id = ?');
    params.push(filters.owner);
  }
  if (filters.priority && PRIORITIES[filters.priority]) {
    where.push('i.priority = ?');
    params.push(filters.priority);
  }
  if (filters.source && LEAD_SOURCES[filters.source]) {
    where.push(`${SOURCE_SQL} = ?`);
    params.push(filters.source);
  }
  if (filters.classification === 'all') {
    // no filter
  } else if (filters.classification && CLASSIFICATIONS[filters.classification]) {
    where.push('i.classification = ?');
    params.push(filters.classification);
  } else {
    where.push(`i.classification NOT IN ('spam', 'test')`);
  }
  if (filters.account_id) {
    where.push('i.account_id = ?');
    params.push(filters.account_id);
  }
  if (filters.from || filters.to) {
    const r = resolveDateRange({ from: filters.from, to: filters.to, timeZone: filters.tz || ADMIN_DISPLAY_TZ });
    if (r.fromIso) {
      where.push('i.received_at >= ?');
      params.push(r.fromIso);
    }
    if (r.toIso) {
      where.push('i.received_at < ?');
      params.push(r.toIso);
    }
  }
  if (filters.scope) {
    where.push(filters.scope.sql);
    params.push(...filters.scope.params);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export async function listLeads(db, filters = {}, { page = 1, pageSize = 20 } = {}) {
  const { sql, params } = buildLeadWhere(filters);
  const countRow = await db
    .prepare(
      `SELECT COUNT(*) AS c FROM inquiries i
       LEFT JOIN accounts a ON a.account_id = i.account_id
       LEFT JOIN contacts c ON c.contact_id = i.contact_id
       LEFT JOIN properties p ON p.property_id = i.property_id ${sql}`
    )
    .get(...params);
  const total = Number(countRow?.c || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const items = await db
    .prepare(`${LEAD_SELECT} ${sql} ORDER BY i.received_at DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function getLead(db, inquiryId) {
  const lead = await db.prepare(`${LEAD_SELECT} WHERE i.inquiry_id = ?`).get(inquiryId);
  if (!lead) return null;
  const [attachments, opportunity, tasks, activities, history, proposals, handover] = await Promise.all([
    db
      .prepare('SELECT attachment_id, original_name, mime_type, byte_size, scan_state, created_at FROM inquiry_attachments WHERE inquiry_id = ? ORDER BY created_at')
      .all(inquiryId),
    db.prepare('SELECT * FROM crm_opportunities WHERE inquiry_id = ?').get(inquiryId),
    listTasks(db, { inquiry_id: inquiryId, status: 'all' }, { pageSize: 50 }).then((r) => r.items),
    listActivities(db, { inquiry_id: inquiryId }),
    db
      .prepare(`SELECT * FROM crm_stage_history WHERE entity_type = 'lead' AND entity_id = ? ORDER BY created_at DESC`)
      .all(inquiryId),
    listProposals(db, { inquiry_id: inquiryId }),
    db.prepare('SELECT * FROM crm_handovers WHERE inquiry_id = ?').get(inquiryId),
  ]);
  return { lead, payload: parsePayload(lead), attachments, opportunity: opportunity || null, tasks, activities, history, proposals, handover: handover || null };
}

async function loadLeadForUpdate(db, inquiryId) {
  return db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(inquiryId);
}

function leadCtx(inq) {
  return { account_id: inq.account_id, contact_id: inq.contact_id, property_id: inq.property_id, inquiry_id: inq.inquiry_id };
}

async function bumpLeadVersion(db, inq, expectedVersion, setSql, setParams, nowIso) {
  const hasVersion = expectedVersion !== undefined && expectedVersion !== null && String(expectedVersion) !== '';
  const res = await db
    .prepare(
      `UPDATE inquiries SET ${setSql}, crm_version = crm_version + 1, updated_at = ? WHERE inquiry_id = ?${hasVersion ? ' AND crm_version = ?' : ''}`
    )
    .run(...setParams, nowIso, inq.inquiry_id, ...(hasVersion ? [Number(expectedVersion)] : []));
  return Number(res?.changes || 0) === 1;
}

const STALE_MESSAGE = 'This record was changed by someone else since you opened it. Reload the page and try again.';

export async function assignLead(db, actor, inquiryId, { owner_user_id, version }) {
  return db.transaction(async (tx) => {
    const inq = await loadLeadForUpdate(tx, inquiryId);
    if (!inq) return fail(404, 'Lead not found.');
    const assignee = await resolveAssignee(tx, owner_user_id, leadArea(inq));
    if (!assignee.ok) return fail(400, 'Choose an active staff member who works on this type of lead.');
    const nextOwner = assignee.user?.user_id || null;
    if ((inq.owner_user_id || null) === nextOwner) return { ok: true, message: 'Owner unchanged.', changed: false };
    const nowIso = new Date().toISOString();
    const updated = await bumpLeadVersion(
      tx,
      inq,
      version,
      'owner_user_id = ?, assigned_at = ?, assigned_by = ?, assigned_by_name = ?',
      [nextOwner, nextOwner ? nowIso : null, nextOwner ? actor?.user_id || null : null, nextOwner ? actor?.full_name || 'System' : null],
      nowIso
    );
    if (!updated) return fail(409, STALE_MESSAGE);
    await logActivity(tx, {
      subject: nextOwner ? `Lead assigned to ${assignee.user.full_name}` : 'Lead unassigned',
      body: nextOwner ? `Assigned by ${actor?.full_name || 'System'}.` : `Unassigned by ${actor?.full_name || 'System'}.`,
      ctx: leadCtx(inq),
      actor,
    });
    if (nextOwner && nextOwner !== actor?.user_id) {
      const org = await tx.prepare('SELECT organization_name FROM accounts WHERE account_id = ?').get(inq.account_id);
      await notifyUsers(tx, [nextOwner], {
        type: 'lead_assigned',
        title: `Lead ${displayRef('L', inq.inquiry_id)} assigned to you`,
        body: org?.organization_name || '',
        link: `/admin/crm/leads/${inq.inquiry_id}`,
        dedupeKey: `lead_assigned:${inq.inquiry_id}:${nextOwner}:${nowIso}`,
      });
    }
    return { ok: true, message: nextOwner ? `Lead assigned to ${assignee.user.full_name}.` : 'Lead unassigned.', changed: true, previous: inq.owner_user_id, next: nextOwner };
  });
}

/**
 * Bulk assigns multiple leads to one active eligible employee (or unassigns them).
 * Never silently reassigns leads the actor lacks permission for; records per-lead activity & notification.
 */
export async function bulkAssignLeads(db, actor, { inquiry_ids = [], owner_user_id = '' }) {
  const rawIds = Array.isArray(inquiry_ids)
    ? inquiry_ids
    : String(inquiry_ids || '').split(',').map((s) => s.trim()).filter(Boolean);
  const uniqueIds = Array.from(new Set(rawIds.map((id) => String(id).trim()).filter(Boolean))).slice(0, 100);
  if (!uniqueIds.length) return fail(400, 'Select at least one lead to assign.');
  const assigned = [];
  const skipped = [];
  for (const id of uniqueIds) {
    const r = await assignLead(db, actor, id, { owner_user_id });
    if (r.ok && r.changed) assigned.push(id);
    else skipped.push({ id, reason: r.ok ? 'unchanged' : r.message });
  }
  return {
    ok: assigned.length > 0 || skipped.every((s) => s.reason === 'unchanged'),
    assigned,
    skipped,
    message: assigned.length
      ? `${assigned.length} lead${assigned.length === 1 ? '' : 's'} updated${skipped.length ? `, ${skipped.length} skipped` : ''}.`
      : 'No leads were changed.',
  };
}

/** Live employee-wise open lead counts for assignment oversight. */
export async function getEmployeeWorkload(db, { area = null } = {}) {
  const staff = await listCrmUsers(db, { area });
  const openPh = OPEN_LEAD_STATUSES.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT COALESCE(owner_user_id, '') AS uid, COUNT(*) AS cnt
       FROM inquiries
       WHERE classification NOT IN ('spam', 'test') AND status IN (${openPh})
       GROUP BY COALESCE(owner_user_id, '')`
    )
    .all(...OPEN_LEAD_STATUSES);
  const byUser = new Map(rows.map((r) => [r.uid, Number(r.cnt || 0)]));
  return {
    unassigned: byUser.get('') || 0,
    employees: staff.map((u) => ({ ...u, openLeads: byUser.get(u.user_id) || 0 })).sort((a, b) => a.openLeads - b.openLeads || a.full_name.localeCompare(b.full_name)),
  };
}

export async function updateLead(db, actor, inquiryId, fields) {
  return db.transaction(async (tx) => {
    const inq = await loadLeadForUpdate(tx, inquiryId);
    if (!inq) return fail(404, 'Lead not found.');
    const nextStatus = fields.status ? String(fields.status) : inq.status;
    const nextClass = fields.classification ? String(fields.classification) : inq.classification;
    const nextPriority = fields.priority ? String(fields.priority) : inq.priority || 'normal';
    if (!CLASSIFICATIONS[nextClass]) return fail(400, 'Invalid classification.');
    if (!PRIORITIES[nextPriority]) return fail(400, 'Invalid priority.');
    if (nextStatus !== inq.status) {
      const allowed = MANUAL_LEAD_STATUSES[inq.inquiry_kind] || MANUAL_LEAD_STATUSES.new_business;
      if (!allowed.includes(nextStatus)) return fail(400, 'That status cannot be set on this lead.');
      const opp = await tx.prepare('SELECT opportunity_id FROM crm_opportunities WHERE inquiry_id = ?').get(inq.inquiry_id);
      if (opp) return fail(409, 'This lead has an opportunity. Update the stage on the opportunity instead.');
    }
    const nowIso = new Date().toISOString();
    const contactedAt = inq.contacted_at || (nextStatus === 'contacted' ? nowIso : null);
    let nextServiceFamily = inq.service_family;
    let nextPayloadJson = inq.payload_json;
    const reqUpdates = [];
    if (fields.update_requirements === '1' || fields.update_requirements === true || fields.service_family !== undefined || fields.site_count !== undefined || fields.budget !== undefined || fields.desired_timing !== undefined || fields.property_details !== undefined || fields.description !== undefined || fields.property_type !== undefined) {
      const curPayload = parsePayload(inq);
      const nextPayload = { ...curPayload };
      if (fields.service_family !== undefined && fields.service_family !== '') {
        const svc = String(fields.service_family).trim();
        if (inq.inquiry_kind === 'new_business' && !SERVICE_ID_SET.has(svc)) return fail(400, 'Select a valid service.');
        if (svc !== inq.service_family) {
          nextServiceFamily = svc;
          nextPayload.service_needed = svc;
          reqUpdates.push('service');
        }
      }
      if (fields.property_type !== undefined && fields.property_type !== '') {
        const pt = String(fields.property_type).trim();
        if (!CRM_PROPERTY_TYPE_SET.has(pt)) return fail(400, 'Select a valid property type.');
        if (pt !== curPayload.property_type) {
          nextPayload.property_type = pt;
          reqUpdates.push('property type');
        }
      }
      if (fields.property_details !== undefined) {
        const pd = str(fields.property_details, 300);
        if (pd !== (curPayload.property_details || '')) {
          nextPayload.property_details = pd;
          reqUpdates.push('property details');
        }
      }
      if (fields.site_count !== undefined) {
        const rawCount = String(fields.site_count).trim();
        if (!rawCount) {
          if (curPayload.site_count !== undefined && curPayload.site_count !== '') {
            delete nextPayload.site_count;
            reqUpdates.push('site count');
          }
        } else {
          const n = Number(rawCount);
          if (!Number.isInteger(n) || n < 1 || n > 10000) return fail(400, 'Site count must be a whole number between 1 and 10,000.');
          if (Number(curPayload.site_count) !== n) {
            nextPayload.site_count = n;
            reqUpdates.push('site count');
          }
        }
      }
      if (fields.desired_timing !== undefined) {
        const dtVal = str(fields.desired_timing, 120);
        if (dtVal !== (curPayload.desired_timing || '')) {
          nextPayload.desired_timing = dtVal;
          reqUpdates.push('urgency');
        }
      }
      if (fields.budget !== undefined) {
        const rawBudget = String(fields.budget).trim();
        if (!rawBudget) {
          if (curPayload.budget !== undefined && curPayload.budget !== '') {
            delete nextPayload.budget;
            reqUpdates.push('budget');
          }
        } else {
          const bVal = str(rawBudget, 120);
          if (bVal !== (curPayload.budget || '')) {
            nextPayload.budget = bVal;
            reqUpdates.push('budget');
          }
        }
      }
      if (fields.description !== undefined) {
        const desc = str(fields.description, 4000);
        if (desc !== (curPayload.description || '')) {
          nextPayload.description = desc;
          reqUpdates.push('additional requirements');
        }
      }
      if (reqUpdates.length) nextPayloadJson = JSON.stringify(nextPayload);
    }
    const updated = await bumpLeadVersion(
      tx,
      inq,
      fields.version,
      'status = ?, classification = ?, priority = ?, contacted_at = ?, service_family = ?, payload_json = ?',
      [nextStatus, nextClass, nextPriority, contactedAt, nextServiceFamily, nextPayloadJson],
      nowIso
    );
    if (!updated) return fail(409, STALE_MESSAGE);
    const changes = [];
    if (nextStatus !== inq.status) {
      await recordStageChange(tx, { entityType: 'lead', entityId: inq.inquiry_id, from: inq.status, to: nextStatus, actor, note: str(fields.note, 500) || null });
      changes.push(`status ${LEAD_STATUS_LABELS[inq.status] || inq.status} → ${LEAD_STATUS_LABELS[nextStatus]}`);
    }
    if (nextClass !== inq.classification) changes.push(`classification → ${CLASSIFICATIONS[nextClass]}`);
    if (nextPriority !== (inq.priority || 'normal')) changes.push(`priority → ${PRIORITIES[nextPriority]}`);
    if (reqUpdates.length) changes.push(`requirements updated (${reqUpdates.join(', ')})`);
    let milestone = null;
    if (nextStatus === 'qualified') {
      milestone = await recordLeadMilestone(tx, { ...inq, classification: nextClass }, 'qualified', nowIso);
    }
    if (changes.length) {
      await logActivity(tx, { subject: `Lead updated: ${changes.join('; ')}`, body: str(fields.note, 2000) || null, ctx: leadCtx(inq), actor });
    }
    return { ok: true, message: changes.length ? (reqUpdates.length && changes.length === 1 ? 'Requirements updated.' : 'Lead updated.') : 'No changes to save.', changes, milestone, from: inq.status, to: nextStatus };
  });
}

export async function createManualLead(db, actor, fields) {
  const errors = {};
  const kind = fields.inquiry_kind === 'existing_service' ? 'existing_service' : 'new_business';
  const company = str(fields.company, 200);
  const name = str(fields.name, 100);
  const email = str(fields.email, 254).toLowerCase();
  const phone = str(fields.telephone, 40);
  const preferred = fields.preferred_contact_method === 'telephone' ? 'telephone' : 'email';
  const cityOrZip = str(fields.property_city_or_zip, 120);
  const siteLabel = str(fields.property_name, 160) || cityOrZip;
  const propertyType = String(fields.property_type || 'commercial');
  const service = String(fields.service_family || (kind === 'existing_service' ? 'existing-service' : 'not-sure'));
  const description = str(fields.description, 4000);
  const source = String(fields.source || '');
  const priority = String(fields.priority || 'normal');
  if (!company) errors.company = 'Enter the company or organization name.';
  if (!name) errors.name = 'Enter the contact name.';
  if (email && !isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (phone && !isValidPhone(phone)) errors.telephone = 'Enter a valid telephone number.';
  if (!email && !phone) errors.email = 'Enter an email address or telephone number.';
  if (preferred === 'email' && !email) errors.preferred_contact_method = 'Preferred method is email, so an email address is required.';
  if (preferred === 'telephone' && !phone) errors.preferred_contact_method = 'Preferred method is telephone, so a telephone number is required.';
  if (!cityOrZip) errors.property_city_or_zip = 'Enter the property city or ZIP.';
  if (!CRM_PROPERTY_TYPE_SET.has(propertyType)) errors.property_type = 'Select a valid property type.';
  if (kind === 'new_business' && !SERVICE_ID_SET.has(service)) errors.service_family = 'Select a valid service.';
  if (!description) errors.description = 'Describe the customer requirements.';
  if (!MANUAL_LEAD_SOURCES.includes(source)) errors.source = 'Select how this lead reached us.';
  if (!PRIORITIES[priority]) errors.priority = 'Select a valid priority.';
  const assignee = await resolveAssignee(db, fields.owner_user_id, kind === 'existing_service' ? 'service' : 'sales');
  if (!assignee.ok) errors.owner_user_id = 'Choose an active staff member who works on this type of lead.';
  if (Object.keys(errors).length) return fail(422, 'Please correct the highlighted fields.', { errors });

  const idemRaw = String(fields.idempotency_key || '').trim().slice(0, 100);
  const idempotencyKey = `manual:${idemRaw || generateUuid()}`;
  const payload = {
    name,
    company,
    email: email || '',
    telephone: phone || '',
    preferred_contact_method: preferred,
    service_needed: service,
    property_city_or_zip: cityOrZip,
    property_type: propertyType,
    property_name: siteLabel,
    description,
    entered_by_staff: true,
  };
  const payloadHash = sha256Hex(JSON.stringify({ kind, payload }));
  const existing = await db.prepare('SELECT inquiry_id, payload_hash FROM inquiries WHERE idempotency_key = ?').get(idempotencyKey);
  if (existing) {
    if (existing.payload_hash === payloadHash) return { ok: true, replay: true, inquiry_id: existing.inquiry_id, message: 'Lead already saved.' };
    return fail(409, 'This form was already submitted with different details. Reload the form to create another lead.');
  }
  const routing = kind === 'existing_service' ? { queue: 'service_operations', owner: 'Operations Queue' } : resolveRouting(service);
  const nowIso = new Date().toISOString();
  const inquiryId = generateUuid();
  try {
    await db.transaction(async (tx) => {
      const rec = await resolveCustomerRecords(tx, {
        company,
        verifiedOwnership: 0,
        name,
        email,
        phone,
        preferredMethod: preferred,
        siteLabel,
        cityOrZip,
        propertyType,
        propertyMatch: 'city_type',
        nowIso,
      });
      await tx
        .prepare(
          `INSERT INTO inquiries (
            inquiry_id, idempotency_key, payload_hash, inquiry_kind, classification, account_id, contact_id, property_id,
            service_family, routing_queue, assigned_owner, status, payload_json, attribution_json, sla_target_at, received_at, updated_at,
            owner_user_id, assigned_at, priority, source, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          inquiryId,
          idempotencyKey,
          payloadHash,
          kind,
          kind === 'existing_service' ? 'existing_service' : 'valid',
          rec.account.account_id,
          rec.contact.contact_id,
          rec.property.property_id,
          service,
          routing.queue,
          routing.owner,
          JSON.stringify(payload),
          addBusinessDaysPhoenix(new Date(nowIso), 1),
          nowIso,
          nowIso,
          assignee.user?.user_id || null,
          assignee.user ? nowIso : null,
          priority,
          source,
          actor?.user_id || null
        );
      await onLeadCreated(tx, { inquiryId, actor });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const again = await db.prepare('SELECT inquiry_id FROM inquiries WHERE idempotency_key = ?').get(idempotencyKey);
      if (again) return { ok: true, replay: true, inquiry_id: again.inquiry_id, message: 'Lead already saved.' };
    }
    throw err;
  }
  return { ok: true, inquiry_id: inquiryId, message: `Lead ${displayRef('L', inquiryId)} created.` };
}

// ------------------------------------------------------------------
// Opportunities
// ------------------------------------------------------------------
const OPP_SELECT = `SELECT o.*, a.organization_name AS org_name, c.name AS contact_name, c.email AS contact_email, c.phone AS contact_phone,
  p.site_label AS prop_label, p.city_or_zip AS prop_loc, u.full_name AS owner_name, i.status AS lead_status, i.owner_user_id AS lead_owner_user_id
  FROM crm_opportunities o
  LEFT JOIN accounts a ON a.account_id = o.account_id
  LEFT JOIN contacts c ON c.contact_id = o.contact_id
  LEFT JOIN properties p ON p.property_id = o.property_id
  LEFT JOIN users u ON u.user_id = o.owner_user_id
  LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id`;

export async function listOpportunities(db, filters = {}, { page = 1, pageSize = 20 } = {}) {
  const where = [];
  const params = [];
  const q = String(filters.q || '').trim().toLowerCase();
  if (q) {
    const like = `%${q}%`;
    where.push(`(LOWER(o.name) LIKE ? OR LOWER(COALESCE(a.organization_name, '')) LIKE ? OR LOWER(o.opportunity_id) LIKE ?)`);
    params.push(like, like, `${q.replace(/^o-/, '')}%`);
  }
  if (filters.stage === 'open') where.push(`o.stage IN ('qualified', 'proposal_sent', 'negotiation')`);
  else if (filters.stage && OPP_STAGES.includes(filters.stage)) {
    where.push('o.stage = ?');
    params.push(filters.stage);
  }
  if (filters.owner === 'unassigned') where.push('o.owner_user_id IS NULL');
  else if (filters.owner) {
    where.push('o.owner_user_id = ?');
    params.push(filters.owner);
  }
  if (filters.account_id) {
    where.push('o.account_id = ?');
    params.push(filters.account_id);
  }
  if (filters.contact_id) {
    where.push('o.contact_id = ?');
    params.push(filters.contact_id);
  }
  if (filters.property_id) {
    where.push('o.property_id = ?');
    params.push(filters.property_id);
  }
  if (filters.from || filters.to) {
    const r = resolveDateRange({ from: filters.from, to: filters.to, timeZone: filters.tz || ADMIN_DISPLAY_TZ });
    if (r.fromIso) {
      where.push('i.received_at >= ?');
      params.push(r.fromIso);
    }
    if (r.toIso) {
      where.push('i.received_at < ?');
      params.push(r.toIso);
    }
  }
  if (filters.scope) {
    where.push(filters.scope.sql);
    params.push(...filters.scope.params);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(
    (
      await db
        .prepare(`SELECT COUNT(*) AS c FROM crm_opportunities o LEFT JOIN accounts a ON a.account_id = o.account_id LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id ${whereSql}`)
        .get(...params)
    )?.c || 0
  );
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const items = await db
    .prepare(`${OPP_SELECT} ${whereSql} ORDER BY o.updated_at DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function getPipelineBoard(db, { owner = '', leadScope = null, oppScope = null } = {}) {
  const params = [];
  let ownerSql = '';
  if (oppScope) {
    ownerSql += ` AND ${oppScope.sql}`;
    params.push(...oppScope.params);
  }
  if (owner === 'unassigned') ownerSql += ' AND o.owner_user_id IS NULL';
  else if (owner) {
    ownerSql += ' AND o.owner_user_id = ?';
    params.push(owner);
  }
  const opps = await db.prepare(`${OPP_SELECT} WHERE 1 = 1${ownerSql} ORDER BY o.updated_at DESC`).all(...params);
  const leadParams = [];
  let leadOwnerSql = '';
  if (leadScope) {
    leadOwnerSql += ` AND ${leadScope.sql}`;
    leadParams.push(...leadScope.params);
  }
  if (owner === 'unassigned') leadOwnerSql += ' AND i.owner_user_id IS NULL';
  else if (owner) {
    leadOwnerSql += ' AND i.owner_user_id = ?';
    leadParams.push(owner);
  }
  const leads = await db
    .prepare(
      `${LEAD_SELECT} WHERE i.inquiry_kind = 'new_business' AND i.classification = 'valid' AND i.status IN ('received', 'contacted') AND o.opportunity_id IS NULL${leadOwnerSql}
       ORDER BY i.received_at DESC LIMIT 200`
    )
    .all(...leadParams);
  const closedCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
  return {
    columns: [
      { id: 'received', label: 'New', kind: 'lead', items: leads.filter((l) => l.status === 'received') },
      { id: 'contacted', label: 'Contacted', kind: 'lead', items: leads.filter((l) => l.status === 'contacted') },
      ...OPP_STAGES.map((s) => ({
        id: s,
        label: OPP_STAGE_LABELS[s],
        kind: 'opportunity',
        items: opps.filter((o) => o.stage === s && (OPEN_OPP_STAGES.includes(s) || (o.closed_at || o.updated_at) >= closedCutoff)),
      })),
    ],
  };
}

export async function getOpportunity(db, opportunityId) {
  const opp = await db.prepare(`${OPP_SELECT} WHERE o.opportunity_id = ?`).get(opportunityId);
  if (!opp) return null;
  const [history, tasks, activities, proposals, handover] = await Promise.all([
    db.prepare(`SELECT * FROM crm_stage_history WHERE entity_type = 'opportunity' AND entity_id = ? ORDER BY created_at DESC`).all(opportunityId),
    listTasks(db, { opportunity_id: opportunityId, status: 'all' }, { pageSize: 50 }).then((r) => r.items),
    listActivities(db, { opportunity_id: opportunityId }),
    listProposals(db, { opportunity_id: opportunityId }),
    db.prepare('SELECT * FROM crm_handovers WHERE opportunity_id = ?').get(opportunityId),
  ]);
  return { opportunity: opp, history, tasks, activities, proposals, handover: handover || null };
}

export async function createOpportunityFromLead(db, actor, inquiryId, fields = {}) {
  const value = optionalNumber(fields.estimated_value);
  if (!value.ok) return fail(400, 'Estimated value must be a non-negative number.');
  const closeDate = validDateOnly(fields.expected_close_date);
  if (!closeDate.ok) return fail(400, 'Expected closing date must be a valid date.');
  const assignee = await resolveAssignee(db, fields.owner_user_id, 'sales');
  if (!assignee.ok) return fail(400, 'Choose an active staff member who works on sales leads.');
  const nowIso = new Date().toISOString();
  try {
    return await db.transaction(async (tx) => {
      const inq = await loadLeadForUpdate(tx, inquiryId);
      if (!inq) return fail(404, 'Lead not found.');
      const existing = await tx.prepare('SELECT opportunity_id FROM crm_opportunities WHERE inquiry_id = ?').get(inquiryId);
      if (existing) {
        return { ok: true, existing: true, opportunity_id: existing.opportunity_id, message: 'An opportunity already exists for this lead.' };
      }
      if (inq.inquiry_kind !== 'new_business') return fail(400, 'Service requests from existing customers cannot become sales opportunities.');
      if (inq.classification !== 'valid') return fail(400, 'Only leads classified as Valid Lead can become opportunities.');
      if (inq.status === 'disqualified') return fail(400, 'Disqualified leads cannot become opportunities. Change the lead status first.');
      const account = await tx.prepare('SELECT organization_name FROM accounts WHERE account_id = ?').get(inq.account_id);
      const ownerId = assignee.user?.user_id || inq.owner_user_id || actor?.user_id || null;
      const oppId = generateUuid();
      const name = str(fields.name, 200) || `${account?.organization_name || 'Customer'} — ${serviceLabel(inq.service_family)}`;
      const description = str(fields.description, 4000) || parsePayload(inq).description || null;
      await tx
        .prepare(
          `INSERT INTO crm_opportunities (opportunity_id, inquiry_id, account_id, contact_id, property_id, name, description, service_family, owner_user_id, stage,
            estimated_value, expected_close_date, version, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'qualified', ?, ?, 0, ?, ?, ?)`
        )
        .run(
          oppId,
          inq.inquiry_id,
          inq.account_id,
          inq.contact_id,
          inq.property_id,
          name,
          description ? String(description).slice(0, 4000) : null,
          inq.service_family,
          ownerId,
          value.value,
          closeDate.value,
          actor?.user_id || null,
          nowIso,
          nowIso
        );
      await recordStageChange(tx, { entityType: 'opportunity', entityId: oppId, from: null, to: 'qualified', actor });
      if (inq.status !== 'qualified') {
        await tx
          .prepare('UPDATE inquiries SET status = ?, crm_version = crm_version + 1, updated_at = ? WHERE inquiry_id = ?')
          .run('qualified', nowIso, inq.inquiry_id);
        await recordStageChange(tx, { entityType: 'lead', entityId: inq.inquiry_id, from: inq.status, to: 'qualified', actor, note: 'Opportunity created' });
      }
      if (!inq.owner_user_id && ownerId) {
        await tx.prepare('UPDATE inquiries SET owner_user_id = ?, assigned_at = ? WHERE inquiry_id = ?').run(ownerId, nowIso, inq.inquiry_id);
      }
      const milestone = await recordLeadMilestone(tx, inq, 'qualified', nowIso);
      await logActivity(tx, {
        subject: `Opportunity ${displayRef('O', oppId)} created: ${name}`,
        ctx: { ...leadCtx(inq), opportunity_id: oppId },
        actor,
      });
      if (ownerId && ownerId !== actor?.user_id) {
        await notifyUsers(tx, [ownerId], {
          type: 'opportunity_assigned',
          title: `Opportunity ${displayRef('O', oppId)} assigned to you`,
          body: name,
          link: `/admin/crm/opportunities/${oppId}`,
          dedupeKey: `opp_assigned:${oppId}:${ownerId}`,
        });
      }
      return { ok: true, opportunity_id: oppId, milestone, message: `Opportunity ${displayRef('O', oppId)} created.` };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const again = await db.prepare('SELECT opportunity_id FROM crm_opportunities WHERE inquiry_id = ?').get(inquiryId);
      if (again) return { ok: true, existing: true, opportunity_id: again.opportunity_id, message: 'An opportunity already exists for this lead.' };
    }
    throw err;
  }
}

export async function updateOpportunity(db, actor, opportunityId, fields) {
  return db.transaction(async (tx) => {
    const opp = await tx.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(opportunityId);
    if (!opp) return fail(404, 'Opportunity not found.');
    const nextStage = fields.stage ? String(fields.stage) : opp.stage;
    if (!OPP_STAGES.includes(nextStage)) return fail(400, 'Invalid pipeline stage.');
    const name = fields.name !== undefined ? str(fields.name, 200) : opp.name;
    if (!name) return fail(400, 'Deal name is required.');
    const description = fields.description !== undefined ? str(fields.description, 4000) || null : opp.description;
    const value = fields.estimated_value !== undefined ? optionalNumber(fields.estimated_value) : { ok: true, value: opp.estimated_value };
    if (!value.ok) return fail(400, 'Estimated value must be a non-negative number.');
    const closeDate = fields.expected_close_date !== undefined ? validDateOnly(fields.expected_close_date) : { ok: true, value: opp.expected_close_date };
    if (!closeDate.ok) return fail(400, 'Expected closing date must be a valid date.');
    let ownerId = opp.owner_user_id;
    if (fields.owner_user_id !== undefined) {
      const assignee = await resolveAssignee(tx, fields.owner_user_id, 'sales');
      if (!assignee.ok) return fail(400, 'Choose an active staff member who works on sales leads.');
      ownerId = assignee.user?.user_id || null;
    }
    if (nextStage !== opp.stage && (opp.stage === 'closed_won' || opp.stage === 'closed_lost')) {
      return fail(409, 'This deal is already closed. An authorized manager must reopen it before changing its stage.');
    }
    let lostReason = opp.lost_reason;
    let lostDetail = opp.lost_reason_detail;
    if (nextStage === 'closed_lost') {
      lostReason = fields.lost_reason !== undefined ? String(fields.lost_reason || '') : opp.lost_reason;
      lostDetail = fields.lost_reason_detail !== undefined ? str(fields.lost_reason_detail, 500) || null : opp.lost_reason_detail;
      const reasons = await getLostReasons(tx);
      const keepExisting = Boolean(lostReason) && lostReason === opp.lost_reason && Boolean(reasons.labels[lostReason]);
      if (!reasons.active.some((r) => r.key === lostReason) && !keepExisting) return fail(400, 'Select a lost reason before closing the deal as lost.');
    } else {
      lostReason = null;
      lostDetail = null;
    }
    if (nextStage === 'closed_won' && !ownerId) return fail(400, 'Assign a deal owner before closing the deal as won.');
    if (nextStage === 'closed_won' && (value.value === null || value.value <= 0)) {
      return fail(400, 'Enter the final deal value (greater than 0) before marking the deal as Won.');
    }
    const nowIso = new Date().toISOString();
    const isClosed = nextStage === 'closed_won' || nextStage === 'closed_lost';
    const closedAt = isClosed ? (opp.stage === nextStage ? opp.closed_at || nowIso : nowIso) : null;
    const closedBy = isClosed ? (opp.stage === nextStage ? opp.closed_by || actor?.user_id || null : actor?.user_id || null) : null;
    const closedByName = isClosed ? (opp.stage === nextStage ? opp.closed_by_name || actor?.full_name || 'System' : actor?.full_name || 'System') : null;
    const wonValue = nextStage === 'closed_won' ? value.value : opp.won_value;
    const convertedAt = nextStage === 'closed_won' ? (opp.converted_at || nowIso) : opp.converted_at;
    const hasVersion = fields.version !== undefined && fields.version !== null && String(fields.version) !== '';
    const res = await tx
      .prepare(
        `UPDATE crm_opportunities SET name = ?, description = ?, owner_user_id = ?, stage = ?, estimated_value = ?, expected_close_date = ?,
           lost_reason = ?, lost_reason_detail = ?, closed_at = ?, closed_by = ?, closed_by_name = ?, won_value = ?, converted_at = ?, version = version + 1, updated_at = ?
         WHERE opportunity_id = ?${hasVersion ? ' AND version = ?' : ''}`
      )
      .run(name, description, ownerId, nextStage, value.value, closeDate.value, lostReason, lostDetail, closedAt, closedBy, closedByName, wonValue, convertedAt, nowIso, opp.opportunity_id, ...(hasVersion ? [Number(fields.version)] : []));
    if (Number(res?.changes || 0) !== 1) return fail(409, STALE_MESSAGE);

    // Transactional Won Lead -> Customer conversion + idempotent Operations handover record (never creates fake completed projects).
    let handoverCreated = false;
    if (nextStage === 'closed_won' && opp.stage !== 'closed_won') {
      if (opp.account_id) {
        const acct = await tx.prepare('SELECT converted_at FROM accounts WHERE account_id = ?').get(opp.account_id);
        if (acct && !acct.converted_at) {
          await tx
            .prepare('UPDATE accounts SET converted_from_inquiry_id = ?, converted_at = ?, final_deal_value = ?, owner_user_id = COALESCE(owner_user_id, ?), updated_at = ? WHERE account_id = ?')
            .run(opp.inquiry_id || null, nowIso, value.value, ownerId || null, nowIso, opp.account_id);
        }
      }
      const existingHo = await tx.prepare('SELECT handover_id FROM crm_handovers WHERE opportunity_id = ?').get(opp.opportunity_id);
      if (!existingHo) {
        const prop = opp.property_id ? await tx.prepare('SELECT site_label, city_or_zip, address FROM properties WHERE property_id = ?').get(opp.property_id) : null;
        const acceptedProp = await tx
          .prepare(`SELECT proposal_id, services_summary, amount FROM crm_proposals WHERE opportunity_id = ? ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'sent' THEN 1 ELSE 2 END, updated_at DESC LIMIT 1`)
          .get(opp.opportunity_id);
        const handoverId = generateUuid();
        await tx
          .prepare(
            `INSERT OR IGNORE INTO crm_handovers (handover_id, opportunity_id, inquiry_id, account_id, property_id, proposal_id, agreed_services, property_location, final_amount, special_requirements, important_notes, status, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
          )
          .run(
            handoverId,
            opp.opportunity_id,
            opp.inquiry_id || null,
            opp.account_id || null,
            opp.property_id || null,
            acceptedProp?.proposal_id || null,
            acceptedProp?.services_summary || serviceLabel(opp.service_family),
            prop ? Array.from(new Set([prop.site_label, prop.address, prop.city_or_zip].filter(Boolean))).join(' · ') : null,
            value.value,
            str(fields.note, 2000) || null,
            `Converted from deal ${displayRef('O', opp.opportunity_id)}${opp.inquiry_id ? ` / Lead ${displayRef('L', opp.inquiry_id)}` : ''}.`,
            actor?.user_id || null,
            nowIso,
            nowIso
          );
        handoverCreated = true;
        const opsRecipients = (await areaRecipients(tx, 'service')).filter((id) => id !== actor?.user_id);
        await notifyUsers(tx, opsRecipients, {
          type: 'service_handover',
          title: `Handover ready: ${name}`,
          body: `Deal won (${value.value}). Open the handover record to coordinate operations.`,
          link: `/admin/crm/opportunities/${opp.opportunity_id}#service-handover`,
          dedupeKey: `handover_ready:${opp.opportunity_id}`,
        });
      }
    }

    const ctx = { account_id: opp.account_id, contact_id: opp.contact_id, property_id: opp.property_id, inquiry_id: opp.inquiry_id, opportunity_id: opp.opportunity_id };
    const changes = [];
    let milestone = null;
    if (nextStage !== opp.stage) {
      await recordStageChange(tx, { entityType: 'opportunity', entityId: opp.opportunity_id, from: opp.stage, to: nextStage, actor, note: str(fields.note, 500) || null });
      changes.push(`stage ${OPP_STAGE_LABELS[opp.stage]} → ${OPP_STAGE_LABELS[nextStage]}`);
      if (opp.inquiry_id) {
        const inq = await tx.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(opp.inquiry_id);
        if (inq && inq.status !== nextStage) {
          await tx.prepare('UPDATE inquiries SET status = ?, crm_version = crm_version + 1, updated_at = ? WHERE inquiry_id = ?').run(nextStage, nowIso, inq.inquiry_id);
          await recordStageChange(tx, { entityType: 'lead', entityId: inq.inquiry_id, from: inq.status, to: nextStage, actor, note: 'Synced from opportunity' });
          // Keep the existing funnel analytics: a later milestone implies the earlier ones.
          const order = ['qualified', 'proposal_sent', 'closed_won'];
          const upto = nextStage === 'negotiation' ? 'proposal_sent' : nextStage;
          if (order.includes(upto)) {
            for (const m of order.slice(0, order.indexOf(upto) + 1)) {
              const ev = await recordLeadMilestone(tx, inq, m, nowIso);
              if (ev) milestone = ev;
            }
          }
        }
      }
      // Stage milestones go to the deal owner (assignment-based routing), not to everyone.
      if (['proposal_sent', 'closed_won', 'closed_lost'].includes(nextStage) && ownerId && ownerId !== actor?.user_id) {
        await notifyUsers(tx, [ownerId], {
          type: 'deal_stage',
          title: `${displayRef('O', opp.opportunity_id)} moved to ${OPP_STAGE_LABELS[nextStage]}`,
          body: name,
          link: `/admin/crm/opportunities/${opp.opportunity_id}`,
          dedupeKey: `deal_stage:${opp.opportunity_id}:${nextStage}:${Number(opp.version) + 1}`,
        });
      }
    }
    if (ownerId !== opp.owner_user_id) {
      changes.push('owner changed');
      if (ownerId && ownerId !== actor?.user_id) {
        await notifyUsers(tx, [ownerId], {
          type: 'opportunity_assigned',
          title: `Opportunity ${displayRef('O', opp.opportunity_id)} assigned to you`,
          body: name,
          link: `/admin/crm/opportunities/${opp.opportunity_id}`,
          dedupeKey: `opp_assigned:${opp.opportunity_id}:${ownerId}:${nowIso}`,
        });
      }
    }
    if (value.value !== opp.estimated_value) changes.push('estimated value updated');
    if (closeDate.value !== opp.expected_close_date) changes.push('expected closing date updated');
    if (name !== opp.name || description !== opp.description) changes.push('details updated');
    if (changes.length) {
      await logActivity(tx, {
        subject: `Opportunity updated: ${changes.join('; ')}`,
        body: nextStage === 'closed_lost' ? `Lost reason: ${(await getLostReasons(tx)).labels[lostReason] || lostReason}${lostDetail ? ` (${lostDetail})` : ''}` : str(fields.note, 2000) || null,
        ctx,
        actor,
      });
    }
    return { ok: true, message: changes.length ? (handoverCreated ? 'Deal marked Won! Customer converted and service handover created.' : 'Opportunity updated.') : 'No changes to save.', changes, milestone, from: opp.stage, to: nextStage, handoverCreated };
  });
}

/** Reopens a Closed Won / Closed Lost deal (authorized managers/admins only) while preserving full history. */
export async function reopenOpportunity(db, actor, opportunityId, { target_stage = 'qualified', note = '' } = {}) {
  if (!['qualified', 'negotiation'].includes(target_stage)) return fail(400, 'Choose Qualified or Negotiation as the target stage.');
  return db.transaction(async (tx) => {
    const opp = await tx.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(opportunityId);
    if (!opp) return fail(404, 'Opportunity not found.');
    if (opp.stage !== 'closed_won' && opp.stage !== 'closed_lost') return fail(409, 'Only closed deals can be reopened.');
    const nowIso = new Date().toISOString();
    const res = await tx
      .prepare(
        `UPDATE crm_opportunities SET stage = ?, lost_reason = NULL, lost_reason_detail = NULL, closed_at = NULL, closed_by = NULL, closed_by_name = NULL, version = version + 1, updated_at = ?
         WHERE opportunity_id = ? AND stage = ?`
      )
      .run(target_stage, nowIso, opp.opportunity_id, opp.stage);
    if (Number(res?.changes || 0) !== 1) return fail(409, STALE_MESSAGE);
    await recordStageChange(tx, { entityType: 'opportunity', entityId: opp.opportunity_id, from: opp.stage, to: target_stage, actor, note: str(note, 500) || 'Deal reopened by manager' });
    if (opp.inquiry_id) {
      const inq = await tx.prepare('SELECT status FROM inquiries WHERE inquiry_id = ?').get(opp.inquiry_id);
      if (inq) {
        await tx.prepare('UPDATE inquiries SET status = ?, crm_version = crm_version + 1, updated_at = ? WHERE inquiry_id = ?').run(target_stage, nowIso, opp.inquiry_id);
        await recordStageChange(tx, { entityType: 'lead', entityId: opp.inquiry_id, from: inq.status, to: target_stage, actor, note: 'Deal reopened by manager' });
      }
    }
    await logActivity(tx, {
      subject: `Deal reopened: ${OPP_STAGE_LABELS[opp.stage]} → ${OPP_STAGE_LABELS[target_stage]}`,
      body: str(note, 1000) || null,
      ctx: { account_id: opp.account_id, contact_id: opp.contact_id, property_id: opp.property_id, inquiry_id: opp.inquiry_id, opportunity_id: opp.opportunity_id },
      actor,
    });
    return { ok: true, message: `Deal reopened to ${OPP_STAGE_LABELS[target_stage]}.`, from: opp.stage, to: target_stage };
  });
}

// ------------------------------------------------------------------
// Proposals (manual evidence-based tracking; never fakes views or acceptances)
// ------------------------------------------------------------------
export async function listProposals(db, filter = {}) {
  const where = [];
  const params = [];
  if (filter.inquiry_id) {
    where.push('pr.inquiry_id = ?');
    params.push(filter.inquiry_id);
  }
  if (filter.opportunity_id) {
    where.push('pr.opportunity_id = ?');
    params.push(filter.opportunity_id);
  }
  if (filter.status && PROPOSAL_STATUSES.includes(filter.status)) {
    where.push('pr.status = ?');
    params.push(filter.status);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT pr.*, a.organization_name AS org_name
       FROM crm_proposals pr
       LEFT JOIN accounts a ON a.account_id = pr.account_id
       ${whereSql}
       ORDER BY pr.updated_at DESC, pr.created_at DESC`
    )
    .all(...params);
}

export async function createProposal(db, actor, fields = {}) {
  const title = str(fields.title, 200);
  if (!title) return fail(400, 'Enter a proposal title.');
  const amount = optionalNumber(fields.amount);
  if (!amount.ok || amount.value === null) return fail(400, 'Enter a valid non-negative proposal amount.');
  const proposalDate = validDateOnly(fields.proposal_date);
  if (!proposalDate.ok) return fail(400, 'Proposal date must be a valid date.');
  const validUntil = validDateOnly(fields.valid_until);
  if (!validUntil.ok) return fail(400, 'Expiry date must be a valid date.');
  if (proposalDate.value && validUntil.value && validUntil.value < proposalDate.value) {
    return fail(400, 'Expiry date must be on or after the proposal date.');
  }
  const status = String(fields.status || 'draft');
  if (!PROPOSAL_STATUSES.includes(status)) return fail(400, 'Invalid proposal status.');
  const ctx = await resolveRelatedContext(db, fields);
  if (!ctx || (!ctx.inquiry_id && !ctx.opportunity_id)) return fail(404, 'Link the proposal to an existing lead or opportunity.');
  const nowIso = new Date().toISOString();
  const proposalId = generateUuid();
  await db.transaction(async (tx) => {
    await tx
      .prepare(
        `INSERT INTO crm_proposals (proposal_id, inquiry_id, opportunity_id, account_id, title, amount, services_summary, proposal_date, valid_until, status, notes, sent_at, responded_at, created_by, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        proposalId,
        ctx.inquiry_id || null,
        ctx.opportunity_id || null,
        ctx.account_id || null,
        title,
        amount.value,
        str(fields.services_summary, 2000) || null,
        proposalDate.value || getDateKeyInTz(nowIso, BUSINESS_TZ),
        validUntil.value || null,
        status,
        str(fields.notes, 2000) || null,
        status === 'sent' ? nowIso : null,
        ['accepted', 'rejected', 'expired'].includes(status) ? nowIso : null,
        actor?.user_id || null,
        actor?.full_name || 'System',
        nowIso,
        nowIso
      );
    await logActivity(tx, {
      subject: `Proposal created (${PROPOSAL_STATUS_LABELS[status]}): ${title} ($${amount.value.toLocaleString('en-US')})`,
      body: str(fields.services_summary, 1000) || null,
      ctx,
      actor,
    });
    if (status === 'sent' && ctx.inquiry_id) {
      const inq = await tx.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(ctx.inquiry_id);
      if (inq) {
        await recordLeadMilestone(tx, inq, 'qualified', nowIso);
        await recordLeadMilestone(tx, inq, 'proposal_sent', nowIso);
      }
    }
  });
  return { ok: true, proposal_id: proposalId, ctx, message: `Proposal "${title}" saved as ${PROPOSAL_STATUS_LABELS[status]}.` };
}

export async function updateProposal(db, actor, proposalId, fields = {}) {
  return db.transaction(async (tx) => {
    const existing = await tx.prepare('SELECT * FROM crm_proposals WHERE proposal_id = ?').get(proposalId);
    if (!existing) return fail(404, 'Proposal not found.');
    const nextStatus = fields.status ? String(fields.status) : existing.status;
    if (!PROPOSAL_STATUSES.includes(nextStatus)) return fail(400, 'Invalid proposal status.');
    const amount = fields.amount !== undefined ? optionalNumber(fields.amount) : { ok: true, value: existing.amount };
    if (!amount.ok || amount.value === null) return fail(400, 'Enter a valid non-negative proposal amount.');
    const title = fields.title !== undefined ? str(fields.title, 200) : existing.title;
    if (!title) return fail(400, 'Proposal title is required.');
    const proposalDate = fields.proposal_date !== undefined ? validDateOnly(fields.proposal_date) : { ok: true, value: existing.proposal_date };
    const validUntil = fields.valid_until !== undefined ? validDateOnly(fields.valid_until) : { ok: true, value: existing.valid_until };
    if (!proposalDate.ok || !validUntil.ok) return fail(400, 'Enter valid proposal and expiry dates.');
    if (proposalDate.value && validUntil.value && validUntil.value < proposalDate.value) return fail(400, 'Expiry date must be on or after the proposal date.');
    const nowIso = new Date().toISOString();
    const sentAt = existing.sent_at || (nextStatus === 'sent' ? nowIso : null);
    const respondedAt = existing.responded_at || (['accepted', 'rejected', 'expired'].includes(nextStatus) ? nowIso : null);
    const servicesSummary = fields.services_summary !== undefined ? str(fields.services_summary, 2000) || null : existing.services_summary;
    const notes = fields.notes !== undefined ? str(fields.notes, 2000) || null : existing.notes;
    await tx
      .prepare(
        `UPDATE crm_proposals SET title = ?, amount = ?, services_summary = ?, proposal_date = ?, valid_until = ?, status = ?, notes = ?, sent_at = ?, responded_at = ?, updated_at = ?
         WHERE proposal_id = ?`
      )
      .run(title, amount.value, servicesSummary, proposalDate.value, validUntil.value, nextStatus, notes, sentAt, respondedAt, nowIso, proposalId);
    const ctx = { account_id: existing.account_id, inquiry_id: existing.inquiry_id, opportunity_id: existing.opportunity_id };
    if (nextStatus !== existing.status) {
      await logActivity(tx, {
        subject: `Proposal status changed: ${PROPOSAL_STATUS_LABELS[existing.status]} → ${PROPOSAL_STATUS_LABELS[nextStatus]} (${title})`,
        body: notes || null,
        ctx,
        actor,
      });
      if (nextStatus === 'sent' && existing.inquiry_id) {
        const inq = await tx.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(existing.inquiry_id);
        if (inq) {
          await recordLeadMilestone(tx, inq, 'qualified', nowIso);
          await recordLeadMilestone(tx, inq, 'proposal_sent', nowIso);
        }
        if (existing.opportunity_id) {
          const opp = await tx.prepare('SELECT stage FROM crm_opportunities WHERE opportunity_id = ?').get(existing.opportunity_id);
          if (opp && opp.stage === 'qualified') {
            await tx.prepare(`UPDATE crm_opportunities SET stage = 'proposal_sent', version = version + 1, updated_at = ? WHERE opportunity_id = ?`).run(nowIso, existing.opportunity_id);
            await recordStageChange(tx, { entityType: 'opportunity', entityId: existing.opportunity_id, from: 'qualified', to: 'proposal_sent', actor, note: `Proposal sent: ${title}` });
          }
        }
      }
    }
    return { ok: true, proposal_id: proposalId, ctx, status: nextStatus, message: `Proposal updated (${PROPOSAL_STATUS_LABELS[nextStatus]}).` };
  });
}

// ------------------------------------------------------------------
// Service Handovers (keeps sales & operations separate; no fake projects created)
// ------------------------------------------------------------------
export async function listHandovers(db, { status = '' } = {}) {
  const where = status && HANDOVER_STATUSES.includes(status) ? 'WHERE h.status = ?' : '';
  const params = where ? [status] : [];
  return db
    .prepare(
      `SELECT h.*, a.organization_name AS org_name, o.name AS opp_name, o.stage AS opp_stage, u.full_name AS ops_name
       FROM crm_handovers h
       LEFT JOIN accounts a ON a.account_id = h.account_id
       LEFT JOIN crm_opportunities o ON o.opportunity_id = h.opportunity_id
       LEFT JOIN users u ON u.user_id = h.ops_contact_user_id
       ${where}
       ORDER BY h.updated_at DESC, h.created_at DESC`
    )
    .all(...params);
}

export async function saveHandover(db, actor, opportunityId, fields = {}) {
  return db.transaction(async (tx) => {
    const opp = await tx.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(opportunityId);
    if (!opp) return fail(404, 'Opportunity not found.');
    const existing = await tx.prepare('SELECT * FROM crm_handovers WHERE opportunity_id = ?').get(opportunityId);
    const nextStatus = fields.status ? String(fields.status) : existing?.status || 'pending';
    if (!HANDOVER_STATUSES.includes(nextStatus)) return fail(400, 'Invalid handover status.');
    let opsUser = null;
    if (fields.ops_contact_user_id !== undefined) {
      const res = await resolveAssignee(tx, fields.ops_contact_user_id, 'service');
      if (!res.ok) return fail(400, 'Select an active operations/service staff member.');
      opsUser = res.user;
    }
    const nowIso = new Date().toISOString();
    const agreedServices = fields.agreed_services !== undefined ? str(fields.agreed_services, 2000) || null : existing?.agreed_services || serviceLabel(opp.service_family);
    const propertyLocation = fields.property_location !== undefined ? str(fields.property_location, 500) || null : existing?.property_location || null;
    const specialReqs = fields.special_requirements !== undefined ? str(fields.special_requirements, 2000) || null : existing?.special_requirements || null;
    const importantNotes = fields.important_notes !== undefined ? str(fields.important_notes, 2000) || null : existing?.important_notes || null;
    const opsUserId = opsUser ? opsUser.user_id : (fields.ops_contact_user_id === '' ? null : existing?.ops_contact_user_id || null);
    const opsUserName = opsUser ? opsUser.full_name : (fields.ops_contact_user_id === '' ? null : existing?.ops_contact_name || null);
    if (existing) {
      await tx
        .prepare(
          `UPDATE crm_handovers SET agreed_services = ?, property_location = ?, special_requirements = ?, important_notes = ?, ops_contact_user_id = ?, ops_contact_name = ?, status = ?, updated_at = ?
           WHERE opportunity_id = ?`
        )
        .run(agreedServices, propertyLocation, specialReqs, importantNotes, opsUserId, opsUserName, nextStatus, nowIso, opportunityId);
    } else {
      await tx
        .prepare(
          `INSERT INTO crm_handovers (handover_id, opportunity_id, inquiry_id, account_id, property_id, agreed_services, property_location, final_amount, special_requirements, important_notes, ops_contact_user_id, ops_contact_name, status, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(generateUuid(), opportunityId, opp.inquiry_id || null, opp.account_id || null, opp.property_id || null, agreedServices, propertyLocation, opp.won_value ?? opp.estimated_value ?? null, specialReqs, importantNotes, opsUserId, opsUserName, nextStatus, actor?.user_id || null, nowIso, nowIso);
    }
    await logActivity(tx, {
      subject: `Service handover updated (${HANDOVER_STATUS_LABELS[nextStatus]})`,
      body: opsUserName ? `Operations contact: ${opsUserName}.` : null,
      ctx: { account_id: opp.account_id, contact_id: opp.contact_id, property_id: opp.property_id, inquiry_id: opp.inquiry_id, opportunity_id: opp.opportunity_id },
      actor,
    });
    if (opsUserId && opsUserId !== existing?.ops_contact_user_id && opsUserId !== actor?.user_id) {
      await notifyUsers(tx, [opsUserId], {
        type: 'service_handover',
        title: `Service handover assigned: ${opp.name}`,
        body: agreedServices || '',
        link: `/admin/crm/opportunities/${opportunityId}#service-handover`,
        dedupeKey: `handover_assigned:${opportunityId}:${opsUserId}:${nowIso}`,
      });
    }
    return { ok: true, message: `Service handover saved (${HANDOVER_STATUS_LABELS[nextStatus]}).` };
  });
}

// ------------------------------------------------------------------
// Activities and follow-up tasks
// ------------------------------------------------------------------
export async function listActivities(db, filter = {}, limit = 100) {
  const keys = ['inquiry_id', 'opportunity_id', 'account_id', 'contact_id', 'property_id'];
  const key = keys.find((k) => filter[k]);
  const whereSql = key ? `WHERE ${key} = ?` : '';
  return db
    .prepare(`SELECT * FROM crm_activities ${whereSql} ORDER BY occurred_at DESC, created_at DESC LIMIT ?`)
    .all(...(key ? [filter[key]] : []), limit);
}

/** Builds the full record context (company/contact/property/lead/opportunity) for a related record. */
async function resolveRelatedContext(db, fields) {
  const ctx = {};
  if (fields.opportunity_id) {
    const o = await db.prepare('SELECT * FROM crm_opportunities WHERE opportunity_id = ?').get(fields.opportunity_id);
    if (!o) return null;
    Object.assign(ctx, { opportunity_id: o.opportunity_id, inquiry_id: o.inquiry_id, account_id: o.account_id, contact_id: o.contact_id, property_id: o.property_id });
  } else if (fields.inquiry_id) {
    const i = await db.prepare('SELECT * FROM inquiries WHERE inquiry_id = ?').get(fields.inquiry_id);
    if (!i) return null;
    Object.assign(ctx, leadCtx(i));
    const o = await db.prepare('SELECT opportunity_id FROM crm_opportunities WHERE inquiry_id = ?').get(i.inquiry_id);
    if (o) ctx.opportunity_id = o.opportunity_id;
  } else if (fields.contact_id) {
    const c = await db.prepare('SELECT * FROM contacts WHERE contact_id = ?').get(fields.contact_id);
    if (!c) return null;
    Object.assign(ctx, { contact_id: c.contact_id, account_id: c.account_id });
  } else if (fields.property_id) {
    const p = await db.prepare('SELECT * FROM properties WHERE property_id = ?').get(fields.property_id);
    if (!p) return null;
    Object.assign(ctx, { property_id: p.property_id, account_id: p.account_id });
  } else if (fields.account_id) {
    const a = await db.prepare('SELECT account_id FROM accounts WHERE account_id = ?').get(fields.account_id);
    if (!a) return null;
    ctx.account_id = a.account_id;
  } else {
    return null;
  }
  return ctx;
}

export async function addActivity(db, actor, fields) {
  const type = String(fields.activity_type || 'note');
  if (!MANUAL_ACTIVITY_TYPES.includes(type)) return fail(400, 'Choose note, phone call, meeting or email.');
  const subject = str(fields.subject, 200) || ACTIVITY_TYPES[type];
  const body = str(fields.body, 4000);
  if (!body) return fail(400, 'Enter the details of the activity.');
  let occurredAt = null;
  if (fields.occurred_at) {
    occurredAt = phoenixLocalToUtcIso(fields.occurred_at);
    if (!occurredAt) return fail(400, 'Enter a valid date and time.');
    if (occurredAt > new Date(Date.now() + 5 * 60_000).toISOString()) return fail(400, 'Activities record what already happened; schedule a follow-up for future work.');
  }
  const outcome = fields.outcome ? String(fields.outcome).trim() : null;
  if (outcome && !CONTACT_OUTCOMES[outcome]) return fail(400, 'Select a valid contact outcome.');
  const ctx = await resolveRelatedContext(db, fields);
  if (!ctx) return fail(404, 'The related CRM record was not found.');
  const id = await logActivity(db, { type, subject, body, outcome, ctx, actor, occurredAt });
  if (outcome && ctx.inquiry_id) {
    await db.prepare(`UPDATE inquiries SET contacted_at = COALESCE(contacted_at, ?), updated_at = ? WHERE inquiry_id = ?`).run(occurredAt || new Date().toISOString(), new Date().toISOString(), ctx.inquiry_id);
  }
  return { ok: true, activity_id: id, ctx, outcome, message: `${ACTIVITY_TYPES[type]} recorded.` };
}

export async function listTasks(db, filters = {}, { page = 1, pageSize = 25 } = {}) {
  const where = [];
  const params = [];
  const nowIso = new Date().toISOString();
  const status = filters.status || 'open';
  if (status === 'overdue') {
    where.push(`t.status = 'open' AND t.due_at < ?`);
    params.push(nowIso);
  } else if (status === 'due_today') {
    const todayKey = getDateKeyInTz(nowIso, ADMIN_DISPLAY_TZ);
    const bounds = tzDayBoundsToUtc(todayKey, ADMIN_DISPLAY_TZ);
    where.push(`t.status = 'open' AND t.due_at >= ? AND t.due_at < ?`);
    params.push(bounds.startIso, bounds.endIso);
  } else if (status === 'upcoming') {
    where.push(`t.status = 'open' AND t.due_at >= ?`);
    params.push(nowIso);
  } else if (status === 'open' || status === 'completed' || status === 'cancelled') {
    where.push('t.status = ?');
    params.push(status);
  }
  if (filters.assignee === 'unassigned') where.push('t.assigned_user_id IS NULL');
  else if (filters.assignee) {
    where.push('t.assigned_user_id = ?');
    params.push(filters.assignee);
  }
  for (const k of ['inquiry_id', 'opportunity_id', 'account_id', 'contact_id', 'property_id']) {
    if (filters[k]) {
      where.push(`t.${k} = ?`);
      params.push(filters[k]);
    }
  }
  if (filters.from || filters.to) {
    const r = resolveDateRange({ from: filters.from, to: filters.to, timeZone: filters.tz || ADMIN_DISPLAY_TZ });
    if (r.fromIso) {
      where.push('t.due_at >= ?');
      params.push(r.fromIso);
    }
    if (r.toIso) {
      where.push('t.due_at < ?');
      params.push(r.toIso);
    }
  }
  if (filters.scope) {
    where.push(filters.scope.sql);
    params.push(...filters.scope.params);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_tasks t ${whereSql}`).get(...params))?.c || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const order = status === 'completed' ? 't.completed_at DESC' : 't.due_at ASC';
  const items = await db
    .prepare(
      `SELECT t.*, u.full_name AS assignee_name, a.organization_name AS org_name
       FROM crm_tasks t
       LEFT JOIN users u ON u.user_id = t.assigned_user_id
       LEFT JOIN accounts a ON a.account_id = t.account_id
       ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function createTask(db, actor, fields) {
  const title = str(fields.title, 200);
  if (!title) return fail(400, 'Enter what needs to be done.');
  const dueAt = phoenixLocalToUtcIso(fields.due_at);
  if (!dueAt) return fail(400, 'Enter a valid due date and time (America/Phoenix).');
  const priority = String(fields.priority || 'normal');
  if (!PRIORITIES[priority]) return fail(400, 'Invalid priority.');
  const taskType = String(fields.task_type || 'follow_up');
  if (!TASK_TYPES[taskType]) return fail(400, 'Invalid follow-up type.');
  const ctx = await resolveRelatedContext(db, fields);
  if (!ctx) return fail(404, 'Link the follow-up to an existing lead, opportunity, company, contact or property.');
  // The assignee must be able to work the related lead's area (any CRM worker for company/contact/property follow-ups).
  let area = null;
  if (ctx.inquiry_id) area = leadArea(await db.prepare('SELECT inquiry_kind FROM inquiries WHERE inquiry_id = ?').get(ctx.inquiry_id));
  const assignee = await resolveAssignee(db, fields.assigned_user_id || actor?.user_id, area);
  if (!assignee.ok || !assignee.user) return fail(400, 'Choose an active staff member who works on this record.');
  const nowIso = new Date().toISOString();
  const taskId = generateUuid();
  await db.transaction(async (tx) => {
    await tx
      .prepare(
        `INSERT INTO crm_tasks (task_id, title, description, task_type, priority, status, due_at, assigned_user_id, account_id, contact_id, property_id, inquiry_id, opportunity_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        taskId,
        title,
        str(fields.description, 2000) || null,
        taskType,
        priority,
        dueAt,
        assignee.user.user_id,
        ctx.account_id || null,
        ctx.contact_id || null,
        ctx.property_id || null,
        ctx.inquiry_id || null,
        ctx.opportunity_id || null,
        actor?.user_id || null,
        nowIso,
        nowIso
      );
    await logActivity(tx, {
      subject: `Follow-up scheduled: ${title} (due ${utcIsoToPhoenixInput(dueAt).replace('T', ' ')} America/Phoenix, ${assignee.user.full_name})`,
      ctx,
      actor,
    });
    if (assignee.user.user_id !== actor?.user_id) {
      await notifyUsers(tx, [assignee.user.user_id], {
        type: 'task_assigned',
        title: `Follow-up assigned to you: ${title}`,
        body: `Due ${utcIsoToPhoenixInput(dueAt).replace('T', ' ')} (America/Phoenix)`,
        link: '/admin/crm/follow-ups?status=open&assignee=me',
        dedupeKey: `task_assigned:${taskId}`,
      });
    }
  });
  return { ok: true, task_id: taskId, ctx, message: 'Follow-up scheduled.' };
}

export async function setTaskStatus(db, actor, taskId, nextStatus, note = '') {
  if (!['completed', 'cancelled', 'open'].includes(nextStatus)) return fail(400, 'Invalid follow-up status.');
  return db.transaction(async (tx) => {
    const task = await tx.prepare('SELECT * FROM crm_tasks WHERE task_id = ?').get(taskId);
    if (!task) return fail(404, 'Follow-up not found.');
    const nowIso = new Date().toISOString();
    const fromStatus = nextStatus === 'open' ? ['completed', 'cancelled'] : ['open'];
    const res = await tx
      .prepare(
        `UPDATE crm_tasks SET status = ?, completed_at = ?, completed_by = ?, completion_note = ?, updated_at = ?
         WHERE task_id = ? AND status IN (${fromStatus.map(() => '?').join(', ')})`
      )
      .run(
        nextStatus,
        nextStatus === 'open' ? null : nowIso,
        nextStatus === 'open' ? null : actor?.user_id || null,
        nextStatus === 'open' ? null : str(note, 1000) || null,
        nowIso,
        taskId,
        ...fromStatus
      );
    if (Number(res?.changes || 0) !== 1) return fail(409, `This follow-up is already ${task.status}.`);
    const verb = { completed: 'completed', cancelled: 'cancelled', open: 'reopened' }[nextStatus];
    await logActivity(tx, {
      subject: `Follow-up ${verb}: ${task.title}`,
      body: str(note, 1000) || null,
      ctx: { account_id: task.account_id, contact_id: task.contact_id, property_id: task.property_id, inquiry_id: task.inquiry_id, opportunity_id: task.opportunity_id },
      actor,
    });
    return { ok: true, task, message: `Follow-up ${verb}.` };
  });
}

export async function rescheduleTask(db, actor, taskId, { due_at, note = '' } = {}) {
  const newDue = phoenixLocalToUtcIso(due_at);
  if (!newDue) return fail(400, 'Enter a valid new due date and time (America/Phoenix).');
  return db.transaction(async (tx) => {
    const task = await tx.prepare('SELECT * FROM crm_tasks WHERE task_id = ?').get(taskId);
    if (!task) return fail(404, 'Follow-up not found.');
    if (task.status !== 'open') return fail(409, 'Only open follow-ups can be rescheduled.');
    const nowIso = new Date().toISOString();
    await tx.prepare('UPDATE crm_tasks SET due_at = ?, updated_at = ? WHERE task_id = ?').run(newDue, nowIso, taskId);
    await logActivity(tx, {
      subject: `Follow-up rescheduled: ${task.title}`,
      body: `Moved to ${utcIsoToPhoenixInput(newDue).replace('T', ' ')} (America/Phoenix).${note ? ` ${str(note, 500)}` : ''}`,
      ctx: { account_id: task.account_id, contact_id: task.contact_id, property_id: task.property_id, inquiry_id: task.inquiry_id, opportunity_id: task.opportunity_id },
      actor,
    });
    return { ok: true, due_at: newDue, message: 'Follow-up rescheduled.' };
  });
}

export async function addTaskNote(db, actor, taskId, note = '') {
  const text = str(note, 1000);
  if (!text) return fail(400, 'Enter a note to add.');
  return db.transaction(async (tx) => {
    const task = await tx.prepare('SELECT * FROM crm_tasks WHERE task_id = ?').get(taskId);
    if (!task) return fail(404, 'Follow-up not found.');
    const nowIso = new Date().toISOString();
    const updated = task.description ? `${task.description}\n— ${actor?.full_name || 'Staff'}: ${text}`.slice(0, 2000) : `— ${actor?.full_name || 'Staff'}: ${text}`;
    await tx.prepare('UPDATE crm_tasks SET description = ?, updated_at = ? WHERE task_id = ?').run(updated, nowIso, taskId);
    await logActivity(tx, {
      subject: `Note on follow-up: ${task.title}`,
      body: text,
      ctx: { account_id: task.account_id, contact_id: task.contact_id, property_id: task.property_id, inquiry_id: task.inquiry_id, opportunity_id: task.opportunity_id },
      actor,
    });
    return { ok: true, message: 'Note added to follow-up.' };
  });
}

export async function getTaskCounts(db, filters = {}) {
  const nowIso = new Date().toISOString();
  const todayBounds = tzDayBoundsToUtc(getDateKeyInTz(nowIso, ADMIN_DISPLAY_TZ), ADMIN_DISPLAY_TZ);
  const parts = [];
  const params = [];
  if (filters.assignee === 'unassigned') parts.push('t.assigned_user_id IS NULL');
  else if (filters.assignee) {
    parts.push('t.assigned_user_id = ?');
    params.push(filters.assignee);
  }
  if (filters.scope) {
    parts.push(filters.scope.sql);
    params.push(...filters.scope.params);
  }
  const baseSql = parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  const and = parts.length ? `${baseSql} AND ` : 'WHERE ';
  const q = async (sql, p = []) => Number((await db.prepare(sql).get(...params, ...p))?.c || 0);
  const [open, overdue, dueToday, upcoming, completed] = await Promise.all([
    q(`SELECT COUNT(*) AS c FROM crm_tasks t ${and}t.status = 'open'`),
    q(`SELECT COUNT(*) AS c FROM crm_tasks t ${and}t.status = 'open' AND t.due_at < ?`, [nowIso]),
    q(`SELECT COUNT(*) AS c FROM crm_tasks t ${and}t.status = 'open' AND t.due_at >= ? AND t.due_at < ?`, [todayBounds.startIso, todayBounds.endIso]),
    q(`SELECT COUNT(*) AS c FROM crm_tasks t ${and}t.status = 'open' AND t.due_at >= ?`, [nowIso]),
    q(`SELECT COUNT(*) AS c FROM crm_tasks t ${and}t.status = 'completed'`),
  ]);
  return { open, overdue, dueToday, upcoming, completed };
}

// ------------------------------------------------------------------
// Companies, contacts, properties
// ------------------------------------------------------------------
// Related-record counts on customer lists only include leads/deals the viewer can see (scope = crmScopes(acc), null = all).
function countScopes(scope) {
  const lead = scope?.lead ? { sql: ` AND ${scope.lead.sql}`, params: scope.lead.params } : { sql: '', params: [] };
  const opp = scope?.opportunity ? { sql: ` AND ${scope.opportunity.sql}`, params: scope.opportunity.params } : { sql: '', params: [] };
  return { lead, opp };
}

export async function listCompanies(db, { q = '', owner = '', scope = null } = {}, { page = 1, pageSize = 20 } = {}) {
  const where = [];
  const params = [];
  if (q) {
    const like = `%${String(q).toLowerCase()}%`;
    where.push(`(LOWER(a.organization_name) LIKE ? OR LOWER(COALESCE(a.email, '')) LIKE ? OR COALESCE(a.phone, '') LIKE ?)`);
    params.push(like, like, like);
  }
  if (owner === 'unassigned') where.push('a.owner_user_id IS NULL');
  else if (owner) {
    where.push('a.owner_user_id = ?');
    params.push(owner);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number((await db.prepare(`SELECT COUNT(*) AS c FROM accounts a ${whereSql}`).get(...params))?.c || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const cs = countScopes(scope);
  const items = await db
    .prepare(
      `SELECT a.*, u.full_name AS owner_name,
        (SELECT COUNT(*) FROM contacts c WHERE c.account_id = a.account_id) AS contact_count,
        (SELECT COUNT(*) FROM properties p WHERE p.account_id = a.account_id) AS property_count,
        (SELECT COUNT(*) FROM inquiries i WHERE i.account_id = a.account_id${cs.lead.sql}) AS inquiry_count,
        (SELECT COUNT(*) FROM crm_opportunities o LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id WHERE o.account_id = a.account_id AND o.stage IN ('qualified', 'proposal_sent', 'negotiation')${cs.opp.sql}) AS open_opp_count
       FROM accounts a LEFT JOIN users u ON u.user_id = a.owner_user_id
       ${whereSql} ORDER BY LOWER(a.organization_name) LIMIT ? OFFSET ?`
    )
    .all(...cs.lead.params, ...cs.opp.params, ...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function getCompany(db, accountId, scope = {}) {
  const company = await db
    .prepare('SELECT a.*, u.full_name AS owner_name FROM accounts a LEFT JOIN users u ON u.user_id = a.owner_user_id WHERE a.account_id = ?')
    .get(accountId);
  if (!company) return null;
  const [contacts, properties, leads, opportunities, tasks, activities] = await Promise.all([
    db.prepare('SELECT * FROM contacts WHERE account_id = ? ORDER BY LOWER(name)').all(accountId),
    db.prepare('SELECT * FROM properties WHERE account_id = ? ORDER BY LOWER(site_label)').all(accountId),
    listLeads(db, { account_id: accountId, classification: 'all', scope: scope.lead }, { pageSize: 100 }).then((r) => r.items),
    listOpportunities(db, { account_id: accountId, scope: scope.opportunity }, { pageSize: 100 }).then((r) => r.items),
    listTasks(db, { account_id: accountId, status: 'open', scope: scope.task }, { pageSize: 50 }).then((r) => r.items),
    listActivities(db, { account_id: accountId }),
  ]);
  return { company, contacts, properties, leads, opportunities, tasks, activities };
}

function validateCompanyFields(fields) {
  const errors = {};
  const data = {
    organization_name: str(fields.organization_name, 200),
    phone: str(fields.phone, 40),
    email: str(fields.email, 254).toLowerCase(),
    website: str(fields.website, 200),
    address: str(fields.address, 300),
    notes: str(fields.notes, 4000),
  };
  if (!data.organization_name) errors.organization_name = 'Enter the company name.';
  if (data.email && !isValidEmail(data.email)) errors.email = 'Enter a valid email address.';
  if (data.phone && !isValidPhone(data.phone)) errors.phone = 'Enter a valid telephone number.';
  if (data.website && !/^https?:\/\/[^\s<>"]+$/i.test(data.website)) errors.website = 'Website must start with http:// or https://';
  return { errors, data };
}

export async function saveCompany(db, actor, accountId, fields) {
  const { errors, data } = validateCompanyFields(fields);
  if (Object.keys(errors).length) return fail(422, Object.values(errors)[0], { errors });
  const assignee = await resolveAssignee(db, fields.owner_user_id);
  if (!assignee.ok) return fail(400, 'Choose an active staff member with CRM access.');
  const nowIso = new Date().toISOString();
  const dup = await db
    .prepare('SELECT account_id FROM accounts WHERE LOWER(organization_name) = LOWER(?) AND account_id <> ?')
    .get(data.organization_name, accountId || '');
  if (dup) return fail(409, 'A company with this name already exists.', { existing_id: dup.account_id });
  const phone = data.phone ? normalizePhone(data.phone) : null;
  if (!accountId) {
    const id = generateUuid();
    await db
      .prepare(
        `INSERT INTO accounts (account_id, organization_name, verified_ownership, phone, email, website, address, owner_user_id, notes, created_at, updated_at)
         VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, data.organization_name, phone, data.email || null, data.website || null, data.address || null, assignee.user?.user_id || null, data.notes || null, nowIso, nowIso);
    await logActivity(db, { subject: `Company created: ${data.organization_name}`, ctx: { account_id: id }, actor });
    return { ok: true, account_id: id, created: true, message: 'Company created.' };
  }
  const existing = await db.prepare('SELECT * FROM accounts WHERE account_id = ?').get(accountId);
  if (!existing) return fail(404, 'Company not found.');
  await db
    .prepare(
      `UPDATE accounts SET organization_name = ?, phone = ?, email = ?, website = ?, address = ?, owner_user_id = ?, notes = ?, updated_at = ? WHERE account_id = ?`
    )
    .run(data.organization_name, phone, data.email || null, data.website || null, data.address || null, assignee.user?.user_id || null, data.notes || null, nowIso, accountId);
  const ownerChanged = (existing.owner_user_id || null) !== (assignee.user?.user_id || null);
  await logActivity(db, {
    subject: ownerChanged ? `Company details updated; account owner ${assignee.user ? `set to ${assignee.user.full_name}` : 'cleared'}` : 'Company details updated',
    ctx: { account_id: accountId },
    actor,
  });
  return { ok: true, account_id: accountId, ownerChanged, message: 'Company saved.' };
}

export async function listContacts(db, { q = '', account_id = '', scope = null } = {}, { page = 1, pageSize = 20 } = {}) {
  const where = [];
  const params = [];
  if (q) {
    const like = `%${String(q).toLowerCase()}%`;
    where.push(`(LOWER(c.name) LIKE ? OR LOWER(COALESCE(c.email, '')) LIKE ? OR COALESCE(c.phone, '') LIKE ? OR LOWER(COALESCE(a.organization_name, '')) LIKE ?)`);
    params.push(like, like, like, like);
  }
  if (account_id) {
    where.push('c.account_id = ?');
    params.push(account_id);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(
    (await db.prepare(`SELECT COUNT(*) AS c FROM contacts c LEFT JOIN accounts a ON a.account_id = c.account_id ${whereSql}`).get(...params))?.c || 0
  );
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const cs = countScopes(scope);
  const items = await db
    .prepare(
      `SELECT c.*, a.organization_name AS org_name,
        (SELECT COUNT(*) FROM inquiries i WHERE i.contact_id = c.contact_id${cs.lead.sql}) AS inquiry_count,
        (SELECT COUNT(*) FROM crm_opportunities o LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id WHERE o.contact_id = c.contact_id${cs.opp.sql}) AS opp_count
       FROM contacts c LEFT JOIN accounts a ON a.account_id = c.account_id
       ${whereSql} ORDER BY LOWER(c.name) LIMIT ? OFFSET ?`
    )
    .all(...cs.lead.params, ...cs.opp.params, ...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function getContact(db, contactId, scope = {}) {
  const contact = await db
    .prepare('SELECT c.*, a.organization_name AS org_name FROM contacts c LEFT JOIN accounts a ON a.account_id = c.account_id WHERE c.contact_id = ?')
    .get(contactId);
  if (!contact) return null;
  const [properties, leads, opportunities, tasks, activities] = await Promise.all([
    db
      .prepare(
        `SELECT DISTINCT p.* FROM properties p
         WHERE p.primary_contact_id = ? OR p.property_id IN (SELECT property_id FROM inquiries WHERE contact_id = ? AND property_id IS NOT NULL)
         ORDER BY p.site_label`
      )
      .all(contactId, contactId),
    db
      .prepare(`${LEAD_SELECT} WHERE i.contact_id = ?${scope.lead ? ` AND ${scope.lead.sql}` : ''} ORDER BY i.received_at DESC`)
      .all(contactId, ...(scope.lead ? scope.lead.params : [])),
    listOpportunities(db, { contact_id: contactId, scope: scope.opportunity }, { pageSize: 100 }).then((r) => r.items),
    listTasks(db, { contact_id: contactId, status: 'open', scope: scope.task }, { pageSize: 50 }).then((r) => r.items),
    listActivities(db, { contact_id: contactId }),
  ]);
  return { contact, properties, leads, opportunities, tasks, activities };
}

export async function saveContact(db, actor, contactId, fields) {
  const errors = {};
  const name = str(fields.name, 100);
  const email = str(fields.email, 254).toLowerCase();
  const phoneRaw = str(fields.phone, 40);
  const preferred = fields.preferred_method === 'telephone' ? 'telephone' : 'email';
  const accountId = String(fields.account_id || '').trim() || null;
  if (!name) errors.name = 'Enter the contact name.';
  if (email && !isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (phoneRaw && !isValidPhone(phoneRaw)) errors.phone = 'Enter a valid telephone number.';
  if (!email && !phoneRaw) errors.email = 'Enter an email address or telephone number.';
  if (preferred === 'email' && !email) errors.preferred_method = 'Preferred method is email, so an email address is required.';
  if (preferred === 'telephone' && !phoneRaw) errors.preferred_method = 'Preferred method is telephone, so a telephone number is required.';
  if (Object.keys(errors).length) return fail(422, Object.values(errors)[0], { errors });
  if (accountId && !(await db.prepare('SELECT account_id FROM accounts WHERE account_id = ?').get(accountId))) return fail(400, 'Selected company not found.');
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  // Duplicate prevention: the same email address is one person; the same phone within one company is one person.
  // Contacts are never matched on a shared company email domain.
  if (email) {
    const dup = await db.prepare('SELECT contact_id, name FROM contacts WHERE LOWER(email) = LOWER(?) AND contact_id <> ?').get(email, contactId || '');
    if (dup) return fail(409, `A contact with this email already exists (${dup.name}).`, { existing_id: dup.contact_id });
  }
  if (phone && accountId) {
    const dup = await db
      .prepare('SELECT contact_id, name FROM contacts WHERE phone = ? AND account_id = ? AND contact_id <> ?')
      .get(phone, accountId, contactId || '');
    if (dup) return fail(409, `A contact with this phone number already exists at this company (${dup.name}).`, { existing_id: dup.contact_id });
  }
  const nowIso = new Date().toISOString();
  const jobTitle = str(fields.job_title, 120) || null;
  const notes = str(fields.notes, 4000) || null;
  if (!contactId) {
    const id = generateUuid();
    await db
      .prepare(
        `INSERT INTO contacts (contact_id, account_id, name, email, phone, preferred_method, consent_marketing, job_title, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .run(id, accountId, name, email || null, phone, preferred, jobTitle, notes, nowIso, nowIso);
    await logActivity(db, { subject: `Contact created: ${name}`, ctx: { contact_id: id, account_id: accountId }, actor });
    return { ok: true, contact_id: id, created: true, message: 'Contact created.' };
  }
  const existing = await db.prepare('SELECT * FROM contacts WHERE contact_id = ?').get(contactId);
  if (!existing) return fail(404, 'Contact not found.');
  await db
    .prepare('UPDATE contacts SET account_id = ?, name = ?, email = ?, phone = ?, preferred_method = ?, job_title = ?, notes = ?, updated_at = ? WHERE contact_id = ?')
    .run(accountId, name, email || null, phone, preferred, jobTitle, notes, nowIso, contactId);
  await logActivity(db, { subject: 'Contact details updated', ctx: { contact_id: contactId, account_id: accountId }, actor });
  return { ok: true, contact_id: contactId, message: 'Contact saved.' };
}

export async function listProperties(db, { q = '', account_id = '', property_type = '', scope = null } = {}, { page = 1, pageSize = 20 } = {}) {
  const where = [];
  const params = [];
  if (q) {
    const like = `%${String(q).toLowerCase()}%`;
    where.push(`(LOWER(p.site_label) LIKE ? OR LOWER(p.city_or_zip) LIKE ? OR LOWER(COALESCE(p.address, '')) LIKE ? OR LOWER(COALESCE(a.organization_name, '')) LIKE ?)`);
    params.push(like, like, like, like);
  }
  if (account_id) {
    where.push('p.account_id = ?');
    params.push(account_id);
  }
  if (property_type && CRM_PROPERTY_TYPE_SET.has(property_type)) {
    where.push('p.property_type = ?');
    params.push(property_type);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(
    (await db.prepare(`SELECT COUNT(*) AS c FROM properties p LEFT JOIN accounts a ON a.account_id = p.account_id ${whereSql}`).get(...params))?.c || 0
  );
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const cs = countScopes(scope);
  const items = await db
    .prepare(
      `SELECT p.*, a.organization_name AS org_name, pc.name AS primary_contact_name,
        (SELECT COUNT(*) FROM inquiries i WHERE i.property_id = p.property_id${cs.lead.sql}) AS inquiry_count
       FROM properties p
       LEFT JOIN accounts a ON a.account_id = p.account_id
       LEFT JOIN contacts pc ON pc.contact_id = p.primary_contact_id
       ${whereSql} ORDER BY LOWER(COALESCE(a.organization_name, '')), LOWER(p.site_label) LIMIT ? OFFSET ?`
    )
    .all(...cs.lead.params, ...params, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function getProperty(db, propertyId, scope = {}) {
  const property = await db
    .prepare(
      `SELECT p.*, a.organization_name AS org_name, pc.name AS primary_contact_name
       FROM properties p LEFT JOIN accounts a ON a.account_id = p.account_id LEFT JOIN contacts pc ON pc.contact_id = p.primary_contact_id
       WHERE p.property_id = ?`
    )
    .get(propertyId);
  if (!property) return null;
  const [contacts, leads, opportunities, tasks, activities] = await Promise.all([
    db
      .prepare(
        `SELECT DISTINCT c.* FROM contacts c
         WHERE c.contact_id = ? OR c.contact_id IN (SELECT contact_id FROM inquiries WHERE property_id = ? AND contact_id IS NOT NULL)
         ORDER BY c.name`
      )
      .all(property.primary_contact_id || '', propertyId),
    db
      .prepare(`${LEAD_SELECT} WHERE i.property_id = ?${scope.lead ? ` AND ${scope.lead.sql}` : ''} ORDER BY i.received_at DESC`)
      .all(propertyId, ...(scope.lead ? scope.lead.params : [])),
    listOpportunities(db, { property_id: propertyId, scope: scope.opportunity }, { pageSize: 100 }).then((r) => r.items),
    listTasks(db, { property_id: propertyId, status: 'open', scope: scope.task }, { pageSize: 50 }).then((r) => r.items),
    listActivities(db, { property_id: propertyId }),
  ]);
  const services = Array.from(new Set(leads.map((l) => l.service_family).filter(Boolean)));
  return { property, contacts, leads, opportunities, tasks, activities, services };
}

export async function saveProperty(db, actor, propertyId, fields) {
  const siteLabel = str(fields.site_label, 160);
  const cityOrZip = str(fields.city_or_zip, 120);
  const propertyType = String(fields.property_type || '');
  const accountId = String(fields.account_id || '').trim();
  const primaryContactId = String(fields.primary_contact_id || '').trim() || null;
  if (!siteLabel) return fail(422, 'Enter the property name.');
  if (!cityOrZip) return fail(422, 'Enter the property city or ZIP.');
  if (!CRM_PROPERTY_TYPE_SET.has(propertyType)) return fail(422, 'Select a valid property type.');
  if (!accountId || !(await db.prepare('SELECT account_id FROM accounts WHERE account_id = ?').get(accountId))) {
    return fail(422, 'Select the company that owns or manages this property.');
  }
  if (primaryContactId) {
    const c = await db.prepare('SELECT account_id FROM contacts WHERE contact_id = ?').get(primaryContactId);
    if (!c || c.account_id !== accountId) return fail(422, 'The primary contact must belong to the same company.');
  }
  const dup = await db
    .prepare('SELECT property_id FROM properties WHERE account_id = ? AND LOWER(site_label) = LOWER(?) AND LOWER(city_or_zip) = LOWER(?) AND property_id <> ?')
    .get(accountId, siteLabel, cityOrZip, propertyId || '');
  if (dup) return fail(409, 'This company already has a property with the same name and location.', { existing_id: dup.property_id });
  const nowIso = new Date().toISOString();
  const address = str(fields.address, 300) || null;
  const notes = str(fields.notes, 4000) || null;
  if (!propertyId) {
    const id = generateUuid();
    await db
      .prepare(
        `INSERT INTO properties (property_id, account_id, site_label, city_or_zip, property_type, address, notes, primary_contact_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, accountId, siteLabel, cityOrZip, propertyType, address, notes, primaryContactId, nowIso, nowIso);
    await logActivity(db, { subject: `Property added: ${siteLabel}`, ctx: { property_id: id, account_id: accountId }, actor });
    return { ok: true, property_id: id, created: true, message: 'Property added.' };
  }
  const existing = await db.prepare('SELECT * FROM properties WHERE property_id = ?').get(propertyId);
  if (!existing) return fail(404, 'Property not found.');
  await db
    .prepare(
      `UPDATE properties SET account_id = ?, site_label = ?, city_or_zip = ?, property_type = ?, address = ?, notes = ?, primary_contact_id = ?, updated_at = ? WHERE property_id = ?`
    )
    .run(accountId, siteLabel, cityOrZip, propertyType, address, notes, primaryContactId, nowIso, propertyId);
  await logActivity(db, { subject: 'Property details updated', ctx: { property_id: propertyId, account_id: accountId }, actor });
  return { ok: true, property_id: propertyId, message: 'Property saved.' };
}

// ------------------------------------------------------------------
// Notifications
// ------------------------------------------------------------------
// Hiring ("hiring_") and content-workflow ("content_") notifications share this table but stay in their own workspaces.
const NOT_HIRING = " AND notification_type NOT LIKE 'hiring_%' AND notification_type NOT LIKE 'content_%'";

export async function countUnreadNotifications(db, userId) {
  return Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = ? AND read_at IS NULL${NOT_HIRING}`).get(userId))?.c || 0);
}

export async function listNotifications(db, userId, { filter = 'all', page = 1, pageSize = 25 } = {}) {
  const unreadSql = filter === 'unread' ? ' AND read_at IS NULL' : '';
  const total = Number((await db.prepare(`SELECT COUNT(*) AS c FROM crm_notifications WHERE user_id = ?${unreadSql}${NOT_HIRING}`).get(userId))?.c || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const items = await db
    .prepare(`SELECT * FROM crm_notifications WHERE user_id = ?${unreadSql}${NOT_HIRING} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(userId, pageSize, (current - 1) * pageSize);
  return { items, page: current, pageSize, total, totalPages };
}

export async function markNotificationsRead(db, userId, notificationId = null) {
  const nowIso = new Date().toISOString();
  if (notificationId) {
    const res = await db
      .prepare('UPDATE crm_notifications SET read_at = ? WHERE notification_id = ? AND user_id = ? AND read_at IS NULL')
      .run(nowIso, notificationId, userId);
    const exists = await db.prepare('SELECT notification_id FROM crm_notifications WHERE notification_id = ? AND user_id = ?').get(notificationId, userId);
    if (!exists) return fail(404, 'Notification not found.');
    return { ok: true, updated: Number(res?.changes || 0), message: 'Notification marked as read.' };
  }
  const res = await db.prepare(`UPDATE crm_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL${NOT_HIRING}`).run(nowIso, userId);
  return { ok: true, updated: Number(res?.changes || 0), message: 'All notifications marked as read.' };
}

let lastDueSweep = 0;
/**
 * Generates reminder notifications (overdue / due-soon follow-ups, unassigned leads, real delivery failures).
 * Idempotent: every reminder has a dedupe key, so repeated sweeps never duplicate a notification.
 */
export async function generateDueNotifications(db, { now = new Date(), force = false } = {}) {
  if (!force && Date.now() - lastDueSweep < 120_000) return { skipped: true };
  lastDueSweep = Date.now();
  const nowIso = now.toISOString();
  const soonIso = new Date(now.getTime() + 24 * 3_600_000).toISOString();
  let created = 0;
  const before = Number((await db.prepare('SELECT COUNT(*) AS c FROM crm_notifications').get())?.c || 0);
  const openTasks = await db
    .prepare(`SELECT task_id, title, due_at, assigned_user_id FROM crm_tasks WHERE status = 'open' AND due_at <= ? AND assigned_user_id IS NOT NULL`)
    .all(soonIso);
  for (const t of openTasks) {
    const overdue = t.due_at <= nowIso;
    await notifyUsers(db, [t.assigned_user_id], {
      type: overdue ? 'task_overdue' : 'task_due_soon',
      title: `${overdue ? 'Overdue' : 'Due within 24 hours'}: ${t.title}`,
      body: `Due ${utcIsoToPhoenixInput(t.due_at).replace('T', ' ')} (America/Phoenix)`,
      link: `/admin/crm/follow-ups?status=${overdue ? 'overdue' : 'upcoming'}&assignee=me`,
      dedupeKey: `${overdue ? 'task_overdue' : 'task_due_soon'}:${t.task_id}:${t.due_at}`,
    });
  }
  const { unassignedReminderHours } = await getCrmSettings(db);
  const staleIso = new Date(now.getTime() - unassignedReminderHours * 3_600_000).toISOString();
  const unassigned = await db
    .prepare(
      `SELECT i.inquiry_id, i.inquiry_kind, a.organization_name FROM inquiries i LEFT JOIN accounts a ON a.account_id = i.account_id
       WHERE i.owner_user_id IS NULL AND i.status = 'received' AND i.classification IN ('valid', 'existing_service') AND i.received_at <= ?`
    )
    .all(staleIso);
  if (unassigned.length) {
    // Unassigned-lead reminders go to whoever may assign leads in that area (administrators as fallback).
    const byArea = { sales: await areaRecipients(db, 'sales', { requireAssign: true }), service: await areaRecipients(db, 'service', { requireAssign: true }) };
    for (const l of unassigned) {
      await notifyUsers(
        db,
        byArea[leadArea(l)],
        {
          type: 'lead_unassigned',
          title: `Lead ${displayRef('L', l.inquiry_id)} is still unassigned`,
          body: l.organization_name || '',
          link: `/admin/crm/leads/${l.inquiry_id}`,
          dedupeKey: `lead_unassigned:${l.inquiry_id}`,
        }
      );
    }
  }
  // Only real delivery failures; "not configured" is the expected state while email is not activated.
  const failures = await db
    .prepare(
      `SELECT notification_id, subject, last_error FROM notification_queue
       WHERE status = 'failed_review' AND domain <> 'hiring' AND COALESCE(last_error, '') NOT LIKE '%not configured%'`
    )
    .all();
  if (failures.length) {
    const admins = await adminRecipients(db);
    for (const f of failures) {
      await notifyUsers(
        db,
        admins,
        {
          type: 'system_failure',
          title: 'Email notification delivery failed',
          body: String(f.subject || '').slice(0, 160),
          link: '/admin/settings?section=delivery#delivery-history',
          dedupeKey: `email_failed:${f.notification_id}`,
        }
      );
    }
  }
  const after = Number((await db.prepare('SELECT COUNT(*) AS c FROM crm_notifications').get())?.c || 0);
  created = after - before;
  return { created };
}

export function resetDueSweepThrottle() {
  lastDueSweep = 0;
}

// ------------------------------------------------------------------
// Dashboard metrics and reports (real data only)
// ------------------------------------------------------------------
/** Report rows, optionally limited to lead kinds (a user's areas). Opportunities belong to the sales area. */
async function loadReportRows(db, kinds = null) {
  const rows = await loadReportRowsAll(db);
  if (!kinds) return rows;
  const sales = kinds.includes('new_business');
  return {
    leads: rows.leads.filter((l) => kinds.includes(l.inquiry_kind)),
    opps: sales ? rows.opps : [],
    tasks: rows.tasks.filter((t) => t.kind && kinds.includes(t.kind)),
  };
}

async function loadReportRowsAll(db) {
  const [leads, opps, tasks] = await Promise.all([
    db
      .prepare(
        `SELECT i.inquiry_id, i.inquiry_kind, i.classification, i.status, i.service_family, i.routing_queue, i.owner_user_id, i.source,
           i.received_at, i.milestone_qualified_at, i.milestone_proposal_at, i.milestone_won_at, u.full_name AS owner_name
         FROM inquiries i LEFT JOIN users u ON u.user_id = i.owner_user_id`
      )
      .all(),
    db
      .prepare(
        `SELECT o.opportunity_id, o.stage, o.estimated_value, o.owner_user_id, o.created_at, o.closed_at, o.lost_reason, u.full_name AS owner_name
         FROM crm_opportunities o LEFT JOIN users u ON u.user_id = o.owner_user_id`
      )
      .all(),
    db
      .prepare(
        `SELECT t.task_id, t.status, t.due_at, t.completed_at, t.assigned_user_id, t.created_at, u.full_name AS assignee_name,
           COALESCE(ti.inquiry_kind, CASE WHEN t.opportunity_id IS NOT NULL THEN 'new_business' END) AS kind
         FROM crm_tasks t LEFT JOIN users u ON u.user_id = t.assigned_user_id LEFT JOIN inquiries ti ON ti.inquiry_id = t.inquiry_id`
      )
      .all(),
  ]);
  return { leads, opps, tasks };
}

const isCountableLead = (l) => l.classification !== 'spam' && l.classification !== 'test';
const sum = (rows, key) => Math.round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) * 100) / 100;
const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

export async function getDashboardMetrics(db, range, { kinds = null } = {}) {
  const nowIso = new Date().toISOString();
  const { leads, opps, tasks } = await loadReportRows(db, kinds);
  const rangeLeads = leads.filter((l) => isCountableLead(l) && inRange(l.received_at, range));
  const newBusiness = rangeLeads.filter((l) => l.inquiry_kind === 'new_business' && l.classification === 'valid');
  const openOpps = opps.filter((o) => OPEN_OPP_STAGES.includes(o.stage));
  const wonInRange = opps.filter((o) => o.stage === 'closed_won' && inRange(o.closed_at, range));
  const lostInRange = opps.filter((o) => o.stage === 'closed_lost' && inRange(o.closed_at, range));
  const wonFromRangeLeads = newBusiness.filter((l) => l.status === 'closed_won').length;
  const recentActivity = kinds ? [] : await db.prepare('SELECT * FROM crm_activities ORDER BY occurred_at DESC, created_at DESC LIMIT 12').all();
  return {
    range,
    totalInquiries: rangeLeads.length,
    newBusinessInquiries: newBusiness.length,
    serviceRequests: rangeLeads.filter((l) => l.inquiry_kind === 'existing_service').length,
    newLeads: rangeLeads.filter((l) => l.status === 'received').length,
    unassignedLeads: leads.filter((l) => isCountableLead(l) && !l.owner_user_id && !['disqualified', 'closed_lost', 'closed_won', 'resolved'].includes(l.status)).length,
    qualifiedLeads: leads.filter((l) => isCountableLead(l) && inRange(l.milestone_qualified_at, range)).length,
    proposalsSent: leads.filter((l) => isCountableLead(l) && inRange(l.milestone_proposal_at, range)).length,
    openOpportunities: openOpps.length,
    pipelineValue: sum(openOpps, 'estimated_value'),
    wonDeals: wonInRange.length,
    lostDeals: lostInRange.length,
    wonValue: sum(wonInRange, 'estimated_value'),
    overdueFollowUps: tasks.filter((t) => t.status === 'open' && t.due_at < nowIso).length,
    openFollowUps: tasks.filter((t) => t.status === 'open').length,
    conversionRate: pct(wonFromRangeLeads, newBusiness.length),
    conversionBasis: { won: wonFromRangeLeads, leads: newBusiness.length },
    recentActivity,
  };
}

function monthKey(iso, timeZone = ADMIN_DISPLAY_TZ) {
  return getDateKeyInTz(iso, timeZone).slice(0, 7);
}

export async function getReports(db, { range, owner = '', kinds = null } = {}) {
  const nowIso = new Date().toISOString();
  const { leads: allLeads, opps: allOpps, tasks: allTasks } = await loadReportRows(db, kinds);
  const reasons = await getLostReasons(db);
  const ownerMatch = (id) => !owner || (owner === 'unassigned' ? !id : id === owner);
  const leads = allLeads.filter((l) => isCountableLead(l) && inRange(l.received_at, range) && ownerMatch(l.owner_user_id));
  const opps = allOpps.filter((o) => ownerMatch(o.owner_user_id));
  const tasks = allTasks.filter((t) => ownerMatch(t.assigned_user_id));

  const bySourceMonth = new Map();
  for (const l of leads) {
    const key = `${monthKey(l.received_at)}|${leadSource(l)}`;
    bySourceMonth.set(key, (bySourceMonth.get(key) || 0) + 1);
  }
  const leadsByDateSource = Array.from(bySourceMonth.entries())
    .map(([k, count]) => {
      const [month, source] = k.split('|');
      return { month, source, sourceLabel: LEAD_SOURCES[source] || source, count };
    })
    .sort((a, b) => (a.month === b.month ? b.count - a.count : a.month < b.month ? 1 : -1));

  const svc = new Map();
  for (const l of leads) {
    const row = svc.get(l.service_family) || { service: l.service_family, label: serviceLabel(l.service_family), count: 0, qualified: 0, won: 0 };
    row.count++;
    if (l.milestone_qualified_at) row.qualified++;
    if (l.status === 'closed_won') row.won++;
    svc.set(l.service_family, row);
  }
  const leadsByService = Array.from(svc.values()).sort((a, b) => b.count - a.count);

  const ownerStatus = new Map();
  for (const l of leads) {
    const key = l.owner_user_id || '';
    const row = ownerStatus.get(key) || { owner: l.owner_name || 'Unassigned', total: 0, statuses: {} };
    row.total++;
    row.statuses[l.status] = (row.statuses[l.status] || 0) + 1;
    ownerStatus.set(key, row);
  }
  const leadsByOwnerStatus = Array.from(ownerStatus.values()).sort((a, b) => b.total - a.total);

  const pipeline = OPP_STAGES.map((s) => {
    const rows = opps.filter((o) => o.stage === s && (OPEN_OPP_STAGES.includes(s) || inRange(o.closed_at, range)));
    return { stage: s, label: OPP_STAGE_LABELS[s], count: rows.length, value: sum(rows, 'estimated_value') };
  });

  const won = opps.filter((o) => o.stage === 'closed_won' && inRange(o.closed_at, range));
  const lost = opps.filter((o) => o.stage === 'closed_lost' && inRange(o.closed_at, range));
  const lostReasons = Object.entries(reasons.labels)
    .map(([k, label]) => ({ reason: k, label, count: lost.filter((o) => o.lost_reason === k).length }))
    .filter((r) => r.count > 0);
  const wonLost = {
    won: won.length,
    lost: lost.length,
    wonValue: sum(won, 'estimated_value'),
    lostValue: sum(lost, 'estimated_value'),
    winRate: pct(won.length, won.length + lost.length),
    lostReasons,
  };

  const nb = leads.filter((l) => l.inquiry_kind === 'new_business' && l.classification === 'valid');
  const qualified = nb.filter((l) => l.milestone_qualified_at).length;
  const proposals = nb.filter((l) => l.milestone_proposal_at).length;
  const wonLeads = nb.filter((l) => l.status === 'closed_won').length;
  const conversion = [
    { step: 'Leads received', count: nb.length, rate: null },
    { step: 'Qualified', count: qualified, rate: pct(qualified, nb.length) },
    { step: 'Proposal sent', count: proposals, rate: pct(proposals, qualified) },
    { step: 'Closed won', count: wonLeads, rate: pct(wonLeads, proposals) },
    { step: 'Overall lead → won', count: wonLeads, rate: pct(wonLeads, nb.length) },
  ];

  const perf = new Map();
  for (const t of tasks) {
    const key = t.assigned_user_id || '';
    const row = perf.get(key) || { assignee: t.assignee_name || 'Unassigned', open: 0, overdue: 0, completed: 0, onTime: 0 };
    if (t.status === 'open') {
      row.open++;
      if (t.due_at < nowIso) row.overdue++;
    } else if (t.status === 'completed' && inRange(t.completed_at, range)) {
      row.completed++;
      if (t.completed_at <= t.due_at) row.onTime++;
    }
    perf.set(key, row);
  }
  const followUpPerformance = Array.from(perf.values()).map((r) => ({ ...r, onTimeRate: pct(r.onTime, r.completed) }));

  const employeePerfMap = new Map();
  for (const l of allLeads.filter(isCountableLead)) {
    const key = l.owner_user_id || '';
    const row = employeePerfMap.get(key) || { owner: l.owner_name || 'Unassigned', totalLeads: 0, openLeads: 0, proposalsSent: 0, wonDeals: 0, lostDeals: 0, wonValue: 0, overdueFollowUps: 0 };
    row.totalLeads++;
    if (OPEN_LEAD_STATUSES.includes(l.status)) row.openLeads++;
    if (l.milestone_proposal_at) row.proposalsSent++;
    employeePerfMap.set(key, row);
  }
  for (const o of opps) {
    const key = o.owner_user_id || '';
    const row = employeePerfMap.get(key) || { owner: o.owner_name || 'Unassigned', totalLeads: 0, openLeads: 0, proposalsSent: 0, wonDeals: 0, lostDeals: 0, wonValue: 0, overdueFollowUps: 0 };
    if (o.stage === 'closed_won' && inRange(o.closed_at, range)) { row.wonDeals++; row.wonValue += Number(o.estimated_value) || 0; }
    if (o.stage === 'closed_lost' && inRange(o.closed_at, range)) row.lostDeals++;
    employeePerfMap.set(key, row);
  }
  for (const t of tasks) {
    if (t.status === 'open' && t.due_at < nowIso) {
      const key = t.assigned_user_id || '';
      const row = employeePerfMap.get(key) || { owner: t.assignee_name || 'Unassigned', totalLeads: 0, openLeads: 0, proposalsSent: 0, wonDeals: 0, lostDeals: 0, wonValue: 0, overdueFollowUps: 0 };
      row.overdueFollowUps++;
      employeePerfMap.set(key, row);
    }
  }
  const employeePerformance = Array.from(employeePerfMap.values()).sort((a, b) => b.wonDeals - a.wonDeals || b.openLeads - a.openLeads);

  const srcPerfMap = new Map();
  for (const l of leads) {
    const s = leadSource(l);
    const row = srcPerfMap.get(s) || { source: s, label: LEAD_SOURCES[s] || s, leads: 0, qualified: 0, proposalsSent: 0, won: 0, lost: 0 };
    row.leads++;
    if (l.milestone_qualified_at) row.qualified++;
    if (l.milestone_proposal_at) row.proposalsSent++;
    if (l.status === 'closed_won') row.won++;
    if (l.status === 'closed_lost') row.lost++;
    srcPerfMap.set(s, row);
  }
  const sourcePerformance = Array.from(srcPerfMap.values())
    .map((r) => ({ ...r, conversionRate: pct(r.won, r.leads) }))
    .sort((a, b) => b.leads - a.leads);

  return {
    range,
    leadsByDateSource,
    leadsByService,
    leadsByOwnerStatus,
    pipeline,
    pipelineOpenValue: sum(opps.filter((o) => OPEN_OPP_STAGES.includes(o.stage)), 'estimated_value'),
    scope: kinds ? kinds.map((k) => KIND_LABELS[k]) : null,
    wonLost,
    conversion,
    followUpPerformance,
    employeePerformance,
    sourcePerformance,
  };
}

// ------------------------------------------------------------------
// CSV exports (rows only; the route applies formula-injection-safe encoding)
// ------------------------------------------------------------------
/**
 * scope: null for administrators (everything), otherwise { lead, opportunity, task } SQL fragments and the user's lead kinds.
 */
export async function buildExport(db, kind, { range, owner = '', scope = null, displayTz = ADMIN_DISPLAY_TZ } = {}) {
  const pTz = isValidTimeZone(displayTz) ? displayTz : ADMIN_DISPLAY_TZ;
  const sTz = BUSINESS_TZ;
  const pAbbr = getTimeZoneAbbr(new Date(), pTz);
  const sAbbr = getTimeZoneAbbr(new Date(), sTz);
  const fmtPrimary = (iso) => (iso ? formatDateTimeInTz(iso, pTz, { includeTz: true }) : '');
  const fmtPhoenix = (iso) => (iso ? formatDateTimeInTz(iso, sTz, { includeTz: true }) : '');
  const fmtUtc = (iso) => normalizeUtcIso(iso) || '';
  const reasons = await getLostReasons(db);
  if (kind === 'leads') {
    const rows = scope
      ? await db.prepare(`${LEAD_SELECT} WHERE ${scope.lead.sql} ORDER BY i.received_at DESC`).all(...scope.lead.params)
      : await db.prepare(`${LEAD_SELECT} ORDER BY i.received_at DESC`).all();
    const filtered = rows.filter((l) => inRange(l.received_at, range) && (!owner || (owner === 'unassigned' ? !l.owner_user_id : l.owner_user_id === owner)));
    return {
      filename: 'crm-leads.csv',
      headers: [
        'Lead Ref',
        `Received (${pAbbr} - ${pTz})`,
        `Received (${sAbbr} - ${sTz})`,
        'Received (UTC ISO 8601)',
        'Type',
        'Team',
        'Source',
        'Classification',
        'Status',
        'Priority',
        'Owner',
        'Company',
        'Contact',
        'Email',
        'Phone',
        'Property',
        'City/ZIP',
        'Service',
        'Opportunity',
      ],
      rows: filtered.map((l) => [
        displayRef('L', l.inquiry_id),
        fmtPrimary(l.received_at),
        fmtPhoenix(l.received_at),
        fmtUtc(l.received_at),
        KIND_LABELS[l.inquiry_kind] || l.inquiry_kind,
        TEAM_LABELS[leadTeam(l)],
        LEAD_SOURCES[leadSource(l)] || leadSource(l),
        CLASSIFICATIONS[l.classification] || l.classification,
        LEAD_STATUS_LABELS[l.status] || l.status,
        PRIORITIES[l.priority] || l.priority || '',
        l.owner_name || 'Unassigned',
        l.org_name || '',
        l.contact_name || '',
        l.contact_email || '',
        l.contact_phone || '',
        l.prop_label || '',
        l.prop_loc || '',
        serviceLabel(l.service_family),
        l.opp_id ? displayRef('O', l.opp_id) : '',
      ]),
    };
  }
  if (kind === 'opportunities') {
    const rows = scope
      ? await db.prepare(`${OPP_SELECT} WHERE ${scope.opportunity.sql} ORDER BY o.created_at DESC`).all(...scope.opportunity.params)
      : await db.prepare(`${OPP_SELECT} ORDER BY o.created_at DESC`).all();
    const filtered = rows.filter((o) => inRange(o.created_at, range) && (!owner || (owner === 'unassigned' ? !o.owner_user_id : o.owner_user_id === owner)));
    return {
      filename: 'crm-opportunities.csv',
      headers: [
        'Opportunity Ref',
        'Deal Name',
        'Stage',
        'Estimated Value (USD)',
        'Expected Close',
        'Owner',
        'Company',
        'Contact',
        'Property',
        'Lost Reason',
        `Created (${pAbbr} - ${pTz})`,
        `Created (${sAbbr} - ${sTz})`,
        'Created (UTC ISO 8601)',
        `Closed (${pAbbr} - ${pTz})`,
        `Closed (${sAbbr} - ${sTz})`,
        'Lead Ref',
      ],
      rows: filtered.map((o) => [
        displayRef('O', o.opportunity_id),
        o.name,
        OPP_STAGE_LABELS[o.stage] || o.stage,
        o.estimated_value ?? '',
        o.expected_close_date || '',
        o.owner_name || 'Unassigned',
        o.org_name || '',
        o.contact_name || '',
        o.prop_label || '',
        o.lost_reason ? reasons.labels[o.lost_reason] || o.lost_reason : '',
        fmtPrimary(o.created_at),
        fmtPhoenix(o.created_at),
        fmtUtc(o.created_at),
        fmtPrimary(o.closed_at),
        fmtPhoenix(o.closed_at),
        o.inquiry_id ? displayRef('L', o.inquiry_id) : '',
      ]),
    };
  }
  if (kind === 'contacts') {
    const rows = await db
      .prepare('SELECT c.*, a.organization_name AS org_name FROM contacts c LEFT JOIN accounts a ON a.account_id = c.account_id ORDER BY LOWER(c.name)')
      .all();
    return {
      filename: 'crm-contacts.csv',
      headers: ['Name', 'Job Title', 'Company', 'Email', 'Phone', 'Preferred Contact', 'Marketing Consent', `Created (${pAbbr} - ${pTz})`, `Created (${sAbbr} - ${sTz})`],
      rows: rows.map((c) => [c.name, c.job_title || '', c.org_name || '', c.email || '', c.phone || '', c.preferred_method, Number(c.consent_marketing) ? 'Yes' : 'No', fmtPrimary(c.created_at), fmtPhoenix(c.created_at)]),
    };
  }
  if (kind === 'companies') {
    const rows = await db
      .prepare('SELECT a.*, u.full_name AS owner_name FROM accounts a LEFT JOIN users u ON u.user_id = a.owner_user_id ORDER BY LOWER(a.organization_name)')
      .all();
    return {
      filename: 'crm-companies.csv',
      headers: ['Company', 'Phone', 'Email', 'Website', 'Address', 'Account Owner', `Created (${pAbbr} - ${pTz})`, `Created (${sAbbr} - ${sTz})`],
      rows: rows.map((a) => [a.organization_name, a.phone || '', a.email || '', a.website || '', a.address || '', a.owner_name || '', fmtPrimary(a.created_at), fmtPhoenix(a.created_at)]),
    };
  }
  if (kind === 'properties') {
    const rows = await db
      .prepare('SELECT p.*, a.organization_name AS org_name FROM properties p LEFT JOIN accounts a ON a.account_id = p.account_id ORDER BY LOWER(p.site_label)')
      .all();
    return {
      filename: 'crm-properties.csv',
      headers: ['Property', 'Type', 'City/ZIP', 'Address', 'Company', `Created (${pAbbr} - ${pTz})`, `Created (${sAbbr} - ${sTz})`],
      rows: rows.map((p) => [p.site_label, CRM_PROPERTY_TYPES.find((t) => t.value === p.property_type)?.label || p.property_type, p.city_or_zip, p.address || '', p.org_name || '', fmtPrimary(p.created_at), fmtPhoenix(p.created_at)]),
    };
  }
  if (kind === 'follow-ups') {
    const rows = await db
      .prepare(
        `SELECT t.*, u.full_name AS assignee_name, a.organization_name AS org_name FROM crm_tasks t
         LEFT JOIN users u ON u.user_id = t.assigned_user_id LEFT JOIN accounts a ON a.account_id = t.account_id
         ${scope ? `WHERE ${scope.task.sql}` : ''} ORDER BY t.due_at DESC`
      )
      .all(...(scope ? scope.task.params : []));
    const filtered = rows.filter((t) => inRange(t.due_at, range) && (!owner || (owner === 'unassigned' ? !t.assigned_user_id : t.assigned_user_id === owner)));
    return {
      filename: 'crm-follow-ups.csv',
      headers: ['Follow-up', 'Type', 'Priority', 'Status', `Due (${pAbbr} - ${pTz})`, `Due (${sAbbr} - ${sTz})`, 'Assigned To', 'Company', `Completed (${pAbbr} - ${pTz})`, `Completed (${sAbbr} - ${sTz})`],
      rows: filtered.map((t) => [t.title, TASK_TYPES[t.task_type] || t.task_type, PRIORITIES[t.priority] || t.priority, t.status, fmtPrimary(t.due_at), fmtPhoenix(t.due_at), t.assignee_name || '', t.org_name || '', fmtPrimary(t.completed_at), fmtPhoenix(t.completed_at)]),
    };
  }
  if (kind === 'report-summary') {
    const r = await getReports(db, { range, owner, kinds: scope ? scope.kinds : null });
    const rows = [];
    for (const x of r.leadsByDateSource) rows.push(['Leads by month and source', x.month, x.sourceLabel, x.count, '']);
    for (const x of r.leadsByService) rows.push(['Leads by service', x.label, '', x.count, `qualified ${x.qualified}; won ${x.won}`]);
    for (const x of r.leadsByOwnerStatus) {
      rows.push(['Leads by owner', x.owner, Object.entries(x.statuses).map(([s, c]) => `${LEAD_STATUS_LABELS[s] || s}: ${c}`).join('; '), x.total, '']);
    }
    for (const x of r.pipeline) rows.push(['Pipeline', x.label, '', x.count, `estimated value ${x.value}`]);
    rows.push(['Won / lost', 'Won', '', r.wonLost.won, `estimated value ${r.wonLost.wonValue}`]);
    rows.push(['Won / lost', 'Lost', '', r.wonLost.lost, `estimated value ${r.wonLost.lostValue}`]);
    for (const x of r.conversion) rows.push(['Conversion', x.step, '', x.count, x.rate === null ? '' : `${x.rate}%`]);
    for (const x of r.followUpPerformance) rows.push(['Follow-up performance', x.assignee, `open ${x.open}; overdue ${x.overdue}`, x.completed, x.onTimeRate === null ? '' : `${x.onTimeRate}% on time`]);
    return { filename: 'crm-report-summary.csv', headers: ['Report', 'Group', 'Detail', 'Count', 'Notes'], rows };
  }
  return null;
}

// ------------------------------------------------------------------
// CRM settings (client decision D7): lost reasons and the unassigned-lead reminder. Defaults are the original values.
// ------------------------------------------------------------------
export const DEFAULT_UNASSIGNED_REMINDER_HOURS = 4;

async function readSetting(db, key) {
  const row = await db.prepare('SELECT value_json FROM crm_settings WHERE setting_key = ?').get(key);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return undefined;
  }
}

/** Lost reasons: every known label (historic deals always display) and the active list offered for new closures. */
export async function getLostReasons(db) {
  const stored = await readSetting(db, 'lost_reasons');
  const list =
    Array.isArray(stored) && stored.length
      ? stored.filter((r) => r && r.key && r.label).map((r) => ({ key: r.key, label: r.label, active: r.active !== false }))
      : Object.entries(LOST_REASONS).map(([key, label]) => ({ key, label, active: true }));
  const labels = { ...LEGACY_LOST_REASON_LABELS, ...LOST_REASONS };
  for (const r of list) labels[r.key] = r.label;
  return { list, active: list.filter((r) => r.active), labels };
}

export async function getCrmSettings(db) {
  const hours = Number(await readSetting(db, 'unassigned_reminder_hours'));
  const reasons = await getLostReasons(db);
  return {
    unassignedReminderHours: Number.isInteger(hours) && hours >= 1 && hours <= 72 ? hours : DEFAULT_UNASSIGNED_REMINDER_HOURS,
    lostReasons: reasons.list,
  };
}

function reasonKey(label) {
  return String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

/**
 * Saves CRM settings. Lost reasons are never deleted (historic deals keep their label): they can be renamed,
 * switched off or added. fields: unassigned_reminder_hours, reason_label_<key>, reason_active_<key>, new_reason.
 */
export async function saveCrmSettings(db, actor, fields) {
  const errors = {};
  const hours = Number(String(fields.unassigned_reminder_hours ?? '').trim());
  if (!Number.isInteger(hours) || hours < 1 || hours > 72) errors.unassigned_reminder_hours = 'Enter a whole number of hours between 1 and 72.';
  const current = (await getLostReasons(db)).list;
  const next = current.map((r) => {
    const rawLabel = fields[`reason_label_${r.key}`];
    const label = rawLabel !== undefined ? str(rawLabel, 80) : r.label;
    const rawActive = fields[`reason_active_${r.key}`];
    const active = rawActive === undefined ? r.active : ['1', 'true', 'on', 'yes'].includes(String(rawActive));
    if (!label) errors[`reason_label_${r.key}`] = 'A lost reason needs a name.';
    return { key: r.key, label: label || r.label, active };
  });
  const added = str(fields.new_reason, 80);
  if (added) {
    if (next.some((r) => r.label.toLowerCase() === added.toLowerCase())) errors.new_reason = 'That lost reason already exists.';
    else {
      let key = reasonKey(added) || 'reason';
      while (next.some((r) => r.key === key)) key = `${key}_2`;
      next.push({ key, label: added, active: true });
    }
  }
  if (!next.some((r) => r.active)) errors.new_reason = 'Keep at least one lost reason active.';
  if (Object.keys(errors).length) return fail(422, 'Please correct the highlighted fields.', { errors });
  const nowIso = new Date().toISOString();
  await db.transaction(async (tx) => {
    const put = async (key, value) => {
      const exists = await tx.prepare('SELECT setting_key FROM crm_settings WHERE setting_key = ?').get(key);
      if (exists) {
        await tx.prepare('UPDATE crm_settings SET value_json = ?, updated_by = ?, updated_at = ? WHERE setting_key = ?').run(JSON.stringify(value), actor?.user_id || null, nowIso, key);
      } else {
        await tx.prepare('INSERT INTO crm_settings (setting_key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)').run(key, JSON.stringify(value), actor?.user_id || null, nowIso);
      }
    };
    await put('unassigned_reminder_hours', hours);
    await put('lost_reasons', next);
  });
  return { ok: true, message: 'CRM settings saved.', hours, reasons: next };
}

// ------------------------------------------------------------------
// "My work": the personal task list shown on the CRM overview and the main admin dashboard.
// ------------------------------------------------------------------
const OPEN_LEAD_STATUSES = ['received', 'contacted', 'qualified', 'proposal_sent', 'negotiation'];

export async function getMyWork(db, acc, { limit = 6 } = {}) {
  const me = acc.userId;
  const openPh = OPEN_LEAD_STATUSES.map(() => '?').join(', ');
  const openSql = `i.status IN (${openPh}) AND i.classification IN ('valid', 'existing_service')`;
  const closedPh = ['closed_won', 'closed_lost', 'resolved'].map(() => '?').join(', ');
  const worksLeads = acc.admin || acc.areas.length > 0;
  const kinds = acc.admin ? Object.values(AREA_KIND) : acc.areas.map((a) => AREA_KIND[a]);
  const kindPh = kinds.map(() => '?').join(', ');
  const count = async (sql, params) => Number((await db.prepare(sql).get(...params))?.c || 0);
  const nowIso = new Date().toISOString();
  const weekIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const todayBounds = tzDayBoundsToUtc(getDateKeyInTz(nowIso, ADMIN_DISPLAY_TZ), ADMIN_DISPLAY_TZ);
  const [
    myLeads,
    myLeadsTotal,
    needsFirstContact,
    needsFirstContactTotal,
    pickup,
    pickupTotal,
    myTasks,
    dueTodayTasks,
    dueTodayTasksTotal,
    overdueTasksList,
    overdueTasks,
    awaitingProposals,
    awaitingProposalsTotal,
    recentlyUpdated,
    closedLeads,
    closedLeadsTotal,
    myOpps,
  ] = await Promise.all([
    worksLeads ? db.prepare(`${LEAD_SELECT} WHERE i.owner_user_id = ? AND ${openSql} ORDER BY i.received_at DESC LIMIT ?`).all(me, ...OPEN_LEAD_STATUSES, limit) : [],
    worksLeads ? count(`SELECT COUNT(*) AS c FROM inquiries i WHERE i.owner_user_id = ? AND ${openSql}`, [me, ...OPEN_LEAD_STATUSES]) : 0,
    worksLeads ? db.prepare(`${LEAD_SELECT} WHERE i.owner_user_id = ? AND i.status = 'received' AND i.contacted_at IS NULL AND i.classification IN ('valid', 'existing_service') ORDER BY i.received_at ASC LIMIT ?`).all(me, limit) : [],
    worksLeads ? count(`SELECT COUNT(*) AS c FROM inquiries i WHERE i.owner_user_id = ? AND i.status = 'received' AND i.contacted_at IS NULL AND i.classification IN ('valid', 'existing_service')`, [me]) : 0,
    worksLeads
      ? db.prepare(`${LEAD_SELECT} WHERE i.owner_user_id IS NULL AND i.inquiry_kind IN (${kindPh}) AND ${openSql} ORDER BY i.received_at ASC LIMIT ?`).all(...kinds, ...OPEN_LEAD_STATUSES, limit)
      : [],
    worksLeads ? count(`SELECT COUNT(*) AS c FROM inquiries i WHERE i.owner_user_id IS NULL AND i.inquiry_kind IN (${kindPh}) AND ${openSql}`, [...kinds, ...OPEN_LEAD_STATUSES]) : 0,
    db
      .prepare(
        `SELECT t.*, a.organization_name AS org_name FROM crm_tasks t LEFT JOIN accounts a ON a.account_id = t.account_id
         WHERE t.assigned_user_id = ? AND t.status = 'open' AND t.due_at <= ? ORDER BY t.due_at ASC LIMIT ?`
      )
      .all(me, weekIso, limit),
    db
      .prepare(
        `SELECT t.*, a.organization_name AS org_name FROM crm_tasks t LEFT JOIN accounts a ON a.account_id = t.account_id
         WHERE t.assigned_user_id = ? AND t.status = 'open' AND t.due_at >= ? AND t.due_at < ? ORDER BY t.due_at ASC LIMIT ?`
      )
      .all(me, todayBounds.startIso, todayBounds.endIso, limit),
    count(`SELECT COUNT(*) AS c FROM crm_tasks t WHERE t.assigned_user_id = ? AND t.status = 'open' AND t.due_at >= ? AND t.due_at < ?`, [me, todayBounds.startIso, todayBounds.endIso]),
    db
      .prepare(
        `SELECT t.*, a.organization_name AS org_name FROM crm_tasks t LEFT JOIN accounts a ON a.account_id = t.account_id
         WHERE t.assigned_user_id = ? AND t.status = 'open' AND t.due_at < ? ORDER BY t.due_at ASC LIMIT ?`
      )
      .all(me, nowIso, limit),
    count(`SELECT COUNT(*) AS c FROM crm_tasks t WHERE t.assigned_user_id = ? AND t.status = 'open' AND t.due_at < ?`, [me, nowIso]),
    acc.sales
      ? db.prepare(`SELECT pr.*, a.organization_name AS org_name FROM crm_proposals pr LEFT JOIN accounts a ON a.account_id = pr.account_id LEFT JOIN inquiries i ON i.inquiry_id = pr.inquiry_id WHERE pr.status = 'sent' AND (pr.created_by = ? OR i.owner_user_id = ?${acc.admin || acc.team ? ' OR 1=1' : ''}) ORDER BY pr.sent_at ASC LIMIT ?`).all(me, me, limit)
      : [],
    acc.sales
      ? count(`SELECT COUNT(*) AS c FROM crm_proposals pr LEFT JOIN inquiries i ON i.inquiry_id = pr.inquiry_id WHERE pr.status = 'sent' AND (pr.created_by = ? OR i.owner_user_id = ?${acc.admin || acc.team ? ' OR 1=1' : ''})`, [me, me])
      : 0,
    worksLeads ? db.prepare(`${LEAD_SELECT} WHERE i.owner_user_id = ? AND i.classification NOT IN ('spam', 'test') ORDER BY i.updated_at DESC LIMIT ?`).all(me, limit) : [],
    worksLeads ? db.prepare(`${LEAD_SELECT} WHERE i.owner_user_id = ? AND i.status IN (${closedPh}) ORDER BY i.updated_at DESC LIMIT ?`).all(me, 'closed_won', 'closed_lost', 'resolved', limit) : [],
    worksLeads ? count(`SELECT COUNT(*) AS c FROM inquiries i WHERE i.owner_user_id = ? AND i.status IN (${closedPh})`, [me, 'closed_won', 'closed_lost', 'resolved']) : 0,
    acc.sales ? listOpportunities(db, { stage: 'open', owner: me }, { pageSize: limit }) : null,
  ]);
  return {
    myLeads,
    myLeadsTotal,
    needsFirstContact,
    needsFirstContactTotal,
    pickup,
    pickupTotal,
    myTasks,
    dueTodayTasks,
    dueTodayTasksTotal,
    overdueTasksList,
    overdueTasks,
    awaitingProposals,
    awaitingProposalsTotal,
    recentlyUpdated,
    closedLeads,
    closedLeadsTotal,
    myOpps: myOpps ? myOpps.items : null,
    myOppsTotal: myOpps ? myOpps.total : 0,
  };
}
