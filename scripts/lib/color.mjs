/**
 * Colour math for @imperal/design-tokens: OKLCH <-> sRGB, gamut mapping by chroma
 * only, the exact CSS serialization the generator writes, WCAG 2.x contrast and
 * the OKLab distance used for categorical colours.
 *
 * Everything that decides a token works on the SERIALIZED colour: the numbers are
 * rounded exactly as they are written into CSS, then turned into 8-bit sRGB, and
 * only then measured. A colour is never judged by float64 values it will not have.
 */

export const L_DECIMALS = 4;
export const C_DECIMALS = 4;
export const H_DECIMALS = 2;

export const round = (x, d) => Number(x.toFixed(d));

function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(v) {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055;
}

/** OKLCH -> linear sRGB (unclamped). */
export function oklchToLinear(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

const GAMUT_EPS = 1e-5;

export function inGamut(L, C, H) {
  return oklchToLinear(L, C, H).every((v) => v >= -GAMUT_EPS && v <= 1 + GAMUT_EPS);
}

/** OKLCH -> 8-bit sRGB, the way a browser paints an in-gamut colour. */
export function oklchToRgb8(L, C, H) {
  return oklchToLinear(L, C, H).map((v) => Math.round(linearToSrgb(Math.min(1, Math.max(0, v))) * 255));
}

export function rgb8ToOklab([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map((v) => srgbToLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

export function rgb8ToOklch(rgb) {
  const [L, a, b] = rgb8ToOklab(rgb);
  const C = Math.hypot(a, b);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, C < 1e-4 ? 0 : H];
}

export function hexToRgb8(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgb8ToHex(rgb) {
  return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** WCAG 2.x relative luminance of an 8-bit sRGB colour. */
export function relLum([r, g, b]) {
  return [r, g, b]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((acc, v, i) => acc + [0.2126, 0.7152, 0.0722][i] * v, 0);
}

export function ratioOfLums(y1, y2) {
  return (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05);
}

export function contrast(a, b) {
  return ratioOfLums(relLum(a), relLum(b));
}

/** Euclidean distance in OKLab (ΔE_OK, 0..~1). */
export function deltaEOK(a, b) {
  const [L1, a1, b1] = rgb8ToOklab(a);
  const [L2, a2, b2] = rgb8ToOklab(b);
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2);
}

/**
 * The colour exactly as the generator writes it: L/C/H rounded to the CSS
 * precision, chroma (and only chroma) lowered until the ROUNDED colour is inside
 * sRGB. Returns { l, c, h, css, rgb }.
 */
export function serialize(L, C, H) {
  const l = round(Math.min(1, Math.max(0, L)), L_DECIMALS);
  const h = round(((H % 360) + 360) % 360, H_DECIMALS);
  let c = round(Math.max(0, C), C_DECIMALS);
  if (!inGamut(l, c, h)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(l, mid, h)) lo = mid;
      else hi = mid;
    }
    c = Math.floor(lo * 10 ** C_DECIMALS) / 10 ** C_DECIMALS;
    while (c > 0 && !inGamut(l, c, h)) c = round(c - 10 ** -C_DECIMALS, C_DECIMALS);
  }
  const css = `oklch(${l.toFixed(L_DECIMALS)} ${c.toFixed(C_DECIMALS)} ${h.toFixed(H_DECIMALS)})`;
  return { l, c, h, css, rgb: oklchToRgb8(l, c, h) };
}

/**
 * Minimal-move lightness search. test(L) returns a result for an acceptable L or
 * null. Starting at l0, walk outwards in both directions (coarse steps), bisect
 * back to the boundary of the first acceptable region found on each side, and
 * keep whichever side moved less.
 */
export function solveL(l0, test, { coarse = 0.01 } = {}) {
  const first = test(l0);
  if (first) return first;
  let best = null;
  for (const dir of [1, -1]) {
    let prev = l0;
    let found = null;
    for (let k = 1; ; k++) {
      let L = l0 + dir * coarse * k;
      const last = dir > 0 ? L >= 1 : L <= 0;
      if (last) L = dir > 0 ? 1 : 0;
      if (test(L)) {
        let bad = prev;
        let good = L;
        for (let i = 0; i < 24; i++) {
          const mid = (bad + good) / 2;
          if (test(mid)) good = mid;
          else bad = mid;
        }
        found = { res: test(good), dist: Math.abs(good - l0) };
        break;
      }
      if (last) break;
      prev = L;
    }
    if (found && found.res && (!best || found.dist < best.dist)) best = found;
  }
  return best ? best.res : null;
}

/** solveL over the serialized colour of a fixed hue and (gamut-capped) chroma. */
export function solveLightness({ l, c, h }, ok, opts) {
  return solveL(l, (L) => {
    const s = serialize(L, c, h);
    return ok(s.rgb) ? s : null;
  }, opts);
}
