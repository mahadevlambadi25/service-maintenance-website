// CRM authorization: what a staff user may see and do in the internal CRM.
// Platform Administrators (MANAGE_LEADS_CRM) have full access. Everyone else needs per-user CRM permissions
// granted by an administrator. All record-level rules live here so pages, APIs, exports and notifications agree.
//
// Record visibility (client decision D3):
//   - a user works in an "area": sales (new-business leads) and/or service (existing-customer service requests);
//   - by default they see leads in their area that are assigned to them or still unassigned;
//   - team-wide visibility of every lead in their area requires the crm_team permission.
import { getCrmGrants, hasPermission, isCrmGrantEligible, PERMISSIONS } from './auth.js';

export const AREA_KIND = { sales: 'new_business', service: 'existing_service' };

export function leadArea(inq) {
  return inq && inq.inquiry_kind === 'existing_service' ? 'service' : 'sales';
}

/** Resolves a user's effective CRM capabilities. */
export function crmAccess(user) {
  const admin = hasPermission(user, PERMISSIONS.MANAGE_LEADS_CRM);
  const can = (perm) => admin || hasPermission(user, perm);
  const a = {
    userId: user?.user_id || null,
    admin,
    sales: can(PERMISSIONS.CRM_SALES),
    service: can(PERMISSIONS.CRM_SERVICE),
    customers: can(PERMISSIONS.CRM_CUSTOMERS),
    followups: can(PERMISSIONS.CRM_FOLLOWUPS),
    team: can(PERMISSIONS.CRM_TEAM),
    assign: can(PERMISSIONS.CRM_ASSIGN),
    reports: can(PERMISSIONS.CRM_REPORTS),
    export: can(PERMISSIONS.CRM_EXPORT),
    settings: can(PERMISSIONS.CRM_SETTINGS),
  };
  a.areas = [a.sales && 'sales', a.service && 'service'].filter(Boolean);
  a.any = admin || a.areas.length > 0 || a.customers || a.followups || a.reports || a.export || a.settings;
  return a;
}

export function canUseArea(acc, area) {
  return acc.admin || acc.areas.includes(area);
}

/** Lead visibility: admin; or area + (team, owner, or unassigned). */
export function canViewLead(acc, inq) {
  if (!inq) return false;
  if (acc.admin) return true;
  if (!canUseArea(acc, leadArea(inq))) return false;
  return acc.team || !inq.owner_user_id || inq.owner_user_id === acc.userId;
}

/** Changing a lead's status/priority/classification: the lead must be visible. Unassigned leads must be taken first. */
export function canEditLead(acc, inq) {
  if (!canViewLead(acc, inq)) return false;
  return acc.admin || acc.team || inq.owner_user_id === acc.userId;
}

/**
 * Assignment rules:
 *   - admin, or crm_assign + visibility: assign to any eligible user;
 *   - otherwise a user may only take an unassigned lead themselves ("Assign to me").
 */
export function canAssignLead(acc, inq, nextOwnerId) {
  if (!canViewLead(acc, inq)) return false;
  if (acc.admin || acc.assign) return true;
  return !inq.owner_user_id && nextOwnerId === acc.userId;
}

/** SQL fragment restricting inquiries (alias i) to what the user may see. */
export function leadScopeSql(acc, alias = 'i') {
  if (acc.admin) return { sql: '1=1', params: [] };
  if (!acc.areas.length) return { sql: '1=0', params: [] };
  const kinds = acc.areas.map((a) => AREA_KIND[a]);
  let sql = `${alias}.inquiry_kind IN (${kinds.map(() => '?').join(', ')})`;
  const params = [...kinds];
  if (!acc.team) {
    sql += ` AND (${alias}.owner_user_id = ? OR ${alias}.owner_user_id IS NULL)`;
    params.push(acc.userId);
  }
  return { sql: `(${sql})`, params };
}

/** Opportunity visibility (sales area only). `opp` carries owner_user_id and lead_owner_user_id. */
export function canViewOpportunity(acc, opp) {
  if (!opp) return false;
  if (acc.admin) return true;
  if (!acc.sales) return false;
  if (acc.team) return true;
  const owners = [opp.owner_user_id, opp.lead_owner_user_id];
  if (owners.includes(acc.userId)) return true;
  return !opp.owner_user_id && !opp.lead_owner_user_id;
}

export function canEditOpportunity(acc, opp) {
  if (!canViewOpportunity(acc, opp)) return false;
  return acc.admin || acc.team || opp.owner_user_id === acc.userId || (!opp.owner_user_id && opp.lead_owner_user_id === acc.userId);
}

/** SQL fragment for crm_opportunities (alias o) joined to inquiries (alias li). */
export function opportunityScopeSql(acc, alias = 'o', leadAlias = 'li') {
  if (acc.admin) return { sql: '1=1', params: [] };
  if (!acc.sales) return { sql: '1=0', params: [] };
  if (acc.team) return { sql: '1=1', params: [] };
  return {
    sql: `(${alias}.owner_user_id = ? OR ${leadAlias}.owner_user_id = ? OR (${alias}.owner_user_id IS NULL AND ${leadAlias}.owner_user_id IS NULL))`,
    params: [acc.userId, acc.userId],
  };
}

/** Follow-ups: admin all; others their own, plus (team) those on leads/opportunities in their area. */
export function taskScopeSql(acc, alias = 't') {
  if (acc.admin) return { sql: '1=1', params: [] };
  const parts = [`${alias}.assigned_user_id = ?`, `(${alias}.assigned_user_id IS NULL AND ${alias}.created_by = ?)`];
  const params = [acc.userId, acc.userId];
  if (acc.team && acc.areas.length) {
    const kinds = acc.areas.map((a) => AREA_KIND[a]);
    const ph = kinds.map(() => '?').join(', ');
    parts.push(
      `EXISTS (SELECT 1 FROM inquiries ti WHERE ti.inquiry_kind IN (${ph}) AND (ti.inquiry_id = ${alias}.inquiry_id OR ti.inquiry_id = (SELECT tor.inquiry_id FROM crm_opportunities tor WHERE tor.opportunity_id = ${alias}.opportunity_id)))`
    );
    params.push(...kinds);
  }
  return { sql: `(${parts.join(' OR ')})`, params };
}

/** Users who can be given work in an area (owners / assignees). */
export function isEligibleForArea(user, area) {
  if (!user || !user.active) return false;
  const acc = crmAccess(user);
  return acc.admin || acc.areas.includes(area);
}

/** Summarises a user's grants for display (e.g. Users & Roles). */
export function describeCrmGrants(user) {
  if (hasPermission(user, PERMISSIONS.MANAGE_LEADS_CRM)) return { eligible: true, admin: true, keys: [] };
  return { eligible: isCrmGrantEligible(user), admin: false, keys: isCrmGrantEligible(user) ? getCrmGrants(user) : [] };
}
