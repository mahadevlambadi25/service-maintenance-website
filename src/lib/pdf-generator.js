import { ENV } from '../config.js';
import { PROPERTIES_SERVED, SERVICE_CATEGORIES } from '../content/service-catalog.js';

/**
 * Pure Node.js PDF 1.4 Generator for Service Maintenance's ungated Capabilities Statement (/credentials/capabilities.pdf).
 * Dynamically pulls verified data from canonical business_settings so it always stays in sync.
 */

function sanitizePublicAddressForPdf(raw) {
  return String(raw || '')
    .replace(/\s*\(Confirm full ZIP[^)]*\)/gi, '')
    .trim();
}

function escapePdfText(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text, maxChars = 84) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars) {
      if (line) lines.push(line);
      line = w;
    } else {
      line = (line + ' ' + w).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function generateCapabilitiesPdf(settings, { catalogLaunched = false } = {}) {
  const lines = [];
  const addHeading = (txt) => {
    lines.push({ text: txt, font: 'F2', size: 13, gapBefore: 10, gapAfter: 4 });
  };
  const addBody = (txt) => {
    for (const l of wrapText(txt, 86)) {
      lines.push({ text: l, font: 'F1', size: 10, gapBefore: 0, gapAfter: 2 });
    }
  };

  lines.push({ text: 'SERVICE MAINTENANCE — CAPABILITIES STATEMENT', font: 'F2', size: 16, gapBefore: 0, gapAfter: 4 });
  lines.push({
    text: `${settings.trading_name} (a trading name of ${settings.legal_entity}) | Greater Phoenix, Arizona`,
    font: 'F1',
    size: 10,
    gapBefore: 0,
    gapAfter: 10,
  });

  const historyText =
    'Our roots date to 1989 when Patrick Voita founded Service Maintenance providing day porter services. Original incorporation occurred in 1992, tenant improvement capabilities expanded under co-owner and general manager Greg Vandenberg starting in 2006, and Promptitude Inc. acquired the business on June 29, 2020.';

  addHeading('1. Company Overview & Continuity');
  if (catalogLaunched) {
    addBody(
      `${historyText} As a licensed general contractor, Service Maintenance offers recurring maintenance, one-time repairs, preventative maintenance and commercial improvement projects through our in-house team and network of qualified, insured subcontractors. Specialized work is performed by appropriately licensed or certified providers where required.`
    );

    addHeading('2. Service Categories');
    for (const c of SERVICE_CATEGORIES) {
      addBody(`${c.num}  ${c.title}: ${c.sections.map((sec) => sec.heading).join('; ')}.`);
    }
    addBody('Recurring service programs are available with customized schedules based on property needs, client requirements and applicable regulations.');

    addHeading('3. Properties We Serve');
    addBody(`${PROPERTIES_SERVED.join('; ')}.`);
  } else {
    // Pre-catalog wording (unchanged until the Master Service Catalog is launched), plus HOAs.
    addBody(
      `${historyText} Today Service Maintenance delivers recurring property care, commercial repairs, and tenant improvements through in-house technicians and coordinated specialty subcontractors.`
    );

    addHeading('2. Three Core Service Pillars');
    addBody('• Recurring Property Care: Day porter services, building operations support, pressure washing, parking lot sweeping, roof cleaning/visual observations, and coordinated exterior recurring maintenance.');
    addBody('• Commercial Maintenance & Repairs: Interior repairs (drywall, paint, ceilings, doors/hardware), lighting/electrical troubleshooting, plumbing repairs, flooring/finishes, concrete/masonry, warehouse scrim & insulation, welding/fabrication, and final/suite cleaning.');
    addBody('• Tenant Improvements & Make-Ready: Commercial interior alterations, tenant move-outs, white-shell/put-back scopes, trade sequencing, permit/design coordination where required, and documented closeout.');

    addHeading('3. Primary Property Types & Service Area');
    addBody('Primary properties served: Industrial, warehouse, and distribution facilities; retail centers; office and multi-tenant commercial buildings; homeowners associations (HOAs) and housing community common areas; and multi-site commercial portfolios across Greater Phoenix.');
  }

  addHeading('4. Verified Licensing, Insurance & Procurement');
  addBody(`Legal Entity: ${settings.legal_entity} (dba ${settings.trading_name})`);
  addBody(`Arizona ROC Numbers: ${settings.roc_numbers} (Verify active status & classifications via AZ Registrar of Contractors). License badges do not imply every trade is self-performed.`);
  addBody(`Insurance: ${settings.insurance_statement}. Coverage includes general liability, umbrella, commercial auto, and workers compensation; certificates furnished upon request.`);

  addHeading('5. Monitored Company Contact');
  const publicAddr = sanitizePublicAddressForPdf(settings.address_display);
  const baseUrl = String(settings.website_url || ENV.BASE_URL || '').replace(/\/+$/, '');
  addBody(`Telephone: ${settings.phone_display} | Office Hours (${settings.timezone}): ${settings.hours_display}`);
  addBody(`Office Reference: ${publicAddr} (Greater Phoenix, AZ dispatch coverage)`);
  addBody(`Inquiries & Documentation Requests: ${baseUrl}/credentials/ | ${baseUrl}/request-proposal/`);

  // Build PDF content streams, flowing onto additional pages instead of truncating
  const streams = [];
  let stream = 'BT\n';
  let y = 745;
  for (const item of lines) {
    y -= item.gapBefore;
    if (y < 52) {
      streams.push(stream + 'ET\n');
      stream = 'BT\n';
      y = 745;
    }
    stream += `/${item.font} ${item.size} Tf\n1 0 0 1 54 ${y} Tm\n(${escapePdfText(item.text)}) Tj\n`;
    y -= item.size + item.gapAfter;
  }
  streams.push(stream + 'ET\n');

  // Object layout: 1 catalog, 2 page tree, 3/4 fonts, then a (page, content) pair per page
  const pageObjNums = streams.map((_, i) => 5 + i * 2);
  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${streams.length} >>\nendobj\n`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  streams.forEach((content, i) => {
    const pageNum = pageObjNums[i];
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageNum + 1} 0 R >>\nendobj\n`
    );
    objects.push(`${pageNum + 1} 0 obj\n<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}endstream\nendobj\n`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'ascii');
}
