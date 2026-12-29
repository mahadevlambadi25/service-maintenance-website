// Smart Search markup (PRD v1.0 §4.2). The same results HTML is used by the /search/ page (works
// without JavaScript) and by /api/search, which the home page search box calls for instant results.
import { escapeHtml } from '../lib/sanitize.js';
import { MAX_QUERY_LENGTH, SEARCH_SUGGESTIONS, highlightStems } from '../services/smart-search.js';
import { serviceIcon } from './components.js';

const PHONE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>';
const SEARCH_ICON = '<svg class="smart-search__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';

/** Wraps the searched words in <mark> inside already-escaped text (never inside entities). */
function highlight(text, stems) {
  const safe = escapeHtml(text);
  if (!stems || !stems.length) return safe;
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = [...stems].sort((x, y) => y.length - x.length).map((w) => (w.length <= 2 ? `${esc(w)}(?![a-z])` : `${esc(w)}[a-z]*`));
  const re = new RegExp(`(?<![a-z0-9&#])(${parts.join('|')})`, 'gi');
  return safe.replace(re, '<mark>$1</mark>');
}

export function renderSmartSearchBox({ id = 'smart-search', query = '', autofocus = false } = {}) {
  const sid = escapeHtml(id);
  return `<div class="smart-search" data-smart-search>
    <form class="smart-search__form" role="search" action="/search/" method="GET" aria-label="Search our services">
      <label for="${sid}-input" class="visually-hidden">Search our services</label>
      <div class="smart-search__row">
        ${SEARCH_ICON}
        <input type="search" id="${sid}-input" name="q" value="${escapeHtml(query)}" maxlength="${MAX_QUERY_LENGTH}"
          placeholder="e.g. AC not working, roof cleaning, carport repair" autocomplete="off" spellcheck="false"
          aria-describedby="${sid}-hint" aria-controls="${sid}-results"${autofocus ? ' autofocus' : ''}>
        <button type="submit" class="btn btn--primary smart-search__submit">Search</button>
      </div>
      <p class="smart-search__hint" id="${sid}-hint">
        <span>Popular searches:</span>
        ${SEARCH_SUGGESTIONS.map((s) => `<a href="/search/?q=${encodeURIComponent(s)}" class="smart-search__chip" data-search-suggestion="${escapeHtml(s)}">${escapeHtml(s)}</a>`).join('')}
      </p>
    </form>
    <div class="smart-search__results" id="${sid}-results" aria-live="polite" data-search-results></div>
  </div>`;
}

function callButton(settings, cls = 'btn btn--secondary btn--compact') {
  return `<a href="tel:${escapeHtml(settings.phone_e164)}" class="${cls}" data-track="phone_click">${PHONE_ICON} Call ${escapeHtml(settings.phone_display)}</a>`;
}

/**
 * Results for one search. `hrefFor(serviceId, slug)` returns the public link for a service (the
 * catalog page once the catalog is launched).
 */
export function renderSearchResults(result, { settings, hrefFor = (_id, slug) => slug } = {}) {
  if (!result || result.kind === 'empty') return '';
  const q = escapeHtml(result.query);
  const urgent = result.urgent
    ? `<div class="search-urgent" role="note">
        <span class="search-urgent__icon" aria-hidden="true"></span>
        <div>
          <strong>This sounds urgent.</strong>
          <span>Please call our team now rather than filling in a form.</span>
        </div>
        ${callButton(settings, 'btn btn--primary')}
      </div>`
    : '';

  if (result.kind === 'not_offered') {
    const n = result.notOffered;
    return `<div class="search-results" data-search-kind="not_offered">
      ${urgent}
      <p class="search-results__answer"><strong>${escapeHtml(n.message)}</strong> ${escapeHtml(n.note || '')}</p>
      <div class="search-results__actions">
        ${n.related ? `<a href="${escapeHtml(hrefFor(n.related.id, n.related.slug))}" class="btn btn--secondary btn--compact">${escapeHtml(n.related.title)}</a>` : ''}
        <a href="/services/" class="btn btn--secondary btn--compact">View All Services</a>
        ${callButton(settings)}
      </div>
    </div>`;
  }

  if (result.kind === 'none') {
    return `<div class="search-results" data-search-kind="none">
      ${urgent}
      <p class="search-results__answer"><strong>We could not find &ldquo;${q}&rdquo; in our services.</strong>
        Try a shorter or more general word, browse all services, or contact our team to discuss your property&rsquo;s requirements.</p>
      <p class="search-results__try"><span>Popular searches:</span> ${SEARCH_SUGGESTIONS.map((s) => `<a href="/search/?q=${encodeURIComponent(s)}" class="smart-search__chip" data-search-suggestion="${escapeHtml(s)}">${escapeHtml(s)}</a>`).join('')}</p>
      <div class="search-results__actions">
        <a href="/request-proposal/" class="btn btn--primary btn--compact">Request a Quote</a>
        ${callButton(settings)}
        <a href="/services/" class="btn btn--secondary btn--compact">View All Services</a>
      </div>
    </div>`;
  }

  const first = result.results[0];
  const answer = first.label
    ? `Yes, we offer ${escapeHtml(first.label)}.`
    : result.broad
      ? `Yes. These services include &ldquo;${q}&rdquo;.`
      : `Yes, we offer &ldquo;${q}&rdquo;.`;
  const marks = highlightStems(result.query);
  return `<div class="search-results" data-search-kind="match">
    <div class="search-results__intro">
      ${urgent}
      <p class="search-results__answer search-results__answer--yes"><strong>${answer}</strong>
        ${result.results.length > 1 ? `${result.results.length} matching services.` : 'Here is the matching service.'}</p>
    </div>
    <ul class="search-results__list" role="list">
      ${result.results
        .map((r) => {
          const href = escapeHtml(hrefFor(r.id, r.slug));
          return `<li class="search-result" data-service-id="${escapeHtml(r.id)}">
          <div class="search-result__head">
            ${serviceIcon(r.id, 20)}
            <h3 class="search-result__title"><a href="${href}">${escapeHtml(r.title)}</a></h3>
          </div>
          ${
            r.matchedItems.length
              ? `<p class="search-result__label">Matching services</p><ul class="search-result__items">${r.matchedItems.slice(0, 3).map((i) => `<li>${highlight(i, marks)}</li>`).join('')}</ul>`
              : `<p class="search-result__summary">${highlight(r.summary, marks)}</p>`
          }
          <div class="search-result__actions">
            <a href="${escapeHtml(r.quoteUrl)}" class="btn btn--primary btn--compact">Request a Quote</a>
            <a href="tel:${escapeHtml(settings.phone_e164)}" class="btn btn--secondary btn--compact" data-track="phone_click" aria-label="Call Now: ${escapeHtml(settings.phone_display)}">${PHONE_ICON} Call Now</a>
            <a href="${href}" class="service-card__link">View Details &rarr;</a>
          </div>
        </li>`;
        })
        .join('')}
    </ul>
  </div>`;
}

export function renderSearchPage({ result, settings, hrefFor }) {
  return `<section class="section">
    <div class="container search-page">
      <span class="eyebrow">Search</span>
      <h1>What can we help you with?</h1>
      <p class="section-header__lead">Search our commercial property services. Results come only from the services we offer.</p>
      ${renderSmartSearchBox({ id: 'page-search', query: result?.query || '', autofocus: !result?.query })
        .replace('<div class="smart-search__results" id="page-search-results" aria-live="polite" data-search-results></div>',
          `<div class="smart-search__results" id="page-search-results" aria-live="polite" data-search-results>${renderSearchResults(result, { settings, hrefFor })}</div>`)}
    </div>
  </section>`;
}
