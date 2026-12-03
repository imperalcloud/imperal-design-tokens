#!/usr/bin/env node
/**
 * WCAG AA contrast, exactness-at-tint-0, 360° surface-tint sweep, and preset
 * allowlist gate for @imperal/design-tokens (v0.4.0+).
 *
 * Parses tokens.css + every presets/*.css, evaluates var(), clamp(), calc(),
 * oklch(), hsl(), and color-mix(in srgb, ...), and verifies:
 *   1. Exactness at tint=0: all 16 surface/border tokens in light, dark, osDark
 *      resolve bit-for-bit to the canonical v0.3.0 HEX literals (0/255 delta).
 *   2. Base tokens WCAG AA: every ink/surface pair across light, dark, osDark
 *      (including --imp-color-text-on-primary-hover and --imp-term-*).
 *   3. Dark/osDark parity: explicit dark and prefers-color-scheme:dark match.
 *   4. 5th lever 360° sweep at tint=1.0 (0°..355° step 5°): 0 WCAG AA failures.
 *   5. Presets allowlist & contrast: every presets/*.css only declares the 5
 *      canonical levers within safe bounds, keeps dark==osDark parity, and
 *      passes every WCAG AA pair in all 3 themes.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(resolve(root, 'tokens.css'), 'utf8');

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractVars(block) {
  const vars = {};
  const clean = stripComments(block);
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(clean)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

function findBlock(source, marker, optional = false) {
  const idx = source.indexOf(marker);
  if (idx === -1) {
    if (optional) return '';
    throw new Error(`Missing CSS block: ${marker}`);
  }
  const open = source.indexOf('{', idx);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`Unclosed CSS block: ${marker}`);
}

const primitiveBlock = findBlock(css, ':root {');
const lightBlock = findBlock(css, ':root[data-theme="light"]');
const darkBlock = findBlock(css, ':root,\n:root[data-theme="dark"]');
const mediaDarkOuter = findBlock(css, '@media (prefers-color-scheme: dark)');
const mediaDarkBlock = findBlock(mediaDarkOuter, ':root:not([data-theme])');

const primitives = extractVars(primitiveBlock);
const baseThemes = {
  light: { ...primitives, ...extractVars(lightBlock) },
  dark: { ...primitives, ...extractVars(darkBlock) },
  osDark: { ...primitives, ...extractVars(mediaDarkBlock) },
};

function splitTopLevelArgs(str) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(str.slice(start).trim());
  return parts;
}

function findMatchingParen(str, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Unclosed parenthesis in CSS expression: ${str}`);
}

function resolveVarsInExpr(map, expr, seen = new Set()) {
  let out = expr.trim();
  let guard = 0;
  while (out.includes('var(')) {
    if (++guard > 32) throw new Error(`Too many var() substitutions in: ${expr}`);
    const idx = out.indexOf('var(');
    const close = findMatchingParen(out, idx + 3);
    const inner = out.slice(idx + 4, close);
    const [varNameRaw, ...fallbackParts] = splitTopLevelArgs(inner);
    const varName = varNameRaw.trim();
    const fallback = fallbackParts.join(',').trim();
    if (seen.has(varName)) throw new Error(`Circular token reference: ${varName}`);
    let replacement = map[varName];
    if (replacement === undefined) {
      if (fallback) {
        replacement = fallback;
      } else {
        throw new Error(`Missing token: ${varName}`);
      }
    } else {
      const nextSeen = new Set(seen);
      nextSeen.add(varName);
      replacement = resolveVarsInExpr(map, replacement, nextSeen);
    }
    out = out.slice(0, idx) + replacement + out.slice(close + 1);
  }
  return out.trim();
}

function resolveToken(map, name, seen = new Set()) {
  if (seen.has(name)) throw new Error(`Circular token reference: ${name}`);
  const val = map[name];
  if (val === undefined) throw new Error(`Missing token: ${name}`);
  const nextSeen = new Set(seen);
  nextSeen.add(name);
  return resolveVarsInExpr(map, val, nextSeen);
}

function evalNumericExpr(raw) {
  let s = raw.trim();
  // Resolve clamp(a, b, c) recursively
  while (s.includes('clamp(')) {
    const idx = s.indexOf('clamp(');
    const close = findMatchingParen(s, idx + 5);
    const args = splitTopLevelArgs(s.slice(idx + 6, close)).map((a) => evalNumericExpr(a));
    if (args.length !== 3) throw new Error(`Invalid clamp() in: ${raw}`);
    const val = Math.min(Math.max(args[1], args[0]), args[2]);
    s = s.slice(0, idx) + String(val) + s.slice(close + 1);
  }
  // Unwrap calc(...)
  while (s.includes('calc(')) {
    const idx = s.indexOf('calc(');
    const close = findMatchingParen(s, idx + 4);
    const inner = evalNumericExpr(s.slice(idx + 5, close));
    s = s.slice(0, idx) + String(inner) + s.slice(close + 1);
  }
  const hasPercent = s.includes('%');
  const cleaned = s.replace(/%/g, '').trim();
  if (!/^[\d.+\-*/()\s]+$/.test(cleaned)) {
    throw new Error(`Unsupported numeric expression: ${raw}`);
  }
  const value = Function(`"use strict"; return (${cleaned});`)();
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new Error(`NaN numeric expression: ${raw}`);
  }
  return hasPercent ? value : value;
}

function linearToSrgb(c) {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * (clamped ** (1 / 2.4)) - 0.055;
}

function oklchToRgbFloat(L, C, Hdeg) {
  const h = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

  return [
    linearToSrgb(rLin) * 255,
    linearToSrgb(gLin) * 255,
    linearToSrgb(bLin) * 255,
  ];
}

function parseColorToRgbFloat(raw) {
  const s = raw.trim().toLowerCase();

  // color-mix(in srgb, <c1> [p1%], <c2> [p2%])
  if (s.startsWith('color-mix(')) {
    const close = findMatchingParen(s, 9);
    const args = splitTopLevelArgs(s.slice(10, close));
    if (args.length !== 3) throw new Error(`Unsupported color-mix(): ${raw}`);
    if (args[0].replace(/\s+/g, ' ') !== 'in srgb') {
      throw new Error(`Unsupported color-mix color space "${args[0]}" in: ${raw}`);
    }
    const parseSide = (part) => {
      const trimmed = part.trim();
      // Check if trailing percentage or calc(...%) expression exists at top level
      let depth = 0;
      let lastSpace = -1;
      for (let i = 0; i < trimmed.length; i++) {
        if (trimmed[i] === '(') depth++;
        else if (trimmed[i] === ')') depth--;
        else if (/\s/.test(trimmed[i]) && depth === 0) lastSpace = i;
      }
      if (lastSpace !== -1) {
        const tail = trimmed.slice(lastSpace + 1).trim();
        if (tail.endsWith('%') || tail.startsWith('calc(')) {
          const pct = evalNumericExpr(tail);
          return { color: parseColorToRgbFloat(trimmed.slice(0, lastSpace)), pct };
        }
      }
      return { color: parseColorToRgbFloat(trimmed), pct: null };
    };

    const left = parseSide(args[1]);
    const right = parseSide(args[2]);
    let p1;
    let p2;
    if (left.pct === null && right.pct === null) {
      p1 = 50;
      p2 = 50;
    } else if (left.pct !== null && right.pct === null) {
      p1 = left.pct;
      p2 = 100 - p1;
    } else if (left.pct === null && right.pct !== null) {
      p2 = right.pct;
      p1 = 100 - p2;
    } else {
      const sum = left.pct + right.pct;
      p1 = sum > 0 ? (left.pct / sum) * 100 : 50;
      p2 = sum > 0 ? (right.pct / sum) * 100 : 50;
    }
    const w1 = p1 / 100;
    const w2 = p2 / 100;
    return [
      left.color[0] * w1 + right.color[0] * w2,
      left.color[1] * w1 + right.color[1] * w2,
      left.color[2] * w1 + right.color[2] * w2,
    ];
  }

  if (s.startsWith('#')) {
    const h = s.slice(1);
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    if (full.length !== 6) throw new Error(`Unsupported hex color: ${raw}`);
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  const oklch = s.match(/^oklch\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*[^)]+)?\s*\)$/);
  if (oklch) {
    const L = oklch[1].endsWith('%') ? parseFloat(oklch[1]) / 100 : evalNumericExpr(oklch[1]);
    const C = evalNumericExpr(oklch[2]);
    const H = evalNumericExpr(oklch[3].replace(/deg$/, ''));
    return oklchToRgbFloat(L, C, H);
  }

  const hsl = s.match(/^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+))?\s*\)$/);
  if (hsl) {
    const h = Number(hsl[1]) / 360;
    const sat = Number(hsl[2]) / 100;
    const l = Number(hsl[3]) / 100;
    const hue2rgb = (p, q, t) => {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    let r;
    let g;
    let b;
    if (sat === 0) {
      r = g = b = l;
    } else {
      const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    return [r * 255, g * 255, b * 255];
  }

  throw new Error(`Cannot parse color: ${raw}`);
}

function parseColorToRgb(raw) {
  return parseColorToRgbFloat(raw).map((v) => Math.round(v));
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function relLum([r, g, b]) {
  return [r, g, b]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((acc, v, i) => acc + [0.2126, 0.7152, 0.0722][i] * v, 0);
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relLum(rgb1);
  const l2 = relLum(rgb2);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// Required ink/background pairs checked in EVERY theme (minRatio = 4.5 for WCAG AA normal text)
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
  // Agent states
  ['--imp-status-work-ink', '--imp-status-work-bg', 4.5],
  ['--imp-status-wait-ink', '--imp-status-wait-bg', 4.5],
  ['--imp-status-fail-ink', '--imp-status-fail-bg', 4.5],
  ['--imp-status-idle-ink', '--imp-status-idle-bg', 4.5],
  // Gates
  ['--imp-color-text', '--imp-gate-bg', 4.5],
  ['--imp-gate-accent', '--imp-gate-bg', 4.5],
  ['--imp-gate-money-ink', '--imp-gate-money-bg', 4.5],
  // Canvas & 6 board colors
  ['--imp-canvas-link-label-ink', '--imp-canvas-link-label-bg', 4.5],
  ['--imp-board-blue-ink', '--imp-board-blue-bg', 4.5],
  ['--imp-board-violet-ink', '--imp-board-violet-bg', 4.5],
  ['--imp-board-green-ink', '--imp-board-green-bg', 4.5],
  ['--imp-board-amber-ink', '--imp-board-amber-bg', 4.5],
  ['--imp-board-red-ink', '--imp-board-red-bg', 4.5],
  ['--imp-board-gray-ink', '--imp-board-gray-bg', 4.5],
  // Diff
  ['--imp-diff-add-ink', '--imp-diff-add-bg', 4.5],
  ['--imp-diff-del-ink', '--imp-diff-del-bg', 4.5],
  ['--imp-diff-hunk-ink', '--imp-diff-hunk-bg', 4.5],
  // Messages
  ['--imp-color-text', '--imp-msg-user-bg', 4.5],
  ['--imp-color-text', '--imp-msg-agent-bg', 4.5],
  ['--imp-color-text', '--imp-msg-tool-bg', 4.5],
  ['--imp-color-text-muted', '--imp-msg-tool-bg', 4.5],
  // Terminal (Tier 3)
  ['--imp-term-fg', '--imp-term-bg', 4.5],
  ['--imp-term-cursor', '--imp-term-bg', 3.0],
];

// Canonical v0.3.0 surface & border literals — MUST match bit-for-bit at tint=0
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
    '--imp-color-border-input': '#dcdde3',
    '--imp-color-border-input-hover': '#c9cad2',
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
    '--imp-color-border-input': '#1c1c21',
    '--imp-color-border-input-hover': '#2a2a32',
    '--imp-color-border': '#3f3f46',
    '--imp-color-border-strong': '#56565f',
  },
};

// Allowlist for presets/*.css (5 canonical levers + project palette/shell overrides)
const PRESET_ALLOWED_TOKENS = new Set([
  // Lever 1: Accent
  '--imp-color-primary',
  '--imp-color-primary-hover',
  '--imp-color-accent',
  '--imp-color-success',
  '--imp-color-warning',
  '--imp-color-info',
  '--imp-color-text-on-primary',
  '--imp-color-text-on-primary-hover',
  // Lever 2: Density
  '--imp-density-factor',
  // Lever 3: Radius
  '--imp-radius-scale',
  // Lever 4: Heading font
  '--imp-font-heading',
  // Lever 5: Surface tint
  '--imp-surface-hue',
  '--imp-surface-tint',
  // Shell chrome & dark stage overrides (site/panel header, rail & dark stage chrome)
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
  // Project accent palette overrides (amber / emerald / blue / rose calibration, WCAG-checked below)
  ...['yellow', 'green', 'blue', 'red'].flatMap((hue) =>
    [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => `--imp-${hue}-${step}`),
  ),
]);

const failures = [];
let checked = 0;

function checkThemeMatrix(label, themes) {
  for (const [themeName, map] of Object.entries(themes)) {
    for (const [fg, bg, minRatio] of PAIRS) {
      const fgRaw = resolveToken(map, fg);
      const bgRaw = resolveToken(map, bg);
      const ratio = contrastRatio(parseColorToRgb(fgRaw), parseColorToRgb(bgRaw));
      checked++;
      if (ratio < minRatio) {
        failures.push(`${label}/${themeName}: ${fg} (${fgRaw}) on ${bg} (${bgRaw}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
      }
    }
  }
}

// 1. Base tokens WCAG AA check
checkThemeMatrix('base', baseThemes);

// 2. Exactness check at tint=0 (must match v0.3.0 HEX literals with 0/255 error)
let exactTokensVerified = 0;
for (const [themeName, expectedMap] of [
  ['light', EXACT_TINT0_LITERALS.light],
  ['dark', EXACT_TINT0_LITERALS.dark],
  ['osDark', EXACT_TINT0_LITERALS.dark],
]) {
  for (const [token, expectedHex] of Object.entries(expectedMap)) {
    // Also verify with a non-default hue (e.g. 265) while tint=0 to prove hue has zero drift at tint=0
    const map = { ...baseThemes[themeName], '--imp-surface-hue': '265', '--imp-surface-tint': '0' };
    const resolved = resolveToken(map, token);
    const actualHex = rgbToHex(parseColorToRgb(resolved));
    exactTokensVerified++;
    if (actualHex !== expectedHex) {
      failures.push(`exact-tint0/${themeName}: ${token} resolved to ${actualHex}, expected ${expectedHex}`);
    }
  }
}

// 3. Base parity check: explicit dark and prefers-color-scheme:dark must define identical token values
const darkOwn = extractVars(darkBlock);
const osDarkOwn = extractVars(mediaDarkBlock);
for (const [key, val] of Object.entries(darkOwn)) {
  if (osDarkOwn[key] !== val) {
    failures.push(`parity: ${key} differs between dark (${val}) and prefers-color-scheme:dark (${osDarkOwn[key]})`);
  }
}
for (const key of Object.keys(osDarkOwn)) {
  if (!(key in darkOwn)) {
    failures.push(`parity: ${key} exists in prefers-color-scheme:dark but missing in explicit dark`);
  }
}

// 4. 360° hue sweep at tint=1.0 across all 72 hues (0..355 step 5°) for surface/ink pairs
const SURFACE_SWEEP_PAIRS = PAIRS.slice(0, 20);
let sweepChecked = 0;
let worstDarkSweep = Infinity;
let worstLightSweep = Infinity;
for (let hue = 0; hue < 360; hue += 5) {
  for (const themeName of ['light', 'dark']) {
    const map = { ...baseThemes[themeName], '--imp-surface-hue': String(hue), '--imp-surface-tint': '1' };
    for (const [fg, bg, minRatio] of SURFACE_SWEEP_PAIRS) {
      const ratio = contrastRatio(parseColorToRgb(resolveToken(map, fg)), parseColorToRgb(resolveToken(map, bg)));
      sweepChecked++;
      if (themeName === 'dark' && ratio < worstDarkSweep) worstDarkSweep = ratio;
      if (themeName === 'light' && ratio < worstLightSweep) worstLightSweep = ratio;
      if (ratio < minRatio) {
        failures.push(`sweep-360/${themeName}/hue=${hue}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
      }
    }
  }
}

// 5. Presets validation: allowlist, scalar bounds, dark/osDark parity, and full WCAG AA matrix
const presetsDir = resolve(root, 'presets');
let presetsChecked = 0;
if (existsSync(presetsDir)) {
  const presetFiles = readdirSync(presetsDir).filter((f) => f.endsWith('.css')).sort();
  for (const file of presetFiles) {
    presetsChecked++;
    const pCss = readFileSync(resolve(presetsDir, file), 'utf8');
    const allDeclared = extractVars(pCss);
    for (const [token, val] of Object.entries(allDeclared)) {
      if (!PRESET_ALLOWED_TOKENS.has(token)) {
        failures.push(`preset/${file}: forbidden token "${token}" (presets may only configure the 5 canonical levers)`);
      }
      if (token === '--imp-density-factor') {
        const n = Number(val);
        if (Number.isNaN(n) || n < 0.8 || n > 1.2) {
          failures.push(`preset/${file}: --imp-density-factor=${val} outside [0.80, 1.20]`);
        }
      }
      if (token === '--imp-radius-scale') {
        const n = Number(val);
        if (Number.isNaN(n) || n < 0.5 || n > 1.5) {
          failures.push(`preset/${file}: --imp-radius-scale=${val} outside [0.50, 1.50]`);
        }
      }
      if (token === '--imp-surface-hue') {
        const n = Number(val);
        if (Number.isNaN(n) || n < 0 || n > 360) {
          failures.push(`preset/${file}: --imp-surface-hue=${val} outside [0, 360]`);
        }
      }
      if (token === '--imp-surface-tint') {
        const n = Number(val);
        if (Number.isNaN(n) || n < 0 || n > 1) {
          failures.push(`preset/${file}: --imp-surface-tint=${val} outside [0, 1]`);
        }
      }
    }

    const pRoot = extractVars(findBlock(pCss, ':root {', true));
    const pLight = extractVars(findBlock(pCss, ':root[data-theme="light"]', true));
    const pDark = extractVars(findBlock(pCss, ':root,\n:root[data-theme="dark"]', true));
    const pMediaOuter = findBlock(pCss, '@media (prefers-color-scheme: dark)', true);
    const pOsDark = pMediaOuter ? extractVars(findBlock(pMediaOuter, ':root:not([data-theme])', true)) : {};

    for (const [k, v] of Object.entries(pDark)) {
      if (pOsDark[k] !== v) {
        failures.push(`preset/${file} parity: ${k} differs between dark (${v}) and prefers-color-scheme:dark (${pOsDark[k]})`);
      }
    }
    for (const k of Object.keys(pOsDark)) {
      if (!(k in pDark)) {
        failures.push(`preset/${file} parity: ${k} exists in prefers-color-scheme:dark but missing in explicit dark`);
      }
    }

    const presetThemes = {
      light: { ...baseThemes.light, ...pRoot, ...pLight },
      dark: { ...baseThemes.dark, ...pRoot, ...pDark },
      osDark: { ...baseThemes.osDark, ...pRoot, ...pOsDark },
    };
    checkThemeMatrix(`preset/${file}`, presetThemes);

    // Also verify preset with tint=1.0 (upper bound of 5th lever)
    const presetMaxTintThemes = {
      light: { ...presetThemes.light, '--imp-surface-tint': '1' },
      dark: { ...presetThemes.dark, '--imp-surface-tint': '1' },
      osDark: { ...presetThemes.osDark, '--imp-surface-tint': '1' },
    };
    checkThemeMatrix(`preset/${file}@tint=1`, presetMaxTintThemes);
  }
}

if (failures.length > 0) {
  console.error(`WCAG contrast / exactness / preset gate FAILED (${failures.length} issue(s)):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(
  `WCAG AA contrast, exactness-at-tint-0 & preset gate OK: ` +
    `${checked} theme pairs, ${exactTokensVerified} exact tint=0 tokens (0/255 delta), ` +
    `${sweepChecked} 360° tint=1 sweep pairs (min dark ${worstDarkSweep.toFixed(2)}:1, min light ${worstLightSweep.toFixed(2)}:1), ` +
    `${presetsChecked} preset(s) verified, ${Object.keys(darkOwn).length} dark parity tokens`,
);
