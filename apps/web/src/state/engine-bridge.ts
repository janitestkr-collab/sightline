import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
} from '@sightline/shared/constants';
import {
  extractGlossary,
  formatGlossaryHint as formatSharedGlossaryHint,
} from '@sightline/shared/glossary';
import {
  evaluateSafetyGuardrail as evaluateSharedSafetyGuardrail,
  type ProhibitedDomainCategory,
} from '@sightline/shared/safety-guardrail';
import { solveSafeQuadrant as solveEngineSafeQuadrant } from '../engine/safe-quadrant';
import type {
  AttachAvatarOptions,
  AvatarAnchor,
  GuardrailCategory,
  GuardrailResult,
  SafeQuadrantLayout,
  SightlineEngineAdapter,
  UsageSummary,
} from './types';

export { BYOK_HEADER_NAME, BYOK_KEY_REGEX };
export {
  buildStandaloneHtmlBundle,
  buildStandaloneHtmlBundleAsync,
  buildWebVtt,
  clearInlineExhibitImageCache,
  computeWordDiff,
  primeBuiltinExhibitImages,
  resolveInlineImageDataUrl,
  triggerFileDownload,
  type StandaloneHtmlBundleParams,
} from './export-bridge';
export {
  loadCustomArtifactFile,
  loadCustomPdfPage,
  loadCustomPdfSinglePass,
  loadLazyPdfJsAdapter,
  openPdfDocumentForAutoPin,
  type ExtendedPdfJsModuleLike,
  type LoadedCustomArtifactResult,
} from './pdf-artifact-bridge';

const BYOK_SESSION_KEY = 'sightline.byok.key';

export function readSessionByokKey(): string | null {
  try {
    const val = window.sessionStorage.getItem(BYOK_SESSION_KEY);
    return val && BYOK_KEY_REGEX.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function writeSessionByokKey(key: string | null): void {
  try {
    if (!key) {
      window.sessionStorage.removeItem(BYOK_SESSION_KEY);
    } else if (BYOK_KEY_REGEX.test(key.trim())) {
      window.sessionStorage.setItem(BYOK_SESSION_KEY, key.trim());
    }
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

export function extractDomainGlossary(texts: string[], existing: string[] = []): string[] {
  return extractGlossary({
    texts,
    extraTerms: existing,
    maxLength: DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
  }).terms;
}

export function formatGlossaryHint(
  terms: string[],
  maxChars: number = DEMO_BUDGET_POLICY.GLOSSARY_MAX_CHARS,
): string {
  return formatSharedGlossaryHint({ extraTerms: terms }, maxChars);
}

const SHARED_CATEGORY_META: Record<
  ProhibitedDomainCategory,
  { category: GuardrailCategory; title: string }
> = {
  medical_emergencies: {
    category: 'medical_emergency',
    title: 'Emergency Dispatch & Triage Restricted',
  },
  health_diagnostics: {
    category: 'health_diagnostics',
    title: 'Clinical Health Diagnostics Restricted',
  },
  life_critical_equipment: {
    category: 'life_critical_equipment',
    title: 'Life-Critical Equipment Operation Restricted',
  },
  financial_lending_eligibility: {
    category: 'financial_credit',
    title: 'Credit & Lending Eligibility Restricted',
  },
  law_enforcement: {
    category: 'law_enforcement',
    title: 'Law Enforcement & Interrogation Restricted',
  },
};

export function evaluateSafetyGuardrail(texts: string[]): GuardrailResult {
  const shared = evaluateSharedSafetyGuardrail(texts);
  if (!shared.blocked) {
    return { blocked: false };
  }

  const firstCategory = shared.categories[0];
  const meta = firstCategory ? SHARED_CATEGORY_META[firstCategory] : undefined;
  const matchedTerms = Array.from(new Set(shared.matches.flatMap((m) => m.signals))).slice(0, 4);

  return {
    blocked: true,
    category: meta?.category,
    title: meta?.title ?? 'Restricted Domain Content',
    policyClause: shared.policyReference,
    explanation:
      shared.userMessage ??
      'Sign-Speak APIs cannot process prohibited high-risk domain content under Terms §3.5.',
    matchedTerms,
  };
}

export function solveSafeQuadrant(params: {
  pinX: number;
  pinY: number;
  avatarScale: number;
  manualAnchor?: AvatarAnchor | null;
  compactMobile?: boolean;
  stageWidthPx?: number;
  stageHeightPx?: number;
}): SafeQuadrantLayout {
  const widthPx = params.stageWidthPx ?? (params.compactMobile ? 390 : 1440);
  const heightPx = params.stageHeightPx ?? (params.compactMobile ? 320 : 640);

  const solved = solveEngineSafeQuadrant({
    pin: { x: params.pinX, y: params.pinY },
    stageWidthPx: widthPx,
    stageHeightPx: heightPx,
    avatarScale: params.avatarScale,
    avatarBaseWidthRatio: 0.31,
    manualAnchor: params.manualAnchor ?? null,
  });

  let avatarX = solved.avatarRect.x;
  const avatarY = solved.avatarRect.y;
  const avatarW = solved.avatarRect.width;
  const avatarH = solved.avatarRect.height;
  let tetherElbow = solved.tether.elbow;
  let tetherEnd = solved.tether.end;

  if (!params.manualAnchor && !solved.dockedBelowStage) {
    const haloGap = 0.015;
    const minMargin = 0.02;
    const maxAvatarX = Math.max(minMargin, 1 - avatarW - minMargin);
    if (solved.side === 'right') {
      const tightRightX = Math.max(
        0.45,
        solved.focusHaloRect.x + solved.focusHaloRect.width + haloGap,
      );
      avatarX = Math.min(maxAvatarX, Math.max(minMargin, tightRightX));
    } else if (solved.side === 'left') {
      const tightLeftX = Math.min(0.55 - avatarW, solved.focusHaloRect.x - haloGap - avatarW);
      avatarX = Math.min(maxAvatarX, Math.max(minMargin, tightLeftX));
    }
    const shoulderX = solved.side === 'right' ? avatarX : avatarX + avatarW;
    const shoulderY = Math.min(0.94, Math.max(0.06, avatarY + avatarH * 0.28));
    tetherEnd = { x: shoulderX, y: shoulderY };
    tetherElbow = {
      x: params.pinX + (shoulderX - params.pinX) * 0.42,
      y: shoulderY,
    };
  }

  return {
    side: solved.side,
    avatarX,
    avatarY,
    avatarW,
    avatarH,
    dockedBelowStage: solved.dockedBelowStage,
    tetherStart: solved.tether.start,
    tetherElbow,
    tetherEnd,
  };
}

function createLazyLiveAdapterProxy(): SightlineEngineAdapter {
  let realAdapterPromise: Promise<SightlineEngineAdapter> | null = null;
  let resolvedAdapter: SightlineEngineAdapter | null = null;
  let lastAttachArgs: [
    HTMLVideoElement | null,
    HTMLCanvasElement | null,
    string,
    AttachAvatarOptions | undefined,
  ] | null = null;
  const slgListeners = new Set<
    (ev: { itemId: string; status: 'completed' | 'canceled' }) => void
  >();

  const ensureRealAdapter = async (): Promise<SightlineEngineAdapter> => {
    if (resolvedAdapter) return resolvedAdapter;
    if (!realAdapterPromise) {
      realAdapterPromise = import('../engine/live-adapter').then((mod) => {
        const adapter = mod.createSightlineLiveAdapter();
        resolvedAdapter = adapter;
        if (lastAttachArgs) {
          adapter.attachAvatarElements(...lastAttachArgs);
        }
        for (const listener of slgListeners) {
          adapter.subscribeSlgRenderDone?.(listener);
        }
        return adapter;
      });
    }
    return realAdapterPromise;
  };

  return {
    async startRealtimeSession(opts, callbacks) {
      return (await ensureRealAdapter()).startRealtimeSession(opts, callbacks);
    },
    async stopRealtimeSession() {
      if (!resolvedAdapter) return;
      return resolvedAdapter.stopRealtimeSession();
    },
    async renderAvatarScript(text) {
      return (await ensureRealAdapter()).renderAvatarScript(text);
    },
    async cancelAvatarSigning() {
      return (await ensureRealAdapter()).cancelAvatarSigning();
    },
    subscribeSlgRenderDone(listener) {
      slgListeners.add(listener);
      const unsub = resolvedAdapter?.subscribeSlgRenderDone?.(listener);
      return () => {
        slgListeners.delete(listener);
        unsub?.();
      };
    },
    async startManualSigning() {
      return (await ensureRealAdapter()).startManualSigning?.();
    },
    async stopManualSigning() {
      return (await ensureRealAdapter()).stopManualSigning?.();
    },
    async replaceVideoTrack(track, sampleVideoUrl) {
      return (await ensureRealAdapter()).replaceVideoTrack?.(track, sampleVideoUrl);
    },
    async attachAudioTrack(track) {
      return (await ensureRealAdapter()).attachAudioTrack?.(track);
    },
    setAsrMuted(muted) {
      resolvedAdapter?.setAsrMuted(muted);
    },
    updateAsrHint(hint) {
      resolvedAdapter?.updateAsrHint(hint);
    },
    attachAvatarElements(videoEl, canvasEl, stageBgHex, options) {
      lastAttachArgs = [videoEl, canvasEl, stageBgHex, options];
      if (resolvedAdapter) {
        resolvedAdapter.attachAvatarElements(videoEl, canvasEl, stageBgHex, options);
      } else if (canvasEl) {
        void ensureRealAdapter();
      }
    },
    async refineWithGaze(params) {
      return (await ensureRealAdapter()).refineWithGaze(params);
    },
    async cancelGazeJob(jobId, byokKey) {
      if (!resolvedAdapter) return;
      return resolvedAdapter.cancelGazeJob(jobId, byokKey);
    },
    async speakKaraoke(params) {
      return (await ensureRealAdapter()).speakKaraoke(params);
    },
    stopKaraoke() {
      resolvedAdapter?.stopKaraoke();
    },
    async translateText(params) {
      return (await ensureRealAdapter()).translateText(params);
    },
    async sendFeedback(params) {
      return (await ensureRealAdapter()).sendFeedback(params);
    },
    async fetchUsageSummary(byokKey): Promise<UsageSummary> {
      if (resolvedAdapter) {
        return resolvedAdapter.fetchUsageSummary(byokKey);
      }
      const mode: 'demo' | 'byok' = byokKey ? 'byok' : 'demo';
      try {
        const headers: Record<string, string> = {};
        if (byokKey && BYOK_KEY_REGEX.test(byokKey.trim())) {
          headers[BYOK_HEADER_NAME] = byokKey.trim();
        }
        const resp = await fetch('/api/usage-summary', { headers });
        const contentType = resp.headers.get('content-type') ?? '';
        if (resp.ok && contentType.includes('application/json')) {
          const data = (await resp.json()) as {
            demoWindow?: UsageSummary['demoWindow'];
            accountRolling30d?: UsageSummary['accountRolling30d'];
            signSpeakKeyConfigured?: boolean;
          };
          if (data.demoWindow && data.accountRolling30d) {
            return {
              mode,
              available: true,
              signSpeakKeyConfigured: data.signSpeakKeyConfigured ?? false,
              liveSessionSeconds: 0,
              demoWindow: data.demoWindow,
              accountRolling30d: data.accountRolling30d,
            };
          }
        }
      } catch {
        // Worker offline — return honest unavailable telemetry
      }
      return {
        mode,
        available: false,
        signSpeakKeyConfigured: false,
        liveSessionSeconds: 0,
        demoWindow: {
          dailyCapCr: DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP,
          dailyUsedCr: 0,
          ipCapCr: DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP,
          ipUsedCr: 0,
          activeSessions: 0,
          maxSessions: DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL,
        },
        accountRolling30d: {
          inputSecondsUsed: 0,
          inputSecondsCap: ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP,
          creditsUsed: 0,
          creditsBudget: ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
        },
      };
    },
    async exportVoiceoverMp3(params) {
      return (await ensureRealAdapter()).exportVoiceoverMp3(params);
    },
  };
}

let activeEngine: SightlineEngineAdapter = createLazyLiveAdapterProxy();

export function registerSightlineEngine(adapter: SightlineEngineAdapter): void {
  activeEngine = adapter;
}

export function getSightlineEngine(): SightlineEngineAdapter {
  return activeEngine;
}
