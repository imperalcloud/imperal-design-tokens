#!/usr/bin/env node
/**
 * Generate the role colours of @imperal/design-tokens from numbers.
 *
 *   node scripts/generate-tokens.mjs           write the @generated regions
 *   node scripts/generate-tokens.mjs --check   exit 1 when a region is stale (CI)
 *
 * Inputs: inputs/<name>.json, numbers only (OKLCH seeds, a primitive's name, or
 * "@role" to start from a solved role). Each seed keeps its hue; the solver moves
 * its lightness only as far as the WCAG contract needs (scripts/lib/roles.mjs),
 * lowers chroma only when sRGB cannot hold it, and judges the colour as it is
 * written into CSS. Unmoved seeds that name a primitive stay var(--imp-...).
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rgb8ToHex } from './lib/color.mjs';
import { generateAll } from './lib/generate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const results = generateAll(root);
let bad = 0;

for (const r of results) {
  for (const f of r.failures) {
    console.error(`  FAIL ${f}`);
    bad++;
  }
  for (const [theme, rows] of Object.entries(r.report)) {
    const moved = rows.filter((x) => x.moved);
    console.log(`${r.rel} <- ${r.input} [${theme}]: ${rows.length} roles, ${moved.length} moved by the solver`);
    for (const m of moved) console.log(`    ${m.token}: ${rgb8ToHex(m.seed)} -> ${rgb8ToHex(m.rgb)}`);
  }
}

if (check) {
  const stale = results.filter((r) => r.before !== r.after);
  for (const s of stale) console.error(`  STALE ${s.rel}: run \`npm run generate\` and commit the result`);
  process.exit(bad || stale.length ? 1 : 0);
}
if (bad) process.exit(1);
for (const r of results) {
  if (r.before !== r.after) {
    writeFileSync(resolve(root, r.rel), r.after);
    console.log(`wrote ${r.rel}`);
  }
}
