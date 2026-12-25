import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function DnaReplicationSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp strand polarity guide hairlines kept clear of DNA helix and bottom pills */}
          <line x1="56" y1="138" x2="350" y2="138" stroke="var(--color-primary-on-dark)" strokeOpacity="0.4" strokeWidth="1.25" strokeDasharray="6 6" />
          <text x="56" y="122" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">5&apos; to 3&apos; leading strand</text>
          <line x1="56" y1="208" x2="350" y2="208" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1.25" strokeDasharray="6 6" />
          <text x="56" y="192" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">3&apos; to 5&apos; Okazaki bursts</text>
        </g>
      }
    />
  );
}
