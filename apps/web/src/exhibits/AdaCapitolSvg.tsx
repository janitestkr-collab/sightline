import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function AdaCapitolSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp architectural elevation datum lines clear of top/bottom controls */}
          <line x1="56" y1="712" x2="940" y2="712" stroke="var(--color-primary-on-dark)" strokeOpacity="0.34" strokeWidth="1" strokeDasharray="6 6" />
          <text x="64" y="698" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">ADA 1:12 accessible grade datum</text>
          <text x="64" y="172" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">July 13, 1990: Senate Floor ASL Passage</text>
        </g>
      }
    />
  );
}
