import { ExhibitStageOverlay, type ExhibitStageOverlayProps } from './ExhibitStageOverlay';

export function NoaaLightningSvg(props: Omit<ExhibitStageOverlayProps, 'vectorAnnotations'>) {
  return (
    <ExhibitStageOverlay
      {...props}
      vectorAnnotations={
        <g aria-hidden="true" pointerEvents="none">
          {/* Crisp atmospheric altitude scale hairline kept clear of top/bottom stage controls */}
          <line x1="72" y1="168" x2="72" y2="636" stroke="var(--color-body-on-dark)" strokeOpacity="0.22" strokeWidth="1" />
          <line x1="66" y1="184" x2="78" y2="184" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <line x1="66" y1="416" x2="78" y2="416" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <line x1="66" y1="628" x2="78" y2="628" stroke="var(--color-body-on-dark)" strokeOpacity="0.34" strokeWidth="1" />
          <text x="86" y="188" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">12 km anvil</text>
          <text x="86" y="420" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">3 km base</text>
          <text x="86" y="632" fill="var(--ink-1)" fillOpacity="0.88" fontSize="25" fontWeight="400">0 km ground</text>
        </g>
      }
    />
  );
}
