/**
 * Writes the @generated regions: inputs/<name>.json (numbers only) -> the role
 * declarations of its target CSS (tokens.css or presets/<name>.css), light into
 * the light block, dark into BOTH the explicit dark block and the
 * prefers-color-scheme twin. Everything outside a region is left as written,
 * except hand-written declarations of a generated token in the same block,
 * which are removed (the region is their one home).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { splitTopLevelArgs, themeBlockRange, themeMaps } from './css.mjs';
import { solveTheme, sweepCache } from './roles.mjs';

const BEGIN = '/* @generated begin';
const END = '/* @generated end */';

export function loadInputs(root) {
  const dir = resolve(root, 'inputs');
  if (!existsSync(dir)) return [];
  const list = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ rel: `inputs/${f}`, input: JSON.parse(readFileSync(resolve(dir, f), 'utf8')) }));
  // tokens.css first: presets are judged on top of the base it produces
  return list.sort((a, b) => (a.input.target === 'tokens.css' ? -1 : b.input.target === 'tokens.css' ? 1 : a.rel.localeCompare(b.rel)));
}

export function writeRegion(css, key, decls, inputRel) {
  const r = themeBlockRange(css, key);
  if (!r) throw new Error(`no ${key} block to write into`);
  let body = css.slice(r.start, r.end);
  const at = body.indexOf(BEGIN);
  if (at !== -1) {
    const lineStart = body.lastIndexOf('\n', at);
    const endAt = body.indexOf(END, at);
    if (endAt === -1) throw new Error(`unclosed @generated region in the ${key} block`);
    let cut = endAt + END.length;
    while (body[cut] === '\n' || body[cut] === ' ' || body[cut] === '\t') cut++;
    const keepFrom = body.lastIndexOf('\n', cut - 1);
    body = body.slice(0, lineStart) + body.slice(keepFrom);
  }
  for (const [name] of decls) {
    body = body.replace(new RegExp(`^[ \\t]*${name}\\s*:[^;]*;[ \\t]*\\n`, 'gm'), '');
  }
  const indent = (body.match(/\n([ \t]+)--/) || [null, '  '])[1];
  const width = Math.max(...decls.map(([n]) => n.length)) + 2;
  const lines = [
    `${indent}${BEGIN}: scripts/generate-tokens.mjs <- ${inputRel} (edit the input, not these lines) */`,
    ...decls.map(([n, v]) => `${indent}${(n + ':').padEnd(width)}${v};`),
    `${indent}${END}`,
  ];
  const rest = body.replace(/^\s*\n/, '');
  const newBody = `\n${lines.join('\n')}\n\n${rest}`;
  return css.slice(0, r.start) + newBody + css.slice(r.end);
}

/**
 * Pinned colours: calibrated values that are not solved (primitive scales, neutral
 * bases, status/board/diff palettes, brand shell surfaces) live in the input as
 * OKLCH numbers and are written in place, where the token is declared in the
 * block. A plain value is replaced whole; in color-mix(in srgb, <base>, ...) only
 * <base> is replaced, so the surface-tint lever stays as written. "dark" pins
 * both the explicit dark block and its prefers-color-scheme twin.
 */
export const pinnedCss = ([l, c, h]) => `oklch(${l} ${c} ${h})`;

export function writePinned(css, key, token, lch) {
  const r = themeBlockRange(css, key, true);
  if (!r) throw new Error(`pinned ${token}: no ${key} block`);
  const body = css.slice(r.start, r.end);
  const re = new RegExp(`(^|\\n)([ \\t]*${token}\\s*:\\s*)([^;]+);`);
  const m = re.exec(body);
  if (!m) throw new Error(`pinned ${token}: not declared in the ${key} block`);
  const value = m[3].trim();
  let next;
  if (value.startsWith('color-mix(')) {
    const args = splitTopLevelArgs(value.slice('color-mix('.length, -1));
    args[1] = pinnedCss(lch);
    next = `color-mix(${args.join(', ')})`;
  } else {
    next = pinnedCss(lch);
  }
  const at = m.index + m[1].length + m[2].length;
  const newBody = body.slice(0, at) + next + body.slice(at + m[3].length);
  return css.slice(0, r.start) + newBody + css.slice(r.end);
}

/** In memory: [{ rel, input, before, after, report, failures }] for every input file. */
export function generateAll(root) {
  const files = new Map();
  const read = (rel) => (files.has(rel) ? files.get(rel) : readFileSync(resolve(root, rel), 'utf8'));
  const results = [];
  for (const { rel: inputRel, input } of loadInputs(root)) {
    const target = input.target;
    const before = read(target);
    let after = before;
    const report = {};
    const failures = [];
    for (const [block, pins] of Object.entries(input.pinned || {})) {
      const keys = block === 'dark' ? ['dark', 'osDark'] : [block];
      for (const key of keys) {
        for (const [token, lch] of Object.entries(pins)) {
          try {
            after = writePinned(after, key, token, lch);
          } catch (e) {
            if (!(key === 'osDark' && /not declared|no osDark/.test(e.message))) failures.push(`${target}/${key}: ${e.message}`);
          }
        }
      }
    }
    const maps = target === 'tokens.css' ? themeMaps(after) : themeMaps(read('tokens.css'), after);
    for (const theme of ['light', 'dark']) {
      const spec = input.themes && input.themes[theme];
      if (!spec) continue;
      const out = solveTheme(spec, sweepCache(maps[theme]));
      failures.push(...out.failures.map((f) => `${target}/${theme}: ${f}`));
      report[theme] = out.report;
      if (out.failures.length) continue;
      for (const block of theme === 'light' ? ['light'] : ['dark', 'osDark']) {
        after = writeRegion(after, block, out.decls, inputRel);
      }
    }
    files.set(target, after);
    results.push({ rel: target, input: inputRel, before: read(target) === after ? before : before, after, report, failures });
  }
  return results;
}
