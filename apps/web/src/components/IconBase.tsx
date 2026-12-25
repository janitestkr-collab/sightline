import type { ReactNode } from 'react';

export interface IconProps {
  size?: number;
}

export const ART_STROKE = {
  stroke: 'currentColor',
  strokeWidth: '1.75',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

/**
 * Compact 3-Layer Decomposed SVG Icon wrapper:
 * `.l-bg` (fillOpacity=0.16) + `.l-art` (strokeWidth=1.75) + `.l-stroke` (pathLength=1).
 */
export function LayerIcon({
  size,
  viewBox = '0 0 24 24',
  bg,
  art,
  strokeD,
  strokeClass = 'l-stroke',
}: {
  size: number;
  viewBox?: string;
  bg: ReactNode;
  art: ReactNode;
  strokeD: string;
  strokeClass?: string;
}) {
  return (
    <svg className="sl-icon" width={size} height={size} viewBox={viewBox} fill="none" aria-hidden="true">
      <g className="l-bg" fill="currentColor" fillOpacity="0.16">
        {bg}
      </g>
      <g className="l-art" {...ART_STROKE}>
        {art}
      </g>
      <path className={strokeClass} pathLength={1} d={strokeD} {...ART_STROKE} />
    </svg>
  );
}
