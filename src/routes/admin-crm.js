// Internal CRM routes: /admin/crm/* pages and /admin/api/crm/* JSON + CSV endpoints.
// Every route requires an authenticated staff session holding manage_leads_crm (server-side check),
// every mutation requires POST + CSRF token, and every change is written to the audit log.
import { isExternalCrmEnabled } from '../config.js';
import { generateUuid } from '../lib/crypto.js';
import { parseRequestBody } from '../lib/multipart.js';
import { buildSafeCsv, escapeHtml } from '../lib/sanitize.js';
import { authenticateSession, hasPermission, PERMISSIONS, recordAudit } from '../services/auth.js';
import * as Crm from '../services/crm.js';
import { getMailerStatus } from '../services/mailer.js';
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
  if (!hasPermission(session, PERMISSIONS.MANAGE_LEADS_CRM)) {
    if (isApi) sendJson(res, 403, { ok: false, message: 'Forbidden: CRM access is not part of your role.' });
    else {
      sendHtml(
        res,
        403,
        renderAdminShell({
          title: 'Access Denied (403)',
          user: session,
          csrfToken: session.csrf_token,
          currentSection: 'overview',
          nonce,
          bodyHtml: `<div class="status-banner status-banner--error"><strong>403 Forbidden:</strong> Your role (${escapeHtml(session.role)}) does not include access to customer CRM records.</div><a href="/admin/" class="btn btn--secondary">Return to Overview</a>`,
        })
      );
    }
    return true;
  }

  if (isApi) return handleCrmApi(req, res, db, urlObj, pathname, session);
  return handleCrmPages(req, res, db, urlObj, pathname, session, nonce);
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------
async function handleCrmPages(req, res, db, urlObj, pathname, session, nonce) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, message: 'Method not allowed.' });
    return true;
  }
  const qp = (k) => String(urlObj.searchParams.get(k) || '').trim();
  if (pathname === '/admin/leads') {
    res.writeHead(302, { Location: qp('tab') === 'queues' ? '/admin/crm/queues' : '/admin/crm/leads' });
    res.end();
    return true;
  }

  try {
    await Crm.generateDueNotifications(db);
  } catch {
    // Reminder generation never blocks the CRM pages.
  }
  const unread = await Crm.countUnreadNotifications(db, session.user_id);
  const users = await Crm.listCrmUsers(db);
  const csrf = session.csrf_token;
  const me = session.user_id;
  const page = qp('page') || '1';
  const shell = (title, subtitle, bodyHtml, status = 200) =>
    sendHtml(res, status, renderAdminShell({ title, subtitle, user: session, csrfToken: csrf, currentSection: 'crm', nonce, bodyHtml, crmUnread: unread }));
  const notFound = (what) => shell(`${what} not found`, '', `${V.renderCrmTabs('', { unread })}<div class="status-banner status-banner--error">This ${what.toLowerCase()} does not exist or was removed.</div>`, 404);
  const allCompanies = async () => db.prepare('SELECT account_id, organization_name FROM accounts ORDER BY LOWER(organization_name)').all();
  let m;

  if (pathname === '/admin/crm') {
    const range = Crm.resolveDateRange({ preset: qp('preset') || '30d', from: qp('from'), to: qp('to') });
    const metrics = await Crm.getDashboardMetrics(db, range);
    shell('CRM Overview', 'Customer inquiries, pipeline and follow-ups from the website database.', V.renderCrmOverview({ metrics, unread }));
    return true;
  }

  if (pathname === '/admin/crm/leads') {
    const filters = { q: qp('q'), status: qp('status'), team: qp('team'), owner: qp('owner'), priority: qp('priority'), source: qp('source'), classification: qp('classification') };
    const result = await Crm.listLeads(db, filters, { page, pageSize: 20 });
    shell('CRM Leads', 'All website inquiries and manually entered leads.', V.renderLeadsList({ result, filters, users, unread }));
    return true;
  }
  if (pathname === '/admin/crm/leads/new') {
    shell('Add Lead', '', V.renderLeadNewForm({ csrf, users, currentUserId: me, idempotencyKey: generateUuid(), companies: await allCompanies(), unread }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/leads/${ID}$`)))) {
    const data = await Crm.getLead(db, m[1]);
    if (!data) return notFound('Lead'), true;
    const deliveryRows = await db.prepare('SELECT target_system, status, updated_at FROM crm_delivery_queue WHERE inquiry_id = ? ORDER BY created_at').all(m[1]);
    shell(`Lead ${Crm.displayRef('L', m[1])}`, data.lead.org_name || '', V.renderLeadDetail({ data, csrf, users, currentUserId: me, unread, externalCrmEnabled: isExternalCrmEnabled(), deliveryRows }));
    return true;
  }

  if (pathname === '/admin/crm/opportunities') {
    const view = qp('view') === 'board' ? 'board' : 'list';
    const filters = { q: qp('q'), stage: qp('stage'), owner: qp('owner') };
    const result = view === 'list' ? await Crm.listOpportunities(db, filters, { page, pageSize: 20 }) : null;
    const board = view === 'board' ? await Crm.getPipelineBoard(db, { owner: filters.owner }) : null;
    shell('CRM Opportunities', 'Sales pipeline from qualified leads to won or lost deals.', V.renderOpportunitiesList({ result, board, view, filters, users, unread }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/opportunities/${ID}$`)))) {
    const data = await Crm.getOpportunity(db, m[1]);
    if (!data) return notFound('Opportunity'), true;
    shell(`Opportunity ${Crm.displayRef('O', m[1])}`, data.opportunity.org_name || '', V.renderOpportunityDetail({ data, csrf, users, currentUserId: me, unread }));
    return true;
  }

  if (pathname === '/admin/crm/companies') {
    const filters = { q: qp('q'), owner: qp('owner') };
    const result = await Crm.listCompanies(db, filters, { page, pageSize: 20 });
    shell('CRM Companies', 'Customer organizations.', V.renderCompaniesList({ result, filters, users, unread }));
    return true;
  }
  if (pathname === '/admin/crm/companies/new') {
    shell('Add Company', '', V.renderCompanyNew({ csrf, users, unread }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/companies/${ID}$`)))) {
    const data = await Crm.getCompany(db, m[1]);
    if (!data) return notFound('Company'), true;
    shell(data.company.organization_name, 'Company', V.renderCompanyDetail({ data, csrf, users, currentUserId: me, unread }));
    return true;
  }

  if (pathname === '/admin/crm/contacts') {
    const filters = { q: qp('q') };
    const result = await Crm.listContacts(db, filters, { page, pageSize: 20 });
    shell('CRM Contacts', 'Customer contacts.', V.renderContactsList({ result, filters, unread }));
    return true;
  }
  if (pathname === '/admin/crm/contacts/new') {
    shell('Add Contact', '', V.renderContactNew({ csrf, companies: await allCompanies(), presetAccountId: qp('account_id'), unread }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/contacts/${ID}$`)))) {
    const data = await Crm.getContact(db, m[1]);
    if (!data) return notFound('Contact'), true;
    shell(data.contact.name, 'Contact', V.renderContactDetail({ data, csrf, users, companies: await allCompanies(), currentUserId: me, unread }));
    return true;
  }

  if (pathname === '/admin/crm/properties') {
    const filters = { q: qp('q'), property_type: qp('property_type') };
    const result = await Crm.listProperties(db, filters, { page, pageSize: 20 });
    shell('CRM Properties', 'Customer sites and buildings.', V.renderPropertiesList({ result, filters, unread }));
    return true;
  }
  if (pathname === '/admin/crm/properties/new') {
    shell('Add Property', '', V.renderPropertyNew({ csrf, companies: await allCompanies(), presetAccountId: qp('account_id'), unread }));
    return true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/crm/properties/${ID}$`)))) {
    const data = await Crm.getProperty(db, m[1]);
    if (!data) return notFound('Property'), true;
    const companyContacts = data.property.account_id
      ? await db.prepare('SELECT contact_id, name FROM contacts WHERE account_id = ? ORDER BY LOWER(name)').all(data.property.account_id)
      : [];
    shell(data.property.site_label, 'Property', V.renderPropertyDetail({ data, csrf, users, companies: await allCompanies(), companyContacts, currentUserId: me, unread }));
    return true;
  }

  if (pathname === '/admin/crm/follow-ups') {
    const statusRaw = qp('status') || 'open';
    const status = ['open', 'overdue', 'upcoming', 'completed', 'cancelled', 'all'].includes(statusRaw) ? statusRaw : 'open';
    const assigneeRaw = qp('assignee') || 'me';
    const assignee = assigneeRaw === 'me' ? me : assigneeRaw === 'all' ? '' : assigneeRaw;
    const result = await Crm.listTasks(db, { status, assignee }, { page, pageSize: 25 });
    shell('CRM Follow-ups', 'Scheduled calls, meetings and customer follow-ups.', V.renderFollowUps({ result, filters: { status, assignee: assigneeRaw }, users, unread }));
    return true;
  }

  if (pathname === '/admin/crm/reports') {
    const range = Crm.resolveDateRange({ preset: qp('preset') || 'all', from: qp('from'), to: qp('to') });
    const owner = qp('owner');
    const reports = await Crm.getReports(db, { range, owner });
    shell('CRM Reports', 'Database-driven sales and follow-up reporting.', V.renderReports({ reports, users, owner, unread }));
    return true;
  }

  if (pathname === '/admin/crm/notifications') {
    const filter = qp('filter') === 'unread' ? 'unread' : 'all';
    const result = await Crm.listNotifications(db, me, { filter, page, pageSize: 25 });
    shell('CRM Notifications', '', V.renderNotifications({ result, filter, unread }));
    return true;
  }

  if (pathname === '/admin/crm/queues') {
    const crmQueue = await db.prepare('SELECT * FROM crm_delivery_queue ORDER BY created_at DESC LIMIT 50').all();
    const notifications = await db.prepare(`SELECT * FROM notification_queue WHERE domain <> 'hiring' ORDER BY created_at DESC LIMIT 50`).all();
    shell(
      'Delivery Queues',
      'External CRM history and optional email notifications.',
      V.renderQueues({ crmQueue, notifications, externalCrmEnabled: isExternalCrmEnabled(), mailConfigured: getMailerStatus().configured, unread })
    );
    return true;
  }

  return notFound('Page'), true;
}

// ------------------------------------------------------------------
// API
// ------------------------------------------------------------------
async function handleCrmApi(req, res, db, urlObj, pathname, session) {
  let m;
  // CSV exports (GET)
  if ((m = pathname.match(/^\/admin\/api\/crm\/export\/(leads|opportunities|contacts|companies|properties|follow-ups|report-summary)\.csv$/))) {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, message: 'Method not allowed.' });
      return true;
    }
    const qp = (k) => String(urlObj.searchParams.get(k) || '').trim();
    const range = Crm.resolveDateRange({ preset: qp('preset') || 'all', from: qp('from'), to: qp('to') });
    const exp = await Crm.buildExport(db, m[1], { range, owner: qp('owner') });
    await recordAudit(db, session, 'crm', 'export_crm_csv', 'crm_export', generateUuid(), { kind: m[1], row_count: exp.rows.length, range: range.label });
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
    const r = await Crm.createManualLead(db, session, fields);
    if (r.ok && !r.replay) await audit('create_lead', 'inquiry', r.inquiry_id, { source: fields.source, kind: fields.inquiry_kind || 'new_business' });
    return respond(res, r, r.ok ? { redirect_url: `/admin/crm/leads/${r.inquiry_id}` } : {}), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/assign$`)))) {
    const r = await Crm.assignLead(db, session, m[1], fields);
    if (r.ok && r.changed) await audit('assign_lead', 'inquiry', m[1], { from_owner: r.previous || null, to_owner: r.next || null });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/update$`)))) {
    const r = await Crm.updateLead(db, session, m[1], fields);
    if (r.ok && r.changes?.length) await audit('update_lead', 'inquiry', m[1], { from_status: r.from, to_status: r.to, changes: r.changes.length });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/leads/${ID}/opportunity$`)))) {
    const r = await Crm.createOpportunityFromLead(db, session, m[1], fields);
    if (r.ok && !r.existing) await audit('create_opportunity', 'crm_opportunity', r.opportunity_id, { inquiry_id: m[1] });
    return respond(res, r, r.ok ? { redirect_url: `/admin/crm/opportunities/${r.opportunity_id}` } : {}), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/opportunities/${ID}$`)))) {
    const r = await Crm.updateOpportunity(db, session, m[1], fields);
    if (r.ok && r.changes?.length) await audit('update_opportunity', 'crm_opportunity', m[1], { from_stage: r.from, to_stage: r.to, changes: r.changes.length });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/activities') {
    const r = await Crm.addActivity(db, session, fields);
    if (r.ok) await audit('log_activity', 'crm_activity', r.activity_id, { activity_type: fields.activity_type });
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/tasks') {
    const r = await Crm.createTask(db, session, fields);
    if (r.ok) await audit('create_follow_up', 'crm_task', r.task_id, { assigned_user_id: fields.assigned_user_id || session.user_id });
    return respond(res, r), true;
  }
  if ((m = pathname.match(new RegExp(`^/admin/api/crm/tasks/${ID}/(complete|cancel|reopen)$`)))) {
    const next = { complete: 'completed', cancel: 'cancelled', reopen: 'open' }[m[2]];
    const r = await Crm.setTaskStatus(db, session, m[1], next, fields.completion_note || '');
    if (r.ok) await audit(`${m[2]}_follow_up`, 'crm_task', m[1]);
    return respond(res, r), true;
  }
  if (pathname === '/admin/api/crm/companies' || (m = pathname.match(new RegExp(`^/admin/api/crm/companies/${ID}$`)))) {
    const id = m ? m[1] : null;
    const r = await Crm.saveCompany(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_company' : 'update_company', 'account', r.account_id, { owner_changed: Boolean(r.ownerChanged) });
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/companies/${r.account_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/contacts' || (m = pathname.match(new RegExp(`^/admin/api/crm/contacts/${ID}$`)))) {
    const id = m ? m[1] : null;
    const r = await Crm.saveContact(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_contact' : 'update_contact', 'contact', r.contact_id);
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/contacts/${r.contact_id}` } : {}), true;
  }
  if (pathname === '/admin/api/crm/properties' || (m = pathname.match(new RegExp(`^/admin/api/crm/properties/${ID}$`)))) {
    const id = m ? m[1] : null;
    const r = await Crm.saveProperty(db, session, id, fields);
    if (r.ok) await audit(r.created ? 'create_property' : 'update_property', 'property', r.property_id);
    return respond(res, r, r.ok && r.created ? { redirect_url: `/admin/crm/properties/${r.property_id}` } : {}), true;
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
