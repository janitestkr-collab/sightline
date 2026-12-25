import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function JwstOpticsSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp infrared optical scale datum positioned clear of tripod secondary pin and bottom pills */}
          <line x1="48" y1="74" x2="48" y2="210" stroke="var(--color-body-on-dark)" strokeOpacity="0.22" strokeWidth="1" />
          <line x1="42" y1="84" x2="54" y2="84" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <line x1="42" y1="142" x2="54" y2="142" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <line x1="42" y1="200" x2="54" y2="200" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <text x="64" y="88" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">0.6 to 28 um IR</text>
          <text x="64" y="146" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">40 K cryogenic optics</text>
          <text x="64" y="204" fill="var(--color-body-muted)" fontSize="13" fontWeight="400">380 K sun-facing shield</text>
        </g>
      }
    />
  );
}
