#!/usr/bin/env node
/**
 * WCAG gate for @imperal/design-tokens (v0.5.0+). Exit 1 on any violation.
 *
 * Parses tokens.css + every presets/*.css, evaluates var(), clamp(), calc(),
 * oklch(), hsl() and color-mix(in srgb, ...), and verifies:
 *   1. Base WCAG AA matrix (light, dark, osDark).
 *   2. Exactness at tint=0: the neutral surfaces and decorative hairlines resolve
 *      bit-for-bit to the v0.3.0 literals (0/255 delta).
 *   3. dark == prefers-color-scheme:dark parity.
 *   4. 360° hue sweep at tint 1 for the surface/ink pairs.
 *   5. Presets: allowlist, lever bounds, parity, full matrix at their tint and tint 1.
 *   6. The @generated regions are what inputs/*.json produce (not stale, not hand-edited).
 *   7. The role contract (scripts/lib/roles.mjs) on the CSS as written, for every
 *      target x light/dark/osDark x hue 0..355 (5°) x surface-tint 0..1 (0.01):
 *      text 4.5, fills/ring/input borders/charts 3, boards 4.5 + 3, text on fills 4.5.
 *   8. Categorical colours: 6 board inks and chart series 1..6 pairwise ΔE_OK >= 0.08.
 *   9. Focus geometry: the ring sits >= 1px off the control (the gap is the surface).
 *  10. Formula stress: 500 seeded random accents + yellow, lime, cyan, near-white and
 *      near-black, through the generator, re-read from the emitted CSS text, on
 *      every preset x light/dark: 0 violations.
 *  11. Names: every name declared by v0.4.2 tokens.css still exists, and every
 *      var(--imp-*) without a fallback points at a declared name.
 *  12. Zero raw hex literals across all published CSS files (tokens.css,
 *      semantic-utilities.css, theme-bridge.css, index.css, presets/*.css).
 *  13. v0.4.2 baseline parity: every primitive scale token and presets/site.css
 *      shell/brand colour stays within ΔE_OK <= 0.02 of v0.4.2 (scripts/v042-baseline.json).
 *  14. Site preset shell contrast across light, dark, osDark and [data-surface="dark"].
 * Prints the weakest pair of every preset x theme.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, deltaEOK, ratioOfLums, rgb8ToHex } from './lib/color.mjs';
import {
  extractVars, fileBlocks, findBlock, MARKERS, parseColorToRgb, resolveToken, stripComments, surfaceDarkMap, themeMaps, tokenRgb,
} from './lib/css.mjs';
import { generateAll } from './lib/generate.mjs';
import {
  ACCENT_KEYS, accentSeeds, bgLabel, bgSweep, DISTINCT_MIN, GENERATED_TOKENS, lumMargin, lumOf, ROLES, solveTheme, sweepCache, TEXT,
} from './lib/roles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(resolve(root, 'tokens.css'), 'utf8');
const baseBlocks = fileBlocks(css);
const baseThemes = themeMaps(css);

const failures = [];
const fail = (msg) => failures.push(msg);
let checked = 0;

/* weakest pair per target x theme, as ratio / required */
const weakest = new Map();
function noteWeak(target, theme, ratio, min, text) {
  const k = `${target} ${theme}`;
  const margin = ratio / min;
  const cur = weakest.get(k);
  if (!cur || margin < cur.margin) weakest.set(k, { margin, text: `${text} = ${ratio.toFixed(2)}:1 (min ${min})` });
}

// Required ink/background pairs checked in EVERY theme
const PAIRS = [
  ['--imp-color-text', '--imp-color-surface-0', 4.5],
  ['--imp-color-text', '--imp-color-surface-card', 4.5],
  ['--imp-color-text', '--imp-color-surface-2', 4.5],
  ['--imp-color-text', '--imp-color-surface-input', 4.5],
  ['--imp-shell-text', '--imp-shell-header-bg', 4.5],
  ['--imp-shell-text', '--imp-shell-rail-bg', 4.5],
  ['--imp-color-text', '--imp-shell-dock-bg', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-0', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-card', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-2', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-0', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-card', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-2', 4.5],
  ['--imp-color-text-placeholder', '--imp-color-surface-input', 4.5],
  ['--imp-color-text-on-primary', '--imp-color-primary', 4.5],
  ['--imp-color-text-on-primary-hover', '--imp-color-primary-hover', 4.5],
  ['--imp-color-accent', '--imp-color-surface-card', 4.5],
  ['--imp-color-success', '--imp-color-surface-card', 4.5],
  ['--imp-color-warning', '--imp-color-surface-card', 4.5],
  ['--imp-color-danger', '--imp-color-surface-card', 4.5],
  ['--imp-status-work-ink', '--imp-status-work-bg', 4.5],
  ['--imp-status-wait-ink', '--imp-status-wait-bg', 4.5],
  ['--imp-status-fail-ink', '--imp-status-fail-bg', 4.5],
  ['--imp-status-idle-ink', '--imp-status-idle-bg', 4.5],
  ['--imp-color-text', '--imp-gate-bg', 4.5],
  ['--imp-gate-accent', '--imp-gate-bg', 4.5],
  ['--imp-gate-money-ink', '--imp-gate-money-bg', 4.5],
  ['--imp-canvas-link-label-ink', '--imp-canvas-link-label-bg', 4.5],
  ['--imp-board-blue-ink', '--imp-board-blue-bg', 4.5],
  ['--imp-board-violet-ink', '--imp-board-violet-bg', 4.5],
  ['--imp-board-green-ink', '--imp-board-green-bg', 4.5],
  ['--imp-board-amber-ink', '--imp-board-amber-bg', 4.5],
  ['--imp-board-red-ink', '--imp-board-red-bg', 4.5],
  ['--imp-board-gray-ink', '--imp-board-gray-bg', 4.5],
  ['--imp-diff-add-ink', '--imp-diff-add-bg', 4.5],
  ['--imp-diff-del-ink', '--imp-diff-del-bg', 4.5],
  ['--imp-diff-hunk-ink', '--imp-diff-hunk-bg', 4.5],
  ['--imp-color-text', '--imp-msg-user-bg', 4.5],
  ['--imp-color-text', '--imp-msg-agent-bg', 4.5],
  ['--imp-color-text', '--imp-msg-tool-bg', 4.5],
  ['--imp-color-text-muted', '--imp-msg-tool-bg', 4.5],
  ['--imp-term-fg', '--imp-term-bg', 4.5],
  ['--imp-term-cursor', '--imp-term-bg', 3.0],
  // Webbee 4-zone Workspace (--imp-ws-*)
  ['--imp-ws-text-primary', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-surface', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-input', 4.5],
  ['--imp-ws-text-primary', '--imp-ws-bg-hover', 4.5],
  ['--imp-ws-text-secondary', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-text-secondary', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-text-secondary', '--imp-ws-bg-surface', 4.5],
  ['--imp-ws-text-secondary', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-text-secondary', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-rail', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-surface', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-hover', 4.5],
  ['--imp-ws-text-item', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-surface', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-text-muted', '--imp-ws-bg-input', 4.5],
  ['--imp-ws-text-caption', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-text-caption', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-text-control', '--imp-ws-bg-control', 4.5],
  ['--imp-ws-text-control', '--imp-ws-bg-control-hover', 4.5],
  ['--imp-ws-text-control', '--imp-ws-bg-button', 4.5],
  ['--imp-ws-text-control', '--imp-ws-bg-button-hover', 4.5],
  ['--imp-ws-text-active', '--imp-ws-bg-selected', 4.5],
  ['--imp-ws-text-tooltip', '--imp-ws-bg-tooltip', 4.5],
  ['--imp-ws-text-on-accent', '--imp-ws-accent', 4.5],
  ['--imp-ws-text-on-accent', '--imp-ws-accent-hover', 4.5],
  ['--imp-ws-msg-user-ink', '--imp-ws-msg-user-bg', 4.5],
  ['--imp-ws-status-ok', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-status-ok', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-status-ok', '--imp-ws-bg-hover', 4.5],
  ['--imp-ws-status-ok', '--imp-ws-bg-selected', 4.5],
  ['--imp-ws-status-ok', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-status-err', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-status-err', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-status-err', '--imp-ws-bg-hover', 4.5],
  ['--imp-ws-status-err', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-danger-mode', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-danger-mode', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-danger-mode-hover', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-danger-mode-desc', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-tandem-accent', '--imp-ws-bg-elevated', 4.5],
  ['--imp-ws-tandem-accent', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-tandem-ink', '--imp-ws-bg-composer', 4.5],
  ['--imp-ws-gold', '--imp-ws-bg-rail', 4.5],
  ['--imp-ws-gold', '--imp-ws-bg-sidebar', 4.5],
  ['--imp-ws-gold', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-link', '--imp-ws-bg-canvas', 4.5],
  ['--imp-ws-link', '--imp-ws-bg-surface', 4.5],
  ['--imp-ws-badge-activity-ink', '--imp-ws-badge-activity-bg', 4.5],
  ['--imp-ws-badge-notif-ink', '--imp-ws-badge-notif-bg', 4.5],
  ['--imp-ws-badge-security-ink', '--imp-ws-badge-security-bg', 4.5],
  ['--imp-ws-accent-focus', '--imp-ws-bg-canvas', 3.0],
  ['--imp-ws-accent-focus', '--imp-ws-bg-sidebar', 3.0],
  ['--imp-ws-accent-focus', '--imp-ws-bg-elevated', 3.0],
  ['--imp-ws-accent-ring', '--imp-ws-bg-canvas', 3.0],
  ['--imp-ws-accent-ring', '--imp-ws-bg-sidebar', 3.0],
  ['--imp-ws-accent-line', '--imp-ws-bg-sidebar', 3.0],
  // Model tiers — Smart / SuperSmart / UltraSmart (--imp-tier-*)
  ['--imp-tier-smart', '--imp-color-surface-0', 4.5],
  ['--imp-tier-smart', '--imp-color-surface-card', 4.5],
  ['--imp-tier-smart', '--imp-ws-bg-canvas', 4.5],
  ['--imp-tier-smart', '--imp-ws-bg-composer', 3.0],
  ['--imp-tier-supersmart', '--imp-color-surface-0', 4.5],
  ['--imp-tier-supersmart', '--imp-color-surface-card', 4.5],
  ['--imp-tier-supersmart', '--imp-ws-bg-canvas', 4.5],
  ['--imp-tier-supersmart', '--imp-ws-bg-composer', 3.0],
  ['--imp-tier-ultrasmart', '--imp-color-surface-0', 4.5],
  ['--imp-tier-ultrasmart', '--imp-color-surface-card', 4.5],
  ['--imp-tier-ultrasmart', '--imp-ws-bg-canvas', 4.5],
  ['--imp-tier-ultrasmart', '--imp-ws-bg-composer', 3.0],
];

// v0.3.0 literals that MUST match bit-for-bit at tint=0. border-input and
// border-input-hover left this list in v0.5.0: the solver owns them (WCAG 1.4.11).
const EXACT_TINT0_LITERALS = {
  light: {
    '--imp-color-surface-0': '#f6f7f9',
    '--imp-color-surface-1': '#ffffff',
    '--imp-color-surface-2': '#eceef2',
    '--imp-color-surface-3': '#dfe1e7',
    '--imp-color-surface-card': '#ffffff',
    '--imp-color-surface-input': '#fbfbfc',
    '--imp-shell-header-bg': '#ffffff',
    '--imp-shell-rail-bg': '#f2f3f6',
    '--imp-shell-dock-bg': '#ffffff',
    '--imp-color-border-subtle': '#e6e7ea',
    '--imp-color-border-card': '#e2e3e8',
    '--imp-color-border-card-hover': '#c9cad2',
    '--imp-color-border': '#d7d8de',
    '--imp-color-border-strong': '#b6b7c0',
  },
  dark: {
    '--imp-color-surface-0': '#09090b',
    '--imp-color-surface-1': '#18181b',
    '--imp-color-surface-2': '#27272a',
    '--imp-color-surface-3': '#3f3f46',
    '--imp-color-surface-card': '#141415',
    '--imp-color-surface-input': '#0c0c0e',
    '--imp-shell-header-bg': '#111113',
    '--imp-shell-rail-bg': '#0d0d10',
    '--imp-shell-dock-bg': '#111113',
    '--imp-color-border-subtle': '#32323a',
    '--imp-color-border-card': '#1c1c21',
    '--imp-color-border-card-hover': '#2a2a32',
    '--imp-color-border': '#3f3f46',
    '--imp-color-border-strong': '#56565f',
  },
};

const PRESET_ALLOWED_TOKENS = new Set([
  ...GENERATED_TOKENS,
  '--imp-density-factor',
  '--imp-radius-scale',
  '--imp-font-heading',
  '--imp-surface-hue',
  '--imp-surface-tint',
  '--imp-shell-header-bg',
  '--imp-shell-rail-bg',
  '--imp-shell-dock-bg',
  '--imp-shell-border',
  '--imp-shell-text',
  '--imp-shell-surface-0',
  '--imp-shell-surface-1',
  '--imp-shell-surface-2',
  '--imp-shell-surface-3',
  '--imp-shell-scrim',
  '--imp-shell-nav-bg',
  '--imp-shell-pill-bg',
  '--imp-shell-portal-mid',
  '--imp-shell-ink-white',
  '--imp-shell-ink-black',
  '--imp-shell-term-out',
  '--imp-shell-term-dim',
  '--imp-shell-term-placeholder',
  '--imp-shell-slate-100',
  '--imp-shell-slate-200',
  '--imp-shell-slate-300',
  '--imp-shell-slate-400',
  '--imp-safe-top',
  '--imp-safe-right',
  '--imp-safe-bottom',
  '--imp-safe-left',
  '--imp-mobile-header-height',
  '--imp-mobile-tabbar-height',
  '--imp-touch-target-min',
  '--imp-sheet-radius',
  '--imp-sheet-handle-w',
  '--imp-sheet-handle-h',
  '--imp-sheet-backdrop',
  '--imp-sheet-shadow',
  '--imp-tier-smart',
  '--imp-tier-supersmart',
  '--imp-tier-ultrasmart',
  '--imp-tier-smart-soft',
  '--imp-tier-supersmart-soft',
  '--imp-tier-ultrasmart-soft',
  '--imp-tier-smart-glow',
  '--imp-tier-supersmart-glow',
  '--imp-tier-ultrasmart-glow',
  ...['yellow', 'green', 'blue', 'red'].flatMap((hue) =>
    [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => `--imp-${hue}-${step}`),
  ),
]);

function checkThemeMatrix(label, themes, target) {
  for (const [themeName, map] of Object.entries(themes)) {
    for (const [fg, bg, minRatio] of PAIRS) {
      const fgRaw = resolveToken(map, fg);
      const bgRaw = resolveToken(map, bg);
      const ratio = contrast(parseColorToRgb(fgRaw), parseColorToRgb(bgRaw));
      checked++;
      if (target) noteWeak(target, themeName, ratio, minRatio, `${fg} on ${bg}`);
      if (ratio < minRatio) {
        fail(`${label}/${themeName}: ${fg} (${fgRaw}) on ${bg} (${bgRaw}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
      }
    }
  }
}

// 1. Base matrix
checkThemeMatrix('base', baseThemes, 'base');

// 2. Exactness at tint=0 (also at a non-default hue, to prove the hue has no effect at tint 0)
let exactTokensVerified = 0;
for (const [themeName, expectedMap] of [
  ['light', EXACT_TINT0_LITERALS.light],
  ['dark', EXACT_TINT0_LITERALS.dark],
  ['osDark', EXACT_TINT0_LITERALS.dark],
]) {
  for (const [token, expectedHex] of Object.entries(expectedMap)) {
    const map = { ...baseThemes[themeName], '--imp-surface-hue': '265', '--imp-surface-tint': '0' };
    const actualHex = rgb8ToHex(tokenRgb(map, token));
    exactTokensVerified++;
    if (actualHex !== expectedHex) fail(`exact-tint0/${themeName}: ${token} resolved to ${actualHex}, expected ${expectedHex}`);
  }
}

// 3. dark == prefers-color-scheme:dark
const darkOwn = baseBlocks.dark;
const osDarkOwn = baseBlocks.osDark;
for (const [key, val] of Object.entries(darkOwn)) {
  if (osDarkOwn[key] !== val) fail(`parity: ${key} differs between dark (${val}) and prefers-color-scheme:dark (${osDarkOwn[key]})`);
}
for (const key of Object.keys(osDarkOwn)) {
  if (!(key in darkOwn)) fail(`parity: ${key} exists in prefers-color-scheme:dark but missing in explicit dark`);
}

// 4. 360° hue sweep at tint 1 for the surface/ink pairs
const SURFACE_SWEEP_PAIRS = PAIRS.slice(0, 20);
let sweepChecked = 0;
for (let hue = 0; hue < 360; hue += 5) {
  for (const themeName of ['light', 'dark']) {
    const map = { ...baseThemes[themeName], '--imp-surface-hue': String(hue), '--imp-surface-tint': '1' };
    for (const [fg, bg, minRatio] of SURFACE_SWEEP_PAIRS) {
      const ratio = contrast(tokenRgb(map, fg), tokenRgb(map, bg));
      sweepChecked++;
      if (ratio < minRatio) fail(`sweep-360/${themeName}/hue=${hue}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
    }
  }
}

// 5. Presets
const presetsDir = resolve(root, 'presets');
const targets = [{ name: 'base', maps: baseThemes }];
if (existsSync(presetsDir)) {
  for (const file of readdirSync(presetsDir).filter((f) => f.endsWith('.css')).sort()) {
    const pCss = readFileSync(resolve(presetsDir, file), 'utf8');
    for (const [token, val] of Object.entries(extractVars(pCss))) {
      if (!PRESET_ALLOWED_TOKENS.has(token)) fail(`preset/${file}: forbidden token "${token}" (presets may only configure the canonical levers)`);
      const bound = { '--imp-density-factor': [0.8, 1.2], '--imp-radius-scale': [0.5, 1.5], '--imp-surface-hue': [0, 360], '--imp-surface-tint': [0, 1] }[token];
      if (bound) {
        const n = Number(val);
        if (Number.isNaN(n) || n < bound[0] || n > bound[1]) fail(`preset/${file}: ${token}=${val} outside [${bound[0]}, ${bound[1]}]`);
      }
    }
    const p = fileBlocks(pCss, true);
    for (const [k, v] of Object.entries(p.dark)) {
      if (p.osDark[k] !== v) fail(`preset/${file} parity: ${k} differs between dark (${v}) and prefers-color-scheme:dark (${p.osDark[k]})`);
    }
    for (const k of Object.keys(p.osDark)) {
      if (!(k in p.dark)) fail(`preset/${file} parity: ${k} exists in prefers-color-scheme:dark but missing in explicit dark`);
    }
    const maps = themeMaps(css, pCss);
    const name = file.replace(/\.css$/, '');
    targets.push({ name, maps });
    checkThemeMatrix(`preset/${file}`, maps, name);
    const atMax = Object.fromEntries(Object.entries(maps).map(([t, m]) => [t, { ...m, '--imp-surface-tint': '1' }]));
    checkThemeMatrix(`preset/${file}@tint=1`, atMax, name);
  }
}

// 6. Generated regions are current
const generated = generateAll(root);
for (const g of generated) {
  for (const f of g.failures) fail(`generate: ${f}`);
  if (g.before !== g.after) fail(`generate: ${g.rel} differs from what ${g.input} produces (stale or hand-edited) -- run npm run generate`);
}

// 7 + 8. Role contract over the live levers, categorical distinctness
let roleChecked = 0;
const distinctMin = {};
for (const t of targets) {
  for (const theme of ['light', 'dark', 'osDark']) {
    const map = t.maps[theme];
    const sweep = sweepCache(map);
    for (const role of ROLES) {
      if (!(role.token in map)) {
        fail(`roles/${t.name}/${theme}: ${role.token} is not declared`);
        continue;
      }
      const fg = sweep(role.token);
      for (const [bg, min] of role.bgs) {
        const b = bgSweep(sweep, bg);
        let low = null;
        let bad = 0;
        for (let i = 0; i < fg.length; i++) {
          const r = ratioOfLums(lumOf(fg[i].rgb), lumOf(b[i].rgb));
          roleChecked++;
          if (!low || r < low.r) low = { r, i };
          if (r < min) bad++;
        }
        const at = fg[low.i];
        noteWeak(t.name, theme, low.r, min, `${role.token} on ${bgLabel(bg)} @hue=${at.hue},tint=${at.tint}`);
        if (bad) fail(`roles/${t.name}/${theme}: ${role.token} on ${bgLabel(bg)} below ${min}:1 at ${bad} lever settings (worst ${low.r.toFixed(2)}:1 @hue=${at.hue},tint=${at.tint})`);
      }
      if (role.on) {
        const r = contrast(tokenRgb(map, role.on), tokenRgb(map, role.token));
        roleChecked++;
        noteWeak(t.name, theme, r, TEXT, `${role.on} on ${role.token}`);
        if (r < TEXT) fail(`roles/${t.name}/${theme}: ${role.on} on ${role.token} = ${r.toFixed(2)}:1 < ${TEXT}:1`);
      }
    }
    for (const group of ['boards', 'chart']) {
      const members = ROLES.filter((r) => r.group === group && r.token in map);
      const rgbs = members.map((m) => tokenRgb(map, m.token));
      for (let i = 0; i < rgbs.length; i++) {
        for (let j = i + 1; j < rgbs.length; j++) {
          const d = deltaEOK(rgbs[i], rgbs[j]);
          const k = `${group} ${theme}`;
          if (distinctMin[k] === undefined || d < distinctMin[k].d) distinctMin[k] = { d, pair: `${members[i].token}/${members[j].token}` };
          if (d < DISTINCT_MIN) fail(`distinct/${t.name}/${theme}: ${members[i].token} and ${members[j].token} ΔE_OK ${d.toFixed(3)} < ${DISTINCT_MIN}`);
        }
      }
    }
  }
}

// 9. Focus geometry
const offset = resolveToken(baseThemes.light, '--imp-focus-ring-offset');
if (!/^\d+(\.\d+)?px$/.test(offset) || parseFloat(offset) < 1) {
  fail(`focus: --imp-focus-ring-offset is ${offset}; the ring must sit >= 1px off the control so the gap shows the surface`);
}

// 10. Formula stress: 500 seeded random accents + the hard ones
function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x1e3a8a);
const HARD = [
  { name: 'yellow', lch: [0.88, 0.18, 95] },
  { name: 'lime', lch: [0.88, 0.22, 130] },
  { name: 'cyan', lch: [0.85, 0.14, 200] },
  { name: 'near-white', lch: [0.98, 0.01, 270] },
  { name: 'near-black', lch: [0.12, 0.01, 270] },
];
const ACCENTS = [...HARD, ...Array.from({ length: 500 }, (_, i) => ({ name: `random#${i}`, lch: [0.05 + rand() * 0.93, rand() * 0.32, rand() * 360] }))];
const accentRoles = ROLES.filter((r) => ACCENT_KEYS.includes(r.key));
let accentRuns = 0;
let accentWorst = null;
for (const t of targets.filter((x) => x.name !== 'base')) {
  for (const theme of ['light', 'dark']) {
    const sweep = sweepCache(t.maps[theme]);
    for (const a of ACCENTS) {
      const out = solveTheme(accentSeeds(theme, a.lch), sweep);
      accentRuns++;
      if (out.failures.length) {
        fail(`stress/${t.name}/${theme}/${a.name} oklch(${a.lch.map((v) => v.toFixed(3)).join(' ')}): ${out.failures.join('; ')}`);
        continue;
      }
      // re-read the colours from the emitted CSS text, not from the solver's numbers
      const emitted = { ...t.maps[theme], ...extractVars(out.decls.map(([n, v]) => `${n}: ${v};`).join('\n')) };
      for (const role of accentRoles) {
        const rgb = tokenRgb(emitted, role.token);
        const m = lumMargin(lumOf(rgb), sweep.groups(role.bgs));
        if (!accentWorst || m < accentWorst.m) accentWorst = { m, text: `${t.name}/${theme}/${a.name}: ${role.token}` };
        if (m < 1) fail(`stress/${t.name}/${theme}/${a.name}: ${role.token} ${rgb8ToHex(rgb)} misses its contract (x${m.toFixed(3)})`);
        if (role.on) {
          const r = contrast(tokenRgb(emitted, role.on), rgb);
          if (r < TEXT) fail(`stress/${t.name}/${theme}/${a.name}: ${role.on} on ${role.token} = ${r.toFixed(2)}:1`);
        }
      }
    }
  }
}

// 11. Names
const manifestPath = resolve(root, 'scripts/token-names.json');
const declared = new Set([...stripComments(css).matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const n of manifest.names) if (!declared.has(n)) fail(`names: ${n} (declared in v${manifest.version}) is gone from tokens.css`);
} else {
  fail('names: scripts/token-names.json is missing');
}
const presetDeclared = new Set();
if (existsSync(presetsDir)) {
  for (const f of readdirSync(presetsDir).filter((x) => x.endsWith('.css'))) {
    for (const m of stripComments(readFileSync(resolve(presetsDir, f), 'utf8')).matchAll(/(--[a-z0-9-]+)\s*:/gi)) presetDeclared.add(m[1]);
  }
}
let refsChecked = 0;
const publishedCss = [
  'tokens.css',
  'semantic-utilities.css',
  'theme-bridge.css',
  'index.css',
  ...(existsSync(presetsDir) ? readdirSync(presetsDir).filter((x) => x.endsWith('.css')).sort().map((x) => `presets/${x}`) : []),
];
for (const rel of publishedCss) {
  const text = stripComments(readFileSync(resolve(root, rel), 'utf8'));
  for (const m of text.matchAll(/var\(\s*(--imp-[a-z0-9-]+)\s*\)/gi)) {
    refsChecked++;
    if (!declared.has(m[1]) && !presetDeclared.has(m[1])) fail(`names: ${rel} uses var(${m[1]}) and nothing declares it`);
  }
}

// 12. Zero raw hex literals across all published CSS files
let hexCheckedFiles = 0;
let hexFound = 0;
for (const rel of publishedCss) {
  const text = stripComments(readFileSync(resolve(root, rel), 'utf8'));
  hexCheckedFiles++;
  for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    hexFound++;
    fail(`zero-hex: ${rel} contains raw hex literal "${m[0]}"`);
  }
}

// 13. v0.4.2 baseline parity (ΔE_OK <= 0.02 for primitives and presets/site.css)
const baselinePath = resolve(root, 'scripts/v042-baseline.json');
let baselineChecked = 0;
let baselineMaxDE = { d: 0, label: 'none' };
const baselineSummary = {};
const recordDE = (group, label, d, limit) => {
  baselineChecked++;
  if (!baselineSummary[group] || d > baselineSummary[group].d) baselineSummary[group] = { d, label };
  if (d > baselineMaxDE.d) baselineMaxDE = { d, label };
  if (d > limit) fail(`v042-parity/${group}: ${label} ΔE_OK ${d.toFixed(4)} > ${limit}`);
};
if (!existsSync(baselinePath)) {
  fail('v042-parity: scripts/v042-baseline.json is missing');
} else {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const maxDE = baseline.maxDeltaEOK ?? 0.02;
  for (const [token, baseRgb] of Object.entries(baseline.primitives || {})) {
    const actualRgb = tokenRgb(baseThemes.light, token);
    recordDE('primitives', token, deltaEOK(actualRgb, baseRgb), maxDE);
  }
  const sitePath = resolve(presetsDir, 'site.css');
  if (existsSync(sitePath) && baseline.site) {
    const siteCss = readFileSync(sitePath, 'utf8');
    const siteMaps = themeMaps(css, siteCss);
    const siteSurface = surfaceDarkMap(css, siteCss);
    for (const [themeKey, map] of [
      ['light', siteMaps.light],
      ['dark', siteMaps.dark],
      ['osDark', siteMaps.osDark],
      ['surfaceDark', siteSurface],
    ]) {
      const refMap = baseline.site[themeKey === 'osDark' ? 'dark' : themeKey];
      if (!refMap || !map) continue;
      for (const [token, baseRgb] of Object.entries(refMap)) {
        const actualRgb = tokenRgb(map, token);
        recordDE(`site/${themeKey}`, `${themeKey}:${token}`, deltaEOK(actualRgb, baseRgb), maxDE);
      }
    }
  }
}

// 14. Site preset shell contrast across light, dark, osDark and [data-surface="dark"]
const SITE_SHELL_PAIRS = [
  ['--imp-shell-text', '--imp-shell-header-bg', 4.5],
  ['--imp-shell-text', '--imp-shell-rail-bg', 4.5],
  ['--imp-shell-text', '--imp-shell-surface-0', 4.5],
  ['--imp-shell-text', '--imp-shell-surface-1', 4.5],
  ['--imp-shell-text', '--imp-shell-surface-2', 4.5],
  ['--imp-shell-text', '--imp-shell-surface-3', 4.5],
  ['--imp-shell-ink-white', '--imp-shell-surface-0', 4.5],
  ['--imp-shell-ink-white', '--imp-shell-surface-1', 4.5],
  ['--imp-shell-slate-100', '--imp-shell-surface-0', 4.5],
  ['--imp-shell-slate-200', '--imp-shell-surface-1', 4.5],
  ['--imp-shell-slate-300', '--imp-shell-surface-1', 4.5],
  ['--imp-shell-slate-400', '--imp-shell-surface-0', 4.5],
  ['--imp-tier-smart', '--imp-shell-surface-0', 4.5],
  ['--imp-tier-smart', '--imp-shell-surface-1', 4.5],
  ['--imp-tier-supersmart', '--imp-shell-surface-0', 4.5],
  ['--imp-tier-supersmart', '--imp-shell-surface-1', 4.5],
  ['--imp-tier-ultrasmart', '--imp-shell-surface-0', 4.5],
  ['--imp-tier-ultrasmart', '--imp-shell-surface-1', 4.5],
];
let siteShellChecked = 0;
const siteCssPath = resolve(presetsDir, 'site.css');
if (existsSync(siteCssPath)) {
  const siteCss = readFileSync(siteCssPath, 'utf8');
  const siteMaps = themeMaps(css, siteCss);
  const siteSurface = surfaceDarkMap(css, siteCss);
  for (const [mode, map] of [
    ['light', siteMaps.light],
    ['dark', siteMaps.dark],
    ['osDark', siteMaps.osDark],
    ['surfaceDark', siteSurface],
  ]) {
    if (!map) {
      fail(`site-shell/${mode}: missing theme map`);
      continue;
    }
    for (const [fg, bg, minRatio] of SITE_SHELL_PAIRS) {
      const ratio = contrast(tokenRgb(map, fg), tokenRgb(map, bg));
      siteShellChecked++;
      noteWeak('site-shell', mode, ratio, minRatio, `${fg} on ${bg}`);
      if (ratio < minRatio) fail(`site-shell/${mode}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
    }
  }
}

// 15. Nested [data-theme="dark"] inside :root[data-theme="light"] cascade completeness
let nestedDarkChecked = 0;
if (!MARKERS.dark.split(',').map((s) => s.trim()).includes('[data-theme="dark"]')) {
  fail('nested-dark: MARKERS.dark must include standalone [data-theme="dark"] for nested dark scopes');
}
for (const key of Object.keys(baseBlocks.light)) {
  nestedDarkChecked++;
  if (!(key in baseBlocks.dark)) {
    fail(`nested-dark: ${key} is declared in :root[data-theme="light"] but missing from [data-theme="dark"] (would leak light value into nested dark scope)`);
  }
}
const themedNames = new Set([...Object.keys(baseBlocks.light), ...Object.keys(baseBlocks.dark)]);
const dependsOnThemed = (name, seen = new Set()) => {
  if (seen.has(name)) return false;
  const val = baseBlocks.root[name];
  if (!val) return false;
  seen.add(name);
  for (const m of val.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
    const ref = m[1];
    if (themedNames.has(ref) || dependsOnThemed(ref, seen)) return true;
  }
  return false;
};
for (const key of Object.keys(baseBlocks.root)) {
  if (dependsOnThemed(key)) {
    nestedDarkChecked++;
    if (!(key in baseBlocks.dark)) {
      fail(`nested-dark: :root token ${key} references a themed token but is not rebound in [data-theme="dark"] (would inherit light-computed value)`);
    }
  }
}
// Simulate real CSS custom-property inheritance: <html> resolves light values, then <div data-theme="dark"> overrides only darkOwn
const lightResolvedOnRoot = {};
for (const key of Object.keys(baseThemes.light)) {
  lightResolvedOnRoot[key] = resolveToken(baseThemes.light, key);
}
const nestedDarkMap = { ...lightResolvedOnRoot, ...baseBlocks.dark };
for (const key of new Set([...Object.keys(baseBlocks.root), ...Object.keys(baseBlocks.light), ...Object.keys(baseBlocks.dark)])) {
  const actual = resolveToken(nestedDarkMap, key);
  const expected = resolveToken(baseThemes.dark, key);
  nestedDarkChecked++;
  if (actual !== expected) {
    fail(`nested-dark: ${key} inside :root[data-theme="light"] [data-theme="dark"] resolved to "${actual}", expected dark "${expected}"`);
  }
}

// Report
console.log('Weakest pair per target x theme (ratio / required):');
for (const [k, v] of [...weakest].sort()) console.log(`  ${k.padEnd(14)} x${v.margin.toFixed(3)}  ${v.text}`);
console.log('Categorical distinctness (min ΔE_OK):');
for (const [k, v] of Object.entries(distinctMin).sort()) console.log(`  ${k.padEnd(14)} ${v.d.toFixed(3)}  ${v.pair}`);
console.log('v0.4.2 baseline parity (max ΔE_OK):');
for (const [k, v] of Object.entries(baselineSummary).sort()) console.log(`  ${k.padEnd(18)} ${v.d.toFixed(4)}  ${v.label}`);
if (accentWorst) console.log(`Stress: weakest accent role x${accentWorst.m.toFixed(3)} (${accentWorst.text})`);

if (failures.length > 0) {
  console.error(`WCAG gate FAILED (${failures.length} issue(s)):`);
  for (const f of failures.slice(0, 200)) console.error(`  - ${f}`);
  if (failures.length > 200) console.error(`  ... and ${failures.length - 200} more`);
  process.exit(1);
}

console.log(
  `WCAG gate OK: ${checked} matrix pairs, ${exactTokensVerified} exact tint=0 tokens, ${sweepChecked} 360° pairs, ` +
    `${targets.length - 1} preset(s), ${roleChecked} role pairs over hue x tint, ${accentRuns} stress accents (${ACCENTS.length} x presets x themes), ` +
    `${refsChecked} var() references, ${Object.keys(darkOwn).length} dark parity tokens, ` +
    `0 hex in ${hexCheckedFiles} CSS files, ${baselineChecked} v0.4.2 parity checks (max ΔE_OK ${baselineMaxDE.d.toFixed(4)}), ` +
    `${siteShellChecked} site-shell pairs, ${nestedDarkChecked} nested-dark checks`,
);
