// Smart Search (PRD v1.0 §4.2): context-aware service search restricted to the company's own
// Master Service Catalog. Runs entirely on the server: no external AI service, no web results,
// no job postings, no paid API.
//
// How it works:
//   1. The query is normalised (case, punctuation, contractions, simple plurals/verb endings).
//   2. Everyday phrases are mapped to catalog concepts ("AC isn't working" -> HVAC repair,
//      "carport" -> exterior structures, "clogged toilet" -> plumbing).
//   3. Generic intent words ("repair", "service", "fix", "not working") never decide the match on
//      their own; the specific words do. Broad queries ("cleaning") return every category that
//      offers that kind of work; specific queries ("roof cleaning", "carport") return only the
//      categories whose catalog items contain all of the specific terms.
//   4. Urgent wording is detected so the page can tell the visitor to call instead of filling
//      in a form (PRD §3 emergency persona). No response-time promises are made.

import { SERVICE_CATEGORIES } from '../content/service-catalog.js';

export const MAX_QUERY_LENGTH = 120;

const STOPWORDS = new Set(
  'a an and are as at be but by can could do does for from get got have has help how i i\'m im in into is it its me my need needs of on or our please some that the their them there this to us we what when where which who will with you your yours any anyone looking want wants would like provide offer offers do you'.split(' ')
);

// Words that describe the kind of help wanted, not the thing. They rank results but never select them.
const INTENT_WORDS = new Set([
  'repair', 'repairs', 'fix', 'fixing', 'fixed', 'service', 'services', 'servicing', 'maintenance', 'maintain', 'install', 'installation',
  'replace', 'replacement', 'company', 'contractor', 'commercial', 'property', 'building', 'work', 'job', 'new', 'quote', 'estimate',
  'broken', 'broke', 'working', 'work', 'issue', 'issues', 'problem', 'problems', 'help', 'need', 'not', 'isnt', 'doesnt', 'wont', 'cant',
  'stopped', 'stop', 'down', 'out', 'bad', 'damaged', 'damage', 'urgent', 'emergency', 'emergencies', 'asap', 'today', 'now', 'right', 'away',
  'near', 'me', 'phoenix', 'tempe', 'mesa', 'arizona', 'az', 'local', 'best', 'cheap', 'affordable',
]);

// Everyday wording -> catalog vocabulary. `cats` pins the concept to categories; `terms` are the
// catalog words used to find (and show) the matching services inside those categories.
const CONCEPTS = [
  { label: 'HVAC and air conditioning service', cats: ['hvac-mechanical'], terms: ['hvac', 'cooling', 'heating'], triggers: ['ac', 'a c', 'a/c', 'air conditioning', 'air conditioner', 'aircon', 'air con', 'cooling', 'cooler', 'hvac', 'heating', 'heater', 'heat pump', 'furnace', 'thermostat', 'rooftop unit', 'rtu', 'duct', 'ducts', 'ductwork', 'swamp cooler', 'evaporative', 'refrigerant', 'freon', 'ventilation', 'no air', 'no cold air', 'blowing warm', 'blowing hot', 'too hot', 'not cooling', 'exhaust fan'] },
  { label: 'plumbing service', cats: ['plumbing-sewer-drainage'], terms: ['plumbing', 'drain', 'leak'], triggers: ['plumbing', 'plumber', 'toilet', 'toilets', 'urinal', 'sink', 'faucet', 'pipe', 'pipes', 'water heater', 'clog', 'clogged', 'backed up', 'backup', 'sewer', 'drain', 'drains', 'drainage', 'drywell', 'backflow', 'water leak', 'leaking water', 'restroom plumbing', 'storm drain'] },
  { label: 'electrical and lighting service', cats: ['electrical-lighting'], terms: ['electrical', 'lighting', 'light'], triggers: ['electrical', 'electrician', 'electric', 'power', 'no power', 'outlet', 'outlets', 'breaker', 'wiring', 'lights', 'lighting', 'light', 'bulb', 'bulbs', 'fixture', 'ev charger', 'ev charging', 'charging station', 'parking lot lights', 'pole light', 'sparking'] },
  { label: 'roofing service', cats: ['roofing-waterproofing'], terms: ['roof'], triggers: ['roof', 'roofs', 'roofing', 'roofer', 'scupper', 'scuppers', 'gutter', 'gutters', 'downspout', 'flashing', 'membrane', 'roof leak'] },
  { label: 'carports and shade structures', cats: ['welding-fencing-structures'], terms: ['carport', 'shade'], triggers: ['carport', 'carports', 'car port', 'covered parking', 'parking canopy', 'parking cover', 'shade structure', 'shade structures', 'shade cover', 'canopy', 'canopies', 'awning', 'awnings'] },
  { label: 'welding, fencing and gates', cats: ['welding-fencing-structures'], terms: ['weld', 'fenc', 'gate'], triggers: ['weld', 'welding', 'welder', 'fabrication', 'fence', 'fences', 'fencing', 'gate', 'gates', 'automatic gate', 'gate opener', 'railing', 'railings', 'bollard cage'] },
  { label: 'day porter and janitorial cleaning', cats: ['cleaning-day-porter'], terms: ['clean', 'porter', 'janitorial'], triggers: ['janitor', 'janitorial', 'custodial', 'custodian', 'day porter', 'porter', 'office cleaning', 'restroom cleaning', 'litter', 'trash pickup', 'window cleaning', 'windows cleaned'] },
  { label: 'pressure washing', cats: ['pressure-washing'], terms: ['pressure', 'wash'], triggers: ['pressure wash', 'pressure washing', 'power wash', 'power washing', 'soft wash', 'graffiti', 'gum removal', 'oil stain', 'solar panel cleaning'] },
  { label: 'parking lot and garage service', cats: ['parking-lot-garage'], terms: ['parking', 'garage', 'sweep'], triggers: ['parking lot', 'parking garage', 'sweeping', 'sweeper', 'striping', 're striping', 'line painting', 'speed bump', 'wheel stop', 'parking block'] },
  { label: 'asphalt, concrete and masonry', cats: ['asphalt-concrete-masonry'], terms: ['asphalt', 'concrete', 'masonry'], triggers: ['asphalt', 'pothole', 'potholes', 'sealcoat', 'sealcoating', 'paving', 'concrete', 'sidewalk', 'curb', 'curbs', 'slab', 'masonry', 'block wall', 'brick', 'trip hazard'] },
  { label: 'painting, drywall and flooring', cats: ['painting-drywall-flooring'], terms: ['paint', 'drywall', 'floor'], triggers: ['paint', 'painting', 'painter', 'drywall', 'stucco', 'ceiling tile', 'ceiling tiles', 'flooring', 'floor', 'carpet', 'tile', 'epoxy', 'floor care', 'stripping', 'waxing'] },
  { label: 'doors, glass, locks and security', cats: ['doors-windows-security-it'], terms: ['door', 'glass', 'lock', 'security'], triggers: ['door', 'doors', 'roll up door', 'overhead door', 'garage door', 'storefront', 'glass', 'broken glass', 'window repair', 'locksmith', 'lock', 'locks', 'rekey', 'access control', 'keycard', 'camera', 'cameras', 'security camera', 'board up', 'network', 'networking', 'wifi', 'cabling', 'starlink'] },
  { label: 'general property maintenance and handyman work', cats: ['property-maintenance-engineering'], terms: ['handyman', 'maintenance', 'engineer'], triggers: ['handyman', 'building engineer', 'property maintenance', 'work order', 'work orders', 'punch list', 'furniture assembly', 'mailbox', 'carpentry'] },
  { label: 'tenant improvements and construction', cats: ['construction-tenant-improvements'], terms: ['tenant', 'construction', 'improvement'], triggers: ['tenant improvement', 'tenant improvements', 'ti', 'build out', 'buildout', 'remodel', 'renovation', 'construction', 'demolition', 'demo', 'make ready', 'suite turnover', 'white shell'] },
  { label: 'fire, life safety and pest control', cats: ['fire-safety-pest-specialty'], terms: ['fire', 'pest', 'safety'], triggers: ['fire extinguisher', 'fire alarm', 'fire sprinkler', 'fire safety', 'life safety', 'pest', 'pests', 'pest control', 'exterminator', 'bugs', 'rodent', 'rodents', 'termite', 'termites', 'bird control', 'pigeons', 'bees'] },
  { label: 'bulk trash, restoration and monsoon response', cats: ['bulk-trash-restoration-emergency'], terms: ['trash', 'restoration', 'monsoon', 'flood'], triggers: ['bulk trash', 'junk removal', 'debris removal', 'restoration', 'water damage', 'flood', 'flooding', 'monsoon', 'storm damage', 'storm cleanup', 'mold'] },
];

// Services management has said are NOT offered (catalog rule). Answer honestly instead of matching.
const NOT_OFFERED = [
  {
    triggers: ['landscaping', 'landscaper', 'landscape maintenance', 'lawn', 'lawn care', 'mowing', 'gardening', 'gardener', 'tree trimming', 'irrigation', 'sprinkler system', 'sprinklers'],
    message: 'Landscaping and irrigation are not services we offer.',
    note: 'Litter pickup in landscaped areas is included in our day porter service.',
    related: 'cleaning-day-porter',
  },
];

// Catalog category returned first for a plain "emergency" search.
const EMERGENCY_CATEGORY_ID = 'bulk-trash-restoration-emergency';

// Wording that suggests an urgent problem: the visitor is told to call rather than fill in a form.
const URGENT_PATTERNS = [
  /\bemergenc/, /\burgent/, /\basap\b/, /\bright (now|away)\b/, /\bimmediately\b/,
  /\b(not|isnt|doesnt|wont|cant|stopped) (work|cool|heat|turn|run|start|open|close|lock|drain|flush)/,
  /\bno (power|ac|air|cold air|heat|water|electricity|lights)\b/, /\bout of (power|order)\b/,
  /\bleak(ing|s)?\b/, /\bflood(ed|ing)?\b/, /\bburst\b/, /\boverflow/, /\bbacked up\b/,
  /\bsparking\b/, /\bsmoke\b/, /\bgas smell\b/, /\bsmell(s)? gas\b/, /\bbroken (glass|window|door|storefront)\b/,
  /\bstuck (open|closed)\b/, /\bboard ?up\b/, /\bstorm damage\b/, /\bwater damage\b/,
];

const CONTRACTIONS = [
  [/\bisn'?t\b/g, 'isnt'], [/\bdoesn'?t\b/g, 'doesnt'], [/\bwon'?t\b/g, 'wont'], [/\bcan'?t\b/g, 'cant'], [/\bain'?t\b/g, 'isnt'],
  [/\bdon'?t\b/g, 'dont'], [/\bdidn'?t\b/g, 'didnt'], [/\baren'?t\b/g, 'arent'], [/\bwasn'?t\b/g, 'wasnt'], [/\bi'?m\b/g, 'im'],
];

export function normalizeQuery(raw) {
  let q = String(raw || '').slice(0, MAX_QUERY_LENGTH).toLowerCase();
  q = q.replace(/[\u2018\u2019]/g, "'");
  for (const [re, to] of CONTRACTIONS) q = q.replace(re, to);
  q = q.replace(/\ba\/c\b/g, 'ac').replace(/&/g, ' and ').replace(/[^a-z0-9\s-]/g, ' ').replace(/-/g, ' ');
  return q.replace(/\s+/g, ' ').trim();
}

/** Very small stemmer: enough to match "cleaning"/"clean", "repairs"/"repair", "fences"/"fence". */
export function stem(word) {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('es') && /(ch|sh|x|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && /([^aeiouls])\1$/.test(w)) w = w.slice(0, -1); // "plann" -> "plan", "scrubb" -> "scrub"
  return w;
}

const tokenize = (text) => normalizeQuery(text).split(' ').filter(Boolean);
const stems = (text) => tokenize(text).map(stem);
const containsPhrase = (normText, phrase) => ` ${normText} `.includes(` ${phrase} `);

/** Word stems to highlight in results: the specific words the visitor typed plus the catalog terms of
 * any everyday-wording concept they used ("AC" -> hvac, cooling, heating). Display only. */
export function highlightStems(rawQuery) {
  const norm = normalizeQuery(rawQuery);
  const out = new Set(tokenize(norm).filter((w) => !STOPWORDS.has(w) && !INTENT_WORDS.has(w)).map(stem).filter((w) => w.length >= 2));
  for (const c of CONCEPTS) if (c.triggers.some((t) => containsPhrase(norm, normalizeQuery(t)))) for (const t of c.terms) out.add(stem(t));
  return [...out];
}

// ---------------------------------------------------------------- index (built once)
const INDEX = SERVICE_CATEGORIES.map((c) => {
  const items = [];
  for (const s of c.sections || []) for (const it of s.items || []) items.push({ text: it, heading: s.heading, order: items.length, norm: normalizeQuery(it), stems: new Set(stems(it)) });
  const headText = `${c.title} ${c.shortTitle} ${(c.sections || []).map((s) => s.heading).join(' ')}`;
  return {
    category: c,
    items,
    headNorm: normalizeQuery(headText),
    headStems: new Set(stems(headText)),
    summaryStems: new Set(stems(c.summary || '')),
    allStems: new Set([...stems(headText), ...stems(c.summary || ''), ...items.flatMap((i) => [...i.stems])]),
  };
});

// How many categories mention each stem: rare words (e.g. "carport") are strong signals.
const DOC_FREQ = new Map();
for (const doc of INDEX) for (const s of doc.allStems) DOC_FREQ.set(s, (DOC_FREQ.get(s) || 0) + 1);

function findConcepts(norm) {
  const found = [];
  for (const concept of CONCEPTS) {
    const hit = concept.triggers
      .map((t) => normalizeQuery(t))
      .filter((t) => containsPhrase(norm, t))
      .sort((a, b) => b.length - a.length)[0];
    if (hit) found.push({ concept, phrase: hit });
  }
  return found;
}

/**
 * Catalog items of one category that contain every required stem, ranked by weighted extra stems
 * (the visitor's own words weigh more than concept vocabulary) and then by catalog order.
 * @param {Map<string, number>} weights stem -> weight
 */
function itemMatches(doc, requiredStems, weights = new Map()) {
  return doc.items
    .map((it) => {
      const required = requiredStems.every((s) => it.stems.has(s));
      let extra = 0;
      for (const [s, w] of weights) if (it.stems.has(s)) extra += w;
      return { it, required, extra };
    })
    .filter((m) => m.required && (requiredStems.length > 0 || m.extra > 0))
    .sort((a, b) => b.extra - a.extra || a.it.order - b.it.order);
}

function weightMap(...groups) {
  const m = new Map();
  for (const [list, w] of groups) for (const s of list) m.set(s, Math.max(m.get(s) || 0, w));
  return m;
}

/**
 * Search the service catalog.
 * @returns {{ query, normalized, urgent, kind: 'match'|'not_offered'|'none'|'empty', notOffered, results: Array }}
 */
export function searchServices(rawQuery, { limit = 8 } = {}) {
  const query = String(rawQuery || '').slice(0, MAX_QUERY_LENGTH).trim();
  const norm = normalizeQuery(query);
  const base = { query, normalized: norm, urgent: false, kind: 'empty', notOffered: null, results: [] };
  if (!norm) return base;
  base.urgent = URGENT_PATTERNS.some((re) => re.test(norm));

  // 1. Services we do not offer.
  for (const n of NOT_OFFERED) {
    if (n.triggers.some((t) => containsPhrase(norm, normalizeQuery(t)))) {
      const related = SERVICE_CATEGORIES.find((c) => c.id === n.related);
      return { ...base, kind: 'not_offered', notOffered: { message: n.message, note: n.note, related: related ? toResult(related, [], 0, null) : null } };
    }
  }

  // 2. Concepts from everyday wording, plus the remaining specific words.
  const concepts = findConcepts(norm);
  let rest = norm;
  for (const { phrase } of concepts) rest = ` ${rest} `.replace(` ${phrase} `, ' ').trim();
  const words = rest.split(' ').filter((w) => w && !STOPWORDS.has(w));
  const specificWords = words.filter((w) => !INTENT_WORDS.has(w) && w.length > 1);
  const specificStems = [...new Set(specificWords.map(stem))].filter((s) => DOC_FREQ.has(s));
  const unknownWords = specificWords.filter((w) => !DOC_FREQ.has(stem(w)));
  const intentStems = words.filter((w) => INTENT_WORDS.has(w)).map(stem);

  const scored = [];
  if (concepts.length) {
    // Concept-led search: only the categories the concepts point to. Specific leftover words refine
    // the matching items (e.g. "roof" + "cleaning" -> the roof cleaning item), never widen the set.
    const catIds = new Set(concepts.flatMap((c) => c.concept.cats));
    const conceptStems = [...new Set(concepts.flatMap((c) => c.concept.terms.map(stem)))];
    const phraseStems = [...new Set(concepts.flatMap((c) => c.phrase.split(' ').map(stem)))];
    const urgentStems = base.urgent ? ['emergency', 'repair', 'troubleshoot', 'leak'].map(stem) : [];
    for (const doc of INDEX.filter((d) => catIds.has(d.category.id))) {
      const refine = specificStems.filter((s) => doc.allStems.has(s));
      const w = weightMap([conceptStems, 1], [intentStems, 1], [urgentStems, 2], [phraseStems, 3], [specificStems, 3]);
      let matches = refine.length ? itemMatches(doc, refine, w) : [];
      if (!matches.length) matches = itemMatches(doc, [], w);
      const score = 100 + refine.length * 10 + Math.min(matches.length, 5);
      const label = concepts.find((c) => c.concept.cats.includes(doc.category.id))?.concept.label || null;
      scored.push({ doc, matches, score, label });
    }
    // If a concept plus a specific word appears verbatim elsewhere ("roof cleaning" also inside a
    // pressure-washing item), the concept's own category still wins and stands alone.
  } else if (specificStems.length) {
    // Word-led search. All specific words must appear together in one catalog item ("roof
    // cleaning"); failing that, together in one category; failing that, the rarest word decides.
    const broad = specificStems.length === 1;
    const w = weightMap([intentStems, 1]);
    for (const doc of INDEX) {
      const together = itemMatches(doc, specificStems, w);
      if (together.length) scored.push({ doc, matches: together, score: 50 + together.length * 2 + (specificStems.every((s) => doc.headStems.has(s)) ? 30 : 0), label: null });
    }
    if (!scored.length && !broad) {
      for (const doc of INDEX) {
        if (specificStems.every((s) => doc.allStems.has(s))) {
          scored.push({ doc, matches: itemMatches(doc, [], weightMap([specificStems, 2], [intentStems, 1])), score: 40, label: null });
        }
      }
    }
    if (!scored.length && !broad) {
      const rarest = [...specificStems].sort((a, b) => DOC_FREQ.get(a) - DOC_FREQ.get(b))[0];
      for (const doc of INDEX) {
        if (doc.allStems.has(rarest)) scored.push({ doc, matches: itemMatches(doc, [rarest], w), score: 20, label: null });
      }
    }
  } else if (!unknownWords.length && /\bemergenc/.test(norm)) {
    // "emergency" on its own or with general words ("emergency repair", "emergency services"):
    // the Emergency Services category first, then every category whose catalog lines include
    // emergency work (emergency HVAC, plumbing, electrical, roofing, board-up...). Catalog only.
    const emergencyStem = stem('emergency');
    for (const doc of INDEX) {
      const isEmergencyCategory = doc.category.id === EMERGENCY_CATEGORY_ID;
      const matches = itemMatches(doc, [emergencyStem]);
      if (isEmergencyCategory || matches.length) {
        scored.push({ doc, matches, score: isEmergencyCategory ? 60 : 30, label: isEmergencyCategory ? 'emergency property repairs and response' : null });
      }
    }
  } else if (intentStems.length && !unknownWords.length && /\b(maintenance|repair|repairs|service|services|handyman)\b/.test(norm)) {
    // Only generic words ("repairs", "maintenance"): general property maintenance is the right door.
    const doc = INDEX.find((d) => d.category.id === 'property-maintenance-engineering');
    if (doc) scored.push({ doc, matches: itemMatches(doc, [], weightMap([intentStems, 1])), score: 10, label: 'general property maintenance and repairs' });
  }

  if (!scored.length) return { ...base, kind: 'none' };
  scored.sort((a, b) => b.score - a.score || a.doc.category.num.localeCompare(b.doc.category.num));
  return {
    ...base,
    kind: 'match',
    broad: !concepts.length && specificStems.length === 1 && scored.length > 1,
    results: scored.slice(0, limit).map((s) => toResult(s.doc.category, s.matches.slice(0, 4).map((m) => m.it.text), s.score, s.label)),
  };
}

function toResult(category, matchedItems, score, label) {
  return {
    id: category.id,
    title: category.title,
    shortTitle: category.shortTitle,
    slug: category.slug,
    summary: category.summary,
    matchedItems,
    label,
    score,
    quoteUrl: `/request-proposal/?service=${encodeURIComponent(category.id)}`,
  };
}

/** Example searches shown under the box. Each one is covered by the catalog. */
export const SEARCH_SUGGESTIONS = ['AC not working', 'Roof cleaning', 'Carport repair', 'Cleaning services', 'Parking lot sweeping', 'Plumbing leak'];
