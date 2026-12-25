# Sightline

**Transparent spatial ASL directly inside diagrams, slides, and exhibits.**

Sightline eliminates Visual Attention Split for Deaf and hard-of-hearing learners, museum visitors, and collaborative teams exploring dense visual material. Instead of isolating American Sign Language inside an opaque corner Picture-in-Picture box disconnected from what it explains, Sightline composites Sign-Speak's live transparent `slg.3` WebRTC avatar directly beside interactive spatial pins over curated museum plates (including a 6-pin NOAA flagship with seeded Deaf+Hearing Pin Q&A threads and interactive animated ASL Gloss walkthroughs on JWST Optics & DNA Replication) or any uploaded `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF`—paired with bidirectional `IRIS 5` continuous signing, `iris.5.gaze` Dual-Pass word diffing, a calm 2-step connecting and post-session receipt lifecycle, true `3:4` mobile portrait signer PiP with centered sightline tether, stage Speed & Mirror controls, Guided Spatial Tours, Legacy PiP saccade measurement, IndexedDB-persisted Deaf Study Studio, dedicated `DeckStoreDO` cloud decks, Classroom Kiosk Mode, ISO QR Mobile Join, `Cmd+K` Command Palette, and zero-JavaScript offline Braille-ready HTML bundles.

- **Live Web App:** https://sightline.quiet-ledger-27a12e8884b5.workers.dev
- **License:** MIT (100% open source)

---

## Visual Showcase

![Sightline v1.5 desktop spatial ASL workspace in API Ready state with transparent signer, spotlight mask, and sightline tether](docs/evidence/desktop-main.png)

| Classroom & Museum Kiosk Mode (`?mode=kiosk`) | Mobile `3:4` Portrait Signer PiP (`360px`–`390px`) |
| :---: | :---: |
| ![Sightline v1.5 Kiosk Mode expanding spatial stage above 72 percent viewport height](docs/evidence/kiosk-mode.png) | ![Sightline v1.5 mobile 3:4 portrait signer PiP with centered tether and above-fold Ask in ASL dock](docs/evidence/mobile-portrait-pip.png) |

---

## Sightline v1.5 Capabilities

| Capability | Implementation |
| --- | --- |
| **6 / 6 Sign-Speak IRIS 5 Modalities** | WebRTC `slg.3.md` double-height RGB+Alpha transparent avatar + `slg.cancel` barge-in, `iris.5.glance` + `iris.5.glimpse` continuous (`slr-continuous` + `SAD` + manual Push-to-Sign), batch `iris.5.gaze` Dual-Pass word diff, live `asr.1` + domain `asr.hint`, karaoke `tts.1`, unmetered `$0 /v1/text/translations` (`EN / ES / KO / FR / ZH`), unmetered `$0 /v1/feedback` (`seg_*`) |
| **Flagship 6-Pin NOAA & Animated JWST/DNA Gloss** | **NOAA Physics** expands to 6 spatial pins (*Return Stroke & Acoustic Shockwave* + *Indoor Conduit & Grounding Safety*) with 2 seeded Deaf+Hearing Pin Q&A threads (`Pin 2` & `Pin 4`), while **JWST Optics** and **DNA Replication** include an interactive animated ASL Gloss walkthrough stepper so 100% of curated decks deliver immediate motion on click |
| **Stage Speed/Mirror & WebGL2 Alpha Fine-Tuner** | Native `628x1024` double-height `slg.3` GPU fragment shader backed by a single shared `matte-kernel.ts` crop/matte kernel, exposing `0.75x / 1x / 1.25x` replay speed and Mirror toggles directly inside the main stage `Avatar` popover alongside an unclipped `Alpha Matte Tuner` (`alphaLow`, `alphaHigh`, `despillStrength`, `Dark Studio` / `Bright PDF` / `21:1 Solid` presets) verified clear of sticky `.subnav` across both `1440x900` and `1280x680` |
| **2-Step Connecting, Receipt & Root ErrorBoundary** | Calm 2-step WebRTC connecting sheet (*Lease & WebGL2 Shader Ready* -> *Sign-Speak WebRTC Connected*, with instant cancel teardown), structured `2x2` `tabular-nums` **Session Receipt** modal on session end (Duration, Signed Segments, Gaze Refinements, Budget Used) with 1-tap bundle export or restart, unclipped auto-scrolled inline confirmation guards for destructive pin/deck actions, and a matte root `AppErrorBoundary` wrapping `<App />` |
| **Mobile `3:4` Portrait PiP & Centered Tether** | Dedicated `3:4` portrait signer PiP (`112x148px` on `390x844`/`360x800`, `>=84x112px` on `360x640`) paired with true `240x320` transparent portrait WebP posters (`0` elbow/hand crop) and a PiP-centered SVG sightline tether (`\|offset\| <= 10px`), keeping `Ask in ASL` above the fold across `390x844`, `360x800`, and `360x640` with `0px` horizontal overflow |
| **Bespoke `@2x` Matte WebP Asset Layer** | Custom `240x240` borderless alpha-transparent WebP emblems (`<= 12 KB` each, explicit dimensions, `CLS = 0`) across live-first JWST/DNA exhibit stages, biometric consent and camera-ready panes, Study mastery states, and session lifecycle headers—paired with pure opaque flat-polarity 5-tier Architectural Matte Obsidian-Slate elevation and self-hosted `Inter` WOFF2 fonts (zero external font requests) |
| **Dedicated `DeckStoreDO` & `BudgetGuardDO` Split** | Dedicated Cloudflare SQLite Durable Object (`DeckStoreDO`) isolating shareable `/?deck=<id>` cloud decks, cryptographic 256-bit `edt_` `editToken` ownership (SHA-256 + constant-time verify), 3-bucket per-IP RPM limits, and atomic orphan Q&A thread pruning—cleanly separated from `BudgetGuardDO` billing/lease and `T+125s` kill-switch enforcement |
| **Multi-Page PDF / SVG / Raster Auto-Pinning** | Single-pass PDF.js rendering with visual PDF thumbnail strip, automatic PDF/SVG text-region and integer Sobel raster hotspot detection, and bulk `AutoPinReviewDialog` approval before applying pins |
| **Guided Spatial ASL Tour & Saccade Comparator** | Zero-rerender DOM progress rail (`scaleX` ref channel) with chapter navigation and barge-in sync, plus a live DOM **Legacy PiP Saccade Comparator** measuring pixel gaze travel savings (up to `-55%` on NOAA Pin 2) |
| **Deaf Study Studio (IndexedDB Persistence)** | Interactive Spatial Pin Check Quiz + ASL Glossary Flashcards with real ASL Gloss cues, `0.5x`–`1.25x` replay speed, Mirror/Repeat controls, and deferred IndexedDB persistence that survives `localStorage` clears and page reloads |
| **Kiosk Mode, ISO QR Join & `Cmd+K` Palette** | Full-focus `?mode=kiosk` presenter mode (`>= 72%` stage share, `Exit Kiosk (Esc)`), zero-dependency ISO/IEC 18004 ECC-M SVG QR placard modal with full 4-module quiet zone, and accessible `Cmd+K` / `Ctrl+K` Command Palette (`role="combobox"`) |
| **Zero-JS Offline HTML Export & 4-Mode WCAG AAA** | Pure HTML5 + CSS `:checked` interactive player (`0` `<script>` tags, embedded exhibit plates, per-pin spotlights, dynamic per-pin multilingual Braille editions `EN / ES / KO / FR / ZH` matching active exhibit pin count), `.vtt` / `.mp3` / `.json` exports, `Aa` `17–32px` zero-overflow scaling, `21:1` Theater Mode, and full 4-mode OS accessibility (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors: active`) |

---

## 5 Curated Exhibits

| Exhibit | Domain & Focus | Spatial Pins | Preview Mode |
| --- | --- | --- | --- |
| **NOAA Physics** | *Atmospheric Lightning Physics & DHH Readiness* | **6 pins:** Charge Separation, Stepped Leader *(seeded Q&A)*, Ground Current Radius, 30-30 & Visual Alert Shelter *(seeded Q&A)*, Return Stroke & Acoustic Shockwave, Indoor Conduit & Grounding Safety | Bundled 18s PD NOAA NWS ASL clip + `3:4` portrait WebP poster |
| **West Wing Plan** | *The White House West Wing Architectural Floorplan* | Oval Office Sightline, Cabinet Room, Roosevelt Room & Reception Desk, Press Briefing Room | Bundled 18s PD White House ASL clip (Leah Katz-Hernandez) + `3:4` portrait WebP poster |
| **ADA 1990** | *U.S. Capitol & ADA 1990 Floor-Speech Civil-Rights Exhibit* | Historic ASL Floor Address, Title II Effective Communication, Title III Public Accommodations, Primary Consideration & Companions | Bundled 18s PD U.S. Senate / C-SPAN ASL clip (Sen. Tom Harkin) + `3:4` portrait WebP poster |
| **JWST Optics** | *James Webb Space Telescope 18-Segment Optical Path* | 18-Segment Gold Primary Mirror, Tripod Secondary Mirror, Aft Optics & ISIM Instruments, 5-Layer Kapton Sunshield | Interactive animated ASL Gloss stepper + live-first Sign-Speak `slg.3` avatar stage |
| **DNA Replication** | *Semi-Conservative DNA Replication Fork* | DNA Helicase & Fork, Leading Strand (DNA Pol III), Lagging Strand & Okazaki Fragments, DNA Ligase Backbone Seal | Interactive animated ASL Gloss stepper + live-first Sign-Speak `slg.3` avatar stage |

Upload any custom `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF` (via **Upload** or drag-and-drop onto the stage) to auto-detect regions, review pins in bulk, annotate, share via `/?deck=<id>`, or scan on mobile with QR Join.

---

## Try It in 60 Seconds (Webcam Optional)

1. **Explore 6-Pin Spatial Anchoring, Stage Speed/Mirror & Live Lifecycle**
   Open the live app, tap **Play ASL** (or **Start Live Session** to step through the 2-step connecting transition), and click **Pin 2 (`Stepped Leader`)** or inspect the seeded Deaf+Hearing Pin Q&A threads on **Pin 2** and **Pin 4**. The exhibit dims to a 35% spotlight, a `1px` sightline connects flush to the Safe-Quadrant transparent signer, and **Avatar** exposes `0.75x / 1x / 1.25x` Speed, Mirror, **Compare Legacy PiP**, and an unclipped **Alpha Matte Tuner** (`alphaLow`, `alphaHigh`, `despillStrength`). End a live session to view your structured `2x2` **Session Receipt** summary.
2. **Switch Exhibits, Step Animated Gloss, Tour, Study, Kiosk, or Jump via `Cmd+K` / `Ctrl+K`**
   Press **`Cmd+K`** (macOS) or **`Ctrl+K`** (Windows/Linux) to switch across all 5 curated exhibits (including the interactive animated ASL Gloss stepper and flush deterministic sightline tethers on **JWST Optics** and **DNA Replication**), jump to any pin or glossary ASL term, open **Deaf Study Studio** (Pin Check Quiz + ASL Glossary Flashcards backed by IndexedDB), launch **Kiosk Mode** (`?mode=kiosk`), or print a **Mobile QR Join** placard.
3. **Ask in ASL, Collaborate in Pin Q&A, and Export Offline**
   Click **Ask in ASL** to enter the Bidirectional signing stage with **zero webcam required** using bundled Public Domain 18-second `640x480` ASL clips streamed via `canvas.captureStream(30)` (or consent to your live camera via `ConsentSheet`). Compare `iris.5.glance` live drafts against `iris.5.gaze` word diffs, verify spoken audio with synchronized karaoke playback, post threaded Q&A directly on pins in **Pin Studio**, share a cryptographic cloud link (`/?deck=<id>`), or export a zero-script offline `.html` player, `.json` deck backup, `.vtt` captions, or timed `.mp3` voiceover.

---

## Architecture & Sign-Speak IRIS 5 Integration

```text
Browser (React 19 + TypeScript + WebGL2 + AppErrorBoundary + Dynamic Engine/CSS/SVG Split + Lazy PDF.js Worker)
 ├── Spatial Stage & Safe-Quadrant Engine
 │    ├── SVG CTM Spotlight + Deterministic 1px Sightline Tether + Legacy PiP Saccade Comparator
 │    ├── WebGL2 Double-Height RGB+Alpha slg.3 Shader (shared matte-kernel.ts) + Stage Speed/Mirror + Alpha Fine-Tuner
 │    ├── Mobile 3:4 Portrait Signer PiP (<=640px, true portrait WebP posters + centered tether) + @2x Matte Emblems
 │    ├── Animated JWST/DNA Gloss Stepper + Multi-Page PDF/SVG/Sobel Auto-Pinner + Guided Tour (0-rerender rail)
 │    └── 2-Step Connecting + Session Receipt Modal + Deaf Study Studio (IDB) + Kiosk + ISO QR + Cmd+K
 ├── Direct WebRTC WHIP + RFC 8840 Trickle ICE (audio-before-video SDP)
 │    └── DataChannel "sign-speak-events": slr.transcript.*, slg.render/cancel, asr.*, usage.update
 └── Single-Origin Cloudflare Worker + Dual SQLite Durable Objects (/api/* + Static Assets)
      ├── BudgetGuardDO (Billing, Leases & Kill-Switch)
      │    ├── POST /api/realtime/session      -> Mint s8k_cs_ (iris.5.glance + glimpse + slg.3.md + beta)
      │    ├── POST /api/realtime/register     -> Arm T+125s DO alarm server-side DELETE kill-switch
      │    ├── POST /api/realtime/hangup       -> IP-verified ownership + wall-clock spend bounds
      │    └── GET  /api/usage-summary         -> Cached rolling 30d quota & concurrency guard
      ├── DeckStoreDO (Isolated Cloud Decks & Pin Q&A Persistence)
      │    ├── POST /api/decks                 -> Persist cloud deck (256-bit SHA-256 editToken + orphan prune)
      │    ├── GET  /api/decks/:id             -> Fetch shared deck + Pin Q&A threads (isolated read RPM)
      │    └── POST /api/decks/:id/threads     -> Append Deaf/Hearing Pin Q&A message (isolated thread RPM)
      └── Stateless Sign-Speak Media & Utility Routes
           ├── POST /api/files                 -> Purpose-before-file multipart upload
           ├── POST /api/translations          -> Batch iris.5.gaze Dual-Pass refinement + cancel + VTT
           ├── POST /api/speech                -> Timed/text tts.1 MP3 with retry backoff
           ├── POST /api/text-translate        -> Unmetered $0 multilingual caption translation
           └── POST /api/feedback              -> Unmetered $0 SLR seg_* rating & correction
```

### Key Engineering Decisions

- **Separated `BudgetGuardDO` & `DeckStoreDO` Durable Objects:** Real-time Sign-Speak lease accounting, wall-clock spend caps, `T+125s` automatic `DELETE /v1/realtime/calls/{id}` zombie kill-switches, and session-only BYOK (`X-User-Sign-Speak-Key`, never stored in `localStorage` or logs) run exclusively in `BudgetGuardDO`. Shareable `/?deck=<id>` decks and Pin Q&A threads run in a dedicated `DeckStoreDO` SQLite Durable Object with cryptographic 256-bit `edt_` `editToken` verification (SHA-256 + timing-safe compare), isolated 3-bucket per-IP RPM limits, and atomic single-transaction orphan thread pruning.
- **Lean Cold Boot & Strict CSP:** Critical Explore JS (`index.js < 220 kB` raw) and critical CSS (`< 48 kB`) dynamically split heavy drawers, dialogs, PDF.js worker, and deferred Study IndexedDB hydration out of the cold boot path, paired with self-hosted `Inter` WOFF2 fonts, `.webp`-only exhibit plates, bespoke `@2x` matte WebP emblems, and a tight Content-Security-Policy with zero third-party font origins.
- **Pre-Capture Consent & Domain Safety (`packages/shared/src/safety-guardrail.ts`):** Live camera input and uploaded video require explicit biometric consent referencing Sign-Speak's Customer EULA, Commercial API Terms, and Privacy Policy. Shared client + Worker guardrails block Sign-Speak Commercial Terms §3.5 restricted domains.
- **Zero-Webcam Public Domain Parity:** Three U.S. Federal Public Domain 18-second `640x480` H.264 ASL excerpts (NOAA NWS, The White House / Leah Katz-Hernandez, and Sen. Tom Harkin's 1990 U.S. Senate ADA floor speech via C-SPAN) are served same-origin under `apps/web/public/samples/` with provenance in `apps/web/public/samples/ATTRIBUTION.json`.

---

## Local Development

```bash
npm ci
# Create workers/api/.dev.vars with:
#   SIGN_SPEAK_API_KEY=<your-sign-speak-key>
#   IP_HASH_SALT=<random-local-salt>
npm run dev:api   # Cloudflare Worker + BudgetGuardDO & DeckStoreDO on :8787
npm run dev:web   # Vite dev server on :5173 proxying /api -> :8787
```

---

## Verification Commands

All checks run locally with zero paid API calls and zero Playwright/Puppeteer dependencies:

```bash
npm run typecheck      # Strict tsc across @sightline/shared, @sightline/api, @sightline/web
npm run test           # Workspace Vitest suites (shared contracts, workerd BudgetGuardDO/DeckStoreDO/API, web/engine)
npm run build          # Production Vite bundle with dynamic engine/CSS/SVG split & lazy PDF.js worker
npm run test:craft     # 11-gate Architectural Matte Craft, Rules-of-Hooks & Hygiene CI gate
npm run test:e2e:cdp   # 34-check Node 22+ headless Edge/Chrome CDP regression suite (1440x900, 1280x680, 390x844, 360x800, 360x640)
```

### 11-Gate Craft, Rules-of-Hooks & Hygiene CI (`npm run test:craft`)

Zero-dependency static analysis across `apps/web/src`, `packages/shared/src`, `workers/api/src`, and `README.md` enforcing `0` violations across **11 mechanical CI gates**:

- **React & User-Copy Safety:** `no-hooks-after-early-return` (component brace-depth scanner preventing React Error #300 regressions across `apps/web/src/**/*.tsx`) and `no-internal-storage-key-copy` (blocking raw browser/IndexedDB storage keys from leaking into rendered JSX copy).
- **Materiality, Motion & Accessibility:** `no-directional-inset-bevel`, `no-paint-transition`, `no-heavy-font-weight`, `no-nested-button`, `no-ui-emoji`, and `no-residual-272729`.
- **Repository Hygiene:** `no-secrets`, `no-local-paths`, and `no-krw-symbols`.

### 34-Check Headless CDP Browser Regression Suite (`npm run test:e2e:cdp`)

`test:e2e:cdp` launches a local Edge or Chrome binary in an isolated temporary profile (deleted automatically in `finally`), intercepts all non-GET `/api/*` requests inside Chrome CDP `Fetch` (`0` Sign-Speak credits burned), and verifies **34 live browser assertions** across `1440x900`, `1280x680`, `390x844`, `360x800`, and `360x640`:

- **Layout, API-Ready Evidence & Mobile Portrait PiP:** `0px` horizontal overflow across all viewports, `posterReady="true"` within `1s` on cold boot, `API Ready` / `Start Live Session` readiness before capturing `desktop-1440-main.png`, desktop `.stage-dark >= 60%`, `>= 44x44px` pin hit targets (`1440px`, `390px`, `360px`), `Ask in ASL` above fold on `360x800` and `360x640`, mobile SVG tether landing inside `[data-testid="mobile-portrait-pip"]` (`|offset| <= 10px`) with cold `3:4` portrait poster aspect (`naturalHeight > naturalWidth`) across `390x844` / `360x800` / `360x640`, and `Aa 32` desktop vertical fit (`scrollHeight <= 900px`).
- **Bidirectional Roundtrip, Lifecycle & Interactive Geometry:** `Ask in ASL` -> `BidirectionalStagePane` (`0` `pageErrors`) -> `ConsentSheet` (`/plates/consent-emblem.webp`) -> Explore roundtrip, Fetch-intercepted 2-step Connecting modal + Cancel + `2x2` `tabular-nums` Session Receipt, `Alpha Matte Tuner` unclipped + `popoverTop >= subnavBottom + 4` + `elementsFromPoint()` hitting `Drag Avatar` (never `.subnav`) at BOTH `1440x900` and `1280x680`, unclipped `.confirm-inline-card` (`Cancel` & `Confirm Delete`) inside BOTH `Pin Studio` and `ExhibitLibraryPopover`, `Play ASL` transparent canvas corners (`alpha === 0`), `Compare Legacy PiP` zero callout collision, `NOAA -> JWST -> DNA` flush tether gap `<= 4px`, Glossary popover keeping `ActionDock` above `900px`, single-modal exclusivity, `Ctrl+K` Command Palette, ISO QR Join SVG modal, `?mode=kiosk` (`>= 72%` stage), and `/?deck=deck_nonexistent12` 404 alert banner.
- **Persistence, Dynamic Export & Runtime Hygiene:** Study ASL Gloss + true IndexedDB reload persistence with `localStorage` cleared, zero-script Offline HTML Export validating dynamic active exhibit pin count (`es/ko/fr/zh === expectedPinCount`, Pin 1 intact, `0` `<script>` tags), 4-mode OS accessibility emulation (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors: active`), zero console/page/HTTP errors, and unique SHA-256 hashes across all captured PNG screenshots.

```bash
# Auto-spawn local vite preview against apps/web/dist
npm run test:e2e:cdp

# Probe a live deployment and save SHA-256-verified screenshots
npm run test:e2e:cdp -- --url https://sightline.quiet-ledger-27a12e8884b5.workers.dev --shots-dir ./cdp-shots
```

---

## Scope

Sightline is built for educational, architectural, civic, and museum visual communication powered by Sign-Speak IRIS 5 and is not intended for medical emergencies, clinical diagnosis, life-critical equipment, credit underwriting, or law enforcement (Sign-Speak Commercial Terms §3.5). Shared live demo sessions are capped at 120 seconds with 2 global concurrent slots to preserve demo capacity; users may supply their own Sign-Speak API key via Display & API settings at any time.
