# @imperal/design-tokens

Canonical design-token source for Imperal declarative UI surfaces.

## Source of truth

This repository is the source of truth. The Imperal Panel, `@imperal/ui-kit`, docs, and other surfaces must consume these files rather than maintain copies.

During local development consumers use a local `file:` dependency. Registry publication is intentionally deferred.

## Files

- `tokens.css` — primitive, semantic, theme, density, motion, and component tokens.
- `semantic-utilities.css` — shared semantic utility classes consumed by DUI components.
- `theme-bridge.css` — compatibility bridge for host-surface variables.
- `index.css` — imports all three files.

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
