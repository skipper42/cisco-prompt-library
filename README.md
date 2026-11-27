# Cisco AI Prompt Navigator

A zero-build, print-safe **Atlas Design System** web portal for Cisco internal AI workflows:
- **Circuit AI Chat** (`enterprise-chat-ai@webex.bot`)
- **My Agent** (`circuitpulse@webex.bot`)

Live at **`https://nav.yappit.org/`** (`https://git2.yappit.org/` and `https://yappit.org/cisco-prompt-library/` 301-redirect here).

## Key Capabilities

1. **Atlas Design System (Light-First, Screen-Only Dark, Print-Safe):**
   - Zero runtime CSS/icon CDNs — pure `styles/atlas-theme.css` + `styles/app.css` + local 1.6px SVG icons (`js/icons.js`).
   - Edge-to-edge horizontal Atlas topbar (`Spotlight` · `Catalog` · `Pinned` · `Library`), rounded workspace container, keyboard roving-`tabIndex` Role tabs, and clean `@media print` Light export.

2. **Native `<dialog>` Slide-Over Prompt Builder & Webex Handoff:**
   - Freeform parameter substitution with live amber/dashed syntax preview, `Esc`/backdrop dismissal, and focus restoration.
   - One-click **Copy Prompt** and **Copy & Open Webex** (`webexteams://im?email=...`).

3. **Centralized Team Feedback & Prompt Suggestions (Cloudflare Worker → Webex):**
   - Per-prompt feedback (on every card and inside the Builder drawer) plus a topbar **Suggest Prompt** button.
   - Submits JSON to `POST https://nav.yappit.org/api/feedback`, handled by a \$0 Cloudflare Worker (`worker/prompt-feedback.js`) with an encrypted `WEBEX_WEBHOOK_URL` secret (never stored in git).

4. **In-Browser Library Manager (CRUD + JSON Portability):**
   - Dedicated `Library` tab with Add/Edit `<dialog>`, JSON Export/Import (merge or replace), Pinned favorites, and factory reset persisted in `localStorage`.

## Local Preview

```bash
cd apps/cisco-prompt-library
python3 -m http.server 8080
```
Open `http://localhost:8080`.
