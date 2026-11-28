# BMail (BigoviMail)

Restyle Gmail compose drafts into clean, email-safe HTML offline or with rotating AI models and keys.

Made by [Bigovi](https://fouadess04.github.io/me).

## Highlights

- **Two Design Modes**:
  - **Bigovi Mail Design**: Fixed editorial typography, card modules, CTA buttons, and signature—the AI only selects block structure while keeping your original words and links intact.
  - **Custom HTML**: Free-form inline-styled table HTML guided by your style direction.
- **OpenRouter Model Lookup & Key-Aware Auto-Select**:
  - Browse and filter 200+ live OpenRouter models (`Free $0`, `JSON`, `Low-cost`, context size) directly in the Popup or Settings dashboard.
  - **Smart Auto-Select** inspects your OpenRouter key tier (`/api/v1/key`) and automatically builds a rotation queue of top live `:free` models (+ `openrouter/free`) or fast balanced models—and self-heals at runtime on `402` or `404` responses.
- **Round-Robin Rotation & Cross-Provider Failover**:
  - Add multiple API keys and models for **OpenRouter** and **Gemini**. Consecutive generations rotate across your pool and automatically fail over across keys, models, and backup provider before ever failing.
- **Non-Blocking Guardrails with Warning Toasts**:
  - Unset parameters (empty model list, missing primary key when backup key exists, blank custom style) and soft checks (tables/images in draft, wording retention ratio, or omitted links) automatically fall back or preserve elements, insert the result with one-click **Undo**, and display an amber warning toast.

## Setup

### Chrome / Edge / Brave
1. Open `chrome://extensions` → enable **Developer mode** → click **Load unpacked** and select this folder.
2. Click the **Gmail Restyle** toolbar icon (or open **Extension options**) → paste one or more OpenRouter or Gemini API keys.
3. For OpenRouter, click **Auto-select** (or **Lookup** to pick specific models). Changes save automatically.
4. Open Gmail, write a draft in Compose, and click the circular sparkle button (`✦`) in the compose corner.

### Firefox (121+)
1. Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `manifest.json`.
2. In `about:addons` → **Gmail Restyle** → **Permissions**, allow `mail.google.com`, `openrouter.ai`, and `generativelanguage.googleapis.com`.
3. Configure your keys in the Popup or Preferences page, open a Gmail compose draft, and click `✦`.

### Safari
```bash
xcrun safari-web-extension-converter /path/to/BMail-ext --app-name "Gmail Restyle" --macos-only
```
