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
            <text x="30" y="8" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">North axis</text>
          </g>
          <line x1="80" y1="696" x2="240" y2="696" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1.25" />
          <line x1="80" y1="690" x2="80" y2="702" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1.25" />
          <line x1="240" y1="690" x2="240" y2="702" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1.25" />
          <text x="80" y="732" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">West Wing sightline axis</text>
        </g>
      }
    />
  );
}
