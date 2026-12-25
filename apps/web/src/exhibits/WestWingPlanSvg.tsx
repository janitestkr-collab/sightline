import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function WestWingPlanSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp architectural compass north indicator clear of top/bottom stage controls */}
          <g transform="translate(80, 178)">
            <circle cx="0" cy="0" r="18" fill="none" stroke="var(--color-body-on-dark)" strokeOpacity="0.26" strokeWidth="1" />
            <line x1="0" y1="12" x2="0" y2="-12" stroke="var(--color-primary-on-dark)" strokeWidth="1.5" />
            <path d="M -4 -6 L 0 -12 L 4 -6" fill="none" stroke="var(--color-primary-on-dark)" strokeWidth="1.5" />
            <text x="26" y="4" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">North axis</text>
          </g>
          <line x1="80" y1="704" x2="200" y2="704" stroke="var(--color-body-on-dark)" strokeOpacity="0.28" strokeWidth="1" />
          <line x1="80" y1="698" x2="80" y2="710" stroke="var(--color-body-on-dark)" strokeOpacity="0.28" strokeWidth="1" />
          <line x1="200" y1="698" x2="200" y2="710" stroke="var(--color-body-on-dark)" strokeOpacity="0.28" strokeWidth="1" />
          <text x="80" y="728" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">West Wing primary sightline corridor</text>
        </g>
      }
    />
  );
}
