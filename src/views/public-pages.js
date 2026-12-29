import { PRIVACY_NOTICE_VERSION } from '../config.js';
import {
  CLOSING_STATEMENT,
  COMPANY_INTRO,
  PROPERTIES_SERVED,
  RECURRING_PROGRAMS,
  RECURRING_PROGRAMS_ANCHOR,
  SERVICE_CATEGORIES,
  CATALOG_SERVICE_FAMILIES,
  GENERAL_SERVICE_FAMILIES,
  LEGACY_SERVICE_FAMILIES,
  LEGACY_SERVICE_MAP,
  PROPERTY_TYPE_OPTIONS,
  FEATURED_SERVICE_IDS,
  getCategoryById,
  publicServiceLabel,
  relatedServiceCategories,
  resolveServiceId,
} from '../content/service-catalog.js';
import { renderSmartSearchBox } from './search-views.js';

const PHONE_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>';

/** Compact closing call-to-action band: Request a Quote + Call (business hours from settings). */
function renderQuoteCallBand(settings, { heading = 'Tell us what your property needs' } = {}) {
  return `<section class="section quote-call-band-section" aria-labelledby="quote-call-title">
    <div class="container">
      <div class="quote-call-band">
        <div>
          <h2 id="quote-call-title">${escapeHtml(heading)}</h2>
          <p>Request a quote online, or call our team ${settings.hours_display ? `(${escapeHtml(settings.hours_display)})` : ''}.</p>
        </div>
        <div class="quote-call-band__actions">
          <a href="/request-proposal/" class="btn btn--primary btn--lg">Request a Quote</a>
          <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary btn--lg" data-track="phone_click">${PHONE_ICON} Call ${escapeHtml(settings.phone_display)}</a>
        </div>
      </div>
    </div>
  </section>`;
}

/** Service options shown in public quote selectors: catalog after launch, pre-catalog before. */
export function publicServiceOptions(catalogLaunched) {
  // Public listings never show catalog numbers (PRD v1.0 §4.1); admin keeps the numbered labels.
  return catalogLaunched
    ? [...CATALOG_SERVICE_FAMILIES.map((f) => ({ ...f, label: f.label.replace(/^\d{2}\s+/, '') })), ...GENERAL_SERVICE_FAMILIES]
    : [...LEGACY_SERVICE_FAMILIES.filter((f) => !f.conditional), ...GENERAL_SERVICE_FAMILIES];
}

/** Public URL for a stored service id, valid in both launch states. */
export function serviceHref(id, catalogLaunched) {
  if (catalogLaunched) {
    const legacy = LEGACY_SERVICE_MAP[id];
    if (legacy && legacy.redirect) return legacy.redirect;
    const category = getCategoryById(resolveServiceId(id));
    return category ? category.slug : '/services/';
  }
  const legacyFamily = LEGACY_SERVICE_FAMILIES.find((f) => f.id === id);
  return legacyFamily ? legacyFamily.route : '/services/';
}
import { escapeHtml, sanitizeRichHtml, formatPublicAddress } from '../lib/sanitize.js';
import { renderBeforeAfterPair, renderBreadcrumbs, renderFaqAccordion, isRepresentativeCredit, renderProjectCoverMedia, renderResponsivePicture, renderStaticPhoto, renderSeasonalFeatureSlot, serviceIcon } from './components.js';

// Home "Our Services" block after Master Service Catalog launch.
function renderCatalogHomeServices() {
  return `
  <!-- 3. Our Services (15 Master Service Catalog categories) -->
  <section class="section" aria-labelledby="pillars-title">
    <div class="container">
      <div class="section-head-row">
        <div>
          <span class="eyebrow">Our Services</span>
          <h2 id="pillars-title">Commercial property services, one point of contact</h2>
          <p class="section-header__lead">Recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects across 15 service categories.</p>
        </div>
        <a href="/services/" style="font-weight:600;white-space:nowrap;">View All Services &rarr;</a>
      </div>
      ${renderCategoryLinkGrid()}
    </div>
  </section>

  ${renderRecurringProgramsSection({ compact: true })}

`;
}

// Home "Our Services" block before launch (pre-catalog pillars, unchanged).
function renderLegacyHomeServices({ buildingEngineerLive }) {
  return `
  <!-- 3. Our Services (4-Column Architectural Card Grid) -->
  <section class="section" aria-labelledby="pillars-title">
    <div class="container">
      <div class="section-head-row">
        <div>
          <span class="eyebrow">Our Services</span>
          <h2 id="pillars-title">Three core pillars &mdash; plus specialist paths</h2>
          <p class="section-header__lead">Comprehensive commercial property care, from day-to-day operations to suite improvements.</p>
        </div>
        <a href="/services/" style="font-weight:600;white-space:nowrap;">View All Services &rarr;</a>
      </div>

      <div class="grid-4">
        <article class="service-card">
          <span class="service-card__icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg></span>
          <h3>Recurring Property Care</h3>
          <p>Day porter services, pressure washing, parking lot sweeping, and roof debris observations${buildingEngineerLive ? ' plus building engineer support' : ''}.</p>
          <a href="/services/day-porter/" class="service-card__link">Explore Services &rarr;</a>
        </article>

        <article class="service-card">
          <span class="service-card__icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></span>
          <h3>Commercial Maintenance &amp; Repairs</h3>
          <p>Responsive scoping for interior drywall, doors, hardware, lighting, plumbing coordination, and punch lists.</p>
          <a href="/services/commercial-maintenance/" class="service-card__link">Explore Services &rarr;</a>
        </article>

        <article class="service-card">
          <span class="service-card__icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg></span>
          <h3>Tenant Improvements &amp; Make-Ready</h3>
          <p>Suite build-outs, selective demolition, white-shell lease-return turnovers, and in-house final cleaning.</p>
          <a href="/services/tenant-improvements/" class="service-card__link">Explore Services &rarr;</a>
        </article>

        <article class="service-card">
          <span class="service-card__icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20h20"/><path d="M5 20V8l7-5 7 5v12"/><path d="M9 20v-6h6v6"/></svg></span>
          <h3>Warehouse &amp; Exterior Scopes</h3>
          <p>Warehouse scrim &amp; insulation repair, dock concrete, bollards, stucco, gates, and site drainage upkeep.</p>
          <a href="/services/warehouse-repairs/" class="service-card__link">Explore Services &rarr;</a>
        </article>
      </div>
    </div>
  </section>

`;
}

// PRD v1.0 §4.1 home page: Smart Search hero, a concise About Us and featured services. Everything
// else that used to sit on the home page lives on its own page (Services, Properties, Projects,
// Credentials, FAQ on Services) and is reached from the navigation.
function renderSearchHomePage({ settings, seasonalFeature }) {
  const featured = FEATURED_SERVICE_IDS.map(getCategoryById).filter(Boolean);
  const tel = escapeHtml(settings.phone_e164);
  const phone = escapeHtml(settings.phone_display);
  return `
  <section class="hero hero--photo hero--search" aria-labelledby="hero-title">
    <div class="container hero--photo__grid">
      <div class="hero--photo__content">
        <span class="eyebrow">Commercial Property Services &mdash; Greater Phoenix</span>
        <h1 id="hero-title">What can we help you with?</h1>
        <p class="hero__lead">Search our services to check that we handle it, then request a quote or call our team.</p>
        ${renderSmartSearchBox({ id: 'home-search' })}
        <div class="hero__trust-pills" aria-label="Company summary">
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            In-House &amp; Coordinated Trades
          </span>
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>
            Arizona ROC Licensed
          </span>
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
            Based in Tempe, AZ
          </span>
        </div>
      </div>

      <aside class="hero-scope-card hero-urgent-card" aria-labelledby="urgent-title">
        <div class="hero-urgent-card__head">
          <span class="hero-urgent-card__icon" aria-hidden="true">${PHONE_ICON}</span>
          <h2 id="urgent-title">Urgent property issue?</h2>
        </div>
        <p>No forms needed. Call our team now and tell us what is happening at your property.</p>
        <a href="tel:${tel}" class="btn btn--primary hero-urgent-card__call" data-track="phone_click">${PHONE_ICON} Call ${phone}</a>
        ${settings.hours_display ? `<p class="hero-urgent-card__hours">Office hours: ${escapeHtml(settings.hours_display)}</p>` : ''}
        <p class="hero-urgent-card__more"><a href="/request-proposal/">Request a quote</a> &middot; <a href="/request-service/">Existing client service request</a></p>
      </aside>
    </div>
  </section>

  <section class="section" aria-labelledby="about-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">About Us</span>
        <h2 id="about-title">${escapeHtml(CLOSING_STATEMENT.heading)}</h2>
        <dl class="about-facts">
          <div><dt>Since 1992</dt><dd>Commercial property services</dd></div>
          <div><dt>Licensed</dt><dd>Arizona ROC licensed general contractor</dd></div>
          <div><dt>Tempe, AZ</dt><dd>Serving Greater Phoenix</dd></div>
        </dl>
      </div>
      <div>
        <p class="section-header__lead" style="margin-top:0;">${escapeHtml(COMPANY_INTRO)}</p>
        <p style="margin:1rem 0 0;font-weight:600;">Properties we serve</p>
        <ul class="recurring-list recurring-list--plain home-served-list" role="list">${PROPERTIES_SERVED.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
        <p style="margin:1rem 0 0;"><a href="/about/" style="font-weight:600;">More about our company &rarr;</a></p>
      </div>
    </div>
  </section>

  ${renderSeasonalFeatureSlot(seasonalFeature)}

  <section class="section section--bone" aria-labelledby="featured-title">
    <div class="container">
      <div class="section-head-row">
        <div>
          <span class="eyebrow">Featured Services</span>
          <h2 id="featured-title">Services for commercial properties</h2>
          <p class="section-header__lead">A few of the services we provide. Every service we offer is listed on our services page.</p>
        </div>
        <a href="/services/" class="btn btn--secondary">View All Services &rarr;</a>
      </div>
      <div class="grid-3 featured-services">
        ${featured
          .map(
            (c) => `<article class="service-card">
          ${serviceIcon(c.id)}
          <h3><a href="${escapeHtml(c.slug)}">${escapeHtml(c.title)}</a></h3>
          <p>${escapeHtml(c.summary)}</p>
          <div class="featured-services__actions">
            <a href="${escapeHtml(c.slug)}" class="service-card__link">View Details &rarr;</a>
            <a href="/request-proposal/?service=${escapeHtml(c.id)}" class="btn btn--secondary btn--compact">Request a Quote</a>
          </div>
        </article>`
          )
          .join('')}
      </div>
    </div>
  </section>

  ${renderQuoteCallBand(settings, { heading: 'Need help with your property?' })}
  `;
}

export function renderHomePage({ rev, settings, approvedProjects, seasonalFeature, buildingEngineerLive = false, catalogLaunched = false }) {
  if (catalogLaunched) return renderSearchHomePage({ settings, seasonalFeature });
  const serviceOptions = publicServiceOptions(catalogLaunched);
  const homeFaqs = [
    {
      q: 'What types of commercial properties do you service?',
      a: `We serve ${PROPERTIES_SERVED.map((t) => t.charAt(0).toLowerCase() + t.slice(1)).join('; ')}.`,
    },
    {
      q: 'How do I request a proposal?',
      a: 'Use our Request a Proposal form to share your property city or ZIP, service needed, and preferred contact method. Photos or an RFP PDF are optional, and no minimum project size is required.',
    },
    {
      q: 'Do you handle tenant improvements?',
      a: 'Yes. We manage commercial suite build-outs, alterations, white-shell lease-return turnovers, and final cleaning—coordinating licensed specialty trades where required.',
    },
    {
      q: 'Do you provide automated estimates or guaranteed emergency dispatch times?',
      a: 'No. Every scope is reviewed clearly in writing based on site access, operating hours, and trade requirements rather than automated pricing or unverified dispatch promises.',
    },
  ];

  return `
  <!-- 1. Hero (Photographic with Smooth Cream Gradient + Scope Review Starter) -->
  <section class="hero hero--photo" aria-labelledby="hero-title">
    <div class="container hero--photo__grid">
      <div class="hero--photo__content">
        <span class="eyebrow">Commercial Property Services &mdash; Greater Phoenix</span>
        <h1 id="hero-title">${escapeHtml(rev.hero_headline)}</h1>
        <p class="hero__lead">${escapeHtml(rev.hero_summary)}</p>
        <div class="hero__actions">
          <a href="${escapeHtml(rev.cta_route)}" class="btn btn--primary">${escapeHtml(rev.cta_label)} &rarr;</a>
          <a href="/services/" class="btn btn--secondary">Explore Our Services</a>
        </div>
        <div class="hero__trust-pills" aria-label="Verified credentials summary">
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            In-House &amp; Coordinated Trades
          </span>
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>
            Arizona ROC Licensed
          </span>
          <span class="hero__trust-pill">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
            Based in Tempe, AZ
          </span>
        </div>
      </div>

      <aside class="hero-scope-card" aria-label="Start a scope review">
        <h2>Start a Scope Review</h2>
        <p>Select your commercial service need to open the proposal form with your scope preselected.</p>
        <form method="GET" action="/request-proposal/">
          <div class="field" style="margin-bottom:0.85rem;">
            <label for="hero-service-select" class="visually-hidden">Service category</label>
            <select id="hero-service-select" name="service" required>
              <option value="">Select a service...</option>
              ${serviceOptions
                .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
                .join('')}
            </select>
          </div>
          <button type="submit" class="btn btn--primary" style="width:100%;">Request a Proposal &rarr;</button>
        </form>
      </aside>
    </div>
  </section>

  <!-- 2. Quick Actions Strip -->
  <div class="container quick-strip-wrap">
    <nav class="quick-strip" aria-label="Quick customer actions">
      <a href="/request-service/" class="quick-strip__item">
        <span class="quick-strip__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></span>
        <span class="quick-strip__text"><strong>Existing Client Service</strong><span>Maintenance routing</span></span>
      </a>
      <a href="/request-proposal/" class="quick-strip__item">
        <span class="quick-strip__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span>
        <span class="quick-strip__text"><strong>Request a Proposal</strong><span>New commercial scopes</span></span>
      </a>
      <a href="/service-area/" class="quick-strip__item">
        <span class="quick-strip__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg></span>
        <span class="quick-strip__text"><strong>Service Area</strong><span>Greater Phoenix metro</span></span>
      </a>
      <a href="/credentials/capabilities.pdf" class="quick-strip__item" download="Service-Maintenance-Capabilities.pdf" data-track="download_capabilities">
        <span class="quick-strip__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>
        <span class="quick-strip__text"><strong>Download Capabilities</strong><span>Ungated PDF</span></span>
      </a>
      <a href="tel:${escapeHtml(settings.phone_e164)}" class="quick-strip__item" data-track="phone_click">
        <span class="quick-strip__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg></span>
        <span class="quick-strip__text"><strong>Talk to Our Team</strong><span>${escapeHtml(settings.phone_display)}</span></span>
      </a>
    </nav>
  </div>

  ${catalogLaunched ? renderCatalogHomeServices() : renderLegacyHomeServices({ buildingEngineerLive })}

  <!-- Optional Configurable Seasonal Focus Placement -->
  ${renderSeasonalFeatureSlot(seasonalFeature)}

  <!-- 4. Our Process (Split Left Heading + Right 4-Step Timeline) -->
  <section class="section section--bone" aria-labelledby="process-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">Our Process</span>
        <h2 id="process-title">A simple, transparent work process</h2>
        <p class="muted">From first inquiry to completion review, every scope stays clear, documented, and accountable.</p>
      </div>
      <ol class="ref-process-grid">
        <li class="ref-process-card">
          <span class="ref-process-card__num">01</span>
          <h3>Understand</h3>
          <p>Review your property location, operating hours, photos or plans, and approval structure.</p>
        </li>
        <li class="ref-process-card">
          <span class="ref-process-card__num">02</span>
          <h3>Define Scope</h3>
          <p>Confirm in-house tasks, specialty trade participation, access windows, and exclusions in writing.</p>
        </li>
        <li class="ref-process-card">
          <span class="ref-process-card__num">03</span>
          <h3>Coordinate</h3>
          <p>Sequence crews, equipment, and site protection around active tenants and deliveries.</p>
        </li>
        <li class="ref-process-card">
          <span class="ref-process-card__num">04</span>
          <h3>Close &amp; Review</h3>
          <p>Verify punch items, final cleaning, and closeout documentation with one accountable contact.</p>
        </li>
      </ol>
    </div>
  </section>

  <!-- 5. Properties We Serve (Split Left Heading + Right 4 Image Cards) -->
  <section class="section" aria-labelledby="properties-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">Properties We Serve</span>
        <h2 id="properties-title">Commercial properties across Greater Phoenix</h2>
        ${
          catalogLaunched
            ? `<ul class="recurring-list recurring-list--plain home-served-list" role="list">
                ${PROPERTIES_SERVED.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
              </ul>`
            : '<p class="muted">Tailored operational care for active industrial, retail, office, and multi-site portfolios.</p>'
        }
        <p style="margin-top:1rem;"><a href="/properties/" class="btn btn--secondary btn--compact">All Property Types &rarr;</a></p>
      </div>
      <div class="grid-4">
        <a href="/properties/industrial-warehouses/" class="prop-card">
          ${renderStaticPhoto({ name: 'prop-industrial', alt: 'Generic Greater Phoenix industrial and warehouse facility exterior', className: 'prop-card__img', width: 400, height: 300, sizes: '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw' })}
          <span class="prop-card__body">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 20h20"/><path d="M4 20V9l8-4 8 4v11"/></svg>
            Industrial &amp; Warehouses
          </span>
        </a>
        <a href="/properties/retail-centers/" class="prop-card">
          ${renderStaticPhoto({ name: 'prop-retail', alt: 'Generic Southwest commercial retail center exterior', className: 'prop-card__img', width: 400, height: 300, sizes: '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw' })}
          <span class="prop-card__body">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9l2-5h14l2 5"/><path d="M5 9v11h14V9"/></svg>
            Retail Centers
          </span>
        </a>
        <a href="/properties/commercial-offices/" class="prop-card">
          ${renderStaticPhoto({ name: 'prop-office', alt: 'Generic Greater Phoenix commercial office building exterior', className: 'prop-card__img', width: 400, height: 300, sizes: '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw' })}
          <span class="prop-card__body">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="1"/><path d="M9 6h2"/><path d="M13 6h2"/><path d="M9 10h2"/><path d="M13 10h2"/></svg>
            Commercial Offices
          </span>
        </a>
        <a href="/property-managers/" class="prop-card">
          ${renderStaticPhoto({ name: 'prop-portfolio', alt: 'Generic Greater Phoenix multi-tenant commercial business park', className: 'prop-card__img', width: 400, height: 300, sizes: '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw' })}
          <span class="prop-card__body">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/></svg>
            Property Portfolios
          </span>
        </a>
      </div>
    </div>
  </section>

  <!-- 6. Recent Projects (Approved Records Only; Truthful Empty State Otherwise) -->
  <section class="section section--bone" aria-labelledby="selected-work-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">Recent Projects</span>
        <h2 id="selected-work-title">${approvedProjects.length > 0 ? 'Real work. Verified results.' : 'Real work. Verified evidence.'}</h2>
        <p class="muted">${approvedProjects.length > 0 ? 'Approved commercial maintenance and tenant improvement scopes.' : 'Case studies publish here only after completion verification and client naming permissions are recorded.'}</p>
        <p style="margin-top:1rem;"><a href="/projects/" class="btn btn--secondary btn--compact">View All Projects &rarr;</a></p>
      </div>
      ${
        approvedProjects.length > 0
          ? `<div class="grid-2">
              ${approvedProjects
                .slice(0, 2)
                .map(
                  (proj) => `<article class="panel panel--light project-card">
                    ${renderProjectCoverMedia(proj)}
                    <span class="eyebrow">${escapeHtml(proj.property_type)} &middot; ${escapeHtml(proj.city_region)}</span>
                    <h3><a href="/projects/${escapeHtml(proj.slug)}/">${escapeHtml(proj.title)}</a></h3>
                    <p style="font-size:0.92rem;">${escapeHtml(proj.agreed_scope)}</p>
                    <a href="/projects/${escapeHtml(proj.slug)}/" style="font-weight:600;">View Case Study &rarr;</a>
                  </article>`
                )
                .join('')}
            </div>`
          : `<div class="panel panel--light">
              <h3>Approved project case studies are published only with verified rights</h3>
              <p>Rather than displaying fabricated projects or placeholder testimonials, this showcase stays clear until client naming and media rights are approved. Meanwhile, procurement teams can review our verified Arizona ROC licensing and Capabilities Statement.</p>
              <div class="card-actions">
                <a href="/credentials/" class="btn btn--secondary btn--compact">View Credentials &rarr;</a>
                <a href="/request-proposal/">Discuss your property scope &rarr;</a>
              </div>
            </div>`
      }
    </div>
  </section>

  <!-- 7. Why Choose Us (5-Column Verified Strengths) -->
  <section class="section" aria-labelledby="diff-title">
    <div class="container">
      <div class="section-head-row">
        <div>
          <span class="eyebrow">Why Choose Us</span>
          <h2 id="diff-title">A reliable partner for your commercial property</h2>
        </div>
        <a href="/about/" style="font-weight:600;white-space:nowrap;">Our Company Story &rarr;</a>
      </div>
      <div class="why-strip">
        <div class="why-item">
          <span class="why-item__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>
          <strong>Serving Greater Phoenix since 1992</strong>
        </div>
        <div class="why-item">
          <span class="why-item__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
          <strong>In-House + Coordinated Trades</strong>
        </div>
        <div class="why-item">
          <span class="why-item__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
          <strong>Arizona ROC Licensed</strong>
        </div>
        <div class="why-item">
          <span class="why-item__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>
          <strong>Written Scope &amp; Closeout</strong>
        </div>
        <div class="why-item">
          <span class="why-item__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></span>
          <strong>Long-Term Property Care</strong>
        </div>
      </div>
    </div>
  </section>

  <!-- 8. Documentation & Resources (Verified Existing Routes & Capabilities PDF Only) -->
  <section class="section section--bone" aria-labelledby="docs-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">Documentation &amp; Resources</span>
        <h2 id="docs-title">Verified, ready-to-use information</h2>
        <p class="muted">${escapeHtml(settings.legal_entity)} dba ${escapeHtml(settings.trading_name)} &middot; ${escapeHtml(settings.roc_numbers)}</p>
      </div>
      <div class="doc-grid">
        <a href="/credentials/capabilities.pdf" class="doc-tile" download="Service-Maintenance-Capabilities.pdf" data-track="download_capabilities">
          <div><strong>Capabilities Statement</strong><span>Download PDF (Ungated)</span></div>
          <span aria-hidden="true">&darr;</span>
        </a>
        <a href="/credentials/" class="doc-tile">
          <div><strong>Licensing &amp; Insurance</strong><span>Verify ROC &amp; COI process</span></div>
          <span aria-hidden="true">&rarr;</span>
        </a>
        <a href="/about/" class="doc-tile">
          <div><strong>Company Continuity</strong><span>Company history &middot; Promptitude Inc.</span></div>
          <span aria-hidden="true">&rarr;</span>
        </a>
        <a href="/service-area/" class="doc-tile">
          <div><strong>Service Area</strong><span>Greater Phoenix markets</span></div>
          <span aria-hidden="true">&rarr;</span>
        </a>
      </div>
    </div>
  </section>

  <!-- 9. Frequently Asked Questions -->
  <section class="section" aria-labelledby="home-faq-title">
    <div class="container ref-split">
      <div>
        <span class="eyebrow">FAQ</span>
        <h2 id="home-faq-title">Common questions</h2>
        <p class="muted">Clear answers about our services, process, and how we work with commercial property teams.</p>
        <p style="margin-top:1rem;"><a href="/services/" class="btn btn--secondary btn--compact">Explore All Services &rarr;</a></p>
      </div>
      <div>
        ${renderFaqAccordion(homeFaqs)}
      </div>
    </div>
  </section>

  <!-- 10. Dark Burgundy Proposal Banner -->
  <section class="section" aria-labelledby="final-cta-title" style="padding-top:0;">
    <div class="container">
      <div class="cta-banner">
        <div>
          ${
            catalogLaunched
              ? `<span class="eyebrow" style="color:var(--color-bone);">Single Point of Contact</span>
          <h2 id="final-cta-title">${escapeHtml(CLOSING_STATEMENT.heading)}</h2>
          <p style="margin-bottom:0;color:rgba(244,240,232,0.88);">${escapeHtml(CLOSING_STATEMENT.body)}</p>`
              : `<span class="eyebrow" style="color:var(--color-bone);">Get Started</span>
          <h2 id="final-cta-title">Tell us about your Greater Phoenix property</h2>
          <p style="margin-bottom:0;color:rgba(244,240,232,0.88);">Share your service need and property location—no automated estimate or minimum project size is required.</p>`
          }
        </div>
        <form class="cta-banner__form" method="GET" action="/request-proposal/">
          <select name="service" aria-label="Select service needed" class="cta-banner__full">
            <option value="">Select service needed...</option>
            ${serviceOptions
              .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
              .join('')}
          </select>
          <button type="submit" class="btn btn--secondary" style="background:var(--color-limestone);color:var(--color-carbon);border-color:var(--color-limestone);">Request a Proposal &rarr;</button>
          <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--ghost-light" data-track="phone_click">Call ${escapeHtml(settings.phone_display)}</a>
        </form>
      </div>
    </div>
  </section>
  `;
}

// Compact link grid of the 15 Master Service Catalog categories (home page + other services).
export function renderCategoryLinkGrid({ excludeId = '' } = {}) {
  return `<ul class="catalog-link-grid" role="list">
    ${SERVICE_CATEGORIES.filter((c) => c.id !== excludeId)
      .map(
        (c) => `<li>
          <a href="${escapeHtml(c.slug)}" class="catalog-link">
            <span class="catalog-link__title">${escapeHtml(c.title)}</span>
          </a>
        </li>`
      )
      .join('')}
  </ul>`;
}

// Prominent recurring services section. Every item links to its primary category page.
export function renderRecurringProgramsSection({ compact = false } = {}) {
  return `<section class="section section--bone" id="recurring-programs" aria-labelledby="recurring-title">
    <div class="container">
      <div class="section-head-row">
        <div>
          <span class="eyebrow">Recurring Service Programs</span>
          <h2 id="recurring-title">Scheduled care, customized to each property</h2>
          <p class="section-header__lead">${escapeHtml(RECURRING_PROGRAMS.intro)}</p>
        </div>
        ${compact ? `<a href="/request-proposal/" style="font-weight:600;white-space:nowrap;">Request a Quote &rarr;</a>` : ''}
      </div>
      <div class="grid-2">
        ${RECURRING_PROGRAMS.groups
          .map(
            (g) => `<article class="panel panel--light">
              <h3>${escapeHtml(g.heading)}</h3>
              <ul class="recurring-list" role="list">
                ${g.items
                  .map((item) => {
                    const cat = getCategoryById(item.category);
                    return `<li><a href="${escapeHtml(cat.slug)}">${escapeHtml(item.label)}</a></li>`;
                  })
                  .join('')}
              </ul>
            </article>`
          )
          .join('')}
      </div>
    </div>
  </section>`;
}

function renderClosingStatement() {
  return `<section class="section" aria-labelledby="closing-title" style="padding-top:0;">
    <div class="container">
      <div class="cta-banner">
        <div>
          <span class="eyebrow" style="color:var(--color-bone);">Single Point of Contact</span>
          <h2 id="closing-title">${escapeHtml(CLOSING_STATEMENT.heading)}</h2>
          <p style="margin-bottom:0;color:rgba(244,240,232,0.88);">${escapeHtml(CLOSING_STATEMENT.body)}</p>
        </div>
        <div class="hero__actions" style="margin-top:0;">
          <a href="/request-proposal/" class="btn btn--secondary" style="background:var(--color-limestone);color:var(--color-carbon);border-color:var(--color-limestone);">Request a Quote &rarr;</a>
          <a href="/contact/" class="btn btn--ghost-light">Contact Our Team</a>
        </div>
      </div>
    </div>
  </section>`;
}

// Pre-catalog services overview (public until the Master Service Catalog is launched).
function renderLegacyServiceOverviewPage({ buildingEngineerLive }) {
  const serviceFaqs = [
    {
      q: 'Is there a minimum project size or recurring contract requirement?',
      a: 'No minimum project size is published or required to start a conversation. We review single maintenance requests, multi-item repair lists, recurring porter routes, and tenant improvements.',
    },
    {
      q: 'Which work is self-performed vs. coordinated with specialty trades?',
      a: 'Core day porter care, general commercial maintenance, make-ready, and final suite cleaning are executed by our in-house team. Licensed specialty trades (such as electrical, plumbing, HVAC, or fire protection) are transparently coordinated when required by scope or code.',
    },
    {
      q: 'Do you support out-of-state property owners and asset managers?',
      a: 'Yes. Eligibility is based on where the commercial property is located (Greater Phoenix), and both US and international contact formats are supported.',
    },
    {
      q: 'Can existing clients submit maintenance requests without going through a sales proposal?',
      a: 'Yes. Active accounts can route maintenance needs directly through our Existing Customer Service Request form at /request-service/.',
    },
  ];

  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Services', href: '/services/' }])}
      <div class="section-header">
        <span class="eyebrow">Service Architecture</span>
        <h1>Commercial property services across Greater Phoenix</h1>
        <p class="section-header__lead">Organized by buyer need across three core pillars and specialist property paths. Every scope clearly distinguishes self-performed work from coordinated specialty trades.</p>
      </div>

      <div class="grid-3">
        <article class="panel">
          <div class="pillar-card__head">
            <span class="pillar-num">Pillar 01</span>
          </div>
          <h2>Recurring property care</h2>
          <p>Scheduled upkeep that keeps retail centers, business parks, and commercial sites presentable.</p>
          <ul class="scope-list">
            <li><a href="/services/day-porter/">Day porter services</a></li>
            <li><a href="/services/recurring-property-care/">Recurring property care</a> (pressure washing, sweeping, roof cleaning/observations)</li>
            ${buildingEngineerLive ? '<li><a href="/services/building-engineer/">Building engineer services</a> (scheduled operations support)</li>' : ''}
          </ul>
          <div class="card-actions">
            <a href="/request-proposal/?service=day-porter" class="btn btn--primary btn--compact">Request porter / care proposal</a>
          </div>
        </article>

        <article class="panel">
          <div class="pillar-card__head">
            <span class="pillar-num">Pillar 02</span>
          </div>
          <h2>Commercial maintenance &amp; repairs</h2>
          <p>Responsive, accountable scoping for single repairs, multi-task lists, and active industrial sites.</p>
          <ul class="scope-list">
            <li><a href="/services/commercial-maintenance/">Commercial maintenance &amp; repairs</a></li>
            <li><a href="/services/warehouse-repairs/">Warehouse &amp; industrial repairs</a> (scrim, insulation, docks, bollards)</li>
            <li><a href="/services/exterior-site-maintenance/">Exterior &amp; site maintenance</a> (stucco, concrete, gates, drainage)</li>
          </ul>
          <div class="card-actions">
            <a href="/request-proposal/?service=commercial-maintenance" class="btn btn--primary btn--compact">Request repair scope</a>
          </div>
        </article>

        <article class="panel">
          <div class="pillar-card__head">
            <span class="pillar-num">Pillar 03</span>
          </div>
          <h2>Tenant improvements &amp; make-ready</h2>
          <p>Commercial interior alterations, lease-return restoration, and coordinated suite build-outs.</p>
          <ul class="scope-list">
            <li><a href="/services/tenant-improvements/">Tenant improvements &amp; renovations</a></li>
            <li><a href="/services/tenant-move-outs/">Tenant move-outs &amp; make-ready</a></li>
          </ul>
          <div class="card-actions">
            <a href="/request-proposal/?service=tenant-improvements" class="btn btn--primary btn--compact">Request TI / make-ready bid</a>
          </div>
        </article>
      </div>

      <div class="panel panel--light" style="margin-top:2rem;">
        <h2>Need help choosing the right scope?</h2>
        <p>Already an active client needing maintenance routing? Use our <a href="/request-service/">Existing customer service request</a>. Otherwise, start a new inquiry and our team will route your property to the right owner.</p>
        <div class="hero__actions" style="margin-top:0.75rem;">
          <a href="/request-proposal/" class="btn btn--primary">Request a Proposal</a>
          <a href="/properties/" class="btn btn--secondary">Browse by property type</a>
        </div>
      </div>

      <section style="margin-top:2.75rem;" aria-labelledby="services-faq-heading">
        <h2 id="services-faq-heading">Frequently asked questions</h2>
        ${renderFaqAccordion(serviceFaqs)}
      </section>
    </div>
  </section>`;
}

export function renderServiceOverviewPage({ buildingEngineerLive = false, catalogLaunched = false, settings = null } = {}) {
  if (!catalogLaunched) return renderLegacyServiceOverviewPage({ buildingEngineerLive });
  const serviceFaqs = [
    {
      q: 'Is there a minimum project size or recurring contract requirement?',
      a: 'No minimum project size is required to start a conversation. We review one-time repairs, multi-item repair lists, recurring service programs and commercial improvement projects.',
    },
    {
      q: 'Which work is performed in-house and which by specialty providers?',
      a: 'We deliver services through our in-house team and a network of qualified, insured subcontractors. Specialized work is performed by appropriately licensed or certified providers where required.',
    },
    {
      q: 'I do not see the service I need. Can you still help?',
      a: 'Contact our team to discuss your property’s specific requirements. Service Maintenance is designed to be a single point of contact for your property.',
    },
    {
      q: 'Can existing clients submit maintenance requests without going through a sales proposal?',
      a: 'Yes. Active accounts can route maintenance needs directly through our Existing Customer Service Request form at /request-service/.',
    },
  ];

  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Services', href: '/services/' }])}
      <div class="section-header">
        <span class="eyebrow">Master Service Catalog</span>
        <h1>Commercial property maintenance, repair and improvement services</h1>
        <p class="section-header__lead">${escapeHtml(COMPANY_INTRO)}</p>
        <div class="hero__actions" style="margin-top:1rem;">
          <a href="/request-proposal/" class="btn btn--primary">Request a Quote</a>
          ${settings ? `<a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary" data-track="phone_click">${PHONE_ICON} Call ${escapeHtml(settings.phone_display)}</a>` : ''}
          <a href="#recurring-programs" class="btn btn--secondary">Recurring Service Programs</a>
        </div>
      </div>

      <nav class="catalog-jump" aria-label="Jump to a service category">
        <span class="catalog-jump__label">Jump to:</span>
        <ul class="catalog-jump__list" role="list">${SERVICE_CATEGORIES.map((c) => `<li><a href="#cat-${escapeHtml(c.num)}">${escapeHtml(c.shortTitle)}</a></li>`).join('')}</ul>
      </nav>

      <div class="catalog-grid">
        ${SERVICE_CATEGORIES.map(
          (c) => `<article class="catalog-card" id="cat-${escapeHtml(c.num)}">
            ${serviceIcon(c.id)}
            <h2 class="catalog-card__title"><a href="${escapeHtml(c.slug)}">${escapeHtml(c.title)}</a></h2>
            <p>${escapeHtml(c.summary)}</p>
            <ul class="catalog-card__subs" role="list">
              ${c.sections.map((sec) => `<li>${escapeHtml(sec.heading)}</li>`).join('')}
            </ul>
            <div class="catalog-card__actions">
              <a href="${escapeHtml(c.slug)}" class="service-card__link">View Details &rarr;</a>
              <a href="/request-proposal/?service=${escapeHtml(c.id)}" class="btn btn--secondary btn--compact">Request a Quote</a>
            </div>
          </article>`
        ).join('')}
      </div>
    </div>
  </section>

  ${renderRecurringProgramsSection()}

  <section class="section">
    <div class="container">
      <div class="panel panel--light">
        <h2>Already a client?</h2>
        <p>Active accounts can route maintenance needs through our <a href="/request-service/">Existing customer service request</a>. For anything new, request a quote and our team will route your property to the right owner.</p>
        <div class="hero__actions" style="margin-top:0.75rem;">
          <a href="/request-proposal/" class="btn btn--primary">Request a Quote</a>
          <a href="/properties/" class="btn btn--secondary">Properties we serve</a>
        </div>
      </div>

      <section style="margin-top:2.75rem;" aria-labelledby="services-faq-heading">
        <h2 id="services-faq-heading">Frequently asked questions</h2>
        ${renderFaqAccordion(serviceFaqs)}
      </section>
    </div>
  </section>

  ${renderClosingStatement()}`;
}

export function renderServiceDetailPage({ page, rev, contextualCampaign, relatedProjects, settings, catalogLaunched = false }) {
  let scopes = [];
  let faqs = [];
  try { scopes = JSON.parse(rev.scopes_json || '[]'); } catch { scopes = []; }
  try { faqs = JSON.parse(rev.faqs_json || '[]'); } catch { faqs = []; }
  const category = getCategoryById(page.service_family);
  const quoteRoute = category ? `/request-proposal/?service=${category.id}` : rev.cta_route;

  return `
  <section class="hero" data-service-id="${escapeHtml(page.service_family || page.slug)}">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Services', href: '/services/' },
        { label: rev.title, href: page.slug },
      ])}
      <div class="hero__grid">
        <div>
          <span class="eyebrow">${category ? 'Commercial Property Service' : 'Greater Phoenix Commercial Service'}</span>
          <h1>${escapeHtml(rev.hero_headline)}</h1>
          <p style="font-size:1.12rem;color:var(--color-muted-stone);">${escapeHtml(rev.hero_summary)}</p>
          <div class="hero__actions">
            <a href="${escapeHtml(quoteRoute)}" class="btn btn--primary">Request a Quote</a>
            <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary" data-track="phone_click">Call ${escapeHtml(settings.phone_display)}</a>
          </div>
        </div>
        <div class="hero__media">
          <img src="/assets/hero-architecture.svg" alt="" width="640" height="460" fetchpriority="high">
        </div>
      </div>
    </div>
  </section>

  ${
    contextualCampaign
      ? `<section class="section" style="padding-bottom:0;" aria-label="Featured seasonal note">
          <div class="container">
            <div class="seasonal-feature" data-campaign-id="${escapeHtml(contextualCampaign.campaign_id)}" data-placement-id="service_contextual" data-revision="${escapeHtml(contextualCampaign.content_revision)}">
              <div>
                <span class="eyebrow">Seasonal Highlight</span>
                <h2>${escapeHtml(contextualCampaign.heading)}</h2>
                <p>${escapeHtml(contextualCampaign.summary)}</p>
                <a href="${escapeHtml(contextualCampaign.cta_destination)}" class="btn btn--primary" data-campaign-cta="service_contextual">${escapeHtml(contextualCampaign.cta_label)}</a>
              </div>
            </div>
          </div>
        </section>`
      : ''
  }

  <section class="section">
    <div class="container">
      <div class="service-detail-grid">
        <div>
          ${
            category
              ? `<h2>Services included</h2>
                <div class="faq-list service-sections">
                  ${category.sections
                    .map(
                      (sec, idx) => `<details class="faq-item"${idx === 0 ? ' open' : ''}>
                        <summary>${escapeHtml(sec.heading)}</summary>
                        <div class="faq-item__body">
                          <ul class="service-items">
                            ${sec.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
                          </ul>
                        </div>
                      </details>`
                    )
                    .join('')}
                </div>`
              : ''
          }
          <div class="service-body">${sanitizeRichHtml(rev.body_html)}</div>
          ${
            scopes.length > 0
              ? `<h2>What this service covers</h2>
                <ul style="padding-inline-start:1.2rem;">
                  ${scopes.map((s) => `<li style="margin-bottom:0.75rem;"><strong>${escapeHtml(s.name)}:</strong> ${escapeHtml(s.detail)}</li>`).join('')}
                </ul>`
              : ''
          }
        </div>
        <aside class="panel">
          <span class="eyebrow">Request a Quote</span>
          <h2>Tell us what your property needs</h2>
          <p>Share the property location and the work required. One-time and recurring service are both available.</p>
          <a href="${escapeHtml(quoteRoute)}" class="btn btn--primary" style="width:100%;justify-content:center;">Request a Quote</a>
          <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary service-aside__call" style="width:100%;justify-content:center;" data-track="phone_click">${PHONE_ICON} Call ${escapeHtml(settings.phone_display)}</a>
          <hr style="border:none;border-top:1px solid rgba(36,37,31,0.18);margin:1.25rem 0;">
          ${
            category
              ? `<p style="font-size:0.9rem;margin-bottom:0.5rem;"><strong>Delivery model:</strong> In-house team and qualified, insured subcontractors. Specialized work is performed by appropriately licensed or certified providers where required.</p>`
              : `<p style="font-size:0.9rem;"><strong>Availability:</strong> Greater Phoenix metro area (local and out-of-state property managers supported).</p>
                <p style="font-size:0.9rem;margin-bottom:0.5rem;"><strong>Delivery model:</strong> In-house personnel paired with coordinated licensed specialists where required.</p>`
          }
          ${
            catalogLaunched
              ? `<p style="font-size:0.9rem;margin-bottom:0;"><a href="${escapeHtml(RECURRING_PROGRAMS_ANCHOR)}">See recurring service programs &rarr;</a></p>`
              : `<p style="font-size:0.9rem;margin-bottom:0;"><a href="/services/">Explore all services &rarr;</a></p>`
          }
        </aside>
      </div>
    </div>
  </section>

  ${
    relatedProjects.length > 0
      ? `<section class="section section--bone">
          <div class="container">
            <span class="eyebrow">Related Completed Work</span>
            <h2>Approved projects for this service</h2>
            <div class="grid-3">
              ${relatedProjects
                .map(
                  (p) => `<article class="panel panel--light">
                    <span class="eyebrow">${escapeHtml(p.property_type)} &middot; ${escapeHtml(p.city_region)}</span>
                    <h3><a href="/projects/${escapeHtml(p.slug)}/">${escapeHtml(p.title)}</a></h3>
                    <p>${escapeHtml(p.agreed_scope)}</p>
                  </article>`
                )
                .join('')}
            </div>
          </div>
        </section>`
      : ''
  }

  ${
    faqs.length > 0
      ? `<section class="section ${relatedProjects.length === 0 ? 'section--bone' : ''}" aria-labelledby="faq-heading">
          <div class="container">
            <h2 id="faq-heading">Frequently asked questions</h2>
            <div class="faq-list">
              ${faqs
                .map(
                  (f) => `<details class="faq-item">
                    <summary>${escapeHtml(f.q)}</summary>
                    <div class="faq-item__body"><p>${escapeHtml(f.a)}</p></div>
                  </details>`
                )
                .join('')}
            </div>
          </div>
        </section>`
      : ''
  }

  ${
    catalogLaunched
      ? `<section class="section" aria-labelledby="other-services-title">
          <div class="container">
            <div class="section-head-row">
              <div>
                <span class="eyebrow">Related Services</span>
                <h2 id="other-services-title">Often requested together</h2>
              </div>
              <a href="/services/" class="btn btn--secondary">View All Services &rarr;</a>
            </div>
            <div class="grid-3 related-services">
              ${relatedServiceCategories(category ? category.id : '')
                .map(
                  (c) => `<article class="service-card">
                ${serviceIcon(c.id)}
                <h3><a href="${escapeHtml(c.slug)}">${escapeHtml(c.title)}</a></h3>
                <p>${escapeHtml(c.summary)}</p>
                <div class="featured-services__actions">
                  <a href="${escapeHtml(c.slug)}" class="service-card__link">View Details &rarr;</a>
                  <a href="/request-proposal/?service=${escapeHtml(c.id)}" class="btn btn--secondary btn--compact">Request a Quote</a>
                </div>
              </article>`
                )
                .join('')}
            </div>
          </div>
        </section>

        ${renderClosingStatement()}`
      : `<section class="section section--carbon">
          <div class="container">
            <h2>Ready to review your property scope?</h2>
            <p>Tell us where the property is located and what needs attention. No automated estimates—just a clear review with our operations team.</p>
            <div class="hero__actions">
              <a href="${escapeHtml(quoteRoute)}" class="btn btn--primary">Request a Quote</a>
              <a href="/services/" class="btn btn--ghost-light">Explore all services</a>
            </div>
          </div>
        </section>`
  }`;
}

export function renderPropertiesOverviewPage({ page, rev, settings }) {
  // Five confirmed property types (Master Service Catalog "Properties We Serve"). `coverage` is the
  // client document's exact wording. Capabilities are taken from the catalog's own service lines.
  // `photo`: stem of an approved photo in public/assets (see scripts/optimize-images.mjs); null = photo
  // pending client approval, rendered as a neutral branded panel (no stand-in imagery).
  const propertyTypes = [
    {
      id: 'retail',
      title: 'Retail Properties & Shopping Centers',
      coverage: PROPERTIES_SERVED[0],
      photo: 'prop-retail',
      alt: 'Southwest commercial retail shopping center exterior',
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9l2-5h14l2 5"/><path d="M5 9v11h14V9"/><path d="M10 20v-5h4v5"/></svg>`,
      description: 'Clean, safe and well-presented common areas for shoppers and tenants, with exterior repairs and suite turnovers scheduled around business hours.',
      services: [
        'Day porter, litter removal and common area cleaning',
        'Pressure washing of sidewalks, storefronts and entrances',
        'Parking lot sweeping, striping and lighting maintenance',
        'Vacant suite preparation and tenant turnover repairs',
      ],
      cta: { href: '/properties/retail-centers/', label: 'Retail property services' },
    },
    {
      id: 'office',
      title: 'Commercial Offices & Business Parks',
      coverage: PROPERTIES_SERVED[1],
      photo: 'prop-office',
      alt: 'Greater Phoenix commercial office building exterior',
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="1"/><path d="M9 6h2"/><path d="M13 6h2"/><path d="M9 10h2"/><path d="M13 10h2"/><path d="M9 14h2"/><path d="M13 14h2"/></svg>`,
      description: 'Scheduled care for occupied office buildings and business parks, keeping lobbies, restrooms and shared spaces in order and planning repairs around tenant hours.',
      services: [
        'Office, lobby, breakroom and restroom cleaning',
        'Tenant work orders and on-site building engineer services',
        'Painting, drywall, ceiling and flooring repairs',
        'Tenant improvements and interior renovations',
      ],
      cta: { href: '/properties/commercial-offices/', label: 'Office property services' },
    },
    {
      id: 'warehouse',
      title: 'Warehouses & Distribution Centers',
      coverage: PROPERTIES_SERVED[2],
      photo: 'prop-industrial',
      alt: 'Greater Phoenix distribution warehouse with truck court and loading docks',
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 20h20"/><path d="M4 20V9l8-4 8 4v11"/><path d="M8 20v-6h8v6"/></svg>`,
      description: 'Maintenance and repairs planned around dock schedules, truck courts and forklift traffic so distribution operations keep moving.',
      services: [
        'Warehouse floor cleaning and parking lot sweeping',
        'Sectional and roll-up door repair and replacement',
        'Warehouse floor slab cut-and-pour and joint repairs',
        'Bollard installation, repair and painting',
      ],
      cta: { href: '/properties/industrial-warehouses/', label: 'Warehouse property services' },
    },
    {
      id: 'industrial',
      title: 'Industrial & Manufacturing Facilities',
      coverage: PROPERTIES_SERVED[3],
      photo: 'prop-industrial-manufacturing', // licensed stock (docs/IMAGE_CREDITS.md), pending client approval
      alt: 'Industrial manufacturing facility exterior with concrete process structures, steel access stairs and metal-clad buildings',
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 20h20"/><path d="M4 20V10l5 3v-3l5 3V6h6v14"/></svg>`,
      description: 'Repairs and maintenance for industrial, manufacturing and flex buildings, with specialized work performed by appropriately licensed or certified providers where required.',
      services: [
        'Electrical troubleshooting, panel upgrades and new circuits',
        'Forklift charging station installation',
        'Structural steel welding for forklift-damaged columns to engineer-approved designs',
        'Exhaust fan and ventilation repairs and replacement',
      ],
      cta: { href: '/properties/industrial-warehouses/', label: 'Industrial property services' },
    },
    {
      id: 'hoa',
      title: 'HOAs & Housing Community Common Areas',
      coverage: PROPERTIES_SERVED[4],
      photo: 'prop-hoa-common-area', // licensed stock (docs/IMAGE_CREDITS.md), pending client approval
      alt: 'Residential community common area with a shared walkway, handrail, path lighting and covered parking',
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 21h20"/><path d="M4 21V11l5-4 5 4v10"/><path d="M14 21v-7l3.5-2.5L21 14v7"/></svg>`,
      description: 'Upkeep of shared community spaces, including entrances, walkways, perimeter walls, gates, lighting and signage, focused on housing community common areas.',
      services: [
        'Common area litter removal, sweeping and pressure washing',
        'Perimeter block wall, fence and gate repairs',
        'Automatic vehicle gates, operators and gate access control',
        'Common area lighting, signage and concrete trip hazard repairs',
      ],
      cta: { href: '/request-proposal/', label: 'Request a Proposal' },
    },
  ];

  // Existing portfolio offering, shown as its own section below the five property types.
  const portfolio = {
    description: 'A single accountable service partner for commercial property and asset managers overseeing multiple Greater Phoenix properties—from daily porters to multi-trade turnovers.',
    scopes: [
      'Multi-property inquiry routing: submit multiple sites, contacts, and scopes in one request',
      'Direct continuity: issues identified during routine visits transition into repair work orders',
      'Procurement-ready documentation: verified ROC licenses (334982, 340441, 349261) & insurance',
    ],
  };

  const checkIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;

  const propertyFaqs = [
    {
      q: 'Do you require a minimum project size or square footage to service a property?',
      a: 'No minimum project size is required. We evaluate single building maintenance work orders, multi-item repair punch lists, recurring day porter routes, and full suite tenant improvement projects.',
    },
    {
      q: 'Which maintenance tasks are self-performed vs. coordinated with specialty trades?',
      a: 'Core day porter services, routine commercial maintenance, drywall repairs, make-ready turnover demo, and final cleaning are self-performed by our in-house personnel. Licensed specialty trades (such as major roofing, mechanical, electrical, or plumbing) are transparently coordinated when required by code or scope.',
    },
    {
      q: 'Can out-of-state property owners or asset managers request service for Phoenix assets?',
      a: 'Yes. Eligibility is based on where the commercial property is physically located (Greater Phoenix). We work directly with out-of-state asset managers, institutional owners, and local property management teams.',
    },
    {
      q: 'How does Service Maintenance coordinate work in active, tenant-occupied buildings?',
      a: 'Every scope is planned around tenant operating hours, dock logistics, and noise restrictions. Noisy demolition or high-traffic corridor repairs are coordinated after hours or during agreed maintenance windows.',
    },
  ];

  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Properties We Serve', href: '/properties/' },
      ])}

      <div class="properties-hero">
        <span class="eyebrow">Operating Environments · Greater Phoenix</span>
        <h1>${escapeHtml(rev.hero_headline || 'Services tailored to how your commercial property operates')}</h1>
        <p class="section-header__lead">
          ${escapeHtml(rev.hero_summary || 'Maintenance, repair and improvement services for retail centers, offices and business parks, warehouses and distribution centers, industrial and manufacturing facilities, and HOA community common areas, plus multi-site property portfolios.')}
        </p>
        <p style="color:var(--color-muted-stone);font-size:1.02rem;max-width:70ch;margin-top:0.75rem;line-height:1.6;">
          Different commercial properties carry different risks, dock schedules, foot traffic patterns, and tenant expectations. Explore how we structure scopes for retail centers, office buildings, warehouses, industrial facilities, HOA common areas and multi-site portfolios across Greater Phoenix.
        </p>
        <div class="hero__actions" style="margin-top:1.5rem;">
          <a href="/request-proposal/" class="btn btn--primary">Request a Proposal</a>
          <a href="/projects/" class="btn btn--secondary">View Completed Case Studies &rarr;</a>
        </div>
      </div>

      <!-- Five confirmed property types (Master Service Catalog "Properties We Serve") -->
      <h2 id="property-types-title" class="visually-hidden">Properties we serve</h2>
      <div class="properties-grid properties-grid--five">
        ${propertyTypes
          .map(
            (t) => `
          <article class="prop-card-pro" id="property-${escapeHtml(t.id)}">
            <div class="prop-card-pro__media${t.photo ? '' : ' prop-card-pro__media--pending'}">
              ${t.photo
                ? renderStaticPhoto({ name: t.photo, alt: t.alt, className: 'prop-card-pro__img', width: 600, height: 338, sizes: '(max-width: 767px) 100vw, (max-width: 1099px) 50vw, 33vw' })
                : `<!-- Photo pending client approval --><span class="prop-card-pro__placeholder-icon">${t.icon}</span>`}
            </div>
            <div class="prop-card-pro__body">
              <div class="prop-card-pro__header">
                ${t.icon}
                <h3 class="prop-card-pro__title">${escapeHtml(t.title)}</h3>
              </div>
              <p class="prop-card-pro__coverage">${escapeHtml(t.coverage)}</p>
              <p class="prop-card-pro__desc">${escapeHtml(t.description)}</p>
              <h4 class="prop-card-pro__scopes-title">Relevant services</h4>
              <ul class="prop-card-pro__scopes">
                ${t.services.map((s) => `<li class="prop-card-pro__scope-item">${checkIcon}<span>${escapeHtml(s)}</span></li>`).join('')}
              </ul>
              <div class="prop-card-pro__footer">
                <a href="${escapeHtml(t.cta.href)}" class="prop-card-pro__link" aria-label="${escapeHtml(t.cta.label)}: ${escapeHtml(t.title)}">${escapeHtml(t.cta.label)} &rarr;</a>
              </div>
            </div>
          </article>`
          )
          .join('')}
      </div>

      <!-- Property Management Portfolios (separate from the five property types) -->
      <section class="prop-portfolio" aria-labelledby="portfolio-title">
        <div class="prop-portfolio__media">
          ${renderStaticPhoto({ name: 'prop-portfolio', alt: 'Multi-tenant commercial business park in Greater Phoenix', className: 'prop-portfolio__img', width: 600, height: 400, sizes: '(max-width: 899px) 100vw, 40vw' })}
        </div>
        <div class="prop-portfolio__body">
          <span class="eyebrow">Property Management Portfolios · Multi-Site Operations</span>
          <h2 id="portfolio-title" class="prop-portfolio__title">Managing multiple commercial properties across Greater Phoenix?</h2>
          <p class="prop-portfolio__desc">${escapeHtml(portfolio.description)}</p>
          <p class="prop-portfolio__desc">Submit a single inquiry covering multiple addresses, property types, and service needs. We coordinate recurring day porters, repair lists, and tenant turnover projects across your entire portfolio under one accountable relationship.</p>
          <ul class="prop-card-pro__scopes">
            ${portfolio.scopes.map((s) => `<li class="prop-card-pro__scope-item">${checkIcon}<span>${escapeHtml(s)}</span></li>`).join('')}
          </ul>
          <div class="prop-portfolio__actions">
            <a href="/request-proposal/?multiple=true" class="btn btn--primary">Multi-Property Proposal</a>
            <a href="/property-managers/" class="btn btn--secondary">Explore Portfolio Solutions &rarr;</a>
          </div>
        </div>
      </section>

      <!-- Operational Principles for Active Commercial Properties -->
      <section class="prop-ops-section" aria-labelledby="prop-ops-title">
        <div class="prop-ops-header">
          <span class="eyebrow">Execution Standards</span>
          <h2 id="prop-ops-title" style="margin-top:0.35rem;">How We Protect Active Commercial Facilities</h2>
          <p class="muted" style="margin-top:0.5rem;font-size:0.95rem;">Every commercial property has active users, deliveries, and business hours. We structure every scope around site realities rather than standard residential assumptions.</p>
        </div>
        <div class="prop-ops-grid">
          <div class="prop-ops-card">
            <h3>Active-Facility Scheduling</h3>
            <p>Noisy work, heavy corridor staging, and floor work are scheduled around tenant meetings, retail customer peaks, and distribution dock windows.</p>
          </div>
          <div class="prop-ops-card">
            <h3>In-House Team + Specialty Trades</h3>
            <p>Core day porters, commercial maintenance, and TI make-ready are executed by our in-house personnel, with licensed specialty trades coordinated when required.</p>
          </div>
          <div class="prop-ops-card">
            <h3>Documented Digital Proof</h3>
            <p>Before &amp; After photo logs, clear scope approvals, and itemized billing provide transparency for commercial property managers and remote asset owners.</p>
          </div>
        </div>
      </section>

      <!-- Verified Case Studies Proof Strip -->
      <div class="panel panel--light" style="margin-bottom:3.5rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1.25rem;">
        <div>
          <span class="eyebrow" style="margin-bottom:0.25rem;">Verified Work</span>
          <h2 style="margin:0.25rem 0 0.35rem;font-size:1.3rem;">See Completed Projects by Property Type</h2>
          <p class="muted" style="margin:0;font-size:0.92rem;">Filter real case studies with Before &amp; After photo documentation across industrial, retail, and office properties.</p>
        </div>
        <div style="display:flex;gap:0.75rem;flex-wrap:wrap;">
          <a href="/projects/?property=Industrial+%2F+Warehouse" class="btn btn--secondary btn--compact">Industrial Work</a>
          <a href="/projects/?property=Commercial+Office" class="btn btn--secondary btn--compact">Office Work</a>
          <a href="/projects/" class="btn btn--primary btn--compact">Browse All Projects &rarr;</a>
        </div>
      </div>

      <!-- FAQ Section -->
      <div style="margin-bottom:3.5rem;">
        <div class="section-header" style="margin-bottom:1.75rem;">
          <span class="eyebrow">Commercial Property FAQs</span>
          <h2>Frequently asked questions about property service</h2>
        </div>
        ${renderFaqAccordion(propertyFaqs)}
      </div>

      <!-- Final Proposal Banner -->
      <div class="cta-banner" style="margin-top:2rem;">
        <h2>Ready to discuss your commercial property needs?</h2>
        <p>Tell us about your property location, building type, and maintenance priorities. We provide clear, itemized proposals without unverified sales promises.</p>
        <div class="hero__actions" style="justify-content:center;margin-top:1.5rem;">
          <a href="/request-proposal/" class="btn btn--primary">Request a Proposal</a>
          <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary" data-track="phone_click">Call ${escapeHtml(settings.phone_display)}</a>
        </div>
      </div>
    </div>
  </section>`;
}

export function renderPropertyPage({ page, rev }) {
  let scopes = [];
  try { scopes = JSON.parse(rev.scopes_json || '[]'); } catch { scopes = []; }

  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Properties we serve', href: '/properties/' },
        { label: rev.title, href: page.slug },
      ])}
      <span class="eyebrow">Operating Environment</span>
      <h1>${escapeHtml(rev.hero_headline)}</h1>
      <p style="font-size:1.12rem;color:var(--color-muted-stone);">${escapeHtml(rev.hero_summary)}</p>

      <div class="grid-2" style="margin-top:2rem;align-items:start;">
        <div>
          <div class="rich-text">${sanitizeRichHtml(rev.body_html)}</div>
          <div class="hero__actions">
            <a href="${escapeHtml(rev.cta_route)}" class="btn btn--primary">${escapeHtml(rev.cta_label)}</a>
            <a href="/properties/" class="btn btn--secondary">All property types</a>
          </div>
        </div>
        <div class="panel">
          <h2>Key property considerations</h2>
          ${
            scopes.length > 0
              ? `<ul>${scopes.map((s) => `<li style="margin-bottom:0.7rem;"><strong>${escapeHtml(s.name)}:</strong> ${escapeHtml(s.detail)}</li>`).join('')}</ul>`
              : `<ul class="footer-links" style="color:var(--color-carbon);">
                  <li><a href="/properties/industrial-warehouses/">Industrial &amp; warehouse facilities</a></li>
                  <li><a href="/properties/retail-centers/">Retail centers</a></li>
                  <li><a href="/properties/commercial-offices/">Commercial offices &amp; multi-tenant suites</a></li>
                  <li><a href="/property-managers/">Commercial property management portfolios</a></li>
                </ul>`
          }
        </div>
      </div>
    </div>
  </section>`;
}

export function renderProjectsArchivePage({ projects, filterService, filterProperty, availableServices, availableProperties, catalogLaunched = false }) {
  const hasFilters = availableServices.length > 0 || availableProperties.length > 0;
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Completed Projects', href: '/projects/' }])}
      <span class="eyebrow">Completed Work Archive</span>
      <h1>Completed commercial projects</h1>
      <p style="font-size:1.1rem;color:var(--color-muted-stone);">Only verified completed projects with approved naming and media rights are published here.</p>

      ${
        hasFilters && projects.length > 0
          ? `<search style="margin-block:1.5rem;display:block;">
              <form method="GET" action="/projects/" style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:flex-end;">
                <div class="field" style="margin:0;min-width:13rem;">
                  <label for="filter-service">Filter by service</label>
                  <select id="filter-service" name="service">
                    <option value="">All services</option>
                    ${availableServices.map((s) => `<option value="${escapeHtml(s.value)}"${filterService === s.value ? ' selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="field" style="margin:0;min-width:13rem;">
                  <label for="filter-property">Filter by property type</label>
                  <select id="filter-property" name="property">
                    <option value="">All property types</option>
                    ${availableProperties.map((p) => `<option value="${escapeHtml(p)}"${filterProperty === p ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}
                  </select>
                </div>
                <button type="submit" class="btn btn--secondary">Apply filters</button>
                ${filterService || filterProperty ? '<a href="/projects/" class="btn btn--secondary">Clear filters</a>' : ''}
              </form>
            </search>`
          : ''
      }

      ${
        projects.length === 0
          ? `<div class="panel" style="margin-top:2rem;">
              <h2>Approved project case studies are being prepared</h2>
              <p>Service Maintenance publishes completed projects only after work is documented, client naming permissions are recorded, and photography rights are verified. Rather than displaying fabricated examples or placeholder stock images, this archive stays empty until approved work is ready.</p>
              <div class="hero__actions">
                <a href="/services/" class="btn btn--secondary">Explore our services</a>
                <a href="/request-proposal/" class="btn btn--primary">Discuss your property project</a>
              </div>
            </div>`
          : `<div class="grid-3" style="margin-top:1.75rem;">
              ${projects
                .map(
                  (p) => {
                    const services = projectServiceLinks(p, catalogLaunched).map((sv) => sv.label);
                    const baCount = Number(p.ba_pair_count || 0);
                    return `<article class="project-card">
                    <div class="project-card__media">
                      ${renderProjectCoverMedia(p)}
                      ${baCount > 0 ? `<span class="project-card__badge">Before &amp; after photos</span>` : ''}
                    </div>
                    <div class="project-card__body">
                      <p class="project-card__meta">${escapeHtml(p.property_type)} &middot; ${escapeHtml(p.city_region)}</p>
                      <h2 class="project-card__title"><a href="/projects/${escapeHtml(p.slug)}/">${escapeHtml(p.title)}</a></h2>
                      <p class="project-card__scope">${escapeHtml(p.agreed_scope)}</p>
                      ${services.length ? `<ul class="project-card__tags" role="list">${services.slice(0, 3).map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''}
                      <div class="project-card__foot">
                        <span>Completed ${escapeHtml(p.completion_date || 'Documented')}</span>
                        <a href="/projects/${escapeHtml(p.slug)}/" class="service-card__link" aria-label="View project: ${escapeHtml(p.title)}">View project &rarr;</a>
                      </div>
                    </div>
                  </article>`;
                  }
                )
                .join('')}
            </div>`
      }
    </div>
  </section>`;
}

/** Public service links for a project's related services: catalog category names (no numbers)
 * once the catalog is launched, de-duplicated when several legacy ids map to one category. */
function projectServiceLinks(project, catalogLaunched) {
  let ids = [];
  try { ids = JSON.parse(project.related_services_json || '[]'); } catch { ids = []; }
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    const category = catalogLaunched ? getCategoryById(resolveServiceId(id)) : null;
    const href = serviceHref(id, catalogLaunched);
    const label = category ? category.title : publicServiceLabel(id);
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ href, label });
  }
  return out;
}

export function renderProjectDetailPage({ project, pairs, gallery, isPreview = false, catalogLaunched = false, settings = null }) {
  const services = projectServiceLinks(project, catalogLaunched);
  const clientNote =
    project.naming_decision === 'named' && project.client_name_internal
      ? `Client: ${escapeHtml(project.client_name_internal)}`
      : 'Client identity anonymized per project disclosure settings.';
  const story = [
    ['The challenge', project.challenge],
    ['Agreed scope', project.agreed_scope],
    ['Work completed', project.completed_work],
    ['Verified result', project.verified_result],
  ].filter(([, v]) => String(v || '').trim());
  const facts = [
    ['Property type', project.property_type],
    ['Location', project.city_region],
    ['Completed', project.completion_date],
    ['Delivery role', project.delivery_role],
    ['Self-performed', project.self_performed_notes],
    ['Coordinated specialists', project.coordinated_notes],
    ['Operating constraints', project.operating_constraints],
  ].filter(([, v]) => String(v || '').trim());
  const hasCover = project.cover_derivative_key || (isPreview && project.cover_asset_id);

  return `
  <section class="section project-detail" data-project-id="${escapeHtml(project.project_id)}">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Completed Projects', href: '/projects/' },
        { label: project.title, href: `/projects/${project.slug}/` },
      ])}
      <header class="project-detail__header">
        <span class="eyebrow">Completed Project</span>
        <h1>${escapeHtml(project.title)}</h1>
        <ul class="project-detail__meta" role="list">
          ${project.property_type ? `<li>${escapeHtml(project.property_type)}</li>` : ''}
          ${project.city_region ? `<li>${escapeHtml(project.city_region)}</li>` : ''}
          <li>Completed ${escapeHtml(project.completion_date || 'Verified')}</li>
        </ul>
        <p class="project-detail__client">${clientNote}</p>
      </header>

      <div class="project-detail__layout">
        <div class="project-detail__main">
          ${
            hasCover
              ? renderProjectCoverMedia(project, {
                  variant: 'hero',
                  loading: 'eager',
                  previewAssetId: isPreview && project.cover_asset_id ? project.cover_asset_id : null,
                })
              : ''
          }

          ${
            story.length
              ? `<section class="project-story" aria-labelledby="story-heading">
                  <h2 id="story-heading">Project overview</h2>
                  <div class="project-story__grid">
                    ${story
                      .map(
                        ([label, value], i) => `<div class="project-story__item">
                        <span class="project-story__step" aria-hidden="true">${i + 1}</span>
                        <h3>${label}</h3>
                        <p>${escapeHtml(value)}</p>
                      </div>`
                      )
                      .join('')}
                  </div>
                </section>`
              : ''
          }

          ${
            pairs.length > 0
              ? `<section class="project-section" aria-labelledby="ba-heading">
                  <h2 id="ba-heading">Before &amp; After Documentation</h2>
                  <p class="muted">Labeled static comparisons are shown side-by-side on wider screens and stacked Before then After on mobile.</p>
                  ${pairs.map((pair, idx) => renderBeforeAfterPair(pair, idx, isPreview)).join('')}
                </section>`
              : ''
          }

          ${
            gallery.length > 0
              ? `<section class="project-section" aria-labelledby="gallery-heading">
                  <h2 id="gallery-heading">Project Gallery</h2>
                  <div class="project-gallery">
                    ${gallery
                      .map((g) => {
                        const src = isPreview ? `/admin/api/media/preview/${g.asset_id}` : `/media/${g.public_derivative_key}`;
                        return `<figure class="ba-figure">
                          <div class="gallery-media">${renderResponsivePicture({
                            src,
                            variantsJson: isPreview ? null : g.variants_json,
                            alt: g.alt_text || project.title,
                            width: g.width || 800,
                            height: g.height || 600,
                            focalX: g.focal_x ?? 50,
                            focalY: g.focal_y ?? 50,
                          })}${isRepresentativeCredit(g.credit) ? '<span class="project-cover__label">Representative image</span>' : ''}</div>
                          ${g.caption ? `<figcaption>${escapeHtml(g.caption)}</figcaption>` : ''}
                        </figure>`;
                      })
                      .join('')}
                  </div>
                </section>`
              : ''
          }
        </div>

        <aside class="project-facts" aria-labelledby="facts-heading">
          <h2 id="facts-heading">Project facts</h2>
          <dl class="project-facts__list">
            ${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}
          </dl>
          ${
            services.length
              ? `<p class="project-facts__label">Related services</p>
                <ul class="project-facts__services" role="list">${services.map((sv) => `<li><a href="${escapeHtml(sv.href)}">${escapeHtml(sv.label)}</a></li>`).join('')}</ul>`
              : ''
          }
          <div class="project-facts__actions">
            <a href="/request-proposal/" class="btn btn--primary">Discuss a similar scope</a>
            ${settings ? `<a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary" data-track="phone_click">${PHONE_ICON} Call ${escapeHtml(settings.phone_display)}</a>` : ''}
          </div>
        </aside>
      </div>

      <p class="project-detail__back"><a href="/projects/">&larr; All completed projects</a></p>
    </div>
  </section>`;
}

export function renderAboutPage({ settings }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'About', href: '/about/' }])}
      <span class="eyebrow">Company Story &amp; Values</span>
      <h1>Commercial property care across Greater Phoenix since 1992</h1>
      <p style="font-size:1.12rem;color:var(--color-muted-stone);">Service Maintenance is the trading name of <strong>${escapeHtml(settings.legal_entity)}</strong>, delivering recurring property care, commercial repairs, and tenant improvements.</p>

      <h2 style="margin-top:2rem;">Company Milestones</h2>
      <table class="data-table">
        <caption>Historical development of Service Maintenance and Promptitude Inc.</caption>
        <thead>
          <tr><th scope="col">Year</th><th scope="col">Milestone</th></tr>
        </thead>
        <tbody>
          <tr><th scope="row">1992</th><td>The original Service Maintenance Inc. was incorporated.</td></tr>
          <tr><th scope="row">2006</th><td>Greg Vandenberg joined as co-owner and general manager and helped expand commercial tenant improvement work.</td></tr>
          <tr><th scope="row">2020</th><td>Promptitude Inc. acquired the business on June 29 and expanded larger tenant improvement capabilities while maintaining recurring care and repairs.</td></tr>
          <tr><th scope="row">Present</th><td>Serving commercial property owners, managers, and facilities teams across Greater Phoenix through in-house teams and coordinated specialty trades.</td></tr>
        </tbody>
      </table>

      <div class="grid-2" style="margin-top:2rem;">
        <div class="panel">
          <h2>Our Approach &amp; Operating Commitments</h2>
          <p><em><!-- CLIENT APPROVAL REQUIRED: Final mission and vision wording is pending client review. The statements below reflect the operational approach currently in use and should be confirmed before publication. --></em></p>
          <p>Service Maintenance helps commercial owners and property teams maintain well-cared-for properties through dependable service, clear communication, and carefully managed work.</p>
          <p style="margin-bottom:0;">Our team builds lasting relationships across Greater Phoenix as the commercial property partner clients turn to for ongoing care and improvement.</p>
        </div>
        <div class="panel panel--light">
          <h2>Five Core Values in Practice</h2>
          <ul>
            <li><strong>Integrity:</strong> Explain scope, pricing boundaries, and subcontractor roles honestly.</li>
            <li><strong>Accountability:</strong> Own commitments and follow-through from assessment through closeout.</li>
            <li><strong>Customer Commitment:</strong> Understand the property’s operating hours, tenants, and constraints.</li>
            <li><strong>Quality and Safety:</strong> Work carefully with attention to site protection and PPE.</li>
            <li><strong>Teamwork &amp; Continuous Improvement:</strong> Share knowledge and refine how work is coordinated.</li>
          </ul>
        </div>
      </div>
    </div>
  </section>

  ${settings ? renderQuoteCallBand(settings) : ''}`;
}

/** The same categories and wording as section 2 of the Capabilities PDF (src/lib/pdf-generator.js). */
function renderCredentialServiceCategories() {
  return `<div class="cred-services cred-services--catalog">
          ${SERVICE_CATEGORIES.map(
            (c) => `<article class="cred-card">
            <h3><a href="${escapeHtml(c.slug)}">${escapeHtml(c.title)}</a></h3>
            <ul>${c.sections.map((sec) => `<li>${escapeHtml(sec.heading)}</li>`).join('')}</ul>
          </article>`
          ).join('')}
        </div>
        <p class="cred-services__note">Recurring service programs are available with customized schedules based on property needs, client requirements and applicable regulations.</p>`;
}

/** Shown until the Master Service Catalog is launched (the PDF also lists three pillars until then). */
function renderCredentialServicePillars() {
  return `<div class="cred-services">
          <article class="cred-card">
            <h3>Recurring Property Care</h3>
            <ul>
              <li>Day porter</li>
              <li>Pressure washing</li>
              <li>Sweeping</li>
              <li>Roof cleaning and observations</li>
            </ul>
          </article>
          <article class="cred-card">
            <h3>Commercial Maintenance &amp; Repairs</h3>
            <ul>
              <li>Interior finishes</li>
              <li>Doors and hardware</li>
              <li>Electrical and plumbing coordination</li>
              <li>Concrete</li>
              <li>Warehouse scrim and insulation</li>
              <li>Welding</li>
            </ul>
          </article>
          <article class="cred-card">
            <h3>Tenant Improvements &amp; Make-Ready</h3>
            <ul>
              <li>Interior build-outs</li>
              <li>White-shell turnovers</li>
              <li>Final cleaning</li>
            </ul>
          </article>
        </div>`;
}

export function renderCredentialsPage({ settings, catalogLaunched = false }) {
  const rocNumbers = String(settings.roc_numbers || '').split(',').map((n) => n.trim()).filter(Boolean);
  // "Statement (Type A, Type B)" is shown as a sentence plus one tag per type; any other wording is shown as written.
  const insurance = String(settings.insurance_statement || '').match(/^([^()]+)\(([^()]+)\)\.?$/);
  const insuranceHtml = insurance
    ? `${escapeHtml(insurance[1].trim())}
              <ul class="cred-tags" role="list">${insurance[2].split(',').map((t) => `<li>${escapeHtml(t.trim())}</li>`).join('')}</ul>`
    : escapeHtml(settings.insurance_statement);
  return `
  <section class="section">
    <div class="container cred-page">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Credentials', href: '/credentials/' }])}
      <span class="eyebrow">Procurement &amp; Vendor Onboarding</span>
      <h1>Credentials &amp; licensing</h1>
      <p class="section-header__lead">Our license numbers, company details and insurance information in one place, with a Capabilities Statement you can download.</p>

      <section class="cred-licenses" aria-labelledby="cred-license-title">
        <div class="cred-licenses__head">
          <div>
            <h2 id="cred-license-title">Arizona ROC license numbers</h2>
            <p>Issued by the Arizona Registrar of Contractors. Check current status and classifications on the official website.</p>
          </div>
          <a href="https://roc.az.gov/" class="btn btn--secondary" target="_blank" rel="noopener noreferrer">Verify on roc.az.gov<span class="visually-hidden"> (opens in a new tab)</span></a>
        </div>
        <ul class="cred-licenses__list" role="list">
          ${rocNumbers.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
        </ul>
        <p class="cred-licenses__note">License numbers do not imply all trades are self-performed in-house.</p>
      </section>

      <div class="cred-columns">
        <section class="cred-card" aria-labelledby="cred-company-title">
          <h2 id="cred-company-title">Company details</h2>
          <dl class="cred-facts">
            <div><dt>Trading name</dt><dd>${escapeHtml(settings.trading_name)}</dd></div>
            <div><dt>Legal entity</dt><dd>${escapeHtml(settings.legal_entity)}</dd></div>
            <div><dt>Insurance</dt><dd>${insuranceHtml}</dd></div>
            <div><dt>Phone</dt><dd><a href="tel:${escapeHtml(settings.phone_e164)}" data-track="phone_click">${escapeHtml(settings.phone_display)}</a></dd></div>
            <div><dt>Office hours</dt><dd>${escapeHtml(settings.hours_display)}</dd></div>
            <div><dt>Area served</dt><dd>Greater Phoenix, Arizona</dd></div>
          </dl>
        </section>

        <section class="cred-card cred-docs" aria-labelledby="cred-docs-title">
          <h2 id="cred-docs-title">Get our documents</h2>
          <div class="cred-docs__item">
            <h3>Capabilities Statement</h3>
            <p>A short company overview for procurement teams. No form needed.</p>
            <a href="/credentials/capabilities.pdf" class="btn btn--primary" download="Service-Maintenance-Capabilities.pdf" data-track="download_capabilities">Download Capabilities PDF</a>
          </div>
          <div class="cred-docs__item">
            <h3>Insurance &amp; vendor onboarding</h3>
            <p>Ask our team for a Certificate of Insurance (COI) or a vendor onboarding package.</p>
            <a href="/request-proposal/?service=procurement" class="btn btn--secondary">Request Insurance / Onboarding Docs</a>
          </div>
        </section>
      </div>

      <section class="cred-section" aria-labelledby="html-cap-title">
        <h2 id="html-cap-title">What we do</h2>
        ${catalogLaunched ? renderCredentialServiceCategories() : renderCredentialServicePillars()}
        <h3 class="cred-section__sub">Properties we work on</h3>
        <ul class="cred-tags cred-tags--large" role="list">
          <li>Industrial, warehouse and distribution facilities</li>
          <li>Retail centers</li>
          <li>Commercial office and multi-tenant buildings</li>
          <li>Commercial property management portfolios</li>
        </ul>
      </section>

      <section class="cred-section" aria-labelledby="cred-faq-heading">
        <h2 id="cred-faq-heading">Common questions</h2>
        ${renderFaqAccordion([
          {
            q: 'Can we verify Arizona ROC license status independently?',
            a: `Yes. Current active license classifications for ${settings.legal_entity} (${settings.roc_numbers}) can be verified directly through the Arizona Registrar of Contractors at roc.az.gov.`,
          },
          {
            q: 'How do property managers request a Certificate of Insurance (COI) or W-9?',
            a: 'Use the "Request Insurance / Onboarding Docs" button above (which pre-selects Procurement / vendor documentation) or call our office line during business hours.',
          },
          {
            q: 'Does holding a contractor license mean all trades are self-performed?',
            a: 'No. We clearly distinguish in-house recurring care, general repairs, make-ready, and final cleaning from licensed specialty trades coordinated for electrical, plumbing, HVAC, or fire protection scopes.',
          },
        ])}
      </section>
    </div>
  </section>`;
}

export function renderServiceAreaPage({ settings }) {
  let cities = [];
  try { cities = JSON.parse(settings.service_area_cities_json || '[]'); } catch { cities = []; }
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Service Area', href: '/service-area/' }])}
      <span class="eyebrow">Geography</span>
      <h1>Greater Phoenix commercial service area</h1>
      <p style="font-size:1.1rem;color:var(--color-muted-stone);">Dispatch and project coordination across the Greater Phoenix metropolitan corridor. Out-of-state owners and national property managers overseeing Phoenix-area assets are welcome—eligibility is based on where the property is located.</p>

      <div class="panel" style="margin-top:1.75rem;">
        <h2>Markets Reviewed for Dispatch Coverage</h2>
        <p>Candidate Greater Phoenix coverage areas include (subject to specific scope and schedule capacity):</p>
        <ul style="columns:2;max-width:34rem;">
          ${cities.map((c) => `<li>${escapeHtml(c)}, AZ</li>`).join('')}
        </ul>
        <p class="muted" style="font-size:0.9rem;margin-bottom:0;">Service Maintenance operates from our Tempe base (${escapeHtml(formatPublicAddress(settings.address_display))}) and does not operate fake branch offices in surrounding cities.</p>
      </div>
      <div class="hero__actions">
        <a href="/request-proposal/" class="btn btn--primary">Confirm coverage for your property</a>
      </div>
    </div>
  </section>`;
}

export function renderContactPage({ settings }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Contact', href: '/contact/' }])}
      <span class="eyebrow">Monitored Company Contacts</span>
      <h1>Contact Service Maintenance</h1>
      <div class="grid-3" style="margin-top:1.75rem;">
        <article class="panel">
          <h2>New Proposals &amp; Assessments</h2>
          <p>Request a scope review for day porter programs, building repairs, warehouse work, or tenant improvements.</p>
          <a href="/request-proposal/" class="btn btn--primary">Request a Proposal</a>
        </article>
        <article class="panel">
          <h2>Existing Client Service</h2>
          <p>Active clients needing maintenance routing can submit directly to our operations queue.</p>
          <a href="/request-service/" class="btn btn--secondary">Request service</a>
        </article>
        <article class="panel">
          <h2>Careers &amp; Subcontractors</h2>
          <p>Job seekers apply via <a href="/careers/">Current Openings</a>. Specialty subcontractors or vendors may reach our monitored office inbox.</p>
          <a href="mailto:${escapeHtml(settings.monitored_inbox)}" class="btn btn--secondary" data-track="email_click">Email ${escapeHtml(settings.monitored_inbox)}</a>
        </article>
      </div>
      <div class="panel panel--light" style="margin-top:2rem;">
        <h2>Office Details (${escapeHtml(settings.timezone)})</h2>
        <p><strong>Telephone:</strong> <a href="tel:${escapeHtml(settings.phone_e164)}" data-track="phone_click">${escapeHtml(settings.phone_display)}</a><br>
        <strong>Hours:</strong> ${escapeHtml(settings.hours_display)}<br>
        <strong>Address Reference:</strong> ${escapeHtml(formatPublicAddress(settings.address_display))}<br>
        <strong>Legal Entity:</strong> ${escapeHtml(settings.legal_entity)} (${escapeHtml(settings.roc_numbers)})</p>
      </div>
    </div>
  </section>`;
}

export function renderProposalFormPage({ preselectedService = '', settings, csrfToken, catalogLaunched = false }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Request a proposal', href: '/request-proposal/' }])}
      <div class="section-header" style="max-width:52rem;">
        <span class="eyebrow">New Commercial Inquiry</span>
        <h1>Request a proposal or property assessment</h1>
        <p class="section-header__lead">Share your contact details, commercial property location, and project scope in three quick steps. No automated estimate or minimum project size is implied.</p>
      </div>

      <div id="form-error-summary" class="error-summary" hidden tabindex="-1" role="alert">
        <h2>Please review the highlighted fields</h2>
        <ul id="form-error-list"></ul>
      </div>

      <div id="form-server-failure" class="status-banner status-banner--error" hidden role="alert">
        <strong>Submission was not confirmed.</strong> Your entries have been preserved below so you can retry safely or call us directly at
        <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a> (${escapeHtml(settings.hours_display)}).
      </div>

      <div class="inquiry-layout inquiry-layout--proposal">
        <div class="proposal-card">
          <ol class="proposal-stepper" id="proposal-stepper" aria-label="Proposal request steps">
            <li class="proposal-stepper__item" data-step-indicator="1" data-state="active" aria-current="step">
              <span class="proposal-stepper__num">1</span>
              <span class="proposal-stepper__label">
                <strong>Step 1</strong>
                <span>Contact Info</span>
              </span>
            </li>
            <li class="proposal-stepper__item" data-step-indicator="2" data-state="upcoming">
              <span class="proposal-stepper__num">2</span>
              <span class="proposal-stepper__label">
                <strong>Step 2</strong>
                <span>Property &amp; Service</span>
              </span>
            </li>
            <li class="proposal-stepper__item" data-step-indicator="3" data-state="upcoming">
              <span class="proposal-stepper__num">3</span>
              <span class="proposal-stepper__label">
                <strong>Step 3</strong>
                <span>Requirements &amp; Review</span>
              </span>
            </li>
          </ol>

          <form id="proposal-form" class="form-stack form-stack--wide" method="POST" action="/api/inquiries" enctype="multipart/form-data" novalidate data-form-type="proposal">
            <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
            <input type="hidden" name="idempotency_key" id="idempotency_key" value="">
            <input type="hidden" name="privacy_notice_version" value="${escapeHtml(PRIVACY_NOTICE_VERSION)}">
            <!-- Accessible honeypot for abuse control -->
            <div class="visually-hidden" aria-hidden="true">
              <label for="website_url_hp">Leave blank</label>
              <input type="text" id="website_url_hp" name="website_url_hp" tabindex="-1" autocomplete="off">
            </div>

            <!-- STEP 1: Contact Information -->
            <section class="proposal-step" data-step="1" aria-labelledby="step-1-heading">
              <div class="proposal-step__header">
                <h2 id="step-1-heading" tabindex="-1">Step 1: Contact Information</h2>
                <p>Tell us who to follow up with and your preferred way to be reached.</p>
              </div>

              <div class="field-row">
                <div class="field">
                  <label for="name">Your name <span aria-hidden="true">*</span></label>
                  <input type="text" id="name" name="name" required maxlength="100" autocomplete="name" data-error="err-name">
                  <div id="err-name" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your name (up to 100 characters).</div>
                </div>

                <div class="field">
                  <label for="company">Company or organization <span aria-hidden="true">*</span></label>
                  <input type="text" id="company" name="company" required maxlength="150" autocomplete="organization" aria-describedby="hint-company" data-error="err-company">
                  <span id="hint-company" class="hint">Property firm, owner, or tenant business name.</span>
                  <div id="err-company" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your company or organization name.</div>
                </div>
              </div>

              <fieldset class="choice-group">
                <legend>Preferred contact method <span aria-hidden="true">*</span></legend>
                <div class="field-row">
                  <div class="choice-row">
                    <input type="radio" id="pref-email" name="preferred_contact_method" value="email" checked>
                    <label for="pref-email">Email</label>
                  </div>
                  <div class="choice-row">
                    <input type="radio" id="pref-phone" name="preferred_contact_method" value="telephone">
                    <label for="pref-phone">Telephone</label>
                  </div>
                </div>
              </fieldset>

              <div class="field-row">
                <div class="field">
                  <label for="email">Email address <span id="email-req-mark" aria-hidden="true">*</span></label>
                  <input type="email" id="email" name="email" autocomplete="email" inputmode="email" autocorrect="off" autocapitalize="none" spellcheck="false" aria-describedby="hint-email" data-error="err-email" required>
                  <span id="hint-email" class="hint">Personal or business email domains are accepted.</span>
                  <div id="err-email" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid email address (for example, name@company.com).</div>
                </div>

                <div class="field">
                  <label for="telephone">Telephone <span id="phone-req-mark" class="visually-hidden">(optional when email selected)</span></label>
                  <input type="tel" id="telephone" name="telephone" autocomplete="tel" inputmode="tel" aria-describedby="hint-phone" data-error="err-telephone">
                  <span id="hint-phone" class="hint">US or international formats supported for remote owners.</span>
                  <div id="err-telephone" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid telephone number (7 to 15 digits).</div>
                </div>
              </div>

              <div class="proposal-step__actions proposal-step__actions--end">
                <button type="button" class="btn btn--primary btn--lg" data-next-step="2">Continue to Property &amp; Service &rarr;</button>
              </div>
            </section>

            <!-- STEP 2: Property & Service Information -->
            <section class="proposal-step" data-step="2" aria-labelledby="step-2-heading">
              <div class="proposal-step__header">
                <h2 id="step-2-heading" tabindex="-1">Step 2: Property &amp; Service Information</h2>
                <p>Select the commercial service needed and tell us where the property is located.</p>
              </div>

              <div class="field-row">
                <div class="field">
                  <label for="service_needed">Service needed <span aria-hidden="true">*</span></label>
                  <select id="service_needed" name="service_needed" required data-error="err-service">
                    <option value="">Select a service...</option>
                    ${publicServiceOptions(catalogLaunched)
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.id)}"${preselectedService === s.id ? ' selected' : ''}>${escapeHtml(s.label)}</option>`
                      )
                      .join('')}
                  </select>
                  <div id="err-service" class="error-msg"><span role="img" aria-label="Error">!</span> Select the service needed.</div>
                </div>

                <div class="field">
                  <label for="property_city_or_zip">Property city or ZIP <span aria-hidden="true">*</span></label>
                  <input type="text" id="property_city_or_zip" name="property_city_or_zip" required maxlength="120" aria-describedby="hint-prop-loc" data-error="err-prop-loc">
                  <span id="hint-prop-loc" class="hint">Location of the property (even if your office is out of state).</span>
                  <div id="err-prop-loc" class="error-msg"><span role="img" aria-label="Error">!</span> Enter the property city or ZIP.</div>
                </div>
              </div>

              <div class="field-row">
                <div class="field">
                  <label for="property_type">Property type (optional)</label>
                  <select id="property_type" name="property_type">
                    <option value="">Prefer not to specify / Not sure</option>
                    ${PROPERTY_TYPE_OPTIONS.map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join('')}
                  </select>
                </div>

                <div class="field">
                  <label for="desired_timing">Desired timing (optional)</label>
                  <select id="desired_timing" name="desired_timing">
                    <option value="flexible">Flexible / Exploratory</option>
                    <option value="planning">Planning ahead</option>
                    <option value="upcoming">Upcoming work (next 30–60 days)</option>
                    <option value="time-sensitive">Time-sensitive need</option>
                    <option value="date-range">Specific date window</option>
                  </select>
                </div>
              </div>

              <div id="time-sensitive-note" class="status-banner status-banner--warning" hidden>
                <strong>Time-sensitive inquiry note:</strong> Our monitored office line is <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a> (${escapeHtml(settings.hours_display)}). Submitting this form routes your request for operational review; it does not imply immediate dispatch.
              </div>

              <div class="choice-row" style="margin-bottom:1.25rem;">
                <input type="checkbox" id="multiple_properties" name="multiple_properties">
                <label for="multiple_properties">This inquiry covers multiple commercial properties</label>
              </div>

              <div id="multi-prop-fields" class="panel" hidden style="margin-bottom:1.4rem;">
                <div class="field-row">
                  <div class="field" style="margin-bottom:0;">
                    <label for="site_count">Approximate number of sites</label>
                    <input type="text" id="site_count" name="site_count" maxlength="40">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label for="coverage_detail">Cities / portfolio overview</label>
                    <input type="text" id="coverage_detail" name="coverage_detail" maxlength="300">
                  </div>
                </div>
              </div>

              <!-- Conditional TI/RFP Section (shown only for Tenant Improvements / Move-Outs) -->
              <div id="ti-conditional-fields" class="panel" hidden style="margin-bottom:1.4rem;">
                <h3 style="margin-bottom:0.85rem;">Tenant Improvement / RFP Details (Optional)</h3>
                <div class="field-row">
                  <div class="field"><label for="ti_property_address">Property street address</label><input type="text" id="ti_property_address" name="ti_property_address" maxlength="200"></div>
                  <div class="field"><label for="ti_occupancy">Space condition</label>
                    <select id="ti_occupancy" name="ti_occupancy"><option value="">Select...</option><option value="occupied">Occupied</option><option value="vacant">Vacant</option><option value="partial">Partially occupied</option></select>
                  </div>
                </div>
                <div class="field-row">
                  <div class="field"><label for="ti_plans_available">Architectural plans / drawings status</label>
                    <select id="ti_plans_available" name="ti_plans_available">
                      <option value="">Select...</option>
                      <option value="Complete plans available">Complete plans available</option>
                      <option value="Preliminary sketches only">Preliminary sketches only</option>
                      <option value="No plans yet — scope estimate needed">No plans yet — scope estimate needed</option>
                    </select>
                  </div>
                  <div class="field"><label for="ti_bid_due_date">Bid due date (if RFP)</label><input type="date" id="ti_bid_due_date" name="ti_bid_due_date"></div>
                </div>
                <div class="field-row">
                  <div class="field"><label for="ti_completion_window">Target completion window</label><input type="text" id="ti_completion_window" name="ti_completion_window" maxlength="80"></div>
                  <div class="field"><label for="project_budget">Estimated project budget band</label>
                    <select id="project_budget" name="project_budget">
                      <option value="Not established">Not established</option>
                      <option value="Prefer to discuss">Prefer to discuss</option>
                      <option value="Under $25,000">Under $25,000</option>
                      <option value="$25,000 - $100,000">$25,000 - $100,000</option>
                      <option value="Over $100,000">Over $100,000</option>
                    </select>
                  </div>
                </div>
                <div class="field" style="margin-bottom:0;"><label for="ti_landlord_involvement">Owner / landlord approval contact</label><input type="text" id="ti_landlord_involvement" name="ti_landlord_involvement" maxlength="120"></div>
              </div>

              <!-- Conditional Recurring Care Section (shown only for Day Porter / Recurring Property Care) -->
              <div id="recurring-conditional-fields" class="panel" hidden style="margin-bottom:1.4rem;">
                <h3 style="margin-bottom:0.85rem;">Recurring Program Details (Optional)</h3>
                <div class="field-row">
                  <div class="field"><label for="rc_frequency">Desired service frequency</label><input type="text" id="rc_frequency" name="rc_frequency" maxlength="60"></div>
                  <div class="field"><label for="rc_site_size">Approximate site size / building count</label><input type="text" id="rc_site_size" name="rc_site_size" maxlength="80"></div>
                </div>
                <div class="field" style="margin-bottom:0;"><label for="rc_current_arrangement">Current service arrangement &amp; main concerns</label><input type="text" id="rc_current_arrangement" name="rc_current_arrangement" maxlength="200"></div>
              </div>

              <div class="proposal-step__actions">
                <button type="button" class="btn btn--secondary" data-prev-step="1">&larr; Back</button>
                <button type="button" class="btn btn--primary btn--lg" data-next-step="3">Continue to Requirements &amp; Review &rarr;</button>
              </div>
            </section>

            <!-- STEP 3: Project Requirements & Review -->
            <section class="proposal-step" data-step="3" aria-labelledby="step-3-heading">
              <div class="proposal-step__header">
                <h2 id="step-3-heading" tabindex="-1">Step 3: Project Requirements &amp; Review</h2>
                <p>Describe what needs attention, attach optional photos or RFP files, and review your summary.</p>
              </div>

              <div class="field">
                <label for="description">Brief description of what needs attention <span aria-hidden="true">*</span></label>
                <span id="hint-desc" class="hint">Share the work needed, access hours, or questions. Do not include security gate codes or sensitive passwords.</span>
                <textarea id="description" name="description" required maxlength="3000" aria-describedby="hint-desc" data-error="err-desc"></textarea>
                <div id="err-desc" class="error-msg"><span role="img" aria-label="Error">!</span> Describe what needs attention.</div>
              </div>

              <div class="field">
                <label for="attachments">Optional site photos or RFP documents</label>
                <span id="hint-files" class="hint">Allowed: PDF, JPEG, or PNG. Up to 5 files, 10 MB per file, 25 MB total. For HEIC or large drawings, submit without files and our team will send a secure upload link.</span>
                <input type="file" id="attachments" name="attachments" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-describedby="hint-files">
                <div id="upload-status" class="hint" aria-live="polite"></div>
              </div>

              <div class="review-summary" id="proposal-review-summary" aria-label="Review your proposal request">
                <h3 class="review-summary__title">Review Your Information</h3>
                <div class="review-group">
                  <div class="review-group__head">
                    <h4>Contact Information</h4>
                    <button type="button" class="review-edit-btn" data-goto-step="1">Edit</button>
                  </div>
                  <dl class="review-dl" id="review-contact-dl"></dl>
                </div>
                <div class="review-group">
                  <div class="review-group__head">
                    <h4>Property &amp; Service</h4>
                    <button type="button" class="review-edit-btn" data-goto-step="2">Edit</button>
                  </div>
                  <dl class="review-dl" id="review-property-dl"></dl>
                </div>
                <div class="review-group" id="review-conditional-group" hidden>
                  <div class="review-group__head">
                    <h4 id="review-conditional-title">Program Details</h4>
                    <button type="button" class="review-edit-btn" data-goto-step="2">Edit</button>
                  </div>
                  <dl class="review-dl" id="review-conditional-dl"></dl>
                </div>
                <div class="review-group">
                  <div class="review-group__head">
                    <h4>Requirements &amp; Files</h4>
                  </div>
                  <dl class="review-dl" id="review-scope-dl"></dl>
                </div>
              </div>

              <div class="panel panel--light" style="margin-bottom:1.25rem;">
                <p style="font-size:0.9rem;margin-bottom:0.75rem;">
                  <strong>Privacy Notice:</strong> Information submitted here is used to review and respond to your commercial service inquiry (<a href="/privacy/">Privacy Policy</a>).
                </p>
                <div class="choice-row">
                  <input type="checkbox" id="marketing_opt_in" name="marketing_opt_in">
                  <label for="marketing_opt_in">Optional: Send occasional seasonal property care reminders from Service Maintenance (never required to request a proposal).</label>
                </div>
              </div>

              <div class="proposal-step__actions">
                <button type="button" class="btn btn--secondary" data-prev-step="2">&larr; Back</button>
                <button type="submit" class="btn btn--primary btn--lg" id="submit-proposal-btn">Submit Proposal Request &rarr;</button>
              </div>
            </section>
          </form>
        </div>

        <aside class="inquiry-sidebar" aria-label="Proposal expectations and direct contact">
          <div class="next-steps-card">
            <span class="eyebrow">What Happens Next</span>
            <h2 style="font-size:1.35rem;margin-bottom:0.25rem;">Clear review &mdash; no automated quotes</h2>
            <p style="font-size:0.9rem;color:var(--color-muted-stone);margin-bottom:0;">Every commercial inquiry is reviewed directly by our Greater Phoenix operations and estimating team.</p>
            <ol class="next-steps-list">
              <li>
                <span class="next-steps-list__num" aria-hidden="true">1</span>
                <div><strong style="color:var(--color-carbon);display:block;">Recorded receipt</strong>You receive an immediate reference ID upon submission.</div>
              </li>
              <li>
                <span class="next-steps-list__num" aria-hidden="true">2</span>
                <div><strong style="color:var(--color-carbon);display:block;">Operations routing</strong>Your property is routed to the appropriate estimating, TI, or day porter lead.</div>
              </li>
              <li>
                <span class="next-steps-list__num" aria-hidden="true">3</span>
                <div><strong style="color:var(--color-carbon);display:block;">Written scope follow-up</strong>We follow up during ${escapeHtml(settings.hours_display)} to confirm site access, drawings, or walkthrough needs.</div>
              </li>
            </ol>
            <hr style="border:none;border-top:1px solid var(--border-subtle);margin:1.25rem 0;">
            <p style="font-size:0.92rem;margin-bottom:0.5rem;">
              <strong>Direct Office Line:</strong><br>
              <a href="tel:${escapeHtml(settings.phone_e164)}" data-track="phone_click" style="font-weight:600;">${escapeHtml(settings.phone_display)}</a><br>
              <span style="font-size:0.84rem;color:var(--color-muted-stone);">${escapeHtml(settings.hours_display)}</span>
            </p>
            <p style="font-size:0.86rem;color:var(--color-muted-stone);margin-bottom:0;">
              Active client needing routine maintenance? <a href="/request-service/">Use the existing customer request form</a>.
            </p>
          </div>
        </aside>
      </div>

      <section style="margin-top:2.75rem;" aria-labelledby="prop-faq-heading">
        <h2 id="prop-faq-heading">Proposal &amp; scoping FAQ</h2>
        ${renderFaqAccordion([
          {
            q: 'Do I need architectural drawings or site photos before submitting?',
            a: 'No. Photos, RFP PDFs, and drawings are optional. If you have large plans or HEIC files, submit your details without attachments and our team can send a secure upload link.',
          },
          {
            q: 'Can out-of-state property owners or remote asset managers submit a request?',
            a: 'Yes. As long as the commercial property is in Greater Phoenix, both US and international telephone numbers and personal or business emails are accepted.',
          },
          {
            q: 'Does submitting this form commit us to a contract or generate an automated price?',
            a: 'No. Every commercial scope is reviewed in person or by phone/photos with clear written inclusions and exclusions before any work is authorized.',
          },
        ])}
      </section>
    </div>
  </section>`;
}

export function renderServiceRequestFormPage({ settings, csrfToken }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Existing customer service', href: '/request-service/' }])}
      <div class="section-header" style="max-width:52rem;">
        <span class="eyebrow">Operations Routing</span>
        <h1>Existing customer service request</h1>
        <p class="section-header__lead">Submit a maintenance or property care request for an active commercial account. Submitting this form routes your request to operations for review and does not claim an approved work order or guaranteed dispatch time.</p>
      </div>

      <div id="form-error-summary" class="error-summary" hidden tabindex="-1" role="alert">
        <h2>Please review the highlighted fields</h2>
        <ul id="form-error-list"></ul>
      </div>

      <div id="form-server-failure" class="status-banner status-banner--error" hidden role="alert">
        <strong>Request was not confirmed.</strong> Your entries are preserved below. Call our office line at <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a> (${escapeHtml(settings.hours_display)}).
      </div>

      <div class="inquiry-layout inquiry-layout--proposal">
        <div class="proposal-card">
          <form id="service-request-form" class="form-stack form-stack--wide" method="POST" action="/api/service-requests" novalidate data-form-type="service_request">
            <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
            <input type="hidden" name="idempotency_key" id="idempotency_key" value="">

            <div class="field-row">
              <div class="field">
                <label for="sr-name">Your name <span aria-hidden="true">*</span></label>
                <input type="text" id="sr-name" name="name" required maxlength="100" autocomplete="name" data-error="err-sr-name">
                <div id="err-sr-name" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your name.</div>
              </div>

              <div class="field">
                <label for="sr-company">Company / Management Firm <span aria-hidden="true">*</span></label>
                <input type="text" id="sr-company" name="company" required maxlength="150" autocomplete="organization" data-error="err-sr-company">
                <div id="err-sr-company" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your company name.</div>
              </div>
            </div>

            <fieldset class="choice-group">
              <legend>Preferred contact method <span aria-hidden="true">*</span></legend>
              <div class="field-row">
                <div class="choice-row">
                  <input type="radio" id="sr-pref-email" name="preferred_contact_method" value="email" checked>
                  <label for="sr-pref-email">Email</label>
                </div>
                <div class="choice-row">
                  <input type="radio" id="sr-pref-phone" name="preferred_contact_method" value="telephone">
                  <label for="sr-pref-phone">Telephone</label>
                </div>
              </div>
            </fieldset>

            <div class="field-row">
              <div class="field">
                <label for="sr-email">Email address</label>
                <input type="email" id="sr-email" name="email" autocomplete="email" required data-error="err-sr-email">
                <div id="err-sr-email" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid email address.</div>
              </div>

              <div class="field">
                <label for="sr-phone">Telephone</label>
                <input type="tel" id="sr-phone" name="telephone" autocomplete="tel" data-error="err-sr-phone">
                <div id="err-sr-phone" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid telephone number.</div>
              </div>
            </div>

            <div class="field-row">
              <div class="field">
                <label for="sr-property">Property name or address <span aria-hidden="true">*</span></label>
                <input type="text" id="sr-property" name="property" required maxlength="200" data-error="err-sr-property">
                <div id="err-sr-property" class="error-msg"><span role="img" aria-label="Error">!</span> Identify the property.</div>
              </div>

              <div class="field">
                <label for="sr-urgency">Urgency category <span aria-hidden="true">*</span></label>
                <select id="sr-urgency" name="urgency" required>
                  <option value="routine">Routine scheduled attention</option>
                  <option value="priority">Priority business-hours review</option>
                  <option value="time-sensitive">Time-sensitive issue (call ${escapeHtml(settings.phone_display)} during business hours)</option>
                </select>
              </div>
            </div>

            <div class="field">
              <label for="sr-ref">Job / PO / Reference number (optional)</label>
              <input type="text" id="sr-ref" name="reference_number" maxlength="80">
            </div>

            <div class="field">
              <label for="sr-desc">Service request description <span aria-hidden="true">*</span></label>
              <textarea id="sr-desc" name="description" required maxlength="3000" data-error="err-sr-desc"></textarea>
              <div id="err-sr-desc" class="error-msg"><span role="img" aria-label="Error">!</span> Describe the service request.</div>
            </div>

            <div class="proposal-step__actions proposal-step__actions--end">
              <button type="submit" class="btn btn--primary btn--lg" id="submit-sr-btn">Send Service Request &rarr;</button>
            </div>
          </form>
        </div>

        <aside class="inquiry-sidebar" aria-label="Operations routing details">
          <div class="next-steps-card">
            <span class="eyebrow">Operations Routing</span>
            <h2 style="font-size:1.35rem;margin-bottom:0.25rem;">Active account support</h2>
            <ol class="next-steps-list">
              <li><span class="next-steps-list__num" aria-hidden="true">1</span><div><strong style="color:var(--color-carbon);display:block;">Direct operations queue</strong>Routed with your optional PO or job reference number.</div></li>
              <li><span class="next-steps-list__num" aria-hidden="true">2</span><div><strong style="color:var(--color-carbon);display:block;">Clear review</strong>Submitting records your request for review and does not claim an approved work order or guaranteed dispatch time.</div></li>
            </ol>
            <hr style="border:none;border-top:1px solid var(--border-subtle);margin:1.25rem 0;">
            <p style="font-size:0.92rem;margin-bottom:0.5rem;">
              <strong>Direct Office Line:</strong><br>
              <a href="tel:${escapeHtml(settings.phone_e164)}" data-track="phone_click" style="font-weight:600;">${escapeHtml(settings.phone_display)}</a><br>
              <span style="font-size:0.84rem;color:var(--color-muted-stone);">${escapeHtml(settings.hours_display)}</span>
            </p>
            <p style="font-size:0.86rem;color:var(--color-muted-stone);margin-bottom:0;">
              New commercial project or property? <a href="/request-proposal/">Request a proposal instead</a>.
            </p>
          </div>
        </aside>
      </div>
    </div>
  </section>`;
}

export function renderThankYouPage({ receiptId = '', kind = 'new_business', settings }) {
  return `
  <section class="section">
    <div class="container">
      <div class="panel" style="max-width:42rem;">
        <span class="eyebrow">Receipt Confirmed</span>
        <h1>Thank you. We have received your request.</h1>
        <p>Our team will review the details and contact you using your preferred method.</p>
        ${
          receiptId
            ? `<p><strong>Reference ID:</strong> <code>${escapeHtml(receiptId)}</code></p>`
            : '<p class="muted">If you visited this confirmation page directly without submitting a form, no new inquiry was recorded.</p>'
        }
        <p class="muted" style="font-size:0.93rem;">
          ${kind === 'existing_service' ? 'Your request has been routed to operations for review. It is not an automatically scheduled work order.' : 'Next step: An operations or estimating owner reviews your scope and follows up during America/Phoenix business hours.'}
        </p>
        <p>Need to add details by phone? Call <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a>.</p>
        <div class="hero__actions">
          <a href="/" class="btn btn--secondary">Return to Home</a>
          <a href="/services/" class="btn btn--secondary">Explore Services</a>
        </div>
      </div>
    </div>
  </section>`;
}

export function renderCareersOverviewPage({ openJobs, settings }) {
  const careersFaqs = [
    {
      q: 'Where are Service Maintenance jobs located?',
      a: 'All positions operate throughout the Greater Phoenix commercial metropolitan area, including Phoenix, Scottsdale, Tempe, Mesa, Chandler, Gilbert, Glendale, and Peoria. Specific work areas or route clusters are detailed in each opening.',
    },
    {
      q: 'Do you hire independent 1099 contractors or direct W2 employees?',
      a: 'We hire W2 employees for core field roles, including commercial day porters and maintenance technicians. We provide direct compensation, standard payroll withholding, and worker protections.',
    },
    {
      q: 'How long does the hiring and application review take?',
      a: 'Our hiring team reviews applications during standard Arizona business hours (Monday–Friday, 7 AM–5 PM). Qualified candidates typically receive an initial phone review or interview scheduling within 2 to 3 business days.',
    },
    {
      q: 'What if I do not have a digital resume ready?',
      a: 'For field and porter positions where resumes are optional, you can summarize your relevant experience directly in the online application form without attaching a file.',
    },
  ];

  return `
  <section class="section" id="careers-top">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Careers', href: '/careers/' }])}
      
      <!-- Careers Hero Header -->
      <div class="careers-hero-card">
        <div class="careers-hero-card__content">
          <span class="eyebrow">Build Your Career in Commercial Care</span>
          <h1>Commercial property maintenance careers in Greater Phoenix</h1>
          <p class="section-header__lead">
            Join a dependable Arizona commercial services company serving Greater Phoenix since 1992. We maintain long-term commercial office, industrial, and retail accounts with consistent schedules, supportive field supervision, and clear operational standards.
          </p>
          <div class="careers-hero-card__actions">
            <a href="#openings" class="btn btn--primary">View Open Positions (${openJobs.length})</a>
            <a href="#apply" class="btn btn--secondary">Our Hiring Process</a>
          </div>
        </div>
        <div class="careers-hero-card__stats">
          <div class="careers-stat-pill">
            <strong>1992</strong>
            <span>Serving Since</span>
          </div>
          <div class="careers-stat-pill">
            <strong>W2</strong>
            <span>Direct Employment</span>
          </div>
          <div class="careers-stat-pill">
            <strong>Phoenix Metro</strong>
            <span>Local Commercial Routes</span>
          </div>
        </div>
      </div>

      <!-- Why Work at Service Maintenance -->
      <div class="careers-pillars-section" aria-labelledby="careers-why-heading">
        <div class="section-header" style="max-width:54rem;">
          <span class="eyebrow">Workplace Principles</span>
          <h2 id="careers-why-heading">Why commercial technicians &amp; porters choose Service Maintenance</h2>
          <p class="section-header__lead">We believe commercial property service is skilled craft work that deserves dignity, clear expectations, and reliable operational support.</p>
        </div>

        <div class="careers-pillars-grid">
          <div class="careers-pillar-card">
            <div class="careers-pillar-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect>
                <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>
              </svg>
            </div>
            <h3>Stable Commercial Accounts</h3>
            <p>We work exclusively with contracted commercial office parks, industrial complexes, and retail centers. No residential house cleaning or unpredictable gig-economy assignments.</p>
          </div>

          <div class="careers-pillar-card">
            <div class="careers-pillar-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <polyline points="12 6 12 12 16 14"></polyline>
              </svg>
            </div>
            <h3>Consistent Daytime Schedules</h3>
            <p>Our standard property service windows run during business hours (typically Monday–Friday, 7 AM–5 PM). Predictable recurring routes allow you to balance work and personal life.</p>
          </div>

          <div class="careers-pillar-card">
            <div class="careers-pillar-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                <circle cx="9" cy="7" r="4"></circle>
                <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
                <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
              </svg>
            </div>
            <h3>Responsive Field Supervision</h3>
            <p>You have direct communication with operations managers and estimating leads who know the properties. When supplies or client guidance are needed, leadership is a phone call away.</p>
          </div>

          <div class="careers-pillar-card">
            <div class="careers-pillar-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
              </svg>
            </div>
            <h3>Proper Equipment &amp; Safety</h3>
            <p>We supply commercial-grade tools, PPE, standardized uniform shirts, and clear OSHA-compliant job site safety guidelines for every technician and porter.</p>
          </div>
        </div>
      </div>

      <!-- Current Job Openings Anchor Section -->
      <section id="openings" class="careers-openings-section" aria-labelledby="openings-heading">
        <div class="section-header" style="max-width:54rem;">
          <span class="eyebrow">Available Opportunities</span>
          <h2 id="openings-heading">Current commercial job openings</h2>
          <p class="section-header__lead">
            Review live requisitions below. Each posting details the role family, schedule, pay band, and qualifications.
          </p>
        </div>

        ${
          openJobs.length === 0
            ? `<div class="careers-empty-card" role="status">
                <div class="careers-empty-icon" aria-hidden="true">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="8" x2="12" y2="12"></line>
                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                  </svg>
                </div>
                <h3>No current open positions</h3>
                <p>There are no active openings accepting online applications right now. As an ethical Arizona employer, we publish only genuine, funded requisitions and never harvest unsolicited resumes for phantom positions.</p>
                <div class="careers-empty-footer">
                  <p>Interested in future opportunities across Greater Phoenix? Contact our recruiting team directly:</p>
                  <div class="hero__actions" style="justify-content:center;margin-top:0.75rem;">
                    <a href="mailto:${escapeHtml(settings.recruiting_contact)}" class="btn btn--secondary">Email ${escapeHtml(settings.recruiting_contact)}</a>
                    <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary">Call ${escapeHtml(settings.phone_display)}</a>
                  </div>
                </div>
              </div>`
            : `<div class="careers-openings-grid">
                ${openJobs
                  .map(
                    (j) => `<article class="job-card-pro" aria-labelledby="job-${escapeHtml(j.requisition_id)}">
                      <div class="job-card-pro__meta">
                        <span class="badge badge--info">${escapeHtml(j.role_family)}</span>
                        <span class="badge badge--live">${escapeHtml(j.employment_type)}</span>
                        <span class="job-card-pro__req">Req #${escapeHtml(j.requisition_id)}</span>
                      </div>
                      <h3 id="job-${escapeHtml(j.requisition_id)}" class="job-card-pro__title">
                        <a href="/careers/${escapeHtml(j.slug)}/">${escapeHtml(j.title)}</a>
                      </h3>
                      <div class="job-card-pro__details">
                        <div class="job-card-pro__detail-row">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                            <circle cx="12" cy="10" r="3"></circle>
                          </svg>
                          <span><strong>Work Area:</strong> ${escapeHtml(j.work_area)}</span>
                        </div>
                        <div class="job-card-pro__detail-row">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <circle cx="12" cy="12" r="10"></circle>
                            <polyline points="12 6 12 12 16 14"></polyline>
                          </svg>
                          <span><strong>Schedule:</strong> ${escapeHtml(j.schedule_text)}</span>
                        </div>
                        ${j.pay_info ? `<div class="job-card-pro__detail-row">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <line x1="12" y1="1" x2="12" y2="23"></line>
                            <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                          </svg>
                          <span><strong>Pay:</strong> ${escapeHtml(j.pay_info)}</span>
                        </div>` : ''}
                      </div>
                      <div class="job-card-pro__actions">
                        <a href="/careers/${escapeHtml(j.slug)}/" class="btn btn--secondary btn--compact">View Details</a>
                        <a href="/careers/${escapeHtml(j.slug)}/apply/" class="btn btn--primary btn--compact">Apply Now &rarr;</a>
                      </div>
                    </article>`
                  )
                  .join('')}
              </div>`
        }
      </section>

      <!-- How to Apply & Hiring Process Anchor Section -->
      <section id="apply" class="careers-process-section" aria-labelledby="process-heading">
        <div class="section-header" style="max-width:54rem;">
          <span class="eyebrow">Candidate Journey</span>
          <h2 id="process-heading">Our 3-step application and hiring process</h2>
          <p class="section-header__lead">We keep our application direct, straightforward, and respectful of your time. Here is what to expect after applying.</p>
        </div>

        <div class="careers-process-grid">
          <div class="careers-process-step">
            <div class="careers-process-num" aria-hidden="true">1</div>
            <h3>Submit Application Online</h3>
            <p>Complete our mobile-friendly online form in 3–5 minutes. Enter your contact details and summarize prior maintenance, porter, or facility experience. Resumes are optional for porter roles.</p>
          </div>

          <div class="careers-process-step">
            <div class="careers-process-num" aria-hidden="true">2</div>
            <h3>Direct Review &amp; Phone Screen</h3>
            <p>Our hiring manager reviews your application directly (no automated resume AI screeners). If your background matches the route or property requirements, we reach out for a 10-minute phone conversation.</p>
          </div>

          <div class="careers-process-step">
            <div class="careers-process-num" aria-hidden="true">3</div>
            <h3>In-Person Interview &amp; Offer</h3>
            <p>Meet our operations lead at our Tempe base to review routes, duties, equipment, and compensation. Successful candidates receive written W2 offers with defined start dates and site orientations.</p>
          </div>
        </div>

        <div class="careers-assistance-strip">
          <div>
            <strong>Need assistance or have questions before applying?</strong>
            <p>Contact recruiting directly during business hours (Mon–Fri, 7 AM–5 PM) at <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a> or email <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a>.</p>
          </div>
        </div>
      </section>

      <!-- Careers FAQ -->
      <div style="margin-top:3.5rem;margin-bottom:2rem;">
        <div class="section-header" style="margin-bottom:1.5rem;">
          <span class="eyebrow">Common Questions</span>
          <h2>Frequently asked questions about working with us</h2>
        </div>
        ${renderFaqAccordion(careersFaqs)}
      </div>

    </div>
  </section>`;
}

export function renderJobDetailPage({ job, settings }) {
  const isOpen = job.status === 'Open';
  const isPaused = job.status === 'Paused';
  return `
  <section class="section" data-job-id="${escapeHtml(job.requisition_id)}" data-job-status="${escapeHtml(job.status)}">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Careers', href: '/careers/' },
        { label: job.title, href: `/careers/${job.slug}/` },
      ])}
      <span class="eyebrow">${escapeHtml(job.employment_type)} &middot; ${escapeHtml(job.role_family)} &middot; Requisition ${escapeHtml(job.requisition_id)}</span>
      <h1>${escapeHtml(job.title)}</h1>

      ${
        !isOpen
          ? `<div class="status-banner status-banner--warning" role="status">
              <strong>${isPaused ? 'Applications temporarily paused' : 'This position is closed'}.</strong>
              ${isPaused ? 'This opening is temporarily paused and not accepting submissions right now.' : 'Applications are no longer being accepted for this position.'}
              <a href="/careers/">View current openings</a> or contact <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a>.
            </div>`
          : ''
      }

      <div class="grid-2" style="margin-top:1.75rem;align-items:start;">
        <div>
          <h2>Responsibilities</h2>
          ${sanitizeRichHtml(job.responsibilities_html)}
          <h2>Qualifications &amp; Experience</h2>
          ${sanitizeRichHtml(job.qualifications_html)}
        </div>
        <aside class="panel">
          <h2>Role Summary</h2>
          <p><strong>Work Area:</strong> ${escapeHtml(job.work_area)}</p>
          <p><strong>Schedule:</strong> ${escapeHtml(job.schedule_text)}</p>
          ${job.travel_requirements ? `<p><strong>Travel / Site Needs:</strong> ${escapeHtml(job.travel_requirements)}</p>` : ''}
          <p><strong>Compensation:</strong> ${escapeHtml(job.pay_info)}</p>
          <p><strong>Benefits:</strong> ${escapeHtml(job.benefits_info)}</p>
          ${
            isOpen
              ? `<a href="/careers/${escapeHtml(job.slug)}/apply/" class="btn btn--primary" style="width:100%;">Apply for this role</a>`
              : `<a href="/careers/" class="btn btn--secondary" style="width:100%;">Back to Careers</a>`
          }
        </aside>
      </div>
    </div>
  </section>`;
}

export function renderJobApplyPage({ job, settings, csrfToken }) {
  if (job.status !== 'Open') {
    return renderJobDetailPage({ job, settings });
  }
  let questions = [];
  try { questions = JSON.parse(job.questions_json || '[]'); } catch { questions = []; }

  return `
  <section class="section" data-job-id="${escapeHtml(job.requisition_id)}">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Careers', href: '/careers/' },
        { label: job.title, href: `/careers/${job.slug}/` },
        { label: 'Apply', href: `/careers/${job.slug}/apply/` },
      ])}
      <span class="eyebrow">Application &middot; ${escapeHtml(job.requisition_id)}</span>
      <h1>Apply for ${escapeHtml(job.title)}</h1>
      <p class="muted">${escapeHtml(job.work_area)} &middot; ${escapeHtml(job.employment_type)}</p>

      <div id="form-error-summary" class="error-summary" hidden tabindex="-1" role="alert">
        <h2>Please review the highlighted fields</h2>
        <ul id="form-error-list"></ul>
      </div>

      <div id="job-closed-banner" class="status-banner status-banner--warning" hidden role="alert">
        <strong>This position has closed while your form was open.</strong> Your entries have been preserved in this browser session, and this submission was not accepted against another role. <a href="/careers/">View current openings</a> or contact <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a>.
      </div>

      <div id="form-server-failure" class="status-banner status-banner--error" hidden role="alert">
        <strong>Application submission was not confirmed.</strong> Please retry or contact recruiting at <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a> / <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a>.
      </div>

      <form id="job-apply-form" class="form-stack" method="POST" action="/api/jobs/${escapeHtml(job.slug)}/apply" enctype="multipart/form-data" novalidate data-form-type="application">
        <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
        <input type="hidden" name="idempotency_key" id="idempotency_key" value="">
        <input type="hidden" name="requisition_id" value="${escapeHtml(job.requisition_id)}">
        <input type="hidden" name="opening_cycle_id" value="${escapeHtml(job.opening_cycle_id)}">
        <input type="hidden" name="form_revision" value="${escapeHtml(job.form_revision)}">

        <div class="field">
          <label for="app-name">Full name <span aria-hidden="true">*</span></label>
          <input type="text" id="app-name" name="name" required maxlength="100" autocomplete="name" data-error="err-app-name">
          <div id="err-app-name" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your name.</div>
        </div>

        <fieldset class="choice-group">
          <legend>Preferred contact method <span aria-hidden="true">*</span></legend>
          <div class="choice-row">
            <input type="radio" id="app-pref-email" name="preferred_contact_method" value="email" checked>
            <label for="app-pref-email">Email</label>
          </div>
          <div class="choice-row">
            <input type="radio" id="app-pref-phone" name="preferred_contact_method" value="telephone">
            <label for="app-pref-phone">Telephone</label>
          </div>
        </fieldset>

        <div class="field">
          <label for="app-email">Email address</label>
          <input type="email" id="app-email" name="email" autocomplete="email" inputmode="email" required data-error="err-app-email">
          <div id="err-app-email" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid email address.</div>
        </div>

        <div class="field">
          <label for="app-phone">Telephone</label>
          <input type="tel" id="app-phone" name="telephone" autocomplete="tel" inputmode="tel" data-error="err-app-phone">
          <div id="err-app-phone" class="error-msg"><span role="img" aria-label="Error">!</span> Enter a valid telephone number.</div>
        </div>

        <div class="field">
          <label for="app-city">City or ZIP ${job.require_city_zip ? '<span aria-hidden="true">*</span>' : '(optional)'}</label>
          <span id="hint-app-city" class="hint">Used to review work-area fit; full street address is not required.</span>
          <input type="text" id="app-city" name="city_or_zip" maxlength="80" autocomplete="postal-code" aria-describedby="hint-app-city" ${job.require_city_zip ? 'required' : ''} data-error="err-app-city">
          <div id="err-app-city" class="error-msg"><span role="img" aria-label="Error">!</span> Enter your city or ZIP.</div>
        </div>

        <div class="field">
          <label for="app-exp">Relevant experience ${job.resume_policy === 'required' ? '(or attach resume below)' : '<span aria-hidden="true">*</span>'}</label>
          <span id="hint-app-exp" class="hint">Summarize prior maintenance, porter, trade, or customer-site work (or enter "No prior experience").</span>
          <textarea id="app-exp" name="relevant_experience" maxlength="5000" aria-describedby="hint-app-exp" ${job.resume_policy === 'optional' ? 'required' : ''} data-error="err-app-exp"></textarea>
          <div id="err-app-exp" class="error-msg"><span role="img" aria-label="Error">!</span> Share your relevant experience or attach a resume.</div>
        </div>

        <div class="field">
          <label for="app-avail">Availability / start window (optional)</label>
          <input type="text" id="app-avail" name="availability" maxlength="300">
        </div>

        ${questions
          .map(
            (q) => `<div class="field">
              <label for="q_${escapeHtml(q.id)}">${escapeHtml(q.label)} ${q.required ? '<span aria-hidden="true">*</span>' : ''}</label>
              ${
                q.type === 'select' && Array.isArray(q.options)
                  ? `<select id="q_${escapeHtml(q.id)}" name="q_${escapeHtml(q.id)}" ${q.required ? 'required' : ''} data-error="err-q-${escapeHtml(q.id)}">
                      <option value="">Select...</option>
                      ${q.options.map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`).join('')}
                    </select>`
                  : `<input type="text" id="q_${escapeHtml(q.id)}" name="q_${escapeHtml(q.id)}" maxlength="1000" ${q.required ? 'required' : ''} data-error="err-q-${escapeHtml(q.id)}">`
              }
              <div id="err-q-${escapeHtml(q.id)}" class="error-msg"><span role="img" aria-label="Error">!</span> Please answer this job question.</div>
            </div>`
          )
          .join('')}

        <div class="field">
          <label for="resume">Resume (${job.resume_policy === 'required' ? 'Required or use alternative contact' : 'Optional'})</label>
          <span id="hint-resume" class="hint">Accepted: one PDF or DOCX file up to 10 MB. Stored securely outside public media libraries.</span>
          <input type="file" id="resume" name="resume" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" aria-describedby="hint-resume">
          <span class="hint" style="margin-top:0.35rem;">Need help applying or prefer to send your resume another way? Email <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a> or call <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a>.</span>
        </div>

        <div class="panel panel--light" style="margin-bottom:1.4rem;">
          <div class="choice-row">
            <input type="checkbox" id="privacy_ack" name="privacy_ack" required data-error="err-privacy-ack">
            <label for="privacy_ack">I acknowledge that my application information will be stored securely for hiring review by authorized staff (<a href="/privacy/">Privacy Policy</a>). <span aria-hidden="true">*</span></label>
          </div>
          <div id="err-privacy-ack" class="error-msg"><span role="img" aria-label="Error">!</span> Please acknowledge the applicant privacy notice.</div>
        </div>

        <button type="submit" class="btn btn--primary" id="submit-apply-btn">Submit application</button>
      </form>
    </div>
  </section>`;
}

export function renderApplicationReceivedPage({ refId = '', roleTitle = '', attachmentState = '', settings }) {
  return `
  <section class="section">
    <div class="container">
      <div class="panel" style="max-width:42rem;">
        <span class="eyebrow">Application Receipt</span>
        <h1>Application received</h1>
        ${
          refId
            ? `<p>Your application${roleTitle ? ` for <strong>${escapeHtml(roleTitle)}</strong>` : ''} has been recorded in our hiring system.</p>
               <p><strong>Application Reference:</strong> <code>${escapeHtml(refId)}</code></p>`
            : '<p>If you reached this page directly without submitting an application, no new application record was created.</p>'
        }
        ${
          attachmentState === 'quarantined'
            ? '<div class="status-banner status-banner--warning">Note: Your application was saved, but the optional resume attachment could not pass security validation. Hiring reviewers can follow up securely if needed.</div>'
            : ''
        }
        <p class="muted" style="font-size:0.93rem;">Submitting an application confirms receipt only; it does not promise an interview or response deadline. Questions? Contact <a href="mailto:${escapeHtml(settings.recruiting_contact)}">${escapeHtml(settings.recruiting_contact)}</a> or call <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a>.</p>
        <a href="/careers/" class="btn btn--secondary">Back to Careers</a>
      </div>
    </div>
  </section>`;
}

export function renderCampaignLandingPage({ campaign, expired = false }) {
  const hasImg = Boolean(!expired && campaign.asset && campaign.asset.public_derivative_key);
  return `
  <section class="section">
    <div class="container">
      <span class="eyebrow">Seasonal Focus &middot; Greater Phoenix</span>
      ${
        expired
          ? `<div class="status-banner status-banner--warning">
              <strong>This seasonal highlight has ended.</strong> View our active commercial property services below or request a current scope review.
            </div>
            <h1>${escapeHtml(campaign.heading)}</h1>
            <p>This seasonal campaign window has closed. Our core commercial maintenance, day porter, and tenant improvement services remain available year-round.</p>
            <div class="hero__actions">
              <a href="/services/" class="btn btn--primary">Explore our services</a>
              <a href="/request-proposal/" class="btn btn--secondary">Request a Proposal</a>
            </div>`
          : `<div class="${hasImg ? 'hero__grid' : ''}">
              <div>
                <h1>${escapeHtml(campaign.heading)}</h1>
                <p style="font-size:1.15rem;color:var(--color-muted-stone);">${escapeHtml(campaign.summary)}</p>
                <div class="hero__actions">
                  <a href="${escapeHtml(campaign.cta_destination)}" class="btn btn--primary">${escapeHtml(campaign.cta_label)}</a>
                  <a href="/services/" class="btn btn--secondary">View all services</a>
                </div>
              </div>
              ${
                hasImg
                  ? `<div class="hero__media">
                      <img src="/media/${escapeHtml(campaign.asset.public_derivative_key)}"
                           alt="${escapeHtml(campaign.asset.alt_text || campaign.heading)}"
                           width="${escapeHtml(campaign.asset.width || 640)}"
                           height="${escapeHtml(campaign.asset.height || 460)}"
                           style="object-fit:cover;object-position:${escapeHtml(campaign.asset.focal_x ?? 50)}% ${escapeHtml(campaign.asset.focal_y ?? 50)}%;border-radius:2px;">
                    </div>`
                  : ''
              }
            </div>`
      }
    </div>
  </section>`;
}

export function renderInsightsArchivePage({ articles }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([{ label: 'Home', href: '/' }, { label: 'Insights', href: '/insights/' }])}
      <span class="eyebrow">Operational Guides</span>
      <h1>Insights for commercial property teams</h1>
      ${
        articles.length === 0
          ? '<div class="panel"><p>No published articles are currently available. Visit <a href="/services/">Services</a> for full capability details.</p></div>'
          : `<div class="grid-3" style="margin-top:1.75rem;">
              ${articles
                .map(
                  (a) => `<article class="panel">
                    <span class="eyebrow">${escapeHtml(a.buyer_target)}</span>
                    <h2><a href="/insights/${escapeHtml(a.slug)}/">${escapeHtml(a.title)}</a></h2>
                    <p>${escapeHtml(a.summary)}</p>
                  </article>`
                )
                .join('')}
            </div>`
      }
    </div>
  </section>`;
}

export function renderArticleDetailPage({ article }) {
  return `
  <section class="section">
    <div class="container">
      ${renderBreadcrumbs([
        { label: 'Home', href: '/' },
        { label: 'Insights', href: '/insights/' },
        { label: article.title, href: `/insights/${article.slug}/` },
      ])}
      <span class="eyebrow">For ${escapeHtml(article.buyer_target)}</span>
      <h1>${escapeHtml(article.title)}</h1>
      <p class="muted">By ${escapeHtml(article.author_name)}${article.published_at ? ` &middot; Published ${escapeHtml(article.published_at.slice(0, 10))}` : ''}</p>
      <div class="rich-text" style="margin-top:1.5rem;">
        ${sanitizeRichHtml(article.body_html)}
      </div>
      <div class="panel panel--light" style="margin-top:2rem;">
        <a href="/request-proposal/${article.related_service ? `?service=${escapeHtml(article.related_service)}` : ''}" class="btn btn--primary">Request a Proposal</a>
      </div>
    </div>
  </section>`;
}

export function renderNotFoundPage({ settings }) {
  return `
  <section class="section">
    <div class="container">
      <span class="eyebrow">404 — Page Not Found</span>
      <h1>We couldn’t find that page</h1>
      <p>The page may have moved or is not currently published. Use the links below or call <a href="tel:${escapeHtml(settings.phone_e164)}">${escapeHtml(settings.phone_display)}</a>.</p>
      <div class="hero__actions">
        <a href="/" class="btn btn--primary">Go to Home</a>
        <a href="/services/" class="btn btn--secondary">Explore Services</a>
        <a href="/request-proposal/" class="btn btn--secondary">Request a Proposal</a>
      </div>
    </div>
  </section>`;
}
