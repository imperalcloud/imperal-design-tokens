#!/usr/bin/env node
/**
 * WCAG AA contrast gate for @imperal/design-tokens.
 * Parses tokens.css (primitives + light + dark + OS dark), resolves var(--imp-...)
 * references, and verifies every ink/surface pair in BOTH themes meets WCAG AA.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(resolve(root, 'tokens.css'), 'utf8');

function extractVars(block) {
  const vars = {};
  const re = /(--imp-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(block)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

function findBlock(source, marker) {
  const idx = source.indexOf(marker);
  if (idx === -1) throw new Error(`Missing CSS block: ${marker}`);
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
const themes = {
  light: { ...primitives, ...extractVars(lightBlock) },
  dark: { ...primitives, ...extractVars(darkBlock) },
  osDark: { ...primitives, ...extractVars(mediaDarkBlock) },
};

function resolveToken(map, name, seen = new Set()) {
  if (seen.has(name)) throw new Error(`Circular token reference: ${name}`);
  seen.add(name);
  let val = map[name];
  if (!val) throw new Error(`Missing token: ${name}`);
  const varMatch = val.match(/^var\((--imp-[a-z0-9-]+)\)$/);
  if (varMatch) return resolveToken(map, varMatch[1], seen);
  return val;
}

function parseColorToRgb(raw) {
  const hex = raw.trim().toLowerCase();
  if (hex.startsWith('#')) {
    const h = hex.slice(1);
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    if (full.length !== 6) throw new Error(`Unsupported hex color: ${raw}`);
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const hsl = hex.match(/^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+))?\s*\)$/);
  if (hsl) {
    const h = Number(hsl[1]) / 360;
    const s = Number(hsl[2]) / 100;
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
    let r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  }
  throw new Error(`Cannot parse color: ${raw}`);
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
  ['--imp-color-text', '--imp-shell-header-bg', 4.5],
  ['--imp-color-text', '--imp-shell-rail-bg', 4.5],
  ['--imp-color-text', '--imp-shell-dock-bg', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-0', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-card', 4.5],
  ['--imp-color-text-muted', '--imp-color-surface-2', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-0', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-card', 4.5],
  ['--imp-color-text-subtle', '--imp-color-surface-2', 4.5],
  ['--imp-color-text-placeholder', '--imp-color-surface-input', 4.5],
  ['--imp-color-text-on-primary', '--imp-color-primary', 4.5],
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
];

const failures = [];
let checked = 0;

for (const [themeName, map] of Object.entries(themes)) {
  for (const [fg, bg, minRatio] of PAIRS) {
    const fgRaw = resolveToken(map, fg);
    const bgRaw = resolveToken(map, bg);
    const ratio = contrastRatio(parseColorToRgb(fgRaw), parseColorToRgb(bgRaw));
    checked++;
    if (ratio < minRatio) {
      failures.push(`${themeName}: ${fg} (${fgRaw}) on ${bg} (${bgRaw}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
    }
  }
}

// Parity check: explicit dark block and prefers-color-scheme: dark must define identical token values
const darkOwn = extractVars(darkBlock);
const osDarkOwn = extractVars(mediaDarkBlock);
for (const [key, val] of Object.entries(darkOwn)) {
  if (osDarkOwn[key] !== val) {
    failures.push(`parity: ${key} differs between dark (${val}) and prefers-color-scheme:dark (${osDarkOwn[key]})`);
  }
}

if (failures.length > 0) {
  console.error(`WCAG contrast / parity check FAILED (${failures.length} issue(s)):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`WCAG AA contrast & theme parity OK: ${checked} pairs verified across light, dark, and osDark (${Object.keys(darkOwn).length} dark parity tokens)`);
