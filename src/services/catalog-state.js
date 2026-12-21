import { CATALOG_PAGE_IDS } from '../content/service-catalog.js';

/**
 * Master Service Catalog launch state, derived from the CMS (no separate flag to drift):
 * the catalog is "launched" only when EVERY catalog category page is Approved + Live.
 *
 * Before launch the public site keeps the pre-catalog service structure (navigation, home,
 * services overview, quote-form options, Capabilities PDF, legacy URLs). Individually published
 * catalog pages are reachable by URL but not linked. Unpublishing any catalog page reverts the
 * public site to the pre-catalog structure; no data is rewritten in either direction.
 */
export async function getCatalogState(db) {
  const placeholders = CATALOG_PAGE_IDS.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT page_id, slug, editorial_state, activation_state, published_revision FROM pages WHERE page_id IN (${placeholders})`
    )
    .all(...CATALOG_PAGE_IDS);
  const liveRows = rows.filter((r) => r.activation_state === 'Live' && (r.editorial_state === 'Approved' || r.published_revision != null));
  return {
    launched: CATALOG_PAGE_IDS.length > 0 && liveRows.length === CATALOG_PAGE_IDS.length,
    liveCount: liveRows.length,
    totalCount: CATALOG_PAGE_IDS.length,
    draftCount: rows.length - liveRows.length,
    missingCount: CATALOG_PAGE_IDS.length - rows.length,
  };
}
