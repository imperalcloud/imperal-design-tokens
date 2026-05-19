# @imperal/design-tokens

Shared DUI design tokens between `panel.imperal.io`, `imperal.io`, and future surfaces.

## Source of truth

The canonical `tokens.css` lives in `imperal-panel/src/styles/tokens.css` on `whm-strapi-master:/opt/imperal-panel/`. This repo is a mirror, kept in sync via a GitHub Action in `imperal-panel` (planned, not yet wired — see plan Task 10).

## Usage (Tailwind v4)

In your `app/layout.tsx`:

```ts
import '@imperal/design-tokens/tokens.css';
```

In your global CSS:

```css
@import "tailwindcss";
@theme inline {
  /* Tailwind v4 reads CSS variables from tokens.css automatically */
}
```

## Versioning

- **Patch** bump: every sync from `imperal-panel` (additive or whitespace).
- **Minor** bump: token semantics change (renamed variable).
- **Major** bump: token removal.

## Status (2026-05-19)

- Mirror of `imperal-panel` tokens.css at version 0.1.0 (initial extract, 492 lines)
- Not yet published to GitHub Packages (operator-deferred)
- Sync GitHub Action in `imperal-panel` not yet wired (plan Task 10)

Consumers should use a local `file:` path during development:

```json
"@imperal/design-tokens": "file:../imperal-design-tokens"
```
