# Sightline

**Transparent spatial ASL directly inside diagrams, slides, and exhibits.**

Sightline eliminates Visual Attention Split for Deaf and hard-of-hearing learners, museum visitors, and collaborative teams exploring dense visual material. Instead of isolating American Sign Language in an opaque corner Picture-in-Picture box disconnected from what it explains, Sightline composites Sign-Speak's live transparent `slg.3` WebRTC avatar directly beside interactive spatial pins over curated museum plates or any uploaded `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF`—paired with bidirectional `IRIS 5` continuous signing, `iris.5.gaze` Dual-Pass word diffing, Guided Spatial Tours, Legacy PiP saccade measurement, Deaf Study Studio, Cloud Decks with Pin Q&A, Classroom Kiosk Mode, QR Mobile Join, `Cmd+K` Command Palette, and zero-JavaScript offline Braille-ready HTML bundles.

- **Live Web App:** https://sightline.quiet-ledger-27a12e8884b5.workers.dev
- **License:** MIT (100% open source)

---

## Sightline v1.3 Capabilities

| Capability | Implementation |
| --- | --- |
| **6 / 6 Sign-Speak IRIS 5 Modalities** | WebRTC `slg.3.md` double-height RGB+Alpha transparent avatar + `slg.cancel` barge-in, `iris.5.glance` + `iris.5.glimpse` continuous (`slr-continuous` + `SAD` + manual Push-to-Sign), batch `iris.5.gaze` Dual-Pass word diff, live `asr.1` + domain `asr.hint`, karaoke `tts.1`, unmetered `$0 /v1/text/translations` (`EN / ES / KO / FR / ZH`), unmetered `$0 /v1/feedback` (`seg_*`) |
| **WebGL2 Alpha Compositor & Fine-Tuner** | Native `628x1024` double-height `slg.3` GPU fragment shader (`628x512` RGBA, `seamPad`, smoothstep despill) with interactive `alphaLow`, `alphaHigh`, `despillStrength` fine-tuner and 1-click presets (`Dark Studio`, `Bright PDF`, `21:1 Solid`), plus Canvas2D and solid-backing fallbacks |
| **Multi-Page PDF / SVG / Raster Auto-Pinning** | Single-pass PDF.js rendering with visual PDF thumbnail strip, automatic PDF/SVG text-region & integer Sobel raster hotspot detection, and bulk `AutoPinReviewDialog` approval before applying pins |
| **Guided Spatial ASL Tour** | Zero-rerender DOM progress rail (`scaleX` ref channel), chapter navigation across pins and PDF pages, hover/focus auto-pause, and barge-in sync |
| **Legacy PiP Saccade Comparator (`-55%`)** | Live DOM geometry comparator toggling Spatial Safe-Quadrant anchoring vs. legacy bottom-right PiP with real-time gaze travel reduction readouts (up to `-55%` less saccade travel on NOAA Pin 2) |
| **Isolated DO SQLite Cloud Decks & Pin Q&A** | Shareable `/?deck=<id>` cloud decks on Cloudflare SQLite Durable Objects with cryptographic 256-bit `edt_` `editToken` (SHA-256 + timing-safe compare), isolated 3-bucket per-IP RPM limits, atomic orphan thread pruning, custom deck rename/delete, per-pin Deaf/Hearing Q&A threads, and `.json` deck backup/import |
| **Deaf Study Studio** | Interactive Spatial Pin Check Quiz + ASL Glossary Flashcards with real ASL Gloss cues, `0.5x`–`1.25x` replay speed, Mirror/Repeat controls, and IndexedDB-persisted mastery (`sightline-study-v1` with `localStorage` fallback) |
| **Classroom & Museum Kiosk Mode (`?mode=kiosk`)** | Full-focus presenter mode hiding authoring chrome, expanding `.stage-dark` to `>=72%` viewport height, and locking deck mutations behind an `Exit Kiosk (Esc)` bar |
| **1-Click QR Mobile Join & `Cmd+K` Palette** | Zero-dependency client-side ISO/IEC 18004 SVG QR code modal for scanning `/?deck=<id>` onto `360px`–`390px` phones, plus an accessible `Cmd+K` / `Ctrl+K` Command Palette (`role="combobox"`) spanning exhibits, pins, glossary terms, tools, and exports |
| **Zero-JS Offline HTML Export & WCAG AAA** | Self-contained pure HTML5 + CSS `:checked` interactive player (`0` `<script>` tags) with embedded exhibit plates, per-pin spotlights, multilingual Braille-ready editions (`EN / ES / KO / FR / ZH`), `.vtt` captions, and `.mp3` voiceover; `>=44px` pin hit targets at `360px`–`1440px`, `Aa` `17–32px` scale, `21:1` Theater Mode, and 4-mode OS accessibility (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors: active`) |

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

1. **Explore Spatial Anchoring & Saccade Reduction**
   Open the live app, tap **Play ASL** (or **Start Live Session**), and click **Pin 2 (`Stepped Leader`)**. The surrounding exhibit dims to a spotlight, a `1px` sightline connects directly to the Safe-Quadrant transparent signer, and clicking **Avatar → Compare Legacy PiP** measures exact pixel saccade savings against a bottom-right corner PiP. Open **Avatar** to tune real-time WebGL2 `slg.3` alpha matting (`alphaLow` / `alphaHigh` / `despillStrength`).
2. **Switch Exhibits, Tour, Study, or Jump via `Cmd+K` / `Ctrl+K`**
   Press **`Cmd+K`** (macOS) or **`Ctrl+K`** (Windows/Linux) to switch across all 5 curated exhibits, jump to any pin or glossary ASL term, open **Deaf Study Studio** (Pin Check Quiz + ASL Glossary Flashcards with persisted progress), launch **Kiosk Mode** (`?mode=kiosk`), or open **QR Mobile Join**.
3. **Ask in ASL, Collaborate in Pin Q&A, and Export Offline**
   Click **Ask in ASL** to test bidirectional signing with **zero webcam required** using bundled Public Domain 18-second `640x480` ASL clips streamed via `canvas.captureStream(30)` (or consent to your live camera). Compare `iris.5.glance` live drafts against `iris.5.gaze` word diffs, verify spoken audio with synchronized karaoke playback, post threaded Q&A directly on pins in **Pin Studio**, share a cryptographic cloud link (`/?deck=<id>`), or export a zero-script offline `.html` player, `.json` deck backup, `.vtt` captions, or timed `.mp3` voiceover.

---

## Architecture & Sign-Speak IRIS 5 Integration

```text
Browser (React 19 + TypeScript + WebGL2 + Dynamic Engine Split + Lazy PDF.js Worker)
 ├── Spatial Stage & Safe-Quadrant Engine
 │    ├── SVG CTM Spotlight + 1px Sightline Tether + Legacy PiP Saccade Comparator
 │    ├── WebGL2 Double-Height RGB+Alpha slg.3 Shader + Alpha Fine-Tuner -> Canvas2D -> Solid Fallback
 │    ├── Multi-Page PDF/SVG/Sobel Auto-Pinner + Guided Tour (0-rerender progress rail)
 │    └── Deaf Study Studio (IDB persistence) + Kiosk Mode + ISO 18004 SVG QR Join + Cmd+K Palette
 ├── Direct WebRTC WHIP + RFC 8840 Trickle ICE (audio-before-video SDP)
 │    └── DataChannel "sign-speak-events": slr.transcript.*, slg.render/cancel, asr.*, usage.update
 └── Single-Origin Cloudflare Worker + SQLite Durable Objects (/api/* + Static Assets)
      ├── POST /api/realtime/session      -> Mint s8k_cs_ (iris.5.glance + glimpse + slg.3.md + beta)
      ├── POST /api/realtime/register     -> Arm T+125s DO alarm server-side DELETE kill-switch
      ├── POST /api/realtime/hangup       -> IP-verified ownership + wall-clock spend bounds
      ├── POST /api/decks                 -> Persist cloud deck (256-bit SHA-256 editToken + orphan prune)
      ├── GET  /api/decks/:id             -> Fetch shared deck + Pin Q&A threads (isolated read RPM)
      ├── POST /api/decks/:id/threads     -> Append Deaf/Hearing Pin Q&A message (isolated thread RPM)
      ├── POST /api/files                 -> Purpose-before-file multipart upload
      ├── POST /api/translations          -> Batch iris.5.gaze Dual-Pass refinement + cancel + VTT
      ├── POST /api/speech                -> Timed/text tts.1 MP3 with retry backoff
      ├── POST /api/text-translate        -> Unmetered $0 multilingual caption translation
      ├── POST /api/feedback              -> Unmetered $0 SLR seg_* rating & correction
      └── GET  /api/usage-summary         -> Cached rolling 30d quota & concurrency guard
```

### Key Engineering Decisions

- **Quota & Concurrency Protection:** Sign-Speak accounts enforce a 2-session concurrency limit and a rolling 30-day input cap alongside credit grants. Our Cloudflare SQLite Durable Object enforces atomic per-IP and global leases, server-side wall-clock spend bounds, a `T+125s` automatic `DELETE /v1/realtime/calls/{id}` zombie kill-switch, and optional session-only BYOK (`X-User-Sign-Speak-Key`, never written to `localStorage` or logs).
- **Cryptographic Cloud Deck Ownership:** Publishing a shared deck mints a 256-bit `edt_` `editToken` hashed with SHA-256 and verified in constant time on updates, preventing same-NAT overwrites while allowing safe forks. Deck writes, thread writes, and deck reads use isolated per-IP rate-limit buckets, and pin deletions atomically prune orphaned Q&A threads inside a single SQLite transaction.
- **Pre-Capture Consent & Domain Safety (`packages/shared/src/safety-guardrail.ts`):** Live camera input and uploaded video require explicit biometric consent referencing Sign-Speak's Customer EULA, Commercial API Terms, and Privacy Policy. Shared client + Worker guardrails block Sign-Speak Commercial Terms §3.5 restricted domains.
- **Zero-Webcam Public Domain Parity:** Three U.S. Federal Public Domain 18-second `640x480` H.264 ASL excerpts (NOAA NWS, The White House / Leah Katz-Hernandez, and Sen. Tom Harkin's 1990 U.S. Senate ADA floor speech via C-SPAN) are served same-origin under `apps/web/public/samples/` with provenance in `apps/web/public/samples/ATTRIBUTION.json`.

---

## Local Development

```bash
npm ci
# Create workers/api/.dev.vars with:
#   SIGN_SPEAK_API_KEY=<your-sign-speak-key>
#   IP_HASH_SALT=<random-local-salt>
npm run dev:api   # Cloudflare Worker + SQLite Durable Objects on :8787
npm run dev:web   # Vite dev server on :5173 proxying /api -> :8787
```

---

## Verification Commands

All checks run locally with zero paid API calls and zero Playwright/Puppeteer dependencies:

```bash
npm run typecheck      # Strict tsc across @sightline/shared, @sightline/api, @sightline/web
npm run test           # Workspace Vitest suites (shared contracts, workerd DO/API, web/engine)
npm run build          # Production Vite bundle with dynamic engine split & lazy PDF.js worker
npm run test:craft     # Architectural Matte Craft & Hygiene CI gate across apps/web/src, packages/shared/src, workers/api/src
npm run test:e2e:cdp   # Node 22+ headless Edge/Chrome CDP regression suite (1440x900, 390x844, 360x800)
```

### Headless CDP Browser Regression Options

`test:e2e:cdp` launches a local Edge or Chrome binary in an isolated temporary profile (deleted automatically in `finally`), verifies `1440x900`, `390x844`, and `360x800` invariants (0 console/page/HTTP errors, `0px` horizontal overflow, `posterReady="true"` within 1s including cold `360x800`, desktop `.stage-dark >= 60%`, `>=44px` pin hit targets, `360x800` `Ask in ASL` above fold, `Play ASL` transparent canvas corners `alpha === 0`, `Compare Legacy PiP` zero callout collision, Offline HTML Export `0` `<script>` tags + Pin 1 integrity + strictly `4` items per `es/ko/fr/zh`, Glossary popover keeping `ActionDock` above `900px`, single-modal exclusivity, `?mode=kiosk` stage `>=72%`, `Ctrl+K` Command Palette, QR Join SVG modal, `/?deck=deck_nonexistent12` 404 banner, and unique SHA-256 across all captured screenshots):

```bash
# Auto-spawn local vite preview against apps/web/dist
npm run test:e2e:cdp

# Probe a live deployment and save SHA-256-verified screenshots
npm run test:e2e:cdp -- --url https://sightline.quiet-ledger-27a12e8884b5.workers.dev --shots-dir ./cdp-shots
```

---

## Scope

Sightline is built for educational, architectural, civic, and museum visual communication powered by Sign-Speak IRIS 5 and is not intended for medical emergencies, clinical diagnosis, life-critical equipment, credit underwriting, or law enforcement (Sign-Speak Commercial Terms §3.5). Shared live demo sessions are capped at 120 seconds with 2 global concurrent slots to preserve demo capacity; users may supply their own Sign-Speak API key via Display & API settings at any time.
