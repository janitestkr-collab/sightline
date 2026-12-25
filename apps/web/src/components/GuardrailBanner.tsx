import type { ExhibitAttribution, GuardrailResult, NoticeBannerState } from '../state/types';
import { CloseIcon, ShieldIcon } from './Icons';

export interface StatusNoticeBannerProps {
  notice: NoticeBannerState | null;
  onDismiss: () => void;
  onOpenByok?: () => void;
}

export function StatusNoticeBanner({ notice, onDismiss, onOpenByok }: StatusNoticeBannerProps) {
  if (!notice) return null;

  return (
    <div
      className={`status-notice-banner${notice.tone === 'error' ? ' is-error' : ' is-info'}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
    >
      <div className="status-notice-inner">
        <p className="status-notice-text">{notice.message}</p>
        <div className="status-notice-actions">
          {notice.allowByokRecovery && onOpenByok ? (
            <button type="button" className="btn-pearl" onClick={onOpenByok}>
              Add API Key
            </button>
          ) : null}
          <button
            type="button"
            className="btn-pearl status-notice-close"
            aria-label="Dismiss notification"
            onClick={onDismiss}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

export interface GuardrailBannerProps {
  guardrail: GuardrailResult;
  onOpenPinStudio: () => void;
}

export function GuardrailBanner({ guardrail, onOpenPinStudio }: GuardrailBannerProps) {
  if (!guardrail.blocked) return null;

  return (
    <div className="guardrail-alert" role="alert" aria-live="assertive">
      <div className="guardrail-alert-inner">
        <div className="guardrail-alert-copy">
          <p className="guardrail-alert-title">
            <ShieldIcon size={16} /> {guardrail.title} ({guardrail.policyClause})
          </p>
          <p className="guardrail-alert-body">
            {guardrail.explanation}
            {guardrail.matchedTerms && guardrail.matchedTerms.length > 0
              ? ` Flagged terms: ${guardrail.matchedTerms.join(', ')}.`
              : ''}
          </p>
        </div>
        <button type="button" className="btn-pearl" onClick={onOpenPinStudio}>
          Review in Pin Studio
        </button>
      </div>
    </div>
  );
}

export interface ScopeFooterProps {
  attribution: ExhibitAttribution;
}

export function ScopeFooter({ attribution }: ScopeFooterProps) {
  return (
    <footer className="scope-footer">
      <div className="scope-footer-inner">
        <p className="scope-footer-line">
          Sightline Spatial ASL Studio | {attribution.author} ({attribution.license}, {attribution.date}) | Sign-Speak IRIS 5 educational use only (Terms §3.5).
        </p>
        {attribution.sourceUrl ? (
          <a
            className="scope-provenance-link"
            href={attribution.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Provenance
          </a>
        ) : null}
      </div>
    </footer>
  );
}
