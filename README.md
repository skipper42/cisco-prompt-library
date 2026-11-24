# Cisco AI Prompt Navigator

A zero-build, dual-theme **Cisco Magnetic / OneCD UI** web application for Cisco internal AI workflows:
- **Circuit AI Chat** (`enterprise-chat-ai@webex.bot`)
- **My Agent** (`circuitpulse@webex.bot`)

Live at **`https://yappit.org/cisco-prompt-library/`** (with `https://git2.yappit.org/` 301-redirected).

## Key Capabilities

1. **Cisco Magnetic / OneCD Dual-Theme Design (`onecd-dark` & Next-Gen SCC `onecd-light`):**
   - Zero runtime CSS/icon CDNs — native CSS Custom Properties (`styles/magnetic-onecd-theme.css` + `styles/app.css`) and local 1.5px inline SVG icons (`js/icons.js`).
   - 3-layer atmospheric top-left glow, specular frosted cards, and `blur(60px)` slide-over drawers and modals.

2. **Hybrid Collapsible Left Rail:**
   - **Account Executive Spotlight** (14 high-leverage sales prompts), **Catalog** (inline nested role accordion when expanded; floating SCC flyout menu when collapsed to `74px`), **Pinned** favorites, and a dedicated **Library Manager** view.
   - Responsive off-canvas mobile navigation drawer (`<= 900px`).

3. **Slide-Over Prompt Builder Drawer & Webex Handoff:**
   - Freeform text and textarea inputs for every `{variable_name}` placeholder (zero dropdowns) with live syntax-highlighted preview.
   - One-click **Copy Prompt** and **Copy & Open Webex** (`webexteams://im?email=...`).

4. **Single Compact Toolbar & Frosted Filters Popover:**
   - Global search (`Cmd/Ctrl + K`), Bot segmented pills (`All Bots`, `Circuit AI`, `My Agent`), and a frosted **Filters** popover for **Category** and **Connector** facets with dismissible active chips.

5. **In-Browser Library Manager (CRUD + JSON Portability):**
   - Add, edit, delete, export `.json`, import `.json` (merge or replace), pin favorites, and restore factory defaults — persisted in `localStorage`.

## Project Structure

```
apps/cisco-prompt-library/
├── index.html                        # Semantic HTML5 shell & Magnetic layout
├── styles/
│   ├── magnetic-onecd-theme.css      # Cisco Magnetic / OneCD Dark & Light tokens
│   └── app.css                       # Zero-build layout, rail, drawer & cards
├── js/
│   ├── app.js                        # Workspace controller, hybrid rail & filters
│   ├── icons.js                      # Local 1.5px Lucide-style inline SVG icons
│   ├── prompts-store.js              # LocalStorage store, favorites & JSON I/O
│   ├── prompt-builder.js             # Slide-over drawer & live variable preview
│   ├── editor.js                     # Dedicated Library Manager view & editor
│   └── webex.js                      # Webex protocol handoff, clipboard & toasts
├── data/
│   └── default-prompts.json          # 53 curated Cisco prompts (14 AE Spotlight)
├── assets/
│   ├── favicon.svg                   # Custom domain SVG favicon
│   ├── cisco-logo.svg                # Cisco bridge logo
│   └── cisco-logo.png                # Fallback logo
└── README.md
```

## Local Preview

```bash
cd apps/cisco-prompt-library
python3 -m http.server 8080
```
Open `http://localhost:8080`.
