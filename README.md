# @imperal/design-tokens

Canonical design-token source for Imperal declarative UI surfaces.

## Source of truth

This repository is the source of truth. The Imperal Panel, `@imperal/ui-kit`, docs, and other surfaces must consume these files rather than maintain copies.

During local development consumers use a local `file:` dependency. Registry publication is intentionally deferred.

## Files

- `tokens.css` — primitive, semantic, theme, density, motion, surface-tint (5th lever), terminal (`--imp-term-*`), and component tokens.
- `semantic-utilities.css` — shared semantic utility classes consumed by DUI components.
- `theme-bridge.css` — compatibility bridge for host-surface variables.
- `presets/panel.css`, `presets/desktop.css`, `presets/site.css` — starter presets restricted to the 5 canonical levers (`accent`, `density`, `radius`, `font-heading`, `surface hue/tint`).
- `index.css` — imports `tokens.css`, `semantic-utilities.css`, and `theme-bridge.css`.

## Presets (5 levers)

Presets may only configure five levers (enforced by `npm test` / `scripts/check-contrast.mjs`):

1. **Accent:** `--imp-color-primary`, `--imp-color-primary-hover`, `--imp-color-accent`, `--imp-color-text-on-primary`, `--imp-color-text-on-primary-hover`
2. **Density:** `--imp-density-factor` (`0.80..1.20`)
3. **Radius:** `--imp-radius-scale` (`0.50..1.50`)
4. **Heading font:** `--imp-font-heading`
5. **Surface tint:** `--imp-surface-hue` (`0..360`), `--imp-surface-tint` (`0..1`) — implemented via `color-mix(in srgb, <canonical base literal>, oklch(L Cmax hue) calc(clamp(0, tint, 1) * 100%))` so `tint = 0` preserves every base HEX verbatim while `tint = 1` keeps WCAG AA contrast across all 360° hues.

Import a preset after the base tokens:

```css
@import "@imperal/design-tokens";
@import "@imperal/design-tokens/presets/site.css";
```

## Usage

```css
@import "@imperal/design-tokens";
```

Or import individual layers:

```css
@import "@imperal/design-tokens/tokens.css";
@import "@imperal/design-tokens/semantic-utilities.css";
@import "@imperal/design-tokens/theme-bridge.css";
```

## Versioning

- Patch: additive fixes that preserve token semantics.
- Minor: compatible additions or deliberate semantic changes.
- Major: token removal or incompatible renaming.
