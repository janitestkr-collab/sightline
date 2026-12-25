import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function DnaReplicationSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp strand polarity guide hairlines kept clear of DNA helix and bottom pills */}
          <line x1="64" y1="162" x2="284" y2="162" stroke="var(--color-primary-on-dark)" strokeOpacity="0.34" strokeWidth="1" strokeDasharray="5 5" />
          <text x="64" y="148" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">5&apos; to 3&apos; continuous leading strand</text>
          <line x1="64" y1="210" x2="284" y2="210" stroke="var(--color-body-on-dark)" strokeOpacity="0.26" strokeWidth="1" strokeDasharray="5 5" />
          <text x="64" y="196" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">3&apos; to 5&apos; lagging Okazaki bursts</text>
        </g>
      }
    />
  );
}
