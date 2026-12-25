# Sightline

**Transparent spatial ASL directly inside diagrams, slides, and exhibits.**

Sightline eliminates Visual Attention Split for Deaf and hard-of-hearing learners, museum visitors, and collaborative teams exploring dense visual material. Instead of isolating American Sign Language inside an opaque corner Picture-in-Picture box disconnected from what it explains, Sightline composites Sign-Speak's live transparent `slg.3` WebRTC avatar directly beside interactive spatial pins over curated museum plates or any uploaded `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF`—paired with bidirectional `IRIS 5` continuous signing, `iris.5.gaze` Dual-Pass word diffing, a calm 2-step connecting and post-session receipt lifecycle, mobile `3:4` portrait signer PiP, Guided Spatial Tours, Legacy PiP saccade measurement, IndexedDB-persisted Deaf Study Studio, dedicated `DeckStoreDO` cloud decks with Pin Q&A, Classroom Kiosk Mode, ISO QR Mobile Join, `Cmd+K` Command Palette, and zero-JavaScript offline Braille-ready HTML bundles.

- **Live Web App:** https://sightline.quiet-ledger-27a12e8884b5.workers.dev
- **License:** MIT (100% open source)

---

## Visual Showcase

![Sightline v1.4 desktop spatial ASL workspace with transparent signer, spotlight mask, and sightline tether](docs/evidence/desktop-main.png)

| Classroom & Museum Kiosk Mode (`?mode=kiosk`) | Mobile `3:4` Portrait Signer PiP (`360px`–`390px`) |
| :---: | :---: |
| ![Sightline v1.4 Kiosk Mode expanding spatial stage above 72 percent viewport height](docs/evidence/kiosk-mode.png) | ![Sightline v1.4 mobile 3:4 portrait signer PiP with above-fold Ask in ASL dock](docs/evidence/mobile-portrait-pip.png) |

---

## Sightline v1.4 Capabilities

| Capability | Implementation |
| --- | --- |
| **6 / 6 Sign-Speak IRIS 5 Modalities** | WebRTC `slg.3.md` double-height RGB+Alpha transparent avatar + `slg.cancel` barge-in, `iris.5.glance` + `iris.5.glimpse` continuous (`slr-continuous` + `SAD` + manual Push-to-Sign), batch `iris.5.gaze` Dual-Pass word diff, live `asr.1` + domain `asr.hint`, karaoke `tts.1`, unmetered `$0 /v1/text/translations` (`EN / ES / KO / FR / ZH`), unmetered `$0 /v1/feedback` (`seg_*`) |
| **2-Step Connecting & Session Receipt Lifecycle** | Calm 2-step WebRTC connecting sheet (*Lease & WebGL2 Shader Ready* -> *Sign-Speak WebRTC Connected*, with instant cancel teardown) followed by a structured `2x2` `tabular-nums` **Session Receipt** modal on session end (Duration, Signed Segments, Gaze Refinements, Budget Used) with 1-tap bundle export or session restart, plus inline confirmation guards for destructive deck/pin actions |
| **Bespoke `@2x` Matte WebP Asset Layer** | Custom `240x240` borderless alpha-transparent WebP emblems (`<= 12 KB` each, explicit dimensions, `CLS = 0`) across live-first JWST/DNA exhibit stages, biometric consent and camera-ready panes, Study mastery states, and session lifecycle headers—paired with pure opaque 5-tier Architectural Matte Obsidian-Slate elevation and self-hosted `Inter` WOFF2 fonts (zero external font requests) |
| **Mobile `3:4` Portrait Signer PiP** | Dedicated vertical `3:4` compact portrait signer container on `<= 640px` screens beside stacked stage controls, maximizing Deaf ASL handshape and facial non-manual readability while keeping the primary `Ask in ASL` CTA cleanly above the fold on both `360x800` and compact `360x640` viewports with `0px` horizontal overflow |
| **WebGL2 Alpha Compositor & Fine-Tuner** | Native `628x1024` double-height `slg.3` GPU fragment shader (`628x512` RGBA, `seamPad`, smoothstep despill) with an unclipped `Alpha Matte Tuner` (`alphaLow`, `alphaHigh`, `despillStrength`, and `Dark Studio`, `Bright PDF`, `21:1 Solid` presets), plus Canvas2D and solid-backing fallbacks |
| **Dedicated `DeckStoreDO` & `BudgetGuardDO` Split** | Dedicated Cloudflare SQLite Durable Object (`DeckStoreDO`) isolating shareable `/?deck=<id>` cloud decks, cryptographic 256-bit `edt_` `editToken` ownership (SHA-256 + constant-time verify), 3-bucket per-IP RPM limits, and atomic orphan Q&A thread pruning—cleanly separated from `BudgetGuardDO` billing/lease and `T+125s` kill-switch enforcement |
| **Multi-Page PDF / SVG / Raster Auto-Pinning** | Single-pass PDF.js rendering with visual PDF thumbnail strip, automatic PDF/SVG text-region and integer Sobel raster hotspot detection, and bulk `AutoPinReviewDialog` approval before applying pins |
| **Guided Spatial ASL Tour & Saccade Comparator** | Zero-rerender DOM progress rail (`scaleX` ref channel) with chapter navigation and barge-in sync, plus a live DOM **Legacy PiP Saccade Comparator** measuring pixel gaze travel savings (up to `-55%` on NOAA Pin 2) |
| **Deaf Study Studio (IndexedDB Persistence)** | Interactive Spatial Pin Check Quiz + ASL Glossary Flashcards with real ASL Gloss cues, `0.5x`–`1.25x` replay speed, Mirror/Repeat controls, and deferred IndexedDB persistence (`studyProgress.v1`) that survives `localStorage` clears and page reloads |
| **Kiosk Mode, ISO QR Join & `Cmd+K` Palette** | Full-focus `?mode=kiosk` presenter mode (`>= 72%` stage share, `Exit Kiosk (Esc)`), zero-dependency ISO/IEC 18004 ECC-M SVG QR placard modal with full 4-module quiet zone, and accessible `Cmd+K` / `Ctrl+K` Command Palette (`role="combobox"`) |
| **Zero-JS Offline HTML Export & 4-Mode WCAG AAA** | Pure HTML5 + CSS `:checked` interactive player (`0` `<script>` tags, embedded exhibit plates, per-pin spotlights, 4-item multilingual Braille editions `EN / ES / KO / FR / ZH`), `.vtt` / `.mp3` / `.json` exports, `Aa` `17–32px` zero-overflow scaling, `21:1` Theater Mode, and full 4-mode OS accessibility (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors: active`) |

---

## 5 Curated Exhibits

| Exhibit | Domain & Focus | Spatial Pins | Preview Mode |
| --- | --- | --- | --- |
| **NOAA Physics** | *Atmospheric Lightning Physics & DHH Readiness* | Charge Separation, Stepped Leader, Ground Current Radius, 30-30 & Visual Alert Shelter | Bundled 18s PD NOAA NWS ASL clip |
| **West Wing Plan** | *The White House West Wing Architectural Floorplan* | Oval Office Sightline, Cabinet Room, Roosevelt Room & Reception Desk, Press Briefing Room | Bundled 18s PD White House ASL clip (Leah Katz-Hernandez) |
| **ADA 1990** | *U.S. Capitol & ADA 1990 Floor-Speech Civil-Rights Exhibit* | Historic ASL Floor Address, Title II Effective Communication, Title III Public Accommodations, Primary Consideration & Companions | Bundled 18s PD U.S. Senate / C-SPAN ASL clip (Sen. Tom Harkin) |
| **JWST Optics** | *James Webb Space Telescope 18-Segment Optical Path* | 18-Segment Gold Primary Mirror, Tripod Secondary Mirror, Aft Optics & ISIM Instruments, 5-Layer Kapton Sunshield | Live-first Sign-Speak `slg.3` avatar stage |
| **DNA Replication** | *Semi-Conservative DNA Replication Fork* | DNA Helicase & Fork, Leading Strand (DNA Pol III), Lagging Strand & Okazaki Fragments, DNA Ligase Backbone Seal | Live-first Sign-Speak `slg.3` avatar stage |

Upload any custom `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF` (via **Upload** or drag-and-drop onto the stage) to auto-detect regions, review pins in bulk, annotate, share via `/?deck=<id>`, or scan on mobile with QR Join.

---

## Try It in 60 Seconds (Webcam Optional)

1. **Explore Spatial Anchoring, Live Lifecycle & Alpha Tuning**
   Open the live app, tap **Play ASL** (or **Start Live Session** to step through the 2-step connecting transition), and click **Pin 2 (`Stepped Leader`)**. The exhibit dims to a 35% spotlight, a `1px` sightline connects flush to the Safe-Quadrant transparent signer, and **Avatar -> Compare Legacy PiP** measures exact pixel saccade reduction against a bottom-right corner PiP. Expand **Avatar -> Alpha Matte Tuner** to fine-tune live WebGL2 `slg.3` edges (`alphaLow`, `alphaHigh`, `despillStrength`), and end a live session to view your structured **Session Receipt** summary.
2. **Switch Exhibits, Tour, Study, Kiosk, or Jump via `Cmd+K` / `Ctrl+K`**
   Press **`Cmd+K`** (macOS) or **`Ctrl+K`** (Windows/Linux) to switch across all 5 curated exhibits (with flush deterministic sightline tethers on **JWST Optics** and **DNA Replication**), jump to any pin or glossary ASL term, open **Deaf Study Studio** (Pin Check Quiz + ASL Glossary Flashcards backed by IndexedDB), launch **Kiosk Mode** (`?mode=kiosk`), or print a **Mobile QR Join** placard.
3. **Ask in ASL, Collaborate in Pin Q&A, and Export Offline**
   Click **Ask in ASL** to test bidirectional signing with **zero webcam required** using bundled Public Domain 18-second `640x480` ASL clips streamed via `canvas.captureStream(30)` (or consent to your live camera). Compare `iris.5.glance` live drafts against `iris.5.gaze` word diffs, verify spoken audio with synchronized karaoke playback, post threaded Q&A directly on pins in **Pin Studio**, share a cryptographic cloud link (`/?deck=<id>`), or export a zero-script offline `.html` player, `.json` deck backup, `.vtt` captions, or timed `.mp3` voiceover.

---

## Architecture & Sign-Speak IRIS 5 Integration

```text
Browser (React 19 + TypeScript + WebGL2 + Dynamic Engine/CSS Split + Lazy PDF.js Worker)
 ├── Spatial Stage & Safe-Quadrant Engine
 │    ├── SVG CTM Spotlight + Deterministic 1px Sightline Tether + Legacy PiP Saccade Comparator
 │    ├── WebGL2 Double-Height RGB+Alpha slg.3 Shader + Alpha Fine-Tuner -> Canvas2D -> Solid Fallback
 │    ├── Mobile 3:4 Portrait Signer PiP (<=640px) + Bespoke @2x Matte WebP Asset Layer
 │    ├── Multi-Page PDF/SVG/Sobel Auto-Pinner + Guided Tour (0-rerender progress rail)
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
npm run build          # Production Vite bundle with dynamic engine/CSS split & lazy PDF.js worker
npm run test:craft     # Architectural Matte Craft & Hygiene CI gate across apps/web/src, packages/shared/src, workers/api/src
npm run test:e2e:cdp   # 28-check Node 22+ headless Edge/Chrome CDP regression suite (1440x900, 390x844, 360x800, 360x640)
```

### 28-Check Headless CDP Browser Regression Suite

`test:e2e:cdp` launches a local Edge or Chrome binary in an isolated temporary profile (deleted automatically in `finally`) and verifies **28 live browser assertions** across `1440x900`, `390x844`, `360x800`, and `360x640`:

- **Layout, Poster & Touch Invariants:** `0px` horizontal overflow across all four viewports, `posterReady="true"` within `1s` on cold boot, desktop `.stage-dark >= 60%`, `>= 44x44px` pin hit targets (`1440px`, `390px`, `360px`), `Ask in ASL` above fold on both `360x800` and short-viewport `360x640` with `[data-testid="mobile-portrait-pip"]` height `>= 110px`, and `Aa 32` desktop vertical fit (`scrollHeight <= 900px`).
- **Spatial Compositing & Interactive Controls:** `Play ASL` transparent canvas corners (`alpha === 0`), `Compare Legacy PiP` zero callout collision, `NOAA -> JWST -> DNA` deterministic tether-to-card horizontal gap `<= 4px`, expanded `Alpha Matte Tuner` unclipped (`top >= 0`, `Drag Avatar` visible, `"Dark Studio"` untruncated), Glossary popover keeping `ActionDock` above `900px`, single-modal exclusivity, `Ctrl+K` Command Palette, ISO QR Join SVG modal, `?mode=kiosk` (`>= 72%` stage height), and `/?deck=deck_nonexistent12` 404 alert banner.
- **Persistence, Accessibility & Runtime Hygiene:** Study ASL Gloss verification + true IndexedDB reload persistence with `localStorage` wiped, zero-script Offline HTML Export (`0` `<script>` tags, Pin 1 intact, strictly `4` items per `es/ko/fr/zh`), 4-mode OS accessibility emulation (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors: active`), zero console/page/HTTP errors, and unique SHA-256 hashes across all 18 captured PNG screenshots.

```bash
# Auto-spawn local vite preview against apps/web/dist
npm run test:e2e:cdp

# Probe a live deployment and save SHA-256-verified screenshots
npm run test:e2e:cdp -- --url https://sightline.quiet-ledger-27a12e8884b5.workers.dev --shots-dir ./cdp-shots
```

---

## Scope

Sightline is built for educational, architectural, civic, and museum visual communication powered by Sign-Speak IRIS 5 and is not intended for medical emergencies, clinical diagnosis, life-critical equipment, credit underwriting, or law enforcement (Sign-Speak Commercial Terms §3.5). Shared live demo sessions are capped at 120 seconds with 2 global concurrent slots to preserve demo capacity; users may supply their own Sign-Speak API key via Display & API settings at any time.
