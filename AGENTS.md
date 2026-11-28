# AGENTS.md — BMail (BigoviMail) Extension Guide

## Overview
**BMail (BigoviMail)** is a cross-browser Manifest V3 extension (Chrome, Edge, Brave, Firefox 121+, Safari) made by **Bigovi** ([fouadess04.github.io/me](https://fouadess04.github.io/me)).

It transforms Gmail compose drafts into clean, email-safe HTML—working both **offline** (deterministic local theme formatting) and **online with AI** (OpenRouter and Google Gemini).

### Core Capabilities
1. **3-Zone Smart Template Architecture**:
   - **Static Header Zone** (`data-bcr-zone="header"`): Driven deterministically by Gmail's Subject field (`input[name="subjectbox"]`) + optional Eyebrow from config.
   - **Dynamic Content Zone** (`data-bcr-zone="content"`): The only section modified by AI during multi-iteration regeneration.
   - **Static Signature Zone** (`data-bcr-zone="signature"`): Config-driven bottom signature (toggle, sender alt name, image URL, width, optional footer line).
2. **Offline + AI Assisted Modes**:
   - Users can set the default mode to **Offline (Local Theme)** or **AI Assisted (with automatic offline fallback)**.
   - AI supports two functions: **Remake style only** (preserves original wording) and **Reformulate with a tone** (polishes phrasing in a target tone or explicit translation language while keeping facts and links).
   - Once a compose draft has a generated BMail, the `✦` generate button hides and only **Refine ▾** (and multi-step **Undo**) remains—patching *only* the Content Zone in-place using Smart AI Context (original facts/links anchor + current editable content).
3. **Resilient Multi-Key & Model Rotation**:
   - Supports pools of API keys and models for OpenRouter and Gemini, rotating round-robin across generations with automatic failover across keys, models, and backup provider.
   - Live OpenRouter catalog lookup (`/api/v1/models`) + key-tier detection (`/api/v1/key`) for automatic Free (`:free` + `openrouter/free`) vs. Balanced pool selection, plus runtime `402`/`404` self-healing.
4. **Warn-and-Proceed Guardrails**:
   - Unset parameters, tables/images in drafts, omitted links, unknown block types, or low word-keep ratios never abort generation unnecessarily—elements/links are preserved and an amber warning toast with one-click **Undo** is shown.

---

## Project Structure
- `manifest.json` — MV3 cross-browser manifest (`service_worker` for Chrome, `background.scripts` + `browser_specific_settings.gecko` for Firefox).
- `config.js` — Shared classic-script module (`globalThis.BCRConfig`) loaded in background, content script, popup, and options. Handles schema defaults, legacy migration, serialized atomic saves, `storage.onChanged` live sync, and OpenRouter/Gemini catalog lookup & scoring.
- `background.js` — Service worker / background script handling `restyle` (initial & `regenerate: true` Smart AI Context), round-robin rotation, failover, `402`/`404` self-healing, `lookup-models`, `auto-select-openrouter`, and `test-provider`.
- `content.js` — Gmail compose content script. Injects Shadow DOM UI (`✦` circular button with looping SVG spinner and zero loading text, `Refine ▾` tone popover, multi-step `Undo`, multi-variant toasts), 3-zone Bigovi renderer, structural fallback shell detection (survives Gmail stripping `data-*` attributes), and local offline formatter.
- `popup.html` / `popup.css` / `popup.js` — Compact toolbar popup (Generate tab with Offline/AI toggle + instructions; Configure tab with mode, AI function, provider, key/model pools, OpenRouter auto-select & lookup). *Email style* and *Static signature* live in `options.html`, not the popup.
- `options.html` / `options.css` / `options.js` — Full two-column Settings dashboard (Routing, OpenRouter & Gemini pools, Mail Design & Guardrails, Static Signature, About).
- `icons/` — `bm_mark_white.svg` and black-background PNG icons (`16`, `32`, `48`, `128`).
- `scripts/release.mjs` — Zero-dependency CLI tool for bumping version/metadata and building clean release zips in `dist/`.
- `.github/workflows/release.yml` — Free GitHub Actions workflow that builds Chrome, Firefox, Universal, and unsigned macOS Safari `.zip` packages and publishes GitHub Releases on `v*` tags or manual dispatch.

---

## Coding Conventions & Invariants
- **No build bundler required**: All extension files are plain vanilla JS/HTML/CSS. Keep `config.js` as a classic script (`globalThis.BCRConfig`) so it works in Chrome MV3 service workers (`importScripts`), Firefox MV3 background scripts, content scripts, and extension pages.
- **No loading text on icon buttons**: Always use the looping circular SVG spinner (`.bcr-spinner` / `.icon-spin`) without changing button dimensions.
- **Never nest BMail shells**: `findZones(body)` in `content.js` must always detect existing shells both by `data-bcr-shell="1"` and structurally (in case Gmail strips `data-*` attributes).
- **Explicit language/translation prompts**: Respect explicit user translation instructions (e.g. `"make it in french"`) rather than blocking them with `"Never translate"`.
- **Verify before finishing**: Always run `node --check config.js background.js content.js popup.js options.js` after JS edits.

---

## Versioning & Packaging Tool (Mandatory on Major Edits)
Whenever you add a feature, make a major edit, or prepare a release, use `scripts/release.mjs` to update `manifest.json` metadata and generate clean distribution zips in `dist/` (which is gitignored):

```bash
# Bump patch version (0.2.0 -> 0.2.1) for bugfixes and package zips
node scripts/release.mjs --bump patch --package

# Bump minor version (0.2.0 -> 0.3.0) for new features / major edits and package zips
node scripts/release.mjs --bump minor --package

# Bump major version (0.2.0 -> 1.0.0) or set an explicit version
node scripts/release.mjs --bump major --package
node scripts/release.mjs --bump 0.4.0 --package

# Update optional manifest metadata alongside packaging
node scripts/release.mjs --bump minor --description "Updated description" --package

# Package current version without bumping
node scripts/release.mjs --package
```

### Triggering a Free GitHub Release (Chrome + Firefox + Safari)
1. Bump version & verify locally: `node scripts/release.mjs --bump minor --package`
2. Commit and push with a matching `v<version>` tag:
   ```bash
   git add -A && git commit -m "release: v0.3.0" && git tag v0.3.0 && git push origin main --tags
   ```
3. GitHub Actions (`.github/workflows/release.yml`) automatically builds Chrome, Firefox, Universal, and unsigned macOS Safari `.zip` artifacts and attaches them to a GitHub Release for manual distribution.
