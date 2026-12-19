import { ENV, isExternalCrmEnabled } from '../config.js';
import { randomToken, signHmac, verifyHmac } from '../lib/crypto.js';
import { parseRequestBody } from '../lib/multipart.js';
import { escapeHtml } from '../lib/sanitize.js';
import { formatPhoenixDateTime, phoenixLocalToUtcIso } from '../lib/time.js';
import {
  authenticateSession,
  buildSessionCookie,
  canAccessApplicationRecord,
  canAccessJobRecord,
  checkRateLimit,
  clearSessionCookie,
  completeAccountSetup,
  createStaffSession,
  getUserRoles,
  hasPermission,
  parseCookies,
  PERMISSIONS,
  recordAudit,
  ROLE_PERMISSION_MAP,
  validateAccountSetupToken,
} from '../services/auth.js';
import { getAnalyticsSummary } from '../services/analytics.js';
import { detectCampaignSlotConflicts, resolveActiveCampaigns } from '../services/campaign-engine.js';
import { countUnreadNotifications, getMyWork } from '../services/crm.js';
import { crmAccess } from '../services/crm-access.js';
import { getMailerStatus } from '../services/mailer.js';
import * as AdminViews from '../views/admin-views.js';
import { renderPublicLayout } from '../views/layout.js';
import { CATALOG_PAGE_IDS, equivalentServiceSlugs } from '../content/service-catalog.js';
import { getCatalogState } from '../services/catalog-state.js';
import * as PublicPages from '../views/public-pages.js';
import { getCanonicalSettings } from './public.js';
import { presentAuditEntries } from '../lib/audit-display.js';
import {
  FINAL_STAGES,
  countUnreadHiringNotifications,
  isHiringReviewerUser,
  jobStatusLabel,
  latestReviewOf,
  listActiveReviewers,
  listHiringNotifications,
  markHiringNotificationsRead,
  parseReviewerIds,
  recommendationLabel,
  reviewStatusOf,
} from '../services/hiring.js';
import * as HiringViews from '../views/admin-hiring-views.js';
import { hiringActionLabel } from '../views/admin-hiring-views.js';
import {
  buildContentReadinessChecks,
  contentActionLabel,
  contentReviewHref,
  countUnreadContentNotifications,
  listContentNotifications,
  loadUnifiedContentItems,
  markContentNotificationsRead,
} from '../services/content-workflow.js';
import * as ContentViews from '../views/admin-content-views.js';

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(html);
}

function redirect(res, loc, headers = {}) {
  res.writeHead(302, { Location: loc, ...headers });
  res.end();
}

function forbidden(res, user, csrfToken, nonce) {
  sendHtml(
    res,
    403,
    AdminViews.renderAdminShell({
      title: 'Access Denied (403)',
      user,
      csrfToken,
      currentSection: 'overview',
      nonce,
      bodyHtml: `<div class="status-banner status-banner--error"><strong>403 Forbidden:</strong> Your role (${escapeHtml(user.role)}) does not have permission to access this workspace or record.</div><a href="/admin/" class="btn btn--secondary">Return to Overview</a>`,
    })
  );
}

function paginateRows(rows, pageParam, pageSize = 15) {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(pageParam) || 1));
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    page,
    pageSize,
    total,
    totalPages,
  };
}

export async function handleAdminPages(req, res, db, urlObj, nonce) {
  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/admin')) return false;

  // 1. Login (email + password)
  if (pathname === '/admin/login') {
    if (req.method === 'GET') {
      // Already signed in: go straight to the role's dashboard.
      if (await authenticateSession(db, req)) {
        redirect(res, '/admin/');
        return true;
      }
      sendHtml(res, 200, AdminViews.renderAdminLoginPage({ nonce, notice: urlObj.searchParams.get('signed_out') ? 'You have been signed out.' : '' }));
      return true;
    }
    if (req.method === 'POST') {
      const ip = req.socket?.remoteAddress || 'unknown';
      const rl = checkRateLimit(`login:${ip}`, 15, 60_000);
      if (!rl.allowed) {
        sendHtml(res, 429, AdminViews.renderAdminLoginPage({ error: `Too many sign-in attempts. Please wait ${rl.retryAfterSec} seconds.`, nonce }));
        return true;
      }
      const { fields } = await parseRequestBody(req, 64 * 1024);
      const authRes = await createStaffSession(db, { email: fields.email, password: fields.password, ip });
      if (!authRes.ok) {
        sendHtml(res, authRes.status || 401, AdminViews.renderAdminLoginPage({ error: authRes.error, email: fields.email || '', nonce }));
        return true;
      }
      redirect(res, '/admin/', { 'Set-Cookie': buildSessionCookie(authRes.sessionId) });
      return true;
    }
  }

  // 1b. Single-use account setup / password reset link (issued by a Platform Administrator or the operator CLI)
  if (pathname === '/admin/account-setup') {
    const csrfCookieName = 'sm_setup_csrf';
    const ip = req.socket?.remoteAddress || 'unknown';
    const secret = () => process.env.SESSION_SECRET || ENV.SESSION_SECRET;
    const makeCsrfCookie = (tok) => {
      const isHttps = ENV.BASE_URL.startsWith('https://');
      return `${csrfCookieName}=${encodeURIComponent(`${tok}.${signHmac(tok, secret())}`)}; Path=/admin/account-setup; HttpOnly; SameSite=Lax; Max-Age=1800${isHttps ? '; Secure' : ''}`;
    };
    const readCsrfCookie = () => {
      const raw = parseCookies(req)[csrfCookieName];
      if (!raw || !raw.includes('.')) return null;
      const [tok, sig] = raw.split('.');
      return verifyHmac(tok, sig, secret()) ? tok : null;
    };
    const renderForm = (status, { token = '', tokenRow = null, error = '' }) => {
      const csrf = randomToken(24);
      sendHtml(
        res,
        status,
        AdminViews.renderAccountSetupPage({ nonce, token, email: tokenRow?.email || '', purpose: tokenRow?.purpose || '', csrf: tokenRow ? csrf : '', error }),
        tokenRow ? { 'Set-Cookie': makeCsrfCookie(csrf) } : {}
      );
    };

    if (req.method === 'GET') {
      const token = String(urlObj.searchParams.get('token') || '').trim();
      const check = await validateAccountSetupToken(db, token);
      renderForm(check.ok ? 200 : check.status || 403, { token: check.ok ? token : '', tokenRow: check.ok ? check.tokenRow : null, error: check.ok ? '' : check.error });
      return true;
    }
    if (req.method === 'POST') {
      const { fields } = await parseRequestBody(req, 32 * 1024);
      const token = String(fields.token || '').trim();
      const cookieTok = readCsrfCookie();
      if (!cookieTok || cookieTok !== String(fields.csrf_token || '')) {
        const check = await validateAccountSetupToken(db, token);
        renderForm(403, { token: check.ok ? token : '', tokenRow: check.ok ? check.tokenRow : null, error: 'Your session on this page expired. Please try again.' });
        return true;
      }
      const result = await completeAccountSetup(db, { token, newPassword: fields.new_password, confirmPassword: fields.confirm_password, ip });
      if (!result.ok) {
        renderForm(result.status || 422, { token: result.tokenRow ? token : '', tokenRow: result.tokenRow || null, error: result.error });
        return true;
      }
      redirect(res, '/admin/', {
        'Set-Cookie': [buildSessionCookie(result.sessionId), `${csrfCookieName}=; Path=/admin/account-setup; HttpOnly; SameSite=Lax; Max-Age=0`],
      });
      return true;
    }
  }

  // Authenticate all other /admin routes server-side
  const session = await authenticateSession(db, req);
  if (!session) {
    redirect(res, '/admin/login');
    return true;
  }

  if (pathname === '/admin/logout' && req.method === 'POST') {
    const { fields } = await parseRequestBody(req, 16 * 1024);
    if (fields.csrf_token !== session.csrf_token) {
      res.writeHead(403);
      res.end('Invalid CSRF token');
      return true;
    }
    await db.prepare('DELETE FROM sessions WHERE session_id = ?').run(session.session_id);
    await recordAudit(db, session, 'auth', 'logout', 'session', session.session_id);
    redirect(res, '/admin/login?signed_out=1', {
      'Set-Cookie': clearSessionCookie(),
      'Clear-Site-Data': '"cookies", "storage"',
    });
    return true;
  }

  const crmUnread = crmAccess(session).any ? await countUnreadNotifications(db, session.user_id).catch(() => 0) : null;
  const hiringUnread =
    hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) || hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS)
      ? await countUnreadHiringNotifications(db, session.user_id).catch(() => 0)
      : null;
  const hasContentWorkflowRole =
    hasPermission(session, PERMISSIONS.EDIT_CONTENT) ||
    hasPermission(session, PERMISSIONS.APPROVE_CONTENT) ||
    hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) ||
    hasPermission(session, PERMISSIONS.EDIT_PROJECTS) ||
    hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS) ||
    hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS);
  const contentUnread = hasContentWorkflowRole
    ? await countUnreadContentNotifications(db, session.user_id).catch(() => 0)
    : null;
  const contentNotifHref =
    hasPermission(session, PERMISSIONS.APPROVE_CONTENT) ||
    hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) ||
    hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS)
      ? '/admin/reviews?tab=notifications'
      : '/admin/content/notifications';
  const renderShell = (opts) =>
    AdminViews.renderAdminShell({
      user: session,
      csrfToken: session.csrf_token,
      nonce,
      crmUnread,
      hiringUnread,
      contentUnread,
      contentNotifHref,
      ...opts,
    });

  // 2. Staff Preview Mode (/admin/preview) — Desktop / Mobile (390px) & As-Of Phoenix time without firing analytics!
  if (pathname === '/admin/preview') {
    // Job preview for its Hiring Owner: shows the Careers page exactly as it will look once published.
    const previewJobId = urlObj.searchParams.get('job');
    if (previewJobId) {
      const pj = await db.prepare('SELECT * FROM jobs WHERE requisition_id = ?').get(previewJobId);
      if (!hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) || !pj || !canAccessJobRecord(session, pj)) {
        forbidden(res, session, session.csrf_token, nonce);
        return true;
      }
      const vp = urlObj.searchParams.get('viewport') === 'mobile' ? 'mobile' : 'desktop';
      const dUrl = new URLSearchParams(urlObj.searchParams);
      dUrl.set('viewport', 'desktop');
      const mUrl = new URLSearchParams(urlObj.searchParams);
      mUrl.set('viewport', 'mobile');
      sendHtml(
        res,
        200,
        renderPublicLayout({
          title: `[PREVIEW] ${pj.title}`,
          metaDescription: 'Job preview',
          canonicalPath: `/careers/${pj.slug}/`,
          noindex: true,
          settings: await getCanonicalSettings(db),
          previewInfo: { label: `Job preview (${jobStatusLabel(pj.status)}, not public until published)`, viewport: vp, desktopUrl: `/admin/preview?${dUrl}`, mobileUrl: `/admin/preview?${mUrl}` },
          nonce,
          bodyHtml: PublicPages.renderJobDetailPage({ job: { ...pj, status: 'Open', is_private_test: 0 }, settings: await getCanonicalSettings(db) }),
        })
      );
      return true;
    }
    // Article preview (draft / in review / approved)
    const previewArticleId = urlObj.searchParams.get('article');
    if (previewArticleId) {
      if (!hasPermission(session, PERMISSIONS.VIEW_CONTENT) && !hasPermission(session, PERMISSIONS.EDIT_CONTENT) && !hasPermission(session, PERMISSIONS.APPROVE_CONTENT)) {
        forbidden(res, session, session.csrf_token, nonce);
        return true;
      }
      const article = await db.prepare('SELECT * FROM articles WHERE article_id = ?').get(previewArticleId);
      if (!article) {
        sendHtml(res, 404, 'Article not found');
        return true;
      }
      const vp = urlObj.searchParams.get('viewport') === 'mobile' ? 'mobile' : 'desktop';
      const dUrl = new URLSearchParams(urlObj.searchParams);
      dUrl.set('viewport', 'desktop');
      const mUrl = new URLSearchParams(urlObj.searchParams);
      mUrl.set('viewport', 'mobile');
      sendHtml(
        res,
        200,
        renderPublicLayout({
          title: `[PREVIEW] ${article.title}`,
          metaDescription: article.summary || 'Article preview',
          canonicalPath: `/insights/${article.slug}/`,
          noindex: true,
          settings: await getCanonicalSettings(db),
          previewInfo: { label: `Article Preview (${article.editorial_state} / ${article.activation_state})`, viewport: vp, desktopUrl: `/admin/preview?${dUrl}`, mobileUrl: `/admin/preview?${mUrl}` },
          nonce,
          bodyHtml: PublicPages.renderArticleDetailPage({ article }),
        })
      );
      return true;
    }

    // Campaign landing-page preview (draft / in review / approved)
    const previewCampaignId = urlObj.searchParams.get('campaign');
    if (previewCampaignId) {
      if (!hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS) && !hasPermission(session, PERMISSIONS.PUBLISH_CAMPAIGNS) && !hasPermission(session, PERMISSIONS.APPROVE_CONTENT)) {
        forbidden(res, session, session.csrf_token, nonce);
        return true;
      }
      const camp = await db.prepare('SELECT * FROM campaigns WHERE campaign_id = ?').get(previewCampaignId);
      if (!camp) {
        sendHtml(res, 404, 'Campaign not found');
        return true;
      }
      if (camp.asset_id) {
        const asset = await db.prepare('SELECT * FROM media_assets WHERE asset_id = ?').get(camp.asset_id);
        if (asset) camp.asset = asset;
      }
      const vp = urlObj.searchParams.get('viewport') === 'mobile' ? 'mobile' : 'desktop';
      const dUrl = new URLSearchParams(urlObj.searchParams);
      dUrl.set('viewport', 'desktop');
      const mUrl = new URLSearchParams(urlObj.searchParams);
      mUrl.set('viewport', 'mobile');
      sendHtml(
        res,
        200,
        renderPublicLayout({
          title: `[PREVIEW] ${camp.heading}`,
          metaDescription: camp.summary || 'Campaign preview',
          canonicalPath: `/lp/${camp.slug}/`,
          noindex: true,
          settings: await getCanonicalSettings(db),
          previewInfo: { label: `Campaign Preview (${camp.editorial_state} / ${camp.activation_state})`, viewport: vp, desktopUrl: `/admin/preview?${dUrl}`, mobileUrl: `/admin/preview?${mUrl}` },
          nonce,
          bodyHtml: PublicPages.renderCampaignLandingPage({ campaign: camp, expired: false }),
        })
      );
      return true;
    }

    const projectSlug = urlObj.searchParams.get('project');
    if (projectSlug) {
      if (!hasPermission(session, PERMISSIONS.EDIT_PROJECTS) && !hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS)) {
        forbidden(res, session, session.csrf_token, nonce);
        return true;
      }
    } else if (
      !hasPermission(session, PERMISSIONS.VIEW_CONTENT) &&
      !hasPermission(session, PERMISSIONS.EDIT_CONTENT) &&
      !hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) &&
      !hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS)
    ) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }

    const settings = await getCanonicalSettings(db);
    const asOfParam = urlObj.searchParams.get('asOf');
    const asOfIso = asOfParam ? phoenixLocalToUtcIso(asOfParam) : null;
    const viewport = urlObj.searchParams.get('viewport') === 'mobile' ? 'mobile' : 'desktop';

    const buildViewportUrls = () => {
      const d = new URLSearchParams(urlObj.searchParams);
      d.set('viewport', 'desktop');
      const m = new URLSearchParams(urlObj.searchParams);
      m.set('viewport', 'mobile');
      return {
        desktopUrl: `/admin/preview?${d.toString()}`,
        mobileUrl: `/admin/preview?${m.toString()}`,
      };
    };
    const vpUrls = buildViewportUrls();

    if (projectSlug && (hasPermission(session, PERMISSIONS.EDIT_PROJECTS) || hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS))) {
      const project = await db
        .prepare(
          `SELECT p.*, m.alt_text as cover_alt, m.credit as cover_credit, m.focal_x as cover_focal_x, m.focal_y as cover_focal_y
           FROM projects p LEFT JOIN media_assets m ON m.asset_id = p.cover_asset_id AND m.rights_status <> 'withdrawn'
           WHERE p.slug = ?`
        )
        .get(projectSlug);
      if (project && project.cover_alt == null) project.cover_asset_id = null; // withdrawn/missing cover: show nothing
      if (project) {
        const pairs = await db
          .prepare(
            `SELECT p.*, b.width as before_width, b.height as before_height, b.focal_x as before_focal_x, b.focal_y as before_focal_y,
                    a.width as after_width, a.height as after_height, a.focal_x as after_focal_x, a.focal_y as after_focal_y
             FROM project_before_after_pairs p
             JOIN media_assets b ON b.asset_id = p.before_asset_id
             JOIN media_assets a ON a.asset_id = p.after_asset_id
             WHERE p.project_id = ? ORDER BY p.sort_order ASC`
          )
          .all(project.project_id);
        const gallery = await db
          .prepare(`SELECT g.*, m.width, m.height, m.focal_x, m.focal_y, m.credit FROM project_gallery_items g JOIN media_assets m ON m.asset_id = g.asset_id WHERE g.project_id = ? ORDER BY g.sort_order ASC`)
          .all(project.project_id);

        sendHtml(
          res,
          200,
          renderPublicLayout({
            title: `[PREVIEW] ${project.title}`,
            metaDescription: 'Draft project preview',
            canonicalPath: `/projects/${project.slug}/`,
            noindex: true,
            settings,
            previewInfo: { label: `Project Draft (${project.slug})`, viewport, ...vpUrls },
            nonce,
            bodyHtml: PublicPages.renderProjectDetailPage({ project, pairs, gallery, isPreview: true }),
          })
        );
        return true;
      }
    }

    const targetPath = urlObj.searchParams.get('path') || '/';
    const page = await db.prepare('SELECT * FROM pages WHERE slug = ?').get(targetPath);
    if (!page) {
      sendHtml(res, 404, 'Page not found');
      return true;
    }
    const reqRev = Number(urlObj.searchParams.get('rev') || page.current_revision);
    const rev =
      (await db.prepare('SELECT * FROM page_revisions WHERE page_id = ? AND revision_number = ?').get(page.page_id, reqRev)) ||
      (await db.prepare('SELECT * FROM page_revisions WHERE page_id = ? ORDER BY revision_number DESC LIMIT 1').get(page.page_id));

    const resolved = await resolveActiveCampaigns(db, { asOfIso });
    // Catalog preview: catalog draft pages always preview in their post-launch form, and
    // "&catalog=launched" previews Home / Services overview / navigation as they will look after
    // the Master Service Catalog is published (no data is changed by previewing).
    const catalogState = await getCatalogState(db);
    const catalogPreview =
      catalogState.launched || CATALOG_PAGE_IDS.includes(page.page_id) || urlObj.searchParams.get('catalog') === 'launched';

    let bodyHtml = '';
    if (page.template === 'home') {
      const approvedProjects = await db
        .prepare(`SELECT p.*, m.public_derivative_key as cover_derivative_key, m.variants_json as cover_variants_json, m.credit as cover_credit, m.alt_text as cover_alt, m.focal_x as cover_focal_x, m.focal_y as cover_focal_y FROM projects p LEFT JOIN media_assets m ON m.asset_id = p.cover_asset_id AND m.rights_status = 'approved' AND m.is_public_published = 1 WHERE p.editorial_state = 'Approved' AND p.activation_state = 'Live' AND p.is_private_test = 0`)
        .all();
      bodyHtml = PublicPages.renderHomePage({
        rev,
        settings,
        approvedProjects,
        seasonalFeature: resolved.homepageFeature,
        buildingEngineerLive: false,
        catalogLaunched: catalogPreview,
      });
    } else if (page.template === 'service_overview') {
      bodyHtml = PublicPages.renderServiceOverviewPage({ buildingEngineerLive: false, catalogLaunched: catalogPreview });
    } else if (page.template === 'service') {
      bodyHtml = PublicPages.renderServiceDetailPage({
        page,
        rev,
        contextualCampaign:
          equivalentServiceSlugs(page.slug)
            .map((slug) => resolved.serviceModules.get(slug))
            .find(Boolean) || null,
        relatedProjects: [],
        settings,
        catalogLaunched: catalogPreview,
      });
    } else {
      bodyHtml = `<section class="section"><div class="container"><h1>${escapeHtml(rev.hero_headline)}</h1><p>${escapeHtml(rev.hero_summary)}</p>${rev.body_html}</div></section>`;
    }

    sendHtml(
      res,
      200,
      renderPublicLayout({
        title: `[PREVIEW] ${rev.meta_title}`,
        metaDescription: rev.meta_description,
        canonicalPath: page.slug,
        noindex: true,
        settings,
        noticeStrip: resolved.noticeStrip,
        previewInfo: {
          label: `${page.slug} (v${rev.revision_number})${catalogPreview && !catalogState.launched ? ' — Master Service Catalog preview' : ''}`,
          asOf: asOfParam || '',
          viewport,
          ...vpUrls,
        },
        nonce,
        catalogLaunched: catalogPreview,
        bodyHtml,
      })
    );
    return true;
  }

  // 3. Overview (/admin/)
  if (pathname === '/admin/' || pathname === '/admin') {
    const showContent =
      hasPermission(session, PERMISSIONS.VIEW_CONTENT) ||
      hasPermission(session, PERMISSIONS.EDIT_CONTENT) ||
      hasPermission(session, PERMISSIONS.APPROVE_CONTENT) ||
      hasPermission(session, PERMISSIONS.PUBLISH_CONTENT);
    const showCampaigns = hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS) || hasPermission(session, PERMISSIONS.PUBLISH_CAMPAIGNS);
    const showProjects =
      hasPermission(session, PERMISSIONS.EDIT_PROJECTS) ||
      hasPermission(session, PERMISSIONS.UPLOAD_PROJECT_MEDIA) ||
      hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS);
    const showHiring = hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) || hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS);
    const crmAcc = crmAccess(session);
    const showLeads = crmAcc.any;
    const showAnalytics = hasPermission(session, PERMISSIONS.VIEW_ANALYTICS);

    let scopedOpenJobs = 0;
    let scopedReceivedApps = 0;
    const hiringIsOwner = hasPermission(session, PERMISSIONS.MANAGE_VACANCIES);
    if (showHiring) {
      // Owner: published jobs + applications whose review is not complete. Reviewer: assigned jobs + own pending reviews.
      const hiringJobs = (await db.prepare('SELECT * FROM jobs').all()).filter((j) => canAccessJobRecord(session, j));
      scopedOpenJobs = hiringIsOwner ? hiringJobs.filter((j) => j.status === 'Open' && !j.is_private_test).length : hiringJobs.filter((j) => j.status !== 'Archived').length;
      const openApps = (await db.prepare('SELECT * FROM applications').all()).filter((a) => !FINAL_STAGES.has(a.stage));
      const reviewed = new Set(
        (await db.prepare(`SELECT application_id, author_id FROM application_notes WHERE note_kind = 'review'`).all()).map((n) => `${n.application_id}|${n.author_id}`)
      );
      for (const a of openApps) {
        if (a.assigned_reviewer_id && reviewed.has(`${a.application_id}|${a.assigned_reviewer_id}`)) continue;
        if (await canAccessApplicationRecord(db, session, a)) scopedReceivedApps += 1;
      }
    }

    const stats = {
      showContent,
      showCampaigns,
      showProjects,
      showHiring,
      showLeads,
      showAnalytics,
      livePages: showContent ? (await db.prepare(`SELECT COUNT(*) as c FROM pages WHERE activation_state = 'Live'`).get()).c : 0,
      inReviewCount: showContent ? (await db.prepare(`SELECT COUNT(*) as c FROM pages WHERE editorial_state = 'In review'`).get()).c : 0,
      liveCampaigns: showCampaigns ? (await db.prepare(`SELECT COUNT(*) as c FROM campaigns WHERE activation_state = 'Live'`).get()).c : 0,
      liveProjects: showProjects ? (await db.prepare(`SELECT COUNT(*) as c FROM projects WHERE activation_state = 'Live' AND is_private_test = 0`).get()).c : 0,
      openJobs: scopedOpenJobs,
      hiringIsOwner,
      unassignedApps: scopedReceivedApps,
      // Delivery problems are a system issue: shown to administrators only, as an alert rather than a KPI.
      deliveryIssues: crmAcc.admin
        ? Number((await db.prepare(`SELECT COUNT(*) as c FROM notification_queue WHERE status = 'failed_review' AND domain <> 'hiring'`).get()).c || 0)
        : 0,
      analyticsEvents: showAnalytics ? (await db.prepare(`SELECT COUNT(*) as c FROM analytics_events`).get()).c : 0,
      mailConfigured: crmAcc.admin ? getMailerStatus().configured : true,
    };

    const quickActions = [];
    if (hasPermission(session, PERMISSIONS.MANAGE_USERS)) {
      quickActions.push({ label: '+ Add Staff User', href: '/admin/users?tab=directory&action=create#create-staff-panel', primary: true });
    }
    if (hasPermission(session, PERMISSIONS.APPROVE_CONTENT) || hasPermission(session, PERMISSIONS.PUBLISH_CONTENT)) {
      quickActions.push({ label: 'Open Review Queue', href: '/admin/reviews', primary: quickActions.length === 0 });
    }
    if (hasPermission(session, PERMISSIONS.EDIT_CONTENT)) {
      quickActions.push({ label: 'Edit Website Pages', href: '/admin/pages', primary: quickActions.length === 0 });
    }
    if (hasPermission(session, PERMISSIONS.EDIT_PROJECTS) || hasPermission(session, PERMISSIONS.UPLOAD_PROJECT_MEDIA)) {
      quickActions.push({ label: 'Projects & Photos', href: '/admin/projects', primary: quickActions.length === 0 });
    }
    if (hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS)) {
      quickActions.push({ label: 'Seasonal Campaigns', href: '/admin/campaigns', primary: false });
    }
    if (hasPermission(session, PERMISSIONS.MANAGE_VACANCIES)) {
      quickActions.push({ label: 'Manage Job Openings', href: '/admin/jobs?tab=vacancies', primary: quickActions.length === 0 });
      quickActions.push({ label: 'Applicant Inbox', href: '/admin/jobs?tab=applications', primary: false });
    } else if (hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS)) {
      quickActions.push({ label: 'My Assigned Jobs', href: '/admin/jobs?tab=assigned', primary: quickActions.length === 0 });
      quickActions.push({ label: 'Review Assigned Applicants', href: '/admin/jobs?tab=applications&review=pending', primary: false });
    }
    // CRM users without lead or follow-up work (e.g. reports only) get a direct shortcut instead of an empty work panel.
    if (crmAcc.any && !crmAcc.admin && !crmAcc.areas.length && !crmAcc.followups) {
      quickActions.push({ label: crmAcc.reports ? 'CRM Reports' : 'Open CRM', href: crmAcc.reports ? '/admin/crm/reports' : '/admin/crm', primary: quickActions.length === 0 });
    }
    if (hasPermission(session, PERMISSIONS.VIEW_ANALYTICS) && !hasPermission(session, PERMISSIONS.MANAGE_USERS)) {
      quickActions.push({ label: 'Open Performance Reports', href: '/admin/analytics', primary: quickActions.length === 0 });
    }

    const crmWork = crmAcc.any ? await getMyWork(db, crmAcc, { limit: 5 }) : null;

    const pendingReviews = [];
    if (showContent || showProjects || showCampaigns) {
      const { items: reviewItems } = await loadUnifiedContentItems(db, {
        includePages: showContent,
        includeProjects: showProjects,
        includeCampaigns: showCampaigns,
      });
      for (const it of reviewItems.filter((i) => i.stage === 'in_review' || i.stage === 'approved').slice(0, 10)) {
        pendingReviews.push({
          type: it.typeLabel,
          title: it.title,
          owner: it.editorName,
          stage: it.stage,
          stageLabel: it.stageLabel,
          badgeClass: it.badgeClass,
          updated_at: it.updatedAt,
          href: it.reviewHref,
        });
      }
    }

    const expiringItems = [];
    const soonIso = new Date(Date.now() + 14 * 86_400_000).toISOString();
    if (showCampaigns) {
      const endingCamps = await db
        .prepare(`SELECT campaign_id, internal_title, placement_slot, end_at, activation_state FROM campaigns WHERE is_evergreen = 0 AND end_at IS NOT NULL AND end_at <= ? AND activation_state IN ('Live', 'Scheduled') ORDER BY end_at ASC LIMIT 8`)
        .all(soonIso);
      for (const c of endingCamps) {
        expiringItems.push({
          type: 'Campaign',
          title: c.internal_title,
          detail: `${c.placement_slot} (${c.activation_state})`,
          dueAt: c.end_at,
          href: `/admin/campaigns?edit=${encodeURIComponent(c.campaign_id)}`,
        });
      }
    }
    if (showHiring) {
      const allOpenJobs = await db
        .prepare(`SELECT requisition_id, title, hiring_owner_id, backup_owner_id, assigned_reviewers_json, close_at FROM jobs WHERE status = 'Open' AND close_at IS NOT NULL AND close_at <= ? ORDER BY close_at ASC`)
        .all(soonIso);
      for (const j of allOpenJobs) {
        if (canAccessJobRecord(session, j)) {
          expiringItems.push({
            type: 'Vacancy',
            title: j.title,
            detail: `Auto-closes`,
            dueAt: j.close_at,
            href: `/admin/jobs?job=${encodeURIComponent(j.requisition_id)}`,
          });
        }
      }
    }

    const isContentEditorOnly =
      hasPermission(session, PERMISSIONS.EDIT_CONTENT) &&
      !hasPermission(session, PERMISSIONS.APPROVE_CONTENT) &&
      !hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) &&
      !hasPermission(session, PERMISSIONS.MANAGE_USERS) &&
      !hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) &&
      !hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS) &&
      !crmAcc.any;

    if (isContentEditorOnly) {
      const { items } = await loadUnifiedContentItems(db, { includePages: true, includeProjects: true, includeCampaigns: true });
      const notifications = await listContentNotifications(db, session.user_id, 10);
      const unread = await countUnreadContentNotifications(db, session.user_id);
      const filterStage = String(urlObj.searchParams.get('cw') || '').trim();
      sendHtml(
        res,
        200,
        renderShell({
          title: 'Content Editor Dashboard',
          subtitle: 'Draft pages, articles, campaigns, and projects; respond to Approver feedback; submit for approval.',
          currentSection: 'overview',
          bodyHtml: ContentViews.renderContentEditorDashboard({
            user: session,
            items,
            filterStage,
            notifications,
            unread,
            csrfToken: session.csrf_token,
          }),
        })
      );
      return true;
    }

    const isContributorOnly =
      showProjects && !showContent && !showCampaigns && !showHiring && !showLeads && !showAnalytics;

    let contributorData = null;
    if (isContributorOnly) {
      const allProjects = await db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all();
      const allMedia = await db.prepare('SELECT asset_id, rights_status FROM media_assets').all();
      const mediaRightsById = Object.fromEntries(allMedia.map((m) => [m.asset_id, m.rights_status]));

      const enriched = [];
      const tasks = [];
      for (const p of allProjects) {
        const galItems = await db.prepare('SELECT asset_id FROM project_gallery_items WHERE project_id = ?').all(p.project_id);
        const pairs = await db.prepare('SELECT before_asset_id, after_asset_id FROM project_before_after_pairs WHERE project_id = ?').all(p.project_id);
        const photoCount = galItems.length + (p.cover_asset_id ? 1 : 0);
        const pairCount = pairs.length;
        enriched.push({ ...p, photoCount, pairCount });

        if (p.activation_state !== 'Live' && p.activation_state !== 'Archived' && tasks.length < 6) {
          const usedIds = [
            p.cover_asset_id,
            ...galItems.map((g) => g.asset_id),
            ...pairs.flatMap((pr) => [pr.before_asset_id, pr.after_asset_id]),
          ].filter(Boolean);
          const pendingMediaCount = usedIds.filter((id) => mediaRightsById[id] && mediaRightsById[id] !== 'approved').length;

          if (photoCount === 0 && pairCount === 0) {
            tasks.push({
              title: `Add Before & After photos to "${p.title}"`,
              detail: 'Projects need documented photos before they can be reviewed.',
              badge: 'Photos Needed',
              badgeTone: 'warn',
              href: `/admin/projects?view=edit&tab=photos&id=${encodeURIComponent(p.project_id)}`,
              cta: 'Add Photos',
            });
          } else if (pairCount === 0) {
            tasks.push({
              title: `Create a Before/After pair for "${p.title}"`,
              detail: 'Pair pre-work and completed photos side by side.',
              badge: 'Pairing',
              badgeTone: 'warn',
              href: `/admin/projects?view=edit&tab=photos&id=${encodeURIComponent(p.project_id)}`,
              cta: 'Pair Photos',
            });
          } else if (!p.completion_documented) {
            tasks.push({
              title: `Confirm completion evidence for "${p.title}"`,
              detail: 'Verify work order or completion sign-off in Permissions & Evidence.',
              badge: 'Evidence',
              badgeTone: 'warn',
              href: `/admin/projects?view=edit&tab=permissions&id=${encodeURIComponent(p.project_id)}`,
              cta: 'Review',
            });
          } else if (!p.client_permission_verified) {
            tasks.push({
              title: `Verify client naming & photo permission for "${p.title}"`,
              detail: 'Confirm anonymization or written naming approval.',
              badge: 'Permission',
              badgeTone: 'warn',
              href: `/admin/projects?view=edit&tab=permissions&id=${encodeURIComponent(p.project_id)}`,
              cta: 'Verify',
            });
          } else if (pendingMediaCount > 0) {
            tasks.push({
              title: `${pendingMediaCount} photo(s) awaiting rights approval on "${p.title}"`,
              detail: 'An Approver & Publisher must approve photo rights before publishing.',
              badge: 'Awaiting Rights',
              badgeTone: 'neutral',
              href: `/admin/projects?view=edit&tab=publish&id=${encodeURIComponent(p.project_id)}`,
              cta: 'View Status',
            });
          } else if (!p.is_private_test) {
            tasks.push({
              title: `Ready for publisher review: "${p.title}"`,
              detail: 'All evidence, photos, and permissions are complete.',
              badge: 'Ready',
              badgeTone: 'live',
              href: `/admin/projects?view=edit&tab=publish&id=${encodeURIComponent(p.project_id)}`,
              cta: 'Check Readiness',
            });
          }
        }
      }

      const myProjects = enriched.filter((p) => p.owner_id === session.user_id);
      const draftProjects = enriched.filter((p) => p.editorial_state === 'Draft');
      const awaitingReview = enriched.filter(
        (p) => p.editorial_state === 'In review' || (p.editorial_state === 'Approved' && p.activation_state !== 'Live')
      );
      const pendingPhotos = allMedia.filter((m) => m.rights_status === 'pending').length;

      contributorData = {
        kpis: {
          myProjectsCount: myProjects.length,
          totalProjectsCount: enriched.length,
          draftCount: draftProjects.length,
          awaitingReviewCount: awaitingReview.length,
          pendingPhotosCount: pendingPhotos,
        },
        recentProjects: (myProjects.length > 0 ? myProjects : enriched).slice(0, 5),
        tasks,
      };
    }

    sendHtml(
      res,
      200,
      renderShell({
        title: isContributorOnly ? 'Project Contributor Workspace' : 'Dashboard Overview',
        subtitle: isContributorOnly
          ? 'Document completed commercial projects, upload Before/After photos, and prepare drafts for publishing review.'
          : 'Your daily priorities, work awaiting review, and quick shortcuts for your role.',
        currentSection: 'overview',
        bodyHtml: AdminViews.renderAdminOverview({
          user: session,
          stats,
          quickActions,
          pendingReviews,
          expiringItems,
          contributorData,
          crmWork,
          crmAcc,
        }),
      })
    );
    return true;
  }

  // 4. Website & Pages (tabbed workspace with search, pagination, revision diff, articles & claims)
  if (pathname === '/admin/pages') {
    if (!hasPermission(session, PERMISSIONS.VIEW_CONTENT) && !hasPermission(session, PERMISSIONS.EDIT_CONTENT)) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const stateFilter = String(urlObj.searchParams.get('state') || '').trim();
    const pageNum = urlObj.searchParams.get('page') || '1';
    const rawTab = String(urlObj.searchParams.get('tab') || '').trim();
    const tab = ['pages', 'articles', 'claims', 'redirects'].includes(rawTab)
      ? rawTab
      : urlObj.searchParams.get('article')
        ? 'articles'
        : urlObj.searchParams.get('claim')
          ? 'claims'
          : 'pages';

    const allPages = await db.prepare('SELECT * FROM pages ORDER BY slug ASC').all();
    const filteredPages = allPages.filter((p) => {
      if (stateFilter && p.editorial_state !== stateFilter && p.activation_state !== stateFilter) return false;
      if (q && !`${p.slug} ${p.title} ${p.owner_name}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const pagedPages = paginateRows(filteredPages, pageNum, 10);

    const selId = urlObj.searchParams.get('id') || filteredPages[0]?.page_id || allPages[0]?.page_id;
    const selectedPage = allPages.find((p) => p.page_id === selId) || null;
    const revisions = selectedPage
      ? await db.prepare('SELECT * FROM page_revisions WHERE page_id = ? ORDER BY revision_number DESC').all(selectedPage.page_id)
      : [];

    const hasCompareQuery = Boolean(urlObj.searchParams.get('revA') || urlObj.searchParams.get('revB'));
    const revANum = urlObj.searchParams.get('revA') ? Number(urlObj.searchParams.get('revA')) : revisions[1]?.revision_number || revisions[0]?.revision_number || null;
    const revBNum = urlObj.searchParams.get('revB') ? Number(urlObj.searchParams.get('revB')) : revisions[0]?.revision_number || null;
    const revA = revisions.find((r) => r.revision_number === revANum) || null;
    const revB = revisions.find((r) => r.revision_number === revBNum) || null;

    const allArticles = await db.prepare('SELECT * FROM articles ORDER BY updated_at DESC').all();
    const filteredArticles = q
      ? allArticles.filter((a) => `${a.title} ${a.slug} ${a.summary} ${a.buyer_target}`.toLowerCase().includes(q))
      : allArticles;
    const selectedArticle = allArticles.find((a) => a.article_id === urlObj.searchParams.get('article')) || null;

    const allClaims = await db.prepare('SELECT * FROM testimonials_claims ORDER BY updated_at DESC').all();
    const filteredClaims = q
      ? allClaims.filter((c) => `${c.title} ${c.exact_text} ${c.attribution}`.toLowerCase().includes(q))
      : allClaims;
    const selectedClaim = allClaims.find((c) => c.claim_id === urlObj.searchParams.get('claim')) || null;

    const redirects = await db.prepare('SELECT * FROM redirects ORDER BY old_path ASC').all();

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Pages & Content',
        subtitle: 'Edit approved service pages, Insights articles, factual claims, and 301 redirects.',
        currentSection: 'pages',
        bodyHtml: AdminViews.renderAdminPagesView({
          tab,
          pages: pagedPages.items,
          pagesMeta: pagedPages,
          allPagesCount: allPages.length,
          filters: { q, state: stateFilter },
          selectedPage,
          revisions,
          revCompare: revA && revB ? { revA, revB } : null,
          hasCompareQuery,
          articles: filteredArticles,
          selectedArticle,
          claims: filteredClaims,
          selectedClaim,
          redirects,
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // 5. Seasonal Campaigns (edit, archive, list + calendar view, conflict & fallback diagnostics)
  if (pathname === '/admin/campaigns') {
    if (!hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS) && !hasPermission(session, PERMISSIONS.PUBLISH_CAMPAIGNS)) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const slotFilter = String(urlObj.searchParams.get('slot') || '').trim();
    const stateFilter = String(urlObj.searchParams.get('state') || '').trim();
    const viewMode = urlObj.searchParams.get('view') === 'calendar' ? 'calendar' : 'list';
    const monthParam = String(urlObj.searchParams.get('month') || formatPhoenixDateTime(new Date(), false).slice(0, 7)).slice(0, 7);

    const allCampaigns = await db.prepare('SELECT * FROM campaigns ORDER BY updated_at DESC').all();
    const assets = await db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all();
    const assetById = new Map(assets.map((a) => [a.asset_id, a]));

    const enrichedCampaigns = [];
    for (const c of allCampaigns) {
      const { overlaps, equalPriorityConflicts } = await detectCampaignSlotConflicts(db, c);
      const warnings = [];
      if (equalPriorityConflicts.length > 0) {
        warnings.push(`Blocked: equal-priority overlap with "${equalPriorityConflicts[0].internal_title}"`);
      } else if (overlaps.length > 0) {
        const higher = overlaps.find((o) => Number(o.priority) > Number(c.priority));
        if (higher) {
          warnings.push(`Lower priority: overridden by "${higher.internal_title}" (P${higher.priority}) during overlap`);
        }
      }
      if (c.asset_id) {
        const asset = assetById.get(c.asset_id);
        if (!asset || asset.rights_status !== 'approved') {
          warnings.push('Fallback warning: attached image lacks approved rights (text-only fallback applies)');
        }
      }
      if (!c.is_evergreen && c.end_at && new Date(c.end_at).getTime() <= Date.now() && c.activation_state === 'Live') {
        warnings.push('Fallback warning: end time elapsed — awaiting scheduler expiry');
      }
      enrichedCampaigns.push({ ...c, warnings, equalPriorityConflicts, overlaps });
    }

    const filteredCampaigns = enrichedCampaigns.filter((c) => {
      if (slotFilter && c.placement_slot !== slotFilter) return false;
      if (stateFilter && c.activation_state !== stateFilter) return false;
      if (q && !`${c.internal_title} ${c.slug} ${c.heading}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const pagedCampaigns = paginateRows(filteredCampaigns, urlObj.searchParams.get('page') || '1', 15);
    const selectedCampaign = allCampaigns.find((c) => c.campaign_id === urlObj.searchParams.get('edit')) || null;

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Seasonal Campaigns & Highlights',
        subtitle: 'Schedule website highlights, detect slot priority overlaps, and preview in America/Phoenix time.',
        currentSection: 'campaigns',
        bodyHtml: AdminViews.renderAdminCampaignsView({
          campaigns: pagedCampaigns.items,
          campaignsMeta: pagedCampaigns,
          allCampaigns: enrichedCampaigns,
          selectedCampaign,
          assets,
          viewMode,
          monthParam,
          filters: { q, slot: slotFilter, state: stateFilter },
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // 6. Projects & Media (search, description editing, gallery order, focal points, usage dependencies)
  if (pathname === '/admin/projects') {
    if (
      !hasPermission(session, PERMISSIONS.EDIT_PROJECTS) &&
      !hasPermission(session, PERMISSIONS.UPLOAD_PROJECT_MEDIA) &&
      !hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS)
    ) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const stateFilter = String(urlObj.searchParams.get('state') || '').trim();
    const reqView = String(urlObj.searchParams.get('view') || 'overview');
    const view = ['overview', 'create', 'edit', 'media'].includes(reqView) ? reqView : 'overview';
    const tab = String(urlObj.searchParams.get('tab') || 'overview');
    const allProjects = await db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all();
    const projects = allProjects.filter((p) => {
      if (stateFilter && p.activation_state !== stateFilter && p.editorial_state !== stateFilter) return false;
      if (q && !`${p.title} ${p.slug} ${p.property_type} ${p.city_region}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const projectCounts = {};
    for (const p of allProjects) {
      const galC = (await db.prepare('SELECT COUNT(*) as c FROM project_gallery_items WHERE project_id = ?').get(p.project_id)).c;
      const pairC = (await db.prepare('SELECT COUNT(*) as c FROM project_before_after_pairs WHERE project_id = ?').get(p.project_id)).c;
      projectCounts[p.project_id] = {
        photos: galC + (p.cover_asset_id ? 1 : 0),
        pairs: pairC,
      };
    }

    const selId = urlObj.searchParams.get('id') || '';
    const selectedProject = selId ? allProjects.find((p) => p.project_id === selId) || null : null;
    const pairs = selectedProject
      ? await db.prepare('SELECT * FROM project_before_after_pairs WHERE project_id = ? ORDER BY sort_order ASC').all(selectedProject.project_id)
      : [];
    const galleryItems = selectedProject
      ? await db
          .prepare(
            `SELECT g.*, m.original_filename, m.rights_status, m.focal_x, m.focal_y
             FROM project_gallery_items g
             JOIN media_assets m ON m.asset_id = g.asset_id
             WHERE g.project_id = ?
             ORDER BY g.sort_order ASC`
          )
          .all(selectedProject.project_id)
      : [];
    const assets = await db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all();
    const assetById = Object.fromEntries(assets.map((a) => [a.asset_id, a]));

    const publishChecks = [];
    if (selectedProject) {
      const hasBasicDetails = Boolean(
        selectedProject.title &&
        selectedProject.property_type &&
        selectedProject.city_region &&
        selectedProject.challenge &&
        selectedProject.agreed_scope &&
        selectedProject.completed_work
      );
      publishChecks.push({
        key: 'details',
        label: 'Required project details & challenge/scope completed',
        passed: hasBasicDetails,
        fixTab: 'details',
        blocker: 'Complete all required fields in Step 1 (Overview) and Step 2 (Work Details).',
      });
      publishChecks.push({
        key: 'photos_exist',
        label: 'At least one cover photo, gallery image, or Before/After pair attached',
        passed: Boolean(selectedProject.cover_asset_id || galleryItems.length > 0 || pairs.length > 0),
        fixTab: 'photos',
        blocker: 'Attach a cover photo, gallery item, or Before/After pair in Step 3 (Photos).',
      });
      publishChecks.push({
        key: 'evidence',
        label: 'Completion evidence documented',
        passed: Boolean(selectedProject.completion_documented),
        fixTab: 'permissions',
        blocker: 'Check "Actual completion evidence documented" in Permissions & Evidence.',
      });
      publishChecks.push({
        key: 'permission',
        label: 'Client naming & photo permission verified',
        passed: Boolean(selectedProject.client_permission_verified),
        fixTab: 'permissions',
        blocker: 'Check "Client naming/anonymity & photo permission verified" in Permissions & Evidence.',
      });
      publishChecks.push({
        key: 'not_test',
        label: 'Not marked as a private staging/test record',
        passed: !selectedProject.is_private_test,
        fixTab: 'permissions',
        blocker: 'Uncheck "Private Staging/Training Test Record" before publishing live.',
      });
      const usedAssetIds = Array.from(
        new Set(
          [
            selectedProject.cover_asset_id,
            ...pairs.map((pr) => pr.before_asset_id),
            ...pairs.map((pr) => pr.after_asset_id),
            ...galleryItems.map((g) => g.asset_id),
          ].filter(Boolean)
        )
      );
      const unapprovedAssets = usedAssetIds
        .map((id) => assetById[id])
        .filter((a) => !a || a.rights_status !== 'approved');
      publishChecks.push({
        key: 'media_rights',
        label: 'All cover, gallery, and Before/After photos have Approved rights',
        passed: unapprovedAssets.length === 0,
        fixTab: 'photos',
        blocker:
          unapprovedAssets.length > 0
            ? `${unapprovedAssets.length} attached photo(s) still need Approved publication rights in the Media Library.`
            : '',
      });
    }

    const assetUsageMap = {};
    for (const a of assets) {
      const covers = await db.prepare('SELECT project_id, title FROM projects WHERE cover_asset_id = ?').all(a.asset_id);
      const gal = await db
        .prepare('SELECT p.project_id, p.title FROM project_gallery_items g JOIN projects p ON p.project_id = g.project_id WHERE g.asset_id = ?')
        .all(a.asset_id);
      const pr = await db
        .prepare('SELECT DISTINCT p.project_id, p.title FROM project_before_after_pairs b JOIN projects p ON p.project_id = b.project_id WHERE b.before_asset_id = ? OR b.after_asset_id = ?')
        .all(a.asset_id, a.asset_id);
      const camps = await db.prepare('SELECT campaign_id, internal_title FROM campaigns WHERE asset_id = ?').all(a.asset_id);
      assetUsageMap[a.asset_id] = { covers, gal, pairs: pr, camps, total: covers.length + gal.length + pr.length + camps.length };
    }

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Projects & Media',
        subtitle: 'Create commercial case studies, upload metadata-stripped photos, pair Before/After views, and publish approved work.',
        currentSection: 'projects',
        bodyHtml: AdminViews.renderAdminProjectsView({
          view,
          tab,
          projects,
          projectCounts,
          selectedProject,
          pairs,
          galleryItems,
          assets,
          assetUsageMap,
          publishChecks,
          filters: { q, state: stateFilter },
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // 7. Careers & Applications: Hiring Owner workspace (jobs, reviewers, decisions) and Hiring Reviewer workspace
  //    (assigned jobs and applications only). Every record passes the server-side access checks.
  if (pathname === '/admin/jobs') {
    if (!hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) && !hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS)) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const isOwner = hasPermission(session, PERMISSIONS.MANAGE_VACANCIES);
    const sp = urlObj.searchParams;

    const allJobs = await db.prepare('SELECT * FROM jobs ORDER BY updated_at DESC').all();
    const scopedJobs = allJobs.filter((j) => canAccessJobRecord(session, j));

    const allApps = await db
      .prepare(
        `SELECT a.*, ap.name as applicant_name, ap.email_normalized, ap.phone_normalized, ap.preferred_method, ap.city_or_zip,
                j.title as job_title,
                (SELECT COUNT(*) FROM application_attachments aa WHERE aa.application_id = a.application_id AND aa.deleted_at IS NULL) as att_count,
                (SELECT MAX(aa.scan_state) FROM application_attachments aa WHERE aa.application_id = a.application_id AND aa.deleted_at IS NULL) as att_scan_state
         FROM applications a
         JOIN applicants ap ON ap.applicant_id = a.applicant_id
         JOIN jobs j ON j.requisition_id = a.requisition_id
         ORDER BY a.received_at DESC`
      )
      .all();
    const scopedApps = [];
    for (const a of allApps) {
      if (await canAccessApplicationRecord(db, session, a)) scopedApps.push(a);
    }
    const scopedIds = new Set(scopedApps.map((a) => a.application_id));
    const allNotes = (await db.prepare('SELECT * FROM application_notes ORDER BY created_at DESC').all()).filter((n) => scopedIds.has(n.application_id));
    const users = await db.prepare('SELECT user_id, full_name, active, role, extra_roles_json FROM users').all();
    const userById = new Map(users.map((u) => [u.user_id, u]));
    const nameOf = (id) => userById.get(id)?.full_name || 'Former staff member';
    for (const a of scopedApps) {
      a.review_status = reviewStatusOf(a, allNotes);
      a.latest_review = latestReviewOf(a, allNotes);
      a.reviewer_name = a.assigned_reviewer_id ? nameOf(a.assigned_reviewer_id) : '';
    }
    const isPendingReview = (a) => !FINAL_STAGES.has(a.stage) && a.review_status !== 'completed';

    // Per-job progress and per-reviewer workload.
    const enrichJob = (j) => {
      const apps = scopedApps.filter((a) => a.requisition_id === j.requisition_id);
      const reviewers = parseReviewerIds(j).map((id) => {
        const mine = apps.filter((a) => a.assigned_reviewer_id === id);
        return {
          user_id: id,
          name: nameOf(id),
          active: Boolean(userById.get(id)?.active) && isHiringReviewerUser(userById.get(id)),
          assigned: mine.length,
          pending: mine.filter(isPendingReview).length,
          completed: mine.filter((a) => a.review_status === 'completed').length,
        };
      });
      const mineForMe = apps.filter((a) => a.assigned_reviewer_id === session.user_id);
      return {
        ...j,
        reviewers,
        stats: {
          total: apps.length,
          pending: apps.filter(isPendingReview).length,
          completed: apps.filter((a) => a.review_status === 'completed').length,
          unassigned: apps.filter((a) => !a.assigned_reviewer_id && !FINAL_STAGES.has(a.stage)).length,
          decided: apps.filter((a) => FINAL_STAGES.has(a.stage)).length,
        },
        mine: {
          assigned: mineForMe.length,
          pending: mineForMe.filter(isPendingReview).length,
          completed: mineForMe.filter((a) => a.review_status === 'completed').length,
        },
      };
    };
    const jobsEnriched = scopedJobs.map(enrichJob);

    // Job list filters (owner): search + status; archived jobs only when asked for.
    const jq = String(sp.get('jq') || '').trim().toLowerCase();
    const jstatus = String(sp.get('jstatus') || '').trim();
    const listedJobs = jobsEnriched.filter((j) => {
      if (jstatus ? j.status !== jstatus : j.status === 'Archived') return false;
      if (jq && !`${j.title} ${j.work_area} ${j.role_family} ${j.requisition_id}`.toLowerCase().includes(jq)) return false;
      return true;
    });

    let selectedJob = isOwner ? jobsEnriched.find((j) => j.requisition_id === sp.get('job')) || null : null;
    if (sp.get('job') && isOwner && !selectedJob) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }

    // Activity history (owner only): hiring audit entries for the job, its applications and their resumes.
    const describeAudit = (row) => {
      let det = {};
      try { det = JSON.parse(row.details_json || '{}'); } catch {}
      const parts = [];
      if (det.from && det.to && row.action.startsWith('vacancy_')) parts.push(`${jobStatusLabel(det.from)} → ${jobStatusLabel(det.to)}`);
      if (Array.isArray(det.added) && det.added.length) parts.push(`Added: ${det.added.map(nameOf).join(', ')}`);
      if (Array.isArray(det.removed) && det.removed.length) parts.push(`Removed: ${det.removed.map(nameOf).join(', ')}`);
      if (det.applications_reassigned) parts.push(`${det.applications_reassigned} application(s) reassigned`);
      if (row.action === 'assign_application_reviewer') parts.push(`${det.from ? nameOf(det.from) : 'Nobody'} → ${det.to ? nameOf(det.to) : 'Nobody'}`);
      if (det.stage_from && det.stage) parts.push(`Status: ${det.stage_from} → ${det.stage}`);
      if (det.note_added) parts.push('Note added');
      if (det.recommendation) parts.push(recommendationLabel(det.recommendation));
      if (det.form_revision) parts.push(`Revision ${det.form_revision}`);
      const appRow = scopedApps.find((a) => a.application_id === row.object_id || a.application_id === det.application_id);
      if (appRow) parts.unshift(`Applicant: ${appRow.applicant_name}`);
      let label = hiringActionLabel(row.action);
      if (row.action === 'review_application') label = det.stage_from ? 'Changed an application status' : det.note_added ? 'Added a note to an application' : label;
      return { actor_name: row.actor_name, created_at: row.created_at, label, detail: parts.join(' · ') };
    };
    const hiringAuditFor = async (objectIds, applicationIds = []) => {
      const rows = await db.prepare(`SELECT * FROM audit_log WHERE domain = 'hiring' ORDER BY created_at DESC LIMIT 2000`).all();
      const ids = new Set(objectIds);
      const appIdSet = new Set(applicationIds);
      return rows
        .filter((r) => {
          if (ids.has(r.object_id)) return true;
          let det = {};
          try { det = JSON.parse(r.details_json || '{}'); } catch {}
          return appIdSet.has(det.application_id);
        })
        .slice(0, 60)
        .map(describeAudit);
    };
    if (selectedJob) {
      const jobAppIds = allApps.filter((a) => a.requisition_id === selectedJob.requisition_id).map((a) => a.application_id);
      selectedJob = { ...selectedJob, activity: await hiringAuditFor([selectedJob.requisition_id, ...jobAppIds], jobAppIds) };
    }

    // Applicant inbox filters.
    const q = String(sp.get('q') || '').trim().toLowerCase();
    const reqFilter = String(sp.get('req') || '').trim();
    const stageFilter = String(sp.get('stage') || '').trim();
    const revFilter = isOwner ? String(sp.get('reviewer') || '').trim() : '';
    const reviewFilter = String(sp.get('review') || '').trim();
    const attFilter = String(sp.get('att') || '').trim();
    const filteredApps = scopedApps.filter((a) => {
      if (reqFilter && a.requisition_id !== reqFilter) return false;
      if (stageFilter && a.stage !== stageFilter) return false;
      if (reviewFilter && a.review_status !== reviewFilter) return false;
      if (revFilter === 'unassigned' && a.assigned_reviewer_id) return false;
      if (revFilter && revFilter !== 'unassigned' && a.assigned_reviewer_id !== revFilter) return false;
      if (attFilter === 'clean' && a.att_scan_state !== 'clean') return false;
      if (attFilter === 'none' && a.att_count > 0) return false;
      if (q) {
        const hay = `${a.applicant_name} ${a.email_normalized || ''} ${a.phone_normalized || ''} ${a.application_id} ${a.job_title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const pagedApps = paginateRows(filteredApps, sp.get('page') || '1', 15);

    const selAppId = sp.get('app');
    let selectedApp = scopedApps.find((a) => a.application_id === selAppId) || null;
    if (selAppId && !selectedApp) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    if (selectedApp) {
      let snapshot = {};
      let answers = {};
      try { snapshot = JSON.parse(selectedApp.snapshot_json || '{}'); } catch {}
      try { answers = JSON.parse(selectedApp.answers_json || '{}'); } catch {}
      const attachments = await db.prepare('SELECT * FROM application_attachments WHERE application_id = ? AND deleted_at IS NULL').all(selectedApp.application_id);
      const notes = allNotes.filter((n) => n.application_id === selectedApp.application_id);
      const appJob = jobsEnriched.find((j) => j.requisition_id === selectedApp.requisition_id) || enrichJob(allJobs.find((j) => j.requisition_id === selectedApp.requisition_id));
      const attIds = (await db.prepare('SELECT attachment_id FROM application_attachments WHERE application_id = ?').all(selectedApp.application_id)).map((r) => r.attachment_id);
      selectedApp = {
        ...selectedApp,
        snapshot,
        answers,
        attachments,
        notes,
        reviewer_options: appJob ? appJob.reviewers.filter((r) => r.active) : [],
        can_submit_review: selectedApp.assigned_reviewer_id === session.user_id,
        activity: isOwner ? await hiringAuditFor([selectedApp.application_id, ...attIds], [selectedApp.application_id]) : [],
      };
    }

    const rawTab = String(sp.get('tab') || '').trim();
    const validTabs = isOwner ? ['vacancies', 'applications', 'notifications'] : ['assigned', 'applications', 'notifications'];
    const jobsTab = validTabs.includes(rawTab)
      ? rawTab
      : selAppId || q || reqFilter || stageFilter || reviewFilter || revFilter || attFilter || sp.get('page')
        ? 'applications'
        : validTabs[0];

    const notifications = jobsTab === 'notifications' ? await listHiringNotifications(db, session.user_id) : [];
    const unread = await countUnreadHiringNotifications(db, session.user_id);

    const kpis = isOwner
      ? {
          totalJobs: scopedJobs.length,
          archived: scopedJobs.filter((j) => j.status === 'Archived').length,
          draft: scopedJobs.filter((j) => j.status === 'Draft' || j.status === 'Scheduled').length,
          published: scopedJobs.filter((j) => j.status === 'Open').length,
          closed: scopedJobs.filter((j) => j.status === 'Closed' || j.status === 'Paused').length,
          totalApps: scopedApps.length,
          pending: scopedApps.filter(isPendingReview).length,
          unassigned: scopedApps.filter((a) => !a.assigned_reviewer_id && !FINAL_STAGES.has(a.stage)).length,
          completed: scopedApps.filter((a) => a.review_status === 'completed').length,
        }
      : {
          assignedJobs: scopedJobs.length,
          totalAssigned: scopedApps.length,
          pending: scopedApps.filter((a) => isPendingReview(a) && a.review_status !== 'in_progress').length,
          inProgress: scopedApps.filter((a) => !FINAL_STAGES.has(a.stage) && a.review_status === 'in_progress').length,
          completed: scopedApps.filter((a) => a.review_status === 'completed').length,
        };

    const reviewerOptionsForFilter = [];
    const seenRev = new Set();
    for (const j of jobsEnriched) for (const r of j.reviewers) if (!seenRev.has(r.user_id)) { seenRev.add(r.user_id); reviewerOptionsForFilter.push(r); }

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Careers & Applications',
        subtitle: isOwner
          ? 'Create and publish jobs, assign reviewers, and make hiring decisions.'
          : 'Review the candidates assigned to you and send your recommendation to the Hiring Owner.',
        currentSection: 'jobs',
        bodyHtml: HiringViews.renderHiringWorkspace({
          isOwner,
          canExport: hasPermission(session, PERMISSIONS.EXPORT_APPLICATIONS),
          tab: jobsTab,
          kpis,
          jobs: isOwner ? listedJobs : jobsEnriched.filter((j) => j.status !== 'Archived'),
          jobsForFilter: jobsEnriched.filter((j) => j.status !== 'Archived' || reqFilter === j.requisition_id),
          jobFilters: { jq: sp.get('jq') || '', jstatus },
          selectedJob,
          activeReviewers: isOwner ? await listActiveReviewers(db) : [],
          applications: pagedApps.items,
          appsMeta: pagedApps,
          filters: { q: sp.get('q') || '', req: reqFilter, stage: stageFilter, review: reviewFilter, reviewer: revFilter },
          selectedApp,
          scopedCount: scopedApps.length,
          allReviewed: scopedApps.length > 0 && scopedApps.every((a) => a.review_status === 'completed' || FINAL_STAGES.has(a.stage)),
          reviewerOptionsForFilter,
          notifications,
          unread,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // Hiring notification: mark read, then open its link (hiring workspace links only).
  const hiringNotifMatch = pathname.match(/^\/admin\/jobs\/notifications\/([a-zA-Z0-9-]+)$/);
  if (hiringNotifMatch) {
    if (!hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) && !hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS)) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const n = await db
      .prepare(`SELECT * FROM crm_notifications WHERE notification_id = ? AND user_id = ? AND notification_type LIKE 'hiring_%'`)
      .get(hiringNotifMatch[1], session.user_id);
    if (n) await markHiringNotificationsRead(db, session.user_id, n.notification_id);
    const target = n && typeof n.link === 'string' && n.link.startsWith('/admin/jobs') ? n.link : '/admin/jobs?tab=notifications';
    redirect(res, target);
    return true;
  }

  // 8. Leads & CRM: served by src/routes/admin-crm.js (/admin/crm/*; /admin/leads redirects there).

  // 8b. Content workflow notifications (for Editors, Contributors, Approvers & Publishers)
  if (pathname === '/admin/content/notifications') {
    if (!hasContentWorkflowRole) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const notifications = await listContentNotifications(db, session.user_id, 50);
    const unread = await countUnreadContentNotifications(db, session.user_id);
    sendHtml(
      res,
      200,
      renderShell({
        title: 'Content Notifications',
        subtitle: 'Approval requests, change feedback, approvals, and live publication updates.',
        currentSection: 'overview',
        bodyHtml: ContentViews.renderContentNotificationsPage({ notifications, unread, csrfToken: session.csrf_token }),
      })
    );
    return true;
  }

  const contentNotifMatch = pathname.match(/^\/admin\/content\/notifications\/([a-zA-Z0-9-]+)$/);
  if (contentNotifMatch) {
    if (!hasContentWorkflowRole) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const n = await db
      .prepare(`SELECT * FROM crm_notifications WHERE notification_id = ? AND user_id = ? AND notification_type LIKE 'content_%'`)
      .get(contentNotifMatch[1], session.user_id);
    if (n) await markContentNotificationsRead(db, session.user_id, n.notification_id);
    const target = n && typeof n.link === 'string' && n.link.startsWith('/admin/') ? n.link : contentNotifHref;
    redirect(res, target);
    return true;
  }

  // 9. Reviews & Publishing Queue + Single-Screen Content Review Item
  if (pathname === '/admin/reviews/item') {
    const type = String(urlObj.searchParams.get('type') || '').trim();
    const id = String(urlObj.searchParams.get('id') || '').trim();
    if (!['page', 'article', 'project', 'campaign', 'claim'].includes(type) || !id) {
      redirect(res, '/admin/reviews');
      return true;
    }
    const canViewType =
      type === 'project'
        ? hasPermission(session, PERMISSIONS.EDIT_PROJECTS) || hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS) || hasPermission(session, PERMISSIONS.APPROVE_CONTENT)
        : type === 'campaign'
          ? hasPermission(session, PERMISSIONS.MANAGE_CAMPAIGNS) || hasPermission(session, PERMISSIONS.PUBLISH_CAMPAIGNS) || hasPermission(session, PERMISSIONS.APPROVE_CONTENT)
          : hasPermission(session, PERMISSIONS.VIEW_CONTENT) || hasPermission(session, PERMISSIONS.EDIT_CONTENT) || hasPermission(session, PERMISSIONS.APPROVE_CONTENT) || hasPermission(session, PERMISSIONS.PUBLISH_CONTENT);
    if (!canViewType) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const { items } = await loadUnifiedContentItems(db, {
      includePages: type === 'page' || type === 'article' || type === 'claim',
      includeProjects: type === 'project',
      includeCampaigns: type === 'campaign',
    });
    const item = items.find((i) => i.type === type && i.id === id);
    if (!item) {
      sendHtml(
        res,
        404,
        renderShell({
          title: 'Content Item Not Found',
          currentSection: 'reviews',
          bodyHtml: `<div class="status-banner status-banner--error">The requested content item could not be found.</div><a href="/admin/reviews" class="btn btn--secondary">Back to Review Queue</a>`,
        })
      );
      return true;
    }

    let checks = [];
    let mediaData = null;
    let revisions = [];
    let revCompare = null;

    if (type === 'page') {
      revisions = await db.prepare('SELECT * FROM page_revisions WHERE page_id = ? ORDER BY revision_number DESC').all(id);
      checks = await buildContentReadinessChecks(db, 'page', item.raw, { latestRev: item.latestRev });
      const pubRev = item.raw.published_revision
        ? revisions.find((r) => Number(r.revision_number) === Number(item.raw.published_revision))
        : revisions[1] || null;
      if (pubRev && item.latestRev && Number(pubRev.revision_number) !== Number(item.latestRev.revision_number)) {
        revCompare = { revA: pubRev, revB: item.latestRev };
      }
    } else if (type === 'project') {
      const pairs = await db.prepare('SELECT * FROM project_before_after_pairs WHERE project_id = ? ORDER BY sort_order ASC').all(id);
      const galleryItems = await db
        .prepare(
          `SELECT g.*, m.original_filename, m.rights_status, m.alt_text FROM project_gallery_items g
           JOIN media_assets m ON m.asset_id = g.asset_id WHERE g.project_id = ? ORDER BY g.sort_order ASC`
        )
        .all(id);
      const assets = await db.prepare('SELECT * FROM media_assets').all();
      const assetById = new Map(assets.map((a) => [a.asset_id, a]));
      checks = await buildContentReadinessChecks(db, 'project', item.raw, { galleryItems, pairs, assets });
      mediaData = {
        cover: item.raw.cover_asset_id ? assetById.get(item.raw.cover_asset_id) || null : null,
        galleryItems,
        pairs,
        assetById,
      };
    } else if (type === 'campaign') {
      checks = await buildContentReadinessChecks(db, 'campaign', item.raw);
      const asset = item.raw.asset_id ? await db.prepare('SELECT * FROM media_assets WHERE asset_id = ?').get(item.raw.asset_id) : null;
      mediaData = asset ? { asset } : null;
    } else {
      checks = await buildContentReadinessChecks(db, type, item.raw);
    }

    const rawAudit = await db
      .prepare(`SELECT actor_name, actor_role, action, details_json, created_at FROM audit_log WHERE object_type = ? AND object_id = ? AND domain != 'hiring' ORDER BY created_at DESC LIMIT 40`)
      .all(type, id);
    const history = rawAudit.map((row) => {
      let det = {};
      try { det = JSON.parse(row.details_json || '{}'); } catch {}
      const parts = [];
      if (det.revision) parts.push(`v${det.revision}`);
      if (det.review_comment) parts.push(`Feedback: "${det.review_comment}"`);
      if (det.reapproval_triggered) parts.push('Triggered re-approval');
      if (det.activation_state) parts.push(`Status: ${det.activation_state}`);
      if (det.status) parts.push(`Status: ${det.status}`);
      return {
        actor_name: row.actor_name,
        actor_role: row.actor_role,
        created_at: row.created_at,
        label: contentActionLabel(row.action),
        detail: parts.join(' · '),
      };
    });

    sendHtml(
      res,
      200,
      renderShell({
        title: `Review: ${item.title}`,
        subtitle: `Inspect content, media, readiness checklist, and review history for this ${item.typeLabel.toLowerCase()}.`,
        currentSection: 'reviews',
        bodyHtml: ContentViews.renderContentReviewDetailView({
          item,
          type,
          checks,
          mediaData,
          revCompare,
          revisions,
          history,
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  if (pathname === '/admin/reviews') {
    if (
      !hasPermission(session, PERMISSIONS.APPROVE_CONTENT) &&
      !hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) &&
      !hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS) &&
      !hasPermission(session, PERMISSIONS.VIEW_AUDIT)
    ) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const canApproveOrPublish =
      hasPermission(session, PERMISSIONS.APPROVE_CONTENT) ||
      hasPermission(session, PERMISSIONS.PUBLISH_CONTENT) ||
      hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS);
    const domainFilter = String(urlObj.searchParams.get('domain') || '').trim();
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const rawTab = String(urlObj.searchParams.get('tab') || '').trim();
    const tab = rawTab || (canApproveOrPublish ? 'pending' : 'audit');

    const logsAll = presentAuditEntries(await db.prepare(`SELECT * FROM audit_log WHERE domain != 'hiring' ORDER BY created_at DESC LIMIT 200`).all());
    const filteredLogs = logsAll.filter((l) => {
      if (domainFilter && l.domain !== domainFilter) return false;
      if (q && !`${l.actor_name} ${l.domain} ${l.action} ${l.object_type} ${l.object_id}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const pagedLogs = paginateRows(filteredLogs, urlObj.searchParams.get('page') || '1', 25);

    const { items } = canApproveOrPublish
      ? await loadUnifiedContentItems(db, {
          includePages: hasPermission(session, PERMISSIONS.APPROVE_CONTENT) || hasPermission(session, PERMISSIONS.PUBLISH_CONTENT),
          includeProjects: hasPermission(session, PERMISSIONS.PUBLISH_PROJECTS) || hasPermission(session, PERMISSIONS.APPROVE_CONTENT),
          includeCampaigns: hasPermission(session, PERMISSIONS.PUBLISH_CAMPAIGNS) || hasPermission(session, PERMISSIONS.APPROVE_CONTENT),
        })
      : { items: [] };

    const notifications = canApproveOrPublish ? await listContentNotifications(db, session.user_id, 50) : [];
    const unread = canApproveOrPublish ? await countUnreadContentNotifications(db, session.user_id) : 0;

    sendHtml(
      res,
      200,
      renderShell({
        title: canApproveOrPublish ? 'Approvals & Publishing' : 'Audit Trail',
        subtitle: canApproveOrPublish
          ? 'Review pending submissions, publish approved content, manage changes requested, and inspect activity.'
          : 'Non-hiring operational audit history (read-only governance view).',
        currentSection: 'reviews',
        bodyHtml: ContentViews.renderApproverPublisherWorkspace({
          tab,
          items,
          notifications,
          unread,
          logs: pagedLogs.items,
          logsMeta: pagedLogs,
          filters: { domain: domainFilter, q },
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // 10. Analytics & Reporting
  if (pathname === '/admin/analytics') {
    if (
      !hasPermission(session, PERMISSIONS.VIEW_ANALYTICS) &&
      !hasPermission(session, PERMISSIONS.MANAGE_LEADS_CRM) &&
      !hasPermission(session, PERMISSIONS.MANAGE_VACANCIES) &&
      !hasPermission(session, PERMISSIONS.REVIEW_APPLICATIONS)
    ) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const rangeParam = String(urlObj.searchParams.get('range') || 'all').trim();
    const validRange = ['7d', '30d', '90d', 'all'].includes(rangeParam) ? rangeParam : 'all';
    const summary = await getAnalyticsSummary(db, { range: validRange, user: session });
    sendHtml(
      res,
      200,
      renderShell({
        title: 'Analytics & Reports',
        subtitle: 'Inquiry trends, campaign engagement, project readiness, and role-scoped reporting.',
        currentSection: 'analytics',
        bodyHtml: AdminViews.renderAdminAnalyticsView({ summary, user: session }),
      })
    );
    return true;
  }

  // 10b. Users & Roles Management Workspace (Platform Administrator)
  if (pathname === '/admin/users') {
    if (!hasPermission(session, PERMISSIONS.MANAGE_USERS)) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const roleFilter = String(urlObj.searchParams.get('role') || '').trim();
    const statusFilter = String(urlObj.searchParams.get('status') || '').trim();
    const selectedUserId = String(urlObj.searchParams.get('user') || '').trim();
    const selectedRoleName = String(urlObj.searchParams.get('roleDetail') || '').trim();
    const rawUsersTab = String(urlObj.searchParams.get('tab') || '').trim();
    const usersTab = rawUsersTab === 'roles' ? 'roles' : selectedRoleName && !selectedUserId && rawUsersTab !== 'directory' ? 'roles' : 'directory';
    const actionMode = String(urlObj.searchParams.get('action') || '').trim();

    const allUsers = await db
      .prepare('SELECT user_id, email, full_name, role, extra_roles_json, crm_permissions_json, must_set_password, last_login_at, active, created_at, updated_at FROM users ORDER BY active DESC, role ASC, full_name ASC')
      .all();
    const sessionRows = await db
      .prepare('SELECT user_id, COUNT(*) as session_count FROM sessions WHERE expires_at > ? GROUP BY user_id')
      .all(new Date().toISOString());
    const activeSessionsMap = Object.fromEntries(sessionRows.map((r) => [r.user_id, r.session_count]));

    const loginRows = await db
      .prepare(`SELECT actor_id, MAX(created_at) as last_login_at FROM audit_log WHERE domain = 'auth' AND action = 'login_success' GROUP BY actor_id`)
      .all();
    const auditLastLoginMap = Object.fromEntries(loginRows.map((r) => [r.actor_id, r.last_login_at]));
    const lastLoginMap = Object.fromEntries(
      allUsers.map((u) => [u.user_id, u.last_login_at || auditLastLoginMap[u.user_id] || null])
    );

    const filteredUsers = allUsers.filter((u) => {
      const roles = getUserRoles(u);
      if (roleFilter && !roles.includes(roleFilter)) return false;
      if (statusFilter === 'active' && !u.active) return false;
      if (statusFilter === 'revoked' && u.active) return false;
      if (q && !`${u.full_name} ${u.email} ${roles.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const selectedUser = allUsers.find((u) => u.user_id === selectedUserId) || null;
    const userAuditLogs = selectedUser
      ? presentAuditEntries(
          await db
            .prepare(`SELECT * FROM audit_log WHERE domain != 'hiring' AND (actor_id = ? OR object_id = ?) ORDER BY created_at DESC LIMIT 40`)
            .all(selectedUser.user_id, selectedUser.user_id)
        ).slice(0, 25)
      : [];

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Users & Roles',
        subtitle: 'Manage staff accounts, primary and additional roles, session controls, and server permissions.',
        currentSection: 'users',
        bodyHtml: AdminViews.renderAdminUsersView({
          tab: usersTab,
          actionMode,
          users: filteredUsers,
          allUsers,
          filters: { q, role: roleFilter, status: statusFilter },
          selectedUser,
          selectedRoleName,
          userAuditLogs,
          activeSessionsMap,
          lastLoginMap,
          rolePermissionMap: ROLE_PERMISSION_MAP,
          m365Status: getMailerStatus(),
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  // 11. Settings & Backups
  if (pathname === '/admin/settings') {
    if (
      !hasPermission(session, PERMISSIONS.MANAGE_SETTINGS) &&
      !hasPermission(session, PERMISSIONS.MANAGE_BACKUPS) &&
      !hasPermission(session, PERMISSIONS.MANAGE_USERS)
    ) {
      forbidden(res, session, session.csrf_token, nonce);
      return true;
    }
    const settings = await getCanonicalSettings(db);
    const isAdmin = hasPermission(session, PERMISSIONS.MANAGE_USERS);
    const backupRuns = hasPermission(session, PERMISSIONS.MANAGE_BACKUPS)
      ? await db.prepare('SELECT * FROM backup_runs ORDER BY created_at DESC LIMIT 20').all()
      : [];
    const retentionPolicies = hasPermission(session, PERMISSIONS.MANAGE_BACKUPS)
      ? await db.prepare('SELECT * FROM retention_policies ORDER BY policy_key ASC').all()
      : [];
    // Delivery history (moved here from the CRM): administrators only. Records are shown, never replayed automatically.
    const delivery = hasPermission(session, PERMISSIONS.MANAGE_LEADS_CRM)
      ? {
          crmQueue: await db.prepare('SELECT * FROM crm_delivery_queue ORDER BY created_at DESC LIMIT 50').all(),
          notifications: await db.prepare(`SELECT * FROM notification_queue WHERE domain <> 'hiring' ORDER BY created_at DESC LIMIT 50`).all(),
          externalCrmEnabled: isExternalCrmEnabled(),
          mailConfigured: getMailerStatus().configured,
        }
      : null;
    let system = null;
    if (isAdmin) {
      const health = await db.prepare('SELECT * FROM scheduler_health WHERE id = 1').get();
      system = {
        schedulerStatus: health?.status,
        schedulerLastSuccess: health?.last_success_at,
        externalCrm: isExternalCrmEnabled(),
        mailConfigured: getMailerStatus().configured,
      };
    }
    const sectionRaw = String(urlObj.searchParams.get('section') || '');
    const section = ['backups', 'retention', 'delivery', 'system'].includes(sectionRaw) ? sectionRaw : '';

    sendHtml(
      res,
      200,
      renderShell({
        title: 'Settings & Backups',
        subtitle: 'Business details shown on the website, and company-owned backups.',
        currentSection: 'settings',
        bodyHtml: AdminViews.renderAdminSettingsView({
          settings,
          backupRuns,
          retentionPolicies,
          delivery,
          system,
          section,
          user: session,
          csrfToken: session.csrf_token,
        }),
      })
    );
    return true;
  }

  return false;
}
