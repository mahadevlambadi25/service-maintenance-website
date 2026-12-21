// Internal CRM routes: /admin/crm/* pages and /admin/api/crm/* JSON + CSV endpoints.
// Authorization is enforced here on the server for every page, API call and export:
//   - Platform Administrators (manage_leads_crm) have full access;
//   - other staff need per-user CRM permissions (see services/crm-access.js), and record-level rules decide which
//     leads, opportunities and follow-ups they can see or change. Records outside a user's scope return 404.
// Every mutation requires POST + CSRF token, and every change is written to the audit log.
import { isExternalCrmEnabled } from '../config.js';
import { generateUuid } from '../lib/crypto.js';
import { parseRequestBody } from '../lib/multipart.js';
import { buildSafeCsv, escapeHtml } from '../lib/sanitize.js';
import { authenticateSession, recordAudit } from '../services/auth.js';
import * as Crm from '../services/crm.js';
import {
  AREA_KIND,
  canAssignLead,
  canEditLead,
  canEditOpportunity,
  canViewLead,
  canViewOpportunity,
  crmAccess,
  leadArea,
  leadScopeSql,
  opportunityScopeSql,
  taskScopeSql,
} from '../services/crm-access.js';
import { renderAdminShell } from '../views/admin-views.js';
import * as V from '../views/admin-crm-views.js';

const ID = '([a-zA-Z0-9-]{8,64})';

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function isCrmApiPath(pathname) {
  // Legacy Freshsales endpoints (/admin/api/crm/replay, /admin/api/crm/fault-mode) stay in api-admin.js.
  return pathname.startsWith('/admin/api/crm/') && !/^\/admin\/api\/crm\/(replay|fault-mode)(\/|$)/.test(pathname);
}

export function isCrmRoute(pathname) {
  return pathname === '/admin/crm' || pathname.startsWith('/admin/crm/') || pathname === '/admin/leads' || isCrmApiPath(pathname);
}

function respond(res, result, extra = {}) {
  if (!result.ok) {
    sendJson(res, result.status || 400, { ok: false, message: result.message, errors: result.errors, existing_id: result.existing_id });
    return;
  }
  sendJson(res, 200, { ...result, ...extra });
}

/** Record-level scopes for list queries; null for administrators (no restriction). */
export function crmScopes(acc) {
  if (acc.admin) return null;
  return {
    lead: leadScopeSql(acc, 'i'),
    opportunity: opportunityScopeSql(acc, 'o', 'i'),
    task: taskScopeSql(acc, 't'),
    kinds: acc.areas.map((a) => AREA_KIND[a]),
  };
}

function forbiddenPage(res, session, nonce, message) {
  sendHtml(
    res,
    403,
    renderAdminShell({
      title: 'Access Denied (403)',
      user: session,
      csrfToken: session.csrf_token,
      currentSection: 'overview',
      nonce,
      bodyHtml: `<div class="status-banner status-banner--error"><strong>403 Forbidden:</strong> ${escapeHtml(message)}</div><a href="/admin/" class="btn btn--secondary">Return to Dashboard</a>`,
    })
  );
}

export async function handleCrmRoutes(req, res, db, urlObj, nonce) {
  const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
  if (!isCrmRoute(pathname)) return false;
  const isApi = pathname.startsWith('/admin/api/');

  const session = await authenticateSession(db, req);
  if (!session) {
    if (isApi) sendJson(res, 401, { ok: false, message: 'Authentication required.' });
    else {
      res.writeHead(302, { Location: '/admin/login' });
      res.end();
    }
    return true;
  }
  const acc = crmAccess(session);
  if (!acc.any) {
    if (isApi) sendJson(res, 403, { ok: false, message: 'Forbidden: CRM access has not been granted to your account.' });
    else forbiddenPage(res, session, nonce, 'CRM access has not been granted to your account. A Platform Administrator can grant CRM permissions in Users & Roles.');
    return true;
  }

  if (isApi) return handleCrmApi(req, res, db, urlObj, pathname, session, acc);
  return handleCrmPages(req, res, db, urlObj, pathname, session, acc, nonce);
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------
async function handleCrmPages(req, res, db, urlObj, pathname, session, acc, nonce) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, message: 'Method not allowed.' });
    return true;
  }
  const qp = (k) => String(urlObj.searchParams.get(k) || '').trim();
  const redirect = (location) => {
    res.writeHead(302, { Location: location });
    res.end();
    return true;
  };
  // Delivery history moved to Settings & Backups (administrators only).
  const deliveryUrl = acc.admin ? '/admin/settings?section=delivery#delivery-history' : '/admin/crm';
  if (pathname === '/admin/leads') return redirect(qp('tab') === 'queues' ? deliveryUrl : '/admin/crm/leads');
  if (pathname === '/admin/crm/queues') return redirect(deliveryUrl);

  try {
    await Crm.generateDueNotifications(db);
  } catch {
    // Reminder generation never blocks the CRM pages.
  }
  const unread = await Crm.countUnreadNotifications(db, session.user_id);
  const csrf = session.csrf_token;
  const me = session.user_id;
  const page = qp('page') || '1';
  const scopes = crmScopes(acc);
  const scopeFor = () => (scopes ? { lead: scopes.lead, opportunity: scopes.opportunity, task: scopes.task } : {});
  const common = { unread, acc };
  const shell = (title, subtitle, bodyHtml, status = 200) =>
    sendHtml(res, status, renderAdminShell({ title, subtitle, user: session, csrfToken: csrf, currentSection: 'crm', nonce, bodyHtml, crmUnread: unread }));
  const notFound = (what) =>
    shell(
      `${what} not found`,
      '',
      `${V.renderCrmTabs('', common)}<div class="status-banner status-banner--error">This ${what.toLowerCase()} does not exist, was removed, or is not available to you.</div>`,
      404
    );
  const denied = (what) =>
    shell('Not available', '', `${V.renderCrmTabs('', common)}<div class="status-banner status-banner--error">${escapeHtml(what)} is not part of your CRM permissions.</div>`, 403);
  const allCompanies = async () => db.prepare('SELECT account_id, organization_name FROM accounts ORDER BY LOWER(organization_name)').all();
  // Activities on customer records can mention leads the viewer may not see; drop those entries.
  const visibleActivities = (activities, leads, opportunities) => {
    if (acc.admin) return activities;
    const leadIds = new Set(leads.map((l) => l.inquiry_id));
    const oppIds = new Set(opportunities.map((o) => o.opportunity_id));
    return activities.filter((a) => (!a.inquiry_id || leadIds.has(a.inquiry_id)) && (!a.opportunity_id || oppIds.has(a.opportunity_id)));
  };
  let m;

  if (pathname === '/admin/crm') {
    const work = await Crm.getMyWork(db, acc);
    let metrics = null;
    let workflowSummary = null;
    if (acc.reports && (acc.admin || acc.areas.length)) {
      const range = Crm.resolveDateRange({ preset: qp('preset') || '30d', from: qp('from'), to: qp('to') });
      metrics = await Crm.getDashboardMetrics(db, range, { kinds: scopes ? scopes.kinds : null });
    }
    if (acc.admin || acc.team) {
      workflowSummary = await Crm.getAdminWorkflowSummary(db);
    }
    shell('CRM', 'Your leads, follow-ups and deals.', V.renderCrmOverview({ work, metrics, workflowSummary, ...common }));
    return true;
  }

  // ---- Leads -------------------------------------------------------
  if ((pathname === '/admin/crm/leads' || pathname.startsWith('/admin/crm/leads/')) && !acc.areas.length) return denied('Working with leads'), true;
  if (pathname === '/admin/crm/leads') {
    const filters = { q: qp('q'), status: qp('status'), team: qp('team'), owner: qp('owner'), priority: qp('priority'), source: qp('source'), classification: qp('classification'), from: qp('from'), to: qp('to'), tz: qp('tz') };
    const result = await Crm.listLeads(db, { ...filters, owner: filters.owner === 'me' ? me : filters.owner, scope: scopes?.lead }, { page, pageSize: 20 });
    const users = acc.admin || acc.team || acc.assign ? await Crm.listCrmUsers(db) : [];
    const workload = acc.admin || acc.assign ? await Crm.getEmployeeWorkload(db) : null;
    shell('CRM Leads', 'Website inquiries and manually entered leads.', V.renderLeadsList({ result, filters, users, workload, csrf, ...common }));
    return true;
  }
  if (pathname === '/admin/crm/leads/new') {
    const users = acc.admin || acc.assign ? await Crm.listCrmUsers(db) : [];
    shell(
      'Add Lead',
      '',
      V.renderLeadNewForm({ csrf, users, currentUserId: me, idempotencyKey: generateUuid(), companies: acc.customers ? await allCompanies() : [], ...common })
    );
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/leads/${ID}$`)))) {
    const data = await Crm.getLead(db, m[1]);
    if (!data || !canViewLead(acc, data.lead)) return notFound('Lead'), true;
    const users = await Crm.listCrmUsers(db, { area: leadArea(data.lead) });
    const lostReasons = data.opportunity?.lost_reason ? await Crm.getLostReasons(db) : null;
    const deliveryRows = acc.admin ? await db.prepare('SELECT target_system, status, updated_at FROM crm_delivery_queue WHERE inquiry_id = ? ORDER BY created_at').all(m[1]) : [];
    const perms = {
      edit: canEditLead(acc, data.lead),
      assignAny: acc.admin || acc.assign,
      takeIt: !data.lead.owner_user_id && canAssignLead(acc, data.lead, me),
      oppLink: data.opportunity ? canViewOpportunity(acc, { ...data.opportunity, lead_owner_user_id: data.lead.owner_user_id }) : false,
      handoverEdit: acc.admin || acc.service || (data.opportunity ? canEditOpportunity(acc, data.opportunity) : false),
      serviceJobEdit: acc.admin || acc.service,
      approveProposal: acc.admin || acc.team || acc.assign,
    };
    shell(
      `Lead ${Crm.displayRef('L', m[1])}`,
      data.lead.org_name || '',
      V.renderLeadDetail({ data, csrf, users, currentUserId: me, externalCrmEnabled: isExternalCrmEnabled(), deliveryRows, lostReasons, perms, ...common })
    );
    return true;
  }

  // ---- Pipeline (sales; Operations staff may open a single won deal only when a handover exists) ----
  const isSingleOppPath = new RegExp(`^/admin/crm/opportunities/${ID}$`).test(pathname);
  if (pathname === '/admin/crm/opportunities' && !acc.sales) return denied('The sales pipeline'), true;
  if (pathname.startsWith('/admin/crm/opportunities/') && !acc.sales && !(isSingleOppPath && acc.service)) return denied('The sales pipeline'), true;
  if (pathname === '/admin/crm/opportunities') {
    const view = qp('view') === 'list' ? 'list' : 'board';
    const filters = { q: qp('q'), stage: qp('stage'), owner: qp('owner') };
    const ownerQ = filters.owner === 'me' ? me : filters.owner;
    const result = view === 'list' ? await Crm.listOpportunities(db, { ...filters, owner: ownerQ, scope: scopes?.opportunity }, { page, pageSize: 20 }) : null;
    const board =
      view === 'board'
        ? await Crm.getPipelineBoard(db, {
          owner: ownerQ,
          leadScope: scopes ? leadScopeSql({ ...acc, areas: ['sales'] }, 'i') : null,
          oppScope: scopes?.opportunity || null,
        })
        : null;
    const users = acc.admin || acc.team ? await Crm.listCrmUsers(db, { area: 'sales' }) : [];
    shell('CRM Pipeline', 'Sales pipeline from new leads to won or lost deals.', V.renderOpportunitiesList({ result, board, view, filters, users, ...common }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/opportunities/${ID}$`)))) {
    const data = await Crm.getOpportunity(db, m[1]);
    if (!data || (!acc.service && !canViewOpportunity(acc, data.opportunity))) return notFound('Opportunity'), true;
    if (acc.service && !acc.sales && !acc.admin && !data.handover) return notFound('Opportunity'), true;
    const users = await Crm.listCrmUsers(db, { area: 'sales' });
    const opsUsers = await Crm.listCrmUsers(db, { area: 'service' });
    const lostReasons = await Crm.getLostReasons(db);
    const perms = {
      edit: canEditOpportunity(acc, data.opportunity),
      assignAny: acc.admin || acc.assign,
      reopen: acc.admin || acc.assign || acc.team,
      handoverEdit: acc.admin || acc.service || canEditOpportunity(acc, data.opportunity),
      serviceJobEdit: acc.admin || acc.service,
      approveProposal: acc.admin || acc.team || acc.assign,
    };
    shell(
      `Opportunity ${Crm.displayRef('O', m[1])}`,
      data.opportunity.org_name || '',
      V.renderOpportunityDetail({ data, csrf, users, opsUsers, currentUserId: me, lostReasons, perms, ...common })
    );
    return true;
  }

  // ---- Service Handovers (won deals handed to operations) ----------
  if (pathname === '/admin/crm/handovers') {
    if (!acc.admin && !acc.sales && !acc.service) return denied('Service handovers'), true;
    const statusFilter = ['pending', 'acknowledged', 'completed'].includes(qp('status')) ? qp('status') : '';
    const ownerUserId = !acc.admin && !acc.team && !acc.service ? me : null;
    const items = await Crm.listHandovers(db, { status: statusFilter, ownerUserId });
    shell('Service Handovers', 'Won deals handed from Sales to Operations.', V.renderHandoversList({ items, statusFilter, ...common }));
    return true;
  }

  // ---- Service Delivery Jobs (post-handover execution; separate from Hiring jobs) ----------
  if (pathname === '/admin/crm/service-jobs') {
    if (!acc.admin && !acc.sales && !acc.service) return denied('Service jobs'), true;
    const statusFilter = Crm.SERVICE_JOB_STATUSES.includes(qp('status')) ? qp('status') : '';
    const ownerFilter = !acc.admin && !acc.team && !acc.service ? me : null;
    const items = await Crm.listServiceJobs(db, { status: statusFilter, owner_user_id: ownerFilter });
    const opsUsers = await Crm.listCrmUsers(db, { area: 'service' });
    const canManage = acc.admin || acc.service;
    shell('Service Delivery Jobs', 'Post-handover service execution and completion tracking.', V.renderServiceJobsList({ items, opsUsers, statusFilter, canManage, csrf, ...common }));
    return true;
  }

  // ---- Customers (companies, contacts, properties) ------------------
  if (/^\/admin\/crm\/(companies|contacts|properties)(\/|$)/.test(pathname) && !acc.customers) return denied('Customer records'), true;
  const workUsers = async () => (acc.admin || acc.assign ? Crm.listCrmUsers(db) : []);

  if (pathname === '/admin/crm/companies') {
    const filters = { q: qp('q'), owner: qp('owner') };
    const result = await Crm.listCompanies(db, { ...filters, scope: scopes }, { page, pageSize: 20 });
    shell('CRM Customers', 'Companies, contacts and properties.', V.renderCompaniesList({ result, filters, users: await Crm.listCrmUsers(db), ...common }));
    return true;
  }
  if (pathname === '/admin/crm/companies/new') {
    shell('Add Company', '', V.renderCompanyNew({ csrf, users: await workUsers(), ...common }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/companies/${ID}$`)))) {
    const data = await Crm.getCompany(db, m[1], scopeFor());
    if (!data) return notFound('Company'), true;
    data.activities = visibleActivities(data.activities, data.leads, data.opportunities);
    shell(data.company.organization_name, 'Company', V.renderCompanyDetail({ data, csrf, users: await workUsers(), currentUserId: me, ...common }));
    return true;
  }

  if (pathname === '/admin/crm/contacts') {
    const filters = { q: qp('q') };
    const result = await Crm.listContacts(db, { ...filters, scope: scopes }, { page, pageSize: 20 });
    shell('CRM Customers', 'Companies, contacts and properties.', V.renderContactsList({ result, filters, ...common }));
    return true;
  }
  if (pathname === '/admin/crm/contacts/new') {
    shell('Add Contact', '', V.renderContactNew({ csrf, companies: await allCompanies(), presetAccountId: qp('account_id'), ...common }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/contacts/${ID}$`)))) {
    const data = await Crm.getContact(db, m[1], scopeFor());
    if (!data) return notFound('Contact'), true;
    data.activities = visibleActivities(data.activities, data.leads, data.opportunities);
    shell(data.contact.name, 'Contact', V.renderContactDetail({ data, csrf, users: await workUsers(), companies: await allCompanies(), currentUserId: me, ...common }));
    return true;
  }

  if (pathname === '/admin/crm/properties') {
    const filters = { q: qp('q'), property_type: qp('property_type') };
    const result = await Crm.listProperties(db, { ...filters, scope: scopes }, { page, pageSize: 20 });
    shell('CRM Customers', 'Companies, contacts and properties.', V.renderPropertiesList({ result, filters, ...common }));
    return true;
  }
  if (pathname === '/admin/crm/properties/new') {
    shell('Add Property', '', V.renderPropertyNew({ csrf, companies: await allCompanies(), presetAccountId: qp('account_id'), ...common }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/properties/${ID}$`)))) {
    const data = await Crm.getProperty(db, m[1], scopeFor());
    if (!data) return notFound('Property'), true;
    data.activities = visibleActivities(data.activities, data.leads, data.opportunities);
    const companyContacts = data.property.account_id
      ? await db.prepare('SELECT contact_id, name FROM contacts WHERE account_id = ? ORDER BY LOWER(name)').all(data.property.account_id)
      : [];
    shell(
      data.property.site_label,
      'Property',
      V.renderPropertyDetail({ data, csrf, users: await workUsers(), companies: await allCompanies(), companyContacts, currentUserId: me, ...common })
    );
    return true;
  }

  // ---- Follow-ups --------------------------------------------------
  if (pathname === '/admin/crm/follow-ups') {
    if (!acc.followups) return denied('Follow-ups'), true;
    const statusRaw = qp('status') || 'open';
    const status = ['open', 'due_today', 'overdue', 'upcoming', 'completed', 'cancelled', 'all'].includes(statusRaw) ? statusRaw : 'open';
    const seeOthers = acc.admin || acc.team;
    const assigneeRaw = seeOthers ? qp('assignee') || 'me' : 'me';
    const assignee = assigneeRaw === 'me' ? me : assigneeRaw === 'all' ? '' : assigneeRaw;
    const [result, taskCounts] = await Promise.all([
      Crm.listTasks(db, { status, assignee, scope: scopes?.task }, { page, pageSize: 25 }),
      Crm.getTaskCounts(db, { assignee, scope: scopes?.task }),
    ]);
    const users = seeOthers ? await Crm.listCrmUsers(db) : [];
    shell('CRM Follow-ups', 'Scheduled calls, meetings and customer follow-ups.', V.renderFollowUps({ result, taskCounts, filters: { status, assignee: assigneeRaw }, users, csrf, ...common }));
    return true;
  }

  // ---- Reports -----------------------------------------------------
  if (pathname === '/admin/crm/reports') {
    if (!acc.reports) return denied('CRM reports'), true;
    const range = Crm.resolveDateRange({ preset: qp('preset') || 'all', from: qp('from'), to: qp('to') });
    const owner = qp('owner');
    if (!acc.admin && !acc.areas.length) {
      shell('CRM Reports', 'Sales and follow-up reporting.', `${V.renderCrmTabs('reports', { acc })}<section class="admin-card"><h2>No reporting area yet</h2><p>CRM reports show figures for the areas you work in. Ask a Platform Administrator to add <strong>Sales leads &amp; pipeline</strong> or <strong>Service requests</strong> to your CRM access.</p></section>`);
      return true;
    }
    const reports = await Crm.getReports(db, { range, owner, kinds: scopes ? scopes.kinds : null });
    shell('CRM Reports', 'Sales and follow-up reporting.', V.renderReports({ reports, users: await Crm.listCrmUsers(db), owner, ...common }));
    return true;
  }

  // ---- Notifications (reached from the top-bar bell) -----------------
  if (pathname === '/admin/crm/notifications') {
    const filter = qp('filter') === 'unread' ? 'unread' : 'all';
    const result = await Crm.listNotifications(db, me, { filter, page, pageSize: 25 });
    // A notification can outlive the user's access (lead reassigned, grant revoked): drop the dead link.
    if (!acc.admin) {
      for (const item of result.items) {
        const lm = String(item.link || '').match(/^\/admin\/crm\/(leads|opportunities)\/([A-Za-z0-9-]+)/);
        if (!lm) continue;
        let visible = false;
        if (lm[1] === 'leads') {
          visible = canViewLead(acc, await db.prepare('SELECT inquiry_id, inquiry_kind, owner_user_id FROM inquiries WHERE inquiry_id = ?').get(lm[2]));
        } else {
          const o = await db
            .prepare('SELECT o.opportunity_id, o.owner_user_id, o.inquiry_id, i.owner_user_id AS lead_owner_user_id FROM crm_opportunities o LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id WHERE o.opportunity_id = ?')
            .get(lm[2]);
          visible = Boolean(o) && canViewOpportunity(acc, o);
        }
        if (!visible) {
          item.link = null;
          item.body = 'This record is now handled by someone else.';
        }
      }
    }
    shell('Notifications', '', V.renderNotifications({ result, filter, ...common }));
    return true;
  }

  // ---- CRM settings ------------------------------------------------
  if (pathname === '/admin/crm/settings') {
    if (!acc.settings) return denied('CRM settings'), true;
    const settings = await Crm.getCrmSettings(db);
    shell('CRM Settings', 'Lost reasons and reminder timing.', V.renderCrmSettings({ settings, csrf, ...common }));
    return true;
  }

  return notFound('Page'), true;
}

// ------------------------------------------------------------------
// API
// ------------------------------------------------------------------
const EXPORT_NEEDS = {
  leads: (acc) => acc.areas.length > 0,
  opportunities: (acc) => acc.sales,
  contacts: (acc) => acc.customers,
  companies: (acc) => acc.customers,
  properties: (acc) => acc.customers,
  'follow-ups': (acc) => acc.followups,
  'report-summary': (acc) => acc.reports,
};

async function loadOppForAuth(db, opportunityId) {
  return db
    .prepare(
      `SELECT o.opportunity_id, o.owner_user_id, o.inquiry_id, i.owner_user_id AS lead_owner_user_id
       FROM crm_opportunities o LEFT JOIN inquiries i ON i.inquiry_id = o.inquiry_id WHERE o.opportunity_id = ?`
    )
    .get(opportunityId);
}

const loadLead = (db, id) => db.prepare('SELECT inquiry_id, inquiry_kind, owner_user_id FROM inquiries WHERE inquiry_id = ?').get(id);

/**
 * Checks the record a note or follow-up is attached to, using the same precedence as the service layer
 * (opportunity, then lead, then contact, property, company).
 */
async function authorizeRelated(db, acc, fields) {
  const no = { ok: false, status: 404, message: 'The related CRM record was not found.' };
  if (fields.opportunity_id) {
    const o = await loadOppForAuth(db, fields.opportunity_id);
    return o && canEditOpportunity(acc, o) ? { ok: true } : no;
  }
  if (fields.inquiry_id) {
    const i = await loadLead(db, fields.inquiry_id);
    return i && canEditLead(acc, i) ? { ok: true } : no;
  }
  if (fields.contact_id || fields.property_id || fields.account_id) {
    return acc.customers ? { ok: true } : { ok: false, status: 403, message: 'Customer records are not part of your CRM permissions.' };
  }
  return no;
}

async function handleCrmApi(req, res, db, urlObj, pathname, session, acc) {
  let m;
  const forbid = (message) => (sendJson(res, 403, { ok: false, message }), true);
  const missing = (what) => (sendJson(res, 404, { ok: false, message: `${what} not found.` }), true);
  const me = session.user_id;

  // CSV exports (GET): customer data exports need crm_export plus access to that kind of record.
  if ((m = pathname.match(/^\/admin\/api\/crm\/export\/(leads|opportunities|contacts|companies|properties|follow-ups|report-summary)\.csv$/))) {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, message: 'Method not allowed.' });
      return true;
    }
    if (!acc.export || !EXPORT_NEEDS[m[1]](acc)) return forbid('Exporting this data is not part of your CRM permissions.');
    const qp = (k) => String(urlObj.searchParams.get(k) || '').trim();
    const tz = qp('tz') || undefined;
    const range = Crm.resolveDateRange({ preset: qp('preset') || 'all', from: qp('from'), to: qp('to'), timeZone: tz });
    const exp = await Crm.buildExport(db, m[1], { range, owner: qp('owner'), scope: crmScopes(acc), displayTz: range.timeZone });
    await recordAudit(db, session, 'crm', 'export_crm_csv', 'crm_export', generateUuid(), { kind: m[1], row_count: exp.rows.length, range: range.label, scoped: !acc.admin });
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exp.filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buildSafeCsv(exp.headers, exp.rows));
    return true;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, message: 'Method not allowed.' });
    return true;
  }
  let fields;
  try {
    ({ fields } = await parseRequestBody(req, 256 * 1024));
  } catch (err) {
    sendJson(res, err.statusCode || 400, { ok: false, message: 'Malformed request body.' });
    return true;
  }
  const token = req.headers['x-csrf-token'] || fields?.csrf_token;
  if (!token || token !== session.csrf_token) {
    sendJson(res, 403, { ok: false, message: 'Invalid CSRF token.' });
    return true;
  }
  const audit = (action, type, id, details = {}) => recordAudit(db, session, 'crm', action, type, id, details);

  if (pathname === '/admin/api/crm/leads') {
    const kind = fields.inquiry_kind === 'existing_service' ? 'existing_service' : 'new_business';
    if (!acc.admin && !acc.areas.includes(kind === 'existing_service' ? 'service' : 'sales')) return forbid('You cannot add this type of lead.');
    // Without the assign permission a new lead is always owned by its creator.
    if (!acc.admin && !acc.assign) fields.owner_user_id = me;
    const r = await Crm.createManualLead(db, session, fields);
    if (r.ok && !r.replay) await audit('create_lead', 'inquiry', r.inquiry_id, { source: fields.source, kind });
    return respond(res, r, r.ok ? { redirect_url: `/admin/crm/leads/${r.inquiry_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/leads/bulk-assign') {
    if (!acc.admin && !acc.assign) return forbid('Bulk lead assignment requires the assign permission.');
    const r = await Crm.bulkAssignLeads(db, session, fields);
    if (r.ok && r.assigned?.length) await audit('bulk_assign_leads', 'inquiry', 'bulk', { count: r.assigned.length, to_owner: fields.owner_user_id || null });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/assign$`)))) {
    const inq = await loadLead(db, m[1]);
    if (!inq || !canViewLead(acc, inq)) return missing('Lead');
    if (!canAssignLead(acc, inq, String(fields.owner_user_id || ''))) return forbid('You can take unassigned leads yourself; reassigning leads needs the assign permission.');
    const r = await Crm.assignLead(db, session, m[1], fields);
    if (r.ok && r.changed) await audit('assign_lead', 'inquiry', m[1], { from_owner: r.previous || null, to_owner: r.next || null });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/update$`)))) {
    const inq = await loadLead(db, m[1]);
    if (!inq || !canViewLead(acc, inq)) return missing('Lead');
    if (!canEditLead(acc, inq)) return forbid('Assign this lead to yourself before updating it.');
    const r = await Crm.updateLead(db, session, m[1], fields);
    if (r.ok && r.changes?.length) await audit('update_lead', 'inquiry', m[1], { from_status: r.from, to_status: r.to, changes: r.changes.length });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/opportunity$`)))) {
    const inq = await loadLead(db, m[1]);
    if (!inq || !canViewLead(acc, inq)) return missing('Lead');
    if (!acc.sales || !canEditLead(acc, inq)) return forbid('Creating opportunities needs the sales permission on a lead you own.');
    if (!acc.admin && !acc.assign) fields.owner_user_id = me;
    const r = await Crm.createOpportunityFromLead(db, session, m[1], fields);
    if (r.ok && !r.existing) await audit('create_opportunity', 'crm_opportunity', r.opportunity_id, { inquiry_id: m[1] });
    return respond(res, r, r.ok ? { redirect_url: `/admin/crm/opportunities/${r.opportunity_id}` } : {}), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/opportunities/${ID}/reopen$`)))) {
    const o = await loadOppForAuth(db, m[1]);
    if (!o || !canViewOpportunity(acc, o)) return missing('Opportunity');
    if (!acc.admin && !acc.assign && !acc.team) return forbid('Only an authorized manager or administrator can reopen a closed deal.');
    const r = await Crm.reopenOpportunity(db, session, m[1], fields);
    if (r.ok) await audit('reopen_opportunity', 'crm_opportunity', m[1], { from_stage: r.from, to_stage: r.to });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/opportunities/${ID}/handover$`)))) {
    const o = await loadOppForAuth(db, m[1]);
    if (!o) return missing('Opportunity');
    if (!acc.admin && !acc.service && !canEditOpportunity(acc, o)) return forbid('You do not have permission to update this service handover.');
    const r = await Crm.saveHandover(db, session, m[1], fields);
    if (r.ok) await audit('update_handover', 'crm_handover', m[1], { status: fields.status || 'pending' });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/proposals/${ID}/revise$`)))) {
    const existing = await db.prepare('SELECT inquiry_id, opportunity_id FROM crm_proposals WHERE proposal_id = ?').get(m[1]);
    if (!existing) return missing('Proposal');
    const rel = await authorizeRelated(db, acc, existing);
    if (!rel.ok) return sendJson(res, rel.status, { ok: false, message: rel.message }), true;
    const r = await Crm.reviseProposal(db, session, m[1], fields, { canApprove: acc.admin || acc.team || acc.assign });
    if (r.ok && !r.duplicate) await audit('revise_proposal', 'crm_proposal', r.proposal_id, { parent_proposal_id: m[1], version_number: r.version_number });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/service-jobs' || (m = pathname.match(new RegExp(`^/admin/api/crm/service-jobs/${ID}$`)))) {
    if (!acc.admin && !acc.service) return forbid('Only Operations / Service staff or administrators can manage service delivery jobs.');
    if (m && m[1]) {
      const r = await Crm.updateServiceJob(db, session, m[1], fields, { canReopen: Boolean(acc.admin) });
      if (r.ok) await audit('update_service_job', 'crm_service_job', m[1], { status: r.status });
      return respond(res, r), true;
    }
    const r = await Crm.createServiceJob(db, session, fields);
    if (r.ok) await audit('create_service_job', 'crm_service_job', r.service_job_id, { opportunity_id: fields.opportunity_id || null });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/proposals' || (m = pathname.match(new RegExp(`^/admin/api/crm/proposals/${ID}$`)))) {
    const id = m ? m[1] : null;
    if (id) {
      const existing = await db.prepare('SELECT inquiry_id, opportunity_id FROM crm_proposals WHERE proposal_id = ?').get(id);
      if (!existing) return missing('Proposal');
      const rel = await authorizeRelated(db, acc, existing);
      if (!rel.ok) return sendJson(res, rel.status, { ok: false, message: rel.message }), true;
      const r = await Crm.updateProposal(db, session, id, fields, { canApprove: acc.admin || acc.team || acc.assign });
      if (r.ok) await audit('update_proposal', 'crm_proposal', id, { status: r.status });
      return respond(res, r), true;
    }
    const rel = await authorizeRelated(db, acc, fields);
    if (!rel.ok) return sendJson(res, rel.status, { ok: false, message: rel.message }), true;
    const r = await Crm.createProposal(db, session, fields, { canApprove: acc.admin || acc.team || acc.assign });
    if (r.ok && !r.duplicate) await audit('create_proposal', 'crm_proposal', r.proposal_id, { status: fields.status || 'draft' });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/opportunities/${ID}$`)))) {
    const o = await loadOppForAuth(db, m[1]);
    if (!o || !canViewOpportunity(acc, o)) return missing('Opportunity');
    if (!canEditOpportunity(acc, o)) return forbid('Only the deal owner (or a team lead) can update this opportunity.');
    if (!acc.admin && !acc.assign && fields.owner_user_id !== undefined && String(fields.owner_user_id || '') !== String(o.owner_user_id || '')) {
      return forbid('Changing the deal owner needs the assign permission.');
    }
    const r = await Crm.updateOpportunity(db, session, m[1], fields);
    if (r.ok && r.changes?.length) await audit('update_opportunity', 'crm_opportunity', m[1], { from_stage: r.from, to_stage: r.to, changes: r.changes.length });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/activities') {
    if (!acc.followups) return forbid('Logging calls, emails and notes is not part of your CRM permissions.');
    const rel = await authorizeRelated(db, acc, fields);
    if (!rel.ok) return sendJson(res, rel.status, { ok: false, message: rel.message }), true;
    const r = await Crm.addActivity(db, session, fields);
    if (r.ok) await audit('log_activity', 'crm_activity', r.activity_id, { activity_type: fields.activity_type });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/tasks') {
    if (!acc.followups) return forbid('Scheduling follow-ups is not part of your CRM permissions.');
    const rel = await authorizeRelated(db, acc, fields);
    if (!rel.ok) return sendJson(res, rel.status, { ok: false, message: rel.message }), true;
    const assignee = String(fields.assigned_user_id || me);
    if (assignee !== me && !acc.admin && !acc.assign) return forbid('Assigning follow-ups to someone else needs the assign permission.');
    const r = await Crm.createTask(db, session, { ...fields, assigned_user_id: assignee });
    if (r.ok) await audit('create_follow_up', 'crm_task', r.task_id, { assigned_user_id: assignee });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/tasks/${ID}/reschedule$`)))) {
    if (!acc.admin) {
      const scope = taskScopeSql(acc, 't');
      const visible = await db.prepare(`SELECT t.task_id FROM crm_tasks t WHERE t.task_id = ? AND ${scope.sql}`).get(m[1], ...scope.params);
      if (!visible) return missing('Follow-up');
    }
    const r = await Crm.rescheduleTask(db, session, m[1], fields);
    if (r.ok) await audit('reschedule_follow_up', 'crm_task', m[1], { due_at: r.due_at });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/tasks/${ID}/note$`)))) {
    if (!acc.admin) {
      const scope = taskScopeSql(acc, 't');
      const visible = await db.prepare(`SELECT t.task_id FROM crm_tasks t WHERE t.task_id = ? AND ${scope.sql}`).get(m[1], ...scope.params);
      if (!visible) return missing('Follow-up');
    }
    const r = await Crm.addTaskNote(db, session, m[1], fields.note || '');
    if (r.ok) await audit('note_follow_up', 'crm_task', m[1]);
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/tasks/${ID}/(complete|cancel|reopen)$`)))) {
    if (!acc.admin) {
      const scope = taskScopeSql(acc, 't');
      const visible = await db.prepare(`SELECT t.task_id FROM crm_tasks t WHERE t.task_id = ? AND ${scope.sql}`).get(m[1], ...scope.params);
      if (!visible) return missing('Follow-up');
    }
    const next = { complete: 'completed', cancel: 'cancelled', reopen: 'open' }[m[2]];
    const r = await Crm.setTaskStatus(db, session, m[1], next, fields.completion_note || '');
    if (r.ok) await audit(`${m[2]}_follow_up`, 'crm_task', m[1]);
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/companies' || (m = pathname.match(new RegExp(`^/admin/api/crm/companies/${ID}$`)))) {
    if (!acc.customers) return forbid('Customer records are not part of your CRM permissions.');
    const id = m ? m[1] : null;
    if (!acc.admin && !acc.assign) {
      // Account ownership is an assignment decision: keep the current owner (new companies belong to their creator).
      const existing = id ? await db.prepare('SELECT owner_user_id FROM accounts WHERE account_id = ?').get(id) : null;
      if (id && !existing) return missing('Company');
      fields.owner_user_id = id ? existing.owner_user_id || '' : acc.areas.length ? me : '';
    }
    const r = await Crm.saveCompany(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_company' : 'update_company', 'account', r.account_id, { owner_changed: Boolean(r.ownerChanged) });
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/companies/${r.account_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/contacts' || (m = pathname.match(new RegExp(`^/admin/api/crm/contacts/${ID}$`)))) {
    if (!acc.customers) return forbid('Customer records are not part of your CRM permissions.');
    const id = m ? m[1] : null;
    const r = await Crm.saveContact(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_contact' : 'update_contact', 'contact', r.contact_id);
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/contacts/${r.contact_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/properties' || (m = pathname.match(new RegExp(`^/admin/api/crm/properties/${ID}$`)))) {
    if (!acc.customers) return forbid('Customer records are not part of your CRM permissions.');
    const id = m ? m[1] : null;
    const r = await Crm.saveProperty(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_property' : 'update_property', 'property', r.property_id);
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/properties/${r.property_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/settings') {
    if (!acc.settings) return forbid('CRM settings are not part of your CRM permissions.');
    const r = await Crm.saveCrmSettings(db, session, fields);
    if (r.ok) await audit('update_crm_settings', 'crm_settings', 'crm', { unassigned_reminder_hours: r.hours, lost_reasons: r.reasons.length });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/notifications/read-all') {
    return respond(res, await Crm.markNotificationsRead(db, session.user_id)), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/notifications/${ID}/read$`)))) {
    return respond(res, await Crm.markNotificationsRead(db, session.user_id, m[1])), true;
  }

  sendJson(res, 404, { ok: false, message: 'Unknown CRM endpoint.' });
  return true;
}
