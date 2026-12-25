import type { ExhibitAttribution, GuardrailResult } from '../state/types';
import { ShieldIcon } from './Icons';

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
          Sightline Spatial ASL Studio | {attribution.author} ({attribution.license}, {attribution.date})
          {attribution.sourceUrl ? (
            <>
              {' '}
              <a href={attribution.sourceUrl} target="_blank" rel="noopener noreferrer">
                Provenance
              </a>
            </>
          ) : null}
          {' '}| Sign-Speak IRIS 5 educational use only (Terms §3.5).
        </p>
      </div>
    </footer>
  );
}
