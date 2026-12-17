// Generate responsive, compressed derivatives of the static marketing photos in public/assets.
// Originals are kept untouched. Re-run after replacing an original: `node scripts/optimize-images.mjs`
// (optionally pass names to regenerate only those, e.g. `node scripts/optimize-images.mjs prop-hoa-common-area`).
// Licensed stock sources and credits: docs/IMAGE_CREDITS.md.
// Uses sharp (already a project dependency). Output is committed so builds stay dependency-free.
import path from 'node:path';
import sharp from 'sharp';
import { ROOT_DIR } from '../src/config.js';

const ASSETS = path.join(ROOT_DIR, 'public', 'assets');

// name -> widths. Card photos display at <= ~600px CSS width; the hero is a full-bleed background.
const JOBS = {
  'prop-industrial': [480, 960],
  'prop-retail': [480, 960],
  'prop-office': [480, 960],
  'prop-portfolio': [480, 960],
  'prop-industrial-manufacturing': [480, 960],
  'prop-hoa-common-area': [480, 960],
  'hero-building': [960, 1600],
};

const only = process.argv.slice(2);
for (const [name, widths] of Object.entries(JOBS)) {
  if (only.length && !only.includes(name)) continue;
  const src = path.join(ASSETS, `${name}.jpg`);
  for (const w of widths) {
    const base = sharp(src).rotate().resize({ width: w, withoutEnlargement: true });
    const webp = await base.clone().webp({ quality: 74, effort: 5 }).toFile(path.join(ASSETS, `${name}-${w}.webp`));
    const jpg = await base.clone().jpeg({ quality: 76, mozjpeg: true, progressive: true }).toFile(path.join(ASSETS, `${name}-${w}.jpg`));
    console.log(`${name}-${w}: webp ${(webp.size / 1024).toFixed(0)} KB, jpg ${(jpg.size / 1024).toFixed(0)} KB`);
  }
}
