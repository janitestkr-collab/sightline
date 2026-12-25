# Sightline

**Transparent spatial ASL directly inside diagrams, slides, and exhibits.**

Sightline eliminates Visual Attention Split for Deaf and hard-of-hearing learners, museum visitors, and teams exploring dense visual material. Instead of trapping American Sign Language inside an opaque corner box disconnected from what it explains, Sightline composites Sign-Speak's live transparent `slg.3` WebRTC avatar directly onto interactive spatial pins over any diagram, architectural blueprint, slide, or uploaded PDF—complete with bidirectional `IRIS 5` continuous signing, `iris.5.gaze` refinement diffing, karaoke voice confirmation, `$0` multilingual captions, and offline WCAG AAA Braille-ready bundles.

- **Live Web App:** https://sightline.quiet-ledger-27a12e8884b5.workers.dev
- **Demo Video (1 min 24 sec, 1080p60):** https://youtu.be/Jhx5uvNo91M
- **License:** MIT (100% open source)

---

## Verified Highlights

| Metric | Verified Result |
| --- | --- |
| **Sign-Speak Modalities Unified** | **6 / 6 live**: WebRTC `slg.3.md` double-height RGB+Alpha transparent avatar + `slg.cancel`, `iris.5.glance` + `iris.5.glimpse` continuous (`slr-continuous` + `SAD`), batch `iris.5.gaze` Dual-Pass word diff, live `asr.1` + domain `asr.hint`, karaoke `tts.1`, `$0 /v1/text/translations`, `$0 /v1/feedback` (`seg_*`) |
| **Live WebGL2 Transparent Compositing** | Native `628×1024` double-height `slg.3` stream split in GPU fragment shader (`628×512` RGBA, `seamPad = 1.5 texels`, smoothstep despill) with Canvas2D and solid-backing fallbacks |
| **WCAG AAA Deaf-First Accessibility** | `14.91:1`–`21.00:1` contrast, `Aa` `17–32px` dynamic caption scale, `21:1` Theater Mode, `>= 44×44px` touch targets at `360px`–`1440px`, native `<dialog>` focus traps, `prefers-reduced-motion` |
| **Automated Test Coverage** | **`155 / 155` passing tests** across 18 suites (`53` shared contracts/guardrail + `36` Cloudflare `workerd` SQLite `BudgetGuardDO`/API + `66` WebGL2/WHIP/FSM/PDF/Export engine) |

![Sightline live transparent slg.3 signer anchored beside NOAA Atmospheric Lightning Physics](docs/evidence/explore-noaa-live-1440.png)

---

## Try It in 60 Seconds (3 Clicks, Webcam Optional)

1. **Tap `Start Live Session` → Click Pin 2 (`Stepped Leader`) or Pin 3 (`Ground Current Radius`)**
   The surrounding diagram dims to 35% spotlight, a `1px #78b4f4` sightline connects to the opposite Safe Quadrant, and Sign-Speak's live transparent `slg.3` signer signs directly inside the Architectural Matte dark studio stage with `21:1` captions. Clicking another pin triggers instant `slg.cancel` barge-in. Switch to **West Wing Plan** or **ADA 1990**, or click **+ Upload** to drop your own `PNG`, `JPG`, `WEBP`, `SVG`, or multi-page `PDF`.
2. **Click `Ask in ASL`**
   Test bidirectional signing immediately with **zero webcam required** using bundled Public Domain 18-second `640×480` ASL clips streamed over `canvas.captureStream(30)` (or consent to your live `640×480` camera). Watch live `iris.5.glance` + `glimpse` continuous captions, click **Refine with Gaze** for word-level `iris.5.gaze` diffing, play `#78b4f4` synchronized karaoke voice confirmation, and click **Pin Annotation** to attach your Deaf-authored note directly onto the exhibit.
3. **Click `Hearing Reply` or `Export Bundle`**
   Speak with live `asr.1` microphone input (auto-seeded with the exhibit's domain glossary `asr.hint`) or type a reply so the spatial avatar signs back live. Switch caption languages (`EN / ES / KO / FR / ZH`) at `$0` via `/v1/text/translations`, or download `.vtt` captions, timed `.mp3` voiceover, or a self-contained single-file WCAG AAA Braille `.html` archive with embedded exhibit imagery.

![Sightline live transparent signer on the isometric White House West Wing floorplan](docs/evidence/explore-westwing-live-1440.png)

![Sightline Bidirectional ASL workspace with Glance vs Gaze word diff and karaoke voice confirmation](docs/evidence/bidirectional-gaze-1440.png)

![Sightline 390x844 mobile viewport with docked live signer and thumb-zone Ask in ASL CTA](docs/evidence/mobile-live-390.png)

---

## Architecture & Sign-Speak IRIS 5 Integration

```
Browser (React 19 + TypeScript + WebGL2 + PDF.js Worker)
 ├── Spatial Stage & Safe-Quadrant Engine
 │    ├── SVG CTM Spotlight + 1px Sightline Tether (zero overlap at 360px–1440px)
 │    └── WebGL2 Double-Height RGB+Alpha slg.3 Shader -> Canvas2D -> Solid Fallback
 ├── Direct WebRTC WHIP + RFC 8840 Trickle ICE (audio-before-video SDP)
 │    └── DataChannel "sign-speak-events": slr.transcript.*, slg.render/cancel, asr.*, usage.update
 └── Single-Origin Cloudflare Worker + SQLite BudgetGuardDO (/api/* + Static Assets)
      ├── POST /api/realtime/session   -> Mint s8k_cs_ (locks iris.5.glance+glimpse+slg.3.md+beta)
      ├── POST /api/realtime/register  -> Arm T+125s DO alarm server-side DELETE kill-switch
      ├── POST /api/realtime/hangup    -> IP-verified ownership + wall-clock spend bounds
      ├── POST /api/files              -> Strict purpose-before-file multipart upload
      ├── POST /api/translations       -> Batch iris.5.gaze Dual-Pass refinement + cancel
      ├── POST /api/speech             -> Timed/text tts.1 MP3 with 503 retry backoff
      ├── POST /api/text-translate     -> Unmetered $0 multilingual caption translation
      ├── POST /api/feedback           -> Unmetered $0 SLR seg_* rating & correction
      └── GET  /api/usage-summary      -> 5-min cached rolling 30d quota & judging reserve guard
```

### Key Engineering Decisions

- **Real-Time Cost & Quota Protection (`BudgetGuardDO`):** Sign-Speak accounts carry a 2-session concurrency limit and a 10-hour rolling 30-day input cap alongside credit grants. Our SQLite Durable Object enforces atomic per-IP and global leases, server-side wall-clock spend bounds, a `T+125s` automatic `DELETE /v1/realtime/calls/{id}` zombie kill-switch, and optional session-only BYOK (`X-User-Sign-Speak-Key`, never persisted to `localStorage` or logs).
- **Pre-Capture Consent & Domain Safety (`packages/shared/src/safety-guardrail.ts`):** Webcam and uploaded video require explicit biometric consent referencing Sign-Speak's Customer EULA, Commercial API Terms, and Privacy Policy. A shared client + Worker deterministic guardrail blocks Sign-Speak Commercial Terms §3.5 restricted domains (clinical diagnostics, life-critical equipment, medical emergencies, credit underwriting, and law enforcement).
- **Zero-Webcam Judge Parity:** Three Public Domain 18-second `640×480` H.264 ASL clips (National Weather Service / NOAA, The White House / Leah Katz-Hernandez, and Sen. Tom Harkin's 1990 ADA floor speech via C-SPAN) are served same-origin under `apps/web/public/samples/` with full provenance in `ATTRIBUTION.json`.

---

## Local Development

```bash
npm ci
# Create workers/api/.dev.vars with:
#   SIGN_SPEAK_API_KEY=s8k_sk_...
#   IP_HASH_SALT=random-local-salt
npm run dev:api   # Cloudflare Worker + SQLite BudgetGuardDO on :8787
npm run dev:web   # Vite dev server on :5173 proxying /api -> :8787
```

### Verification Commands

```bash
npm run typecheck   # Strict tsc across @sightline/shared, @sightline/api, @sightline/web
npm run test        # 155 tests (53 shared + 36 workerd API + 66 web/engine)
npm run build       # Production Vite bundle with lazy PDF.js worker
```

---

## Scope

Sightline is built for educational, architectural, civic, and museum visual communication powered by Sign-Speak IRIS 5 and is not intended for medical emergencies, clinical diagnosis, life-critical equipment, credit underwriting, or law enforcement (Sign-Speak Commercial Terms §3.5). Shared live demo sessions are capped at 120 seconds with 2 global concurrent slots to preserve judging capacity; users may supply their own Sign-Speak API key via Display & API settings at any time.
