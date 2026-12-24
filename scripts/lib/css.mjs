/**
 * The CSS reader shared by scripts/check-contrast.mjs and scripts/generate-tokens.mjs:
 * finds the theme blocks, resolves var() chains and evaluates clamp(), calc(),
 * oklch(), hsl(), hex and color-mix(in srgb, ...). (The evaluator is the v0.4.2
 * gate's, lifted unchanged, so both scripts judge exactly the same CSS.)
 */

export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

export function extractVars(block) {
  const vars = {};
  const clean = stripComments(block);
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(clean)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

export function findBlockRange(source, marker, optional = false) {
  const idx = source.indexOf(marker);
  if (idx === -1) {
    if (optional) return null;
    throw new Error(`Missing CSS block: ${marker}`);
  }
  const open = source.indexOf('{', idx);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return { start: open + 1, end: i };
    }
  }
  throw new Error(`Unclosed CSS block: ${marker}`);
}

export function findBlock(source, marker, optional = false) {
  const r = findBlockRange(source, marker, optional);
  return r ? source.slice(r.start, r.end) : '';
}

export const MARKERS = {
  root: ':root {',
  light: ':root[data-theme="light"]',
  dark: ':root,\n:root[data-theme="dark"],\n[data-theme="dark"]',
  media: '@media (prefers-color-scheme: dark)',
  osDark: ':root:not([data-theme])',
  surfaceDark: ':root[data-theme="light"] [data-surface="dark"]',
};

/** Range of one theme block; osDark is the :root:not([data-theme]) inside the media query. */
export function themeBlockRange(source, key, optional = false) {
  if (key !== 'osDark') return findBlockRange(source, MARKERS[key], optional);
  const media = findBlockRange(source, MARKERS.media, optional);
  if (!media) return null;
  const inner = findBlockRange(source.slice(media.start, media.end), MARKERS.osDark, optional);
  return inner ? { start: media.start + inner.start, end: media.start + inner.end } : null;
}

/** { root, light, dark, osDark } custom properties declared by one CSS file. */
export function fileBlocks(source, optional = false) {
  const get = (key) => {
    const r = themeBlockRange(source, key, optional);
    return r ? extractVars(source.slice(r.start, r.end)) : {};
  };
  const blocks = { root: get('root'), light: get('light'), dark: get('dark'), osDark: get('osDark') };
  // a fixed-dark island inside a light page (presets/site.css); only an optional preset has it
  if (optional) blocks.surfaceDark = get('surfaceDark');
  return blocks;
}

/** The light theme with a preset's [data-surface="dark"] island applied (null when the preset has none). */
export function surfaceDarkMap(baseCss, presetCss) {
  const p = fileBlocks(presetCss, true);
  if (!p.surfaceDark || !Object.keys(p.surfaceDark).length) return null;
  const base = fileBlocks(baseCss);
  return { ...base.root, ...base.light, ...p.root, ...p.light, ...p.surfaceDark };
}

/** Theme maps for tokens.css alone, or tokens.css + one preset. */
export function themeMaps(baseCss, presetCss = '') {
  const base = fileBlocks(baseCss);
  const p = presetCss ? fileBlocks(presetCss, true) : { root: {}, light: {}, dark: {}, osDark: {} };
  return {
    light: { ...base.root, ...base.light, ...p.root, ...p.light },
    dark: { ...base.root, ...base.dark, ...p.root, ...p.dark },
    osDark: { ...base.root, ...base.osDark, ...p.root, ...p.osDark },
  };
}

export function splitTopLevelArgs(str) {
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

export function findMatchingParen(str, openIdx) {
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

export function resolveVarsInExpr(map, expr, seen = new Set()) {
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

export function resolveToken(map, name, seen = new Set()) {
  if (seen.has(name)) throw new Error(`Circular token reference: ${name}`);
  const val = map[name];
  if (val === undefined) throw new Error(`Missing token: ${name}`);
  const nextSeen = new Set(seen);
  nextSeen.add(name);
  return resolveVarsInExpr(map, val, nextSeen);
}

export function evalNumericExpr(raw) {
  let s = raw.trim();
  while (s.includes('clamp(')) {
    const idx = s.indexOf('clamp(');
    const close = findMatchingParen(s, idx + 5);
    const args = splitTopLevelArgs(s.slice(idx + 6, close)).map((a) => evalNumericExpr(a));
    if (args.length !== 3) throw new Error(`Invalid clamp() in: ${raw}`);
    const val = Math.min(Math.max(args[1], args[0]), args[2]);
    s = s.slice(0, idx) + String(val) + s.slice(close + 1);
  }
  while (s.includes('calc(')) {
    const idx = s.indexOf('calc(');
    const close = findMatchingParen(s, idx + 4);
    const inner = evalNumericExpr(s.slice(idx + 5, close));
    s = s.slice(0, idx) + String(inner) + s.slice(close + 1);
  }
  const cleaned = s.replace(/%/g, '').trim();
  if (!/^[\d.+\-*/()\seE]+$/.test(cleaned)) {
    throw new Error(`Unsupported numeric expression: ${raw}`);
  }
  const value = Function(`"use strict"; return (${cleaned});`)();
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new Error(`NaN numeric expression: ${raw}`);
  }
  return value;
}

function linearToSrgb(c) {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055;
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
  return [linearToSrgb(rLin) * 255, linearToSrgb(gLin) * 255, linearToSrgb(bLin) * 255];
}

export function parseColorToRgbFloat(raw) {
  const s = raw.trim().toLowerCase();

  if (s.startsWith('color-mix(')) {
    const close = findMatchingParen(s, 9);
    const args = splitTopLevelArgs(s.slice(10, close));
    if (args.length !== 3) throw new Error(`Unsupported color-mix(): ${raw}`);
    if (args[0].replace(/\s+/g, ' ') !== 'in srgb') {
      throw new Error(`Unsupported color-mix color space "${args[0]}" in: ${raw}`);
    }
    const parseSide = (part) => {
      const trimmed = part.trim();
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
    return [0, 1, 2].map((i) => left.color[i] * w1 + right.color[i] * w2);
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

export function parseColorToRgb(raw) {
  return parseColorToRgbFloat(raw).map((v) => Math.round(v));
}

export function tokenRgb(map, name) {
  return parseColorToRgb(resolveToken(map, name));
}

/**
 * Every colour a token takes over the live levers: hue 0..355 (hueStep) x
 * surface-tint 0..1 (tintStep). color-mix(in srgb) is linear in the tint weight,
 * so the token is resolved at tint 0 and tint 1 per hue and mixed numerically for
 * every step in between, then rounded to 8 bits as painted. Same order for every
 * token, so sweeps of two tokens pair up index by index.
 */
export function sweepToken(map, name, { hueStep = 5, tintStep = 0.01 } = {}) {
  const out = [];
  const steps = Math.round(1 / tintStep);
  for (let hue = 0; hue < 360; hue += hueStep) {
    const a = parseColorToRgbFloat(resolveToken({ ...map, '--imp-surface-hue': String(hue), '--imp-surface-tint': '0' }, name));
    const b = parseColorToRgbFloat(resolveToken({ ...map, '--imp-surface-hue': String(hue), '--imp-surface-tint': '1' }, name));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      out.push({ hue, tint: Number(t.toFixed(4)), rgb: [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) });
    }
  }
  return out;
}
