# Cisco AI Prompt Navigator

A zero-build, print-safe **Cisco Magnetic / OneCD UI** web portal for Cisco **MyAgent** (`circuitpulse@webex.bot`) AI workflows.

Live at **`https://nav.yappit.org/`**.

## Key Capabilities

1. **Cisco Magnetic / OneCD Dual-Theme Design (`onecd-dark` + Next-Gen SCC `onecd-light`):**
   - Zero runtime CSS/icon CDNs — pure `styles/magnetic-onecd-theme.css` + `styles/app.css` + local 1.6px SVG icons (`js/icons.js`) + curly-brackets `{ }` favicon (`assets/favicon.svg`).
   - Hybrid collapsible left rail (`252px` inline role accordion ↔ `74px` icon+caption rail with floating SCC flyout + full-label mobile drawer) and print-safe Light fallback.

2. **Native `<dialog>` `blur(60px)` Prompt Builder & Webex Handoff:**
   - Freeform parameter substitution with live amber/dashed syntax preview, `Esc`/backdrop dismissal, and focus restoration.
   - One-click **Copy Prompt** and **Copy & Open Webex** (`webexteams://im?email=circuitpulse@webex.bot`).

3. **Centralized Team Feedback & First-Party Analytics (Cloudflare Workers):**
   - Per-prompt feedback + **Suggest Prompt** routing to a team Webex Space via `POST /api/feedback` (`worker/prompt-feedback.js`).
   - Ad-blocker-proof, zero-PII first-party telemetry via `POST /api/e` (`worker/prompt-events.js`) forwarding to GA4 (`properties/566098578` · `G-TYGPY7VR7K`) for Looker Studio dashboards.

4. **In-Browser Library Manager (CRUD + JSON Portability):**
   - Dedicated `Library` view with Add/Edit `<dialog>`, JSON Export/Import (merge or replace), Pinned favorites, and factory reset persisted in `localStorage`.
