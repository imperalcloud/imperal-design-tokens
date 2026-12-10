/**
 * The role contract: which token is solved, against which backgrounds, at which
 * WCAG 2.x ratio, and the solver that picks each role's lightness.
 *
 *   text roles (accent, info, success, warning, danger)      >= 4.5:1
 *   fills (primary, primary-hover) to the page                >= 3:1, and the
 *     text on them (white or near-black, chosen)              >= 4.5:1
 *   focus ring to every surface around a control              >= 3:1
 *     (the ring is drawn --imp-focus-ring-offset away from the control, so the
 *      gap between them is the surface itself: fill-to-surface >= 3:1 and
 *      ring-to-surface >= 3:1 are the two pairs WCAG 2.4.11/2.4.13 sees)
 *   input borders to the field well and to the card          >= 3:1 (WCAG 1.4.11)
 *   board inks to their board (4.5) and the canvas (3), and pairwise ΔE_OK >= 0.08
 *   chart series 1..8 to the page/card >= 3:1; series 1..6 pairwise ΔE_OK >= 0.08
 *
 * Backgrounds are judged over the live levers (hue 0..355 x surface-tint 0..1).
 */
import { contrast, deltaEOK, inGamut, oklchToRgb8, ratioOfLums, relLum, rgb8ToOklch, round, serialize, solveL, solveLightness } from './color.mjs';
import { parseColorToRgb, resolveToken, sweepToken } from './css.mjs';

export const TEXT = 4.5;
export const UI = 3;
export const DISTINCT_MIN = 0.08;
export const HUE_STEP = 5;
export const TINT_STEP = 0.01;
const TINT_MARGIN = 1.02;     // a tinted endpoint keeps 2% in hand: the sRGB mix between endpoints may dip slightly
const SOLVE_MARGIN = 1.01;    // a moved colour stops 1% inside its contract, not on the boundary (the gate still demands 1.0)

const S0 = '--imp-color-surface-0';
const S1 = '--imp-color-surface-1';
const S2 = '--imp-color-surface-2';
const CARD = '--imp-color-surface-card';
const INPUT = '--imp-color-surface-input';
const HEADER = '--imp-shell-header-bg';
const RAIL = '--imp-shell-rail-bg';
const DOCK = '--imp-shell-dock-bg';

export const BG_SETS = {
  text: [S0, S1, CARD, HEADER, DOCK],
  fill: [S0, S1, CARD, HEADER, DOCK, RAIL],
  ring: [S0, S1, S2, CARD, INPUT, HEADER, DOCK, RAIL],
  inputBorder: [INPUT, CARD, S0, S1],
  chart: [S0, S1, CARD],
};
const set = (names, min) => names.map((t) => [t, min]);

export const BOARDS = ['blue', 'violet', 'green', 'amber', 'red', 'gray'];
export const FILL_ROLES = ['danger', 'success', 'warning', 'info', 'accent'];
export const SOFT_TINT_PCT = 0.16;

/**
 * A background that is a role colour laid over a surface at pct (CSS:
 * color-mix(in srgb, <role> pct%, transparent) painted on the surface), one entry
 * per surface it can sit on. The tint follows the role as solved in the same run.
 */
function softTint(roleKey, roleToken, pct) {
  return [S0, S1, S2, CARD, DOCK].map((over) => [{ mixRole: roleKey, token: roleToken, pct, over }, TEXT]);
}

export function bgLabel(spec) {
  return typeof spec === 'string' ? spec : `${Math.round(spec.pct * 100)}% ${spec.token} over ${spec.over}`;
}

export const ROLES = [
  { key: 'primary', token: '--imp-color-primary', bgs: set(BG_SETS.fill, UI), on: '--imp-color-text-on-primary' },
  { key: 'primaryHover', token: '--imp-color-primary-hover', bgs: set(BG_SETS.fill, UI), on: '--imp-color-text-on-primary-hover' },
  { key: 'accent', token: '--imp-color-accent', bgs: set(BG_SETS.text, TEXT) },
  { key: 'info', token: '--imp-color-info', bgs: set(BG_SETS.text, TEXT) },
  { key: 'success', token: '--imp-color-success', bgs: set(BG_SETS.text, TEXT) },
  { key: 'warning', token: '--imp-color-warning', bgs: set(BG_SETS.text, TEXT) },
  { key: 'danger', token: '--imp-color-danger', bgs: set(BG_SETS.text, TEXT) },
  // Fills: the semantic roles as a button/badge background, each with its own ink.
  // The text roles above are solved against the page; a fill is solved like primary:
  // >= 3:1 to the page and an ink (white or near-black, chosen) >= 4.5:1 on it.
  ...FILL_ROLES.map((r) => ({
    key: `${r}Fill`,
    token: `--imp-color-${r}-fill`,
    bgs: set(BG_SETS.fill, UI),
    on: `--imp-color-text-on-${r}-fill`,
  })),
  // Text on the soft danger tint (.button-danger: danger at 16% over the surface).
  { key: 'dangerSoftInk', token: '--imp-color-danger-soft-ink', bgs: softTint('danger', '--imp-color-danger', SOFT_TINT_PCT) },
  { key: 'focusRing', token: '--imp-color-focus-ring', bgs: set(BG_SETS.ring, UI) },
  { key: 'borderInput', token: '--imp-color-border-input', bgs: set(BG_SETS.inputBorder, UI), tinted: true },
  { key: 'borderInputHover', token: '--imp-color-border-input-hover', bgs: set(BG_SETS.inputBorder, UI), tinted: true },
  ...BOARDS.map((n) => ({
    key: `board.${n}`,
    token: `--imp-board-${n}-ink`,
    bgs: [[`--imp-board-${n}-bg`, TEXT], ['--imp-canvas-bg', UI]],
    group: 'boards',
  })),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
    key: `chart.${i}`,
    token: `--imp-chart-series-${i}`,
    bgs: set(BG_SETS.chart, UI),
    group: i <= 6 ? 'chart' : null,
  })),
];

export const ACCENT_KEYS = ['primary', 'primaryHover', 'accent', 'info', 'accentFill', 'infoFill', 'focusRing'];
export const GENERATED_TOKENS = new Set(ROLES.flatMap((r) => (r.on ? [r.token, r.on] : [r.token])));

const WHITE = [255, 255, 255];
const WHITE_CSS = 'oklch(1 0 0)';
const NEAR_BLACK_CSS = 'var(--imp-gray-950)';

const lumCache = new Map();
export function lumOf(rgb) {
  const k = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  let v = lumCache.get(k);
  if (v === undefined) {
    v = relLum(rgb);
    lumCache.set(k, v);
  }
  return v;
}

/** A per-theme-map cache of token sweeps and background luminance groups. */
export function sweepCache(map) {
  const sweeps = new Map();
  const groups = new Map();
  const sweep = (name) => {
    if (!sweeps.has(name)) sweeps.set(name, sweepToken(map, name, { hueStep: HUE_STEP, tintStep: TINT_STEP }));
    return sweeps.get(name);
  };
  sweep.groups = (bgs, tints = {}) => {
    const key = JSON.stringify(bgs) + JSON.stringify(tints);
    if (!groups.has(key)) {
      const by = new Map();
      for (const [t, min] of bgs) {
        if (!by.has(min)) by.set(min, new Set());
        for (const e of bgSweep(sweep, t, tints)) by.get(min).add(lumOf(e.rgb));
      }
      groups.set(key, [...by].map(([min, s]) => ({ min, lums: Float64Array.from([...s]).sort() })));
    }
    return groups.get(key);
  };
  sweep.map = map;
  return sweep;
}

/** The colours a background takes over the levers: a token, or a role tint laid over a surface. */
export function bgSweep(sweep, spec, tints = {}) {
  if (typeof spec === 'string') return sweep(spec);
  const tint = tints[spec.mixRole] || parseColorToRgb(resolveToken(sweep.map, spec.token));
  return sweep(spec.over).map((e) => ({ ...e, rgb: e.rgb.map((v, i) => Math.round(tint[i] * spec.pct + v * (1 - spec.pct))) }));
}

/** Lowest ratio of luminance Y against a group, divided by the group's minimum. (>= 1 passes.) */
export function lumMargin(Y, groups, scale = 1) {
  let worst = Infinity;
  for (const { min, lums } of groups) {
    let lo = 0;
    let hi = lums.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lums[mid] < Y) lo = mid + 1;
      else hi = mid;
    }
    for (const i of [lo - 1, lo]) {
      if (i < 0 || i >= lums.length) continue;
      const m = ratioOfLums(Y, lums[i]) / (min * scale);
      if (m < worst) worst = m;
    }
  }
  return worst;
}

const HUES = Array.from({ length: Math.round(360 / HUE_STEP) }, (_, i) => i * HUE_STEP);

function seedOf(spec, map, solved) {
  if (typeof spec === 'string' && spec.startsWith('@')) {
    const s = solved[spec.slice(1)];
    if (!s) throw new Error(`seed ${spec}: that role is not solved (yet)`);
    return { l: s.l, c: s.c, h: s.h };
  }
  if (typeof spec === 'string') {
    const name = `--imp-${spec}`;
    const rgb = parseColorToRgb(resolveToken(map, name));
    const [l, c, h] = rgb8ToOklch(rgb);
    return { l, c, h, token: name, rgb };
  }
  if (Array.isArray(spec)) return { l: spec[0], c: spec[1], h: spec[2] };
  if (spec && spec.from) {
    const s = solved[spec.from];
    if (!s) throw new Error(`seed from ${spec.from}: that role is not solved (yet)`);
    return { l: s.l + (spec.dl || 0), c: s.c, h: s.h, tintChroma: spec.tintChroma, tintL: s.tintL !== undefined ? s.tintL + (spec.dl || 0) : undefined };
  }
  if (spec && Array.isArray(spec.oklch)) {
    return { l: spec.oklch[0], c: spec.oklch[1], h: spec.oklch[2], tintChroma: spec.tintChroma };
  }
  throw new Error(`unreadable seed: ${JSON.stringify(spec)}`);
}

function solveRole(role, seed, sweep, extra, tints = {}) {
  const groups = sweep.groups(role.bgs, tints);
  const ok = (rgb, scale = 1) => lumMargin(lumOf(rgb), groups, scale) >= 1 && extra.every((f) => f(rgb));
  // a seed that already passes stays put; one that must move stops SOLVE_MARGIN inside
  const seedOk = ok(serialize(seed.l, seed.c, seed.h).rgb);
  const neutral = solveLightness(seed, (rgb) => ok(rgb, seedOk ? 1 : SOLVE_MARGIN));
  if (!neutral) return null;
  if (!role.tinted) {
    const same = seed.token && seed.rgb && seed.rgb.every((v, i) => v === neutral.rgb[i]);
    return { ...neutral, value: same ? `var(${seed.token})` : neutral.css };
  }
  // the tinted endpoint: one L that holds at every hue with the input's tint chroma
  const tc = round(seed.tintChroma ?? 0.03, 4);
  const tinted = solveL(seed.tintL ?? neutral.l, (L) => {
    const l = round(Math.min(1, Math.max(0, L)), 4);
    for (const hue of HUES) {
      if (!inGamut(l, tc, hue)) return null;
      if (!ok(oklchToRgb8(l, tc, hue), TINT_MARGIN)) return null;
    }
    return { l };
  });
  if (!tinted) return null;
  const value = `color-mix(in srgb, ${neutral.css}, oklch(${tinted.l.toFixed(4)} ${tc.toFixed(4)} var(--imp-surface-hue, 285.8)) calc(clamp(0, var(--imp-surface-tint, 0), 1) * 100%))`;
  return { ...neutral, tintL: tinted.l, value };
}

/**
 * Solve one theme's roles from its input spec (role key -> seed). Returns the
 * declarations to write ([token, value]), the solved colours and a report.
 */
export function solveTheme(spec, sweep) {
  const map = sweep.map;
  const nearBlack = parseColorToRgb(resolveToken(map, '--imp-gray-950'));
  const solved = {};
  const groupDone = {};
  const decls = [];
  const report = [];
  const failures = [];
  for (const role of ROLES) {
    if (!(role.key in spec)) continue;
    let seed;
    try {
      seed = seedOf(spec[role.key], map, solved);
    } catch (e) {
      failures.push(`${role.token}: ${e.message}`);
      continue;
    }
    const extra = [];
    if (role.on) extra.push((rgb) => Math.max(contrast(rgb, WHITE), contrast(rgb, nearBlack)) >= TEXT);
    if (role.group) {
      const prior = groupDone[role.group] || [];
      extra.push((rgb) => prior.every((p) => deltaEOK(rgb, p) >= DISTINCT_MIN));
    }
    const tints = Object.fromEntries(Object.entries(solved).map(([k, v]) => [k, v.rgb]));
    const res = solveRole(role, seed, sweep, extra, tints);
    if (!res) {
      failures.push(`${role.token}: no lightness at hue ${seed.h.toFixed(1)} meets the contract`);
      continue;
    }
    solved[role.key] = res;
    if (role.group) (groupDone[role.group] ||= []).push(res.rgb);
    decls.push([role.token, res.value]);
    if (role.on) {
      const white = contrast(res.rgb, WHITE) >= contrast(res.rgb, nearBlack);
      decls.push([role.on, white ? WHITE_CSS : NEAR_BLACK_CSS]);
    }
    const seedRgb = seed.rgb || serialize(seed.l, seed.c, seed.h).rgb;
    report.push({ token: role.token, seed: seedRgb, rgb: res.rgb, moved: !seedRgb.every((v, i) => v === res.rgb[i]) });
  }
  return { decls, solved, report, failures };
}

/** Seeds a preset gets from ONE accent colour (the random-accent stress test and accent-only presets). */
export function accentSeeds(theme, [l, c, h]) {
  const cl = (x) => Math.min(0.98, Math.max(0.05, x));
  return theme === 'light'
    ? { primary: [l, c, h], primaryHover: [cl(l - 0.07), c, h], accent: [l, c, h], info: [l, c, h], accentFill: '@accent', infoFill: '@info', focusRing: '@primary' }
    : { primary: [l, c, h], primaryHover: [cl(l - 0.07), c, h], accent: [cl(l + 0.12), c, h], info: [cl(l + 0.18), c * 0.8, h], accentFill: '@accent', infoFill: '@info', focusRing: '@primary' };
}
