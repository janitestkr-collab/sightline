import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function JwstOpticsSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp infrared optical scale datum positioned clear of tripod secondary pin and bottom pills */}
          <line x1="48" y1="68" x2="48" y2="232" stroke="var(--color-body-on-dark)" strokeOpacity="0.26" strokeWidth="1.25" />
          <line x1="42" y1="84" x2="54" y2="84" stroke="var(--color-body-on-dark)" strokeOpacity="0.4" strokeWidth="1.25" />
          <line x1="42" y1="152" x2="54" y2="152" stroke="var(--color-body-on-dark)" strokeOpacity="0.4" strokeWidth="1.25" />
          <line x1="42" y1="220" x2="54" y2="220" stroke="var(--color-body-on-dark)" strokeOpacity="0.4" strokeWidth="1.25" />
          <text x="64" y="92" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">0.6–28 μm IR</text>
          <text x="64" y="160" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">40 K optics</text>
          <text x="64" y="228" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">380 K sunshield</text>
        </g>
      }
    />
  );
}
