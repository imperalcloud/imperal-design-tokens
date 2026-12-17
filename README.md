<div align="center">

# 🐝 Imperal Design Tokens (`@imperal/design-tokens`)

### Part of Imperal - The Ecosystem for AI, Agents, and People

**One source of colors, type, spacing, motion and themes for every Imperal surface: the web workspace, the UI kit, the site, the docs, the desktop and mobile.**

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![CSS](https://img.shields.io/badge/CSS-custom%20properties-264de4?logo=css3&logoColor=white)](tokens.css)
[![Release](https://img.shields.io/github/v/tag/imperalcloud/imperal-design-tokens?label=release&color=FFB800)](https://github.com/imperalcloud/imperal-design-tokens/tags)
[![Imperal Ecosystem](https://img.shields.io/badge/Imperal-Ecosystem-FFB800)](https://imperal.io)

[UI Kit](https://github.com/imperalcloud/imperal-ui-kit) · [Imperal Panel](https://github.com/imperalcloud/imperal-panel) · [imperal.io](https://imperal.io) · [Documentation](https://docs.imperal.io)

</div>

---

## 🌐 Where it fits

This repository is the single source of truth for Imperal's look. The [Imperal web workspace](https://github.com/imperalcloud/imperal-panel), [`@imperal/ui-kit`](https://github.com/imperalcloud/imperal-ui-kit), [imperal.io](https://imperal.io) and the docs consume these files instead of keeping copies, so one change here reaches every surface people use.

---

## 📦 Installation

Install a tagged release straight from this repository:

```bash
npm install "git+https://github.com/imperalcloud/imperal-design-tokens.git#v0.10.0"
```

---

## 🚀 Usage

```css
@import "@imperal/design-tokens";
```

Or import single layers:

```css
@import "@imperal/design-tokens/tokens.css";
@import "@imperal/design-tokens/semantic-utilities.css";
@import "@imperal/design-tokens/theme-bridge.css";
```

---

## 🗂️ Files

| File | What it holds |
| :--- | :--- |
| `tokens.css` | Primitive, semantic, theme, density, motion, surface-tint, terminal (`--imp-term-*`) and component tokens |
| `semantic-utilities.css` | Shared semantic utility classes used by the UI kit components |
| `theme-bridge.css` | A compatibility bridge for host-surface variables |
| `presets/panel.css`, `presets/desktop.css`, `presets/mobile.css`, `presets/site.css` | Starter presets for each surface |
| `inputs/base.json`, `inputs/site.json` | OKLCH / primitive seeds used by `npm run generate` to solve role colours |
| `index.css` | Imports `tokens.css`, `semantic-utilities.css` and `theme-bridge.css` |

---

## 🎨 Presets: five levers

A preset may set only five levers (checked by `npm test`, which runs `npm run check:generated && npm run check:contrast`):

1. **Accent:** `--imp-color-primary`, `--imp-color-primary-hover`, `--imp-color-accent`, `--imp-color-info`, `--imp-color-focus-ring`, `--imp-color-text-on-primary`, `--imp-color-text-on-primary-hover`
2. **Density:** `--imp-density-factor` (`0.80..1.20`)
3. **Radius:** `--imp-radius-scale` (`0.50..1.50`)
4. **Heading font:** `--imp-font-heading`
5. **Surface tint:** `--imp-surface-hue` (`0..360`), `--imp-surface-tint` (`0..1`), mixed with `color-mix(in srgb, <base>, oklch(L Cmax hue) calc(clamp(0, tint, 1) * 100%))`, so `tint = 0` keeps every base color exactly and `tint = 1` keeps WCAG AA contrast across all 360° hues.

Semantic fills: `.bg-{danger,success,warning,info,accent}` (and `.bg-*-fill`) pair each role's solved `--imp-color-<role>-fill` with its own `--imp-color-text-on-<role>-fill` ink, so a filled button stays readable in every theme; `.button-danger` text uses `--imp-color-danger-soft-ink`, solved against its 16% tint.

Edit numeric seeds in `inputs/*.json` and run `npm run generate` to regenerate the `@generated` role blocks; `npm test` fails if generated blocks are stale, any contrast/ΔE_OK/focus-offset/stress-accent check fails, or a public token name disappears.

Import a preset after the base tokens:

```css
@import "@imperal/design-tokens";
@import "@imperal/design-tokens/presets/site.css";
```

---

## 🔢 Versioning

- **Patch:** additive fixes that keep token meaning.
- **Minor:** compatible additions or deliberate meaning changes.
- **Major:** token removal or incompatible renaming.

---

## 🌐 The Imperal Ecosystem

Imperal is one ecosystem that unites AI, agents, and people. The design tokens give all of it one look.

| Part | What it is | License |
| :--- | :--- | :--- |
| [Imperal Cloud](https://imperal.io) | The platform: accounts, memory, apps and the marketplace | Service |
| [imperal-panel](https://github.com/imperalcloud/imperal-panel) | The open web workspace for people and agents | AGPL-3.0 |
| [Webbee Code](https://github.com/imperalcloud/webbee-code) | The open-source terminal coding agent | GPL-3.0-or-later |
| [imperal-mcp](https://github.com/imperalcloud/imperal-mcp) | Memory, a code map, undo and a fact check for Claude Code, Cursor, Codex, Gemini CLI and other MCP clients | GPL-3.0-only |
| [imperal-sdk](https://github.com/imperalcloud/imperal-sdk) | The Python SDK for apps and extensions | AGPL-3.0-only |
| [@imperal/ui-kit](https://github.com/imperalcloud/imperal-ui-kit) | The React renderer for declarative UI | Apache-2.0 |
| **[@imperal/design-tokens](https://github.com/imperalcloud/imperal-design-tokens)** 📍 you are here | Shared design tokens and theme presets | Apache-2.0 |
| [ICNLI](https://icnli.org) | The open protocol of the ecosystem | CC BY-SA 4.0 |

---

## 📜 License

Licensed under the [Apache License, Version 2.0](LICENSE). Report security issues to support@imperal.io.

<div align="center">

**Imperal - The Ecosystem for AI, Agents, and People.**
*Created by Valentin Scerbacov and built at [Imperal](https://imperal.io).* 🐝

</div>
