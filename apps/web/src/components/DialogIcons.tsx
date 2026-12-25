import { LayerIcon, type IconProps } from './IconBase';

export function CameraIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="3.5" y="6.5" width="13" height="11" rx="2.5" />}
      art={<rect x="3.5" y="6.5" width="13" height="11" rx="2.5" />}
      strokeD="m16.5 10 4-2.2v8.4l-4-2.2"
    />
  );
}

export function VolumeIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M5 10h3.5L13 6v12l-4.5-4H5v-4Z" />}
      art={<path d="M5 10h3.5L13 6v12l-4.5-4H5v-4Z" />}
      strokeD="M16.5 9a4.2 4.2 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"
    />
  );
}

export function UndoIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="14" r="5" />}
      art={<path d="M8 7 4 11l4 4" />}
      strokeD="M4 11h10a5 5 0 1 1 0 10h-2"
    />
  );
}

export function RedoIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="14" r="5" />}
      art={<path d="m16 7 4 4-4 4" />}
      strokeD="M20 11H10a5 5 0 1 0 0 10h2"
    />
  );
}

export function PinIcon({ size = 14 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M14.5 4.5 19.5 9.5l-1.4 1.4-1.6-.5-3.4 3.4.7 2.8-1.4 1.4-6.2-6.2 1.4-1.4 2.8.7 3.4-3.4-.5-1.6 1.4-1.4Z" />}
      art={<path d="M14.5 4.5 19.5 9.5l-1.4 1.4-1.6-.5-3.4 3.4.7 2.8-1.4 1.4-6.2-6.2 1.4-1.4 2.8.7 3.4-3.4-.5-1.6 1.4-1.4Z" />}
      strokeD="m9.3 14.7-4.8 4.8"
    />
  );
}

export function WaveformIcon({ size = 22 }: IconProps) {
  return (
    <svg className="sl-icon" width={size} height={size} viewBox="0 0 24 18" fill="none" aria-hidden="true">
      <g className="l-bg" fill="currentColor" fillOpacity="0.16">
        <rect x="2" y="4" width="20" height="10" rx="5" />
      </g>
      <g className="l-art">
        <rect className="wave-bar wave-bar-1" x="2" y="6" width="2.2" height="6" rx="1.1" fill="currentColor" />
        <rect className="wave-bar wave-bar-2" x="6.5" y="3" width="2.2" height="12" rx="1.1" fill="currentColor" />
        <rect className="wave-bar wave-bar-3" x="11" y="1.5" width="2.2" height="15" rx="1.1" fill="currentColor" />
        <rect className="wave-bar wave-bar-4" x="15.5" y="4.5" width="2.2" height="9" rx="1.1" fill="currentColor" />
        <rect className="wave-bar wave-bar-5" x="20" y="7" width="2.2" height="4" rx="1.1" fill="currentColor" />
      </g>
      <path className="l-stroke" pathLength={1} d="M2 9h20" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

export function LinkIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="7" />}
      art={<path d="M10.5 7.5l1.8-1.8a3.5 3.5 0 0 1 5 5l-1.8 1.8M13.5 16.5l-1.8 1.8a3.5 3.5 0 1 1-5-5l1.8-1.8" />}
      strokeD="M9.5 14.5 14.5 9.5"
    />
  );
}

export function MessageIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6.5a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5v-3.5A2.5 2.5 0 0 1 5 13V6.5Z" />}
      art={<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6.5a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5v-3.5A2.5 2.5 0 0 1 5 13V6.5Z" />}
      strokeD="M8.5 9.5h7M8.5 12.5h4.5"
    />
  );
}

export function TrashIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M7.5 7l.8 11.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4L16.5 7H7.5Z" />}
      art={<path d="M4.5 7h15M9.5 4.5h5M7.5 7l.8 11.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4L16.5 7" />}
      strokeD="M10.5 11v5M13.5 11v5"
    />
  );
}

export function RepeatIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="4" y="7.5" width="16" height="9" rx="2" />}
      art={<path d="M17 4.5 20 7.5 17 10.5M4 11V9.5a2 2 0 0 1 2-2h14" />}
      strokeD="M7 19.5 4 16.5l3-3M20 13v1.5a2 2 0 0 1-2 2H4"
    />
  );
}

export function CommandIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="9" y="9" width="6" height="6" rx="1" />}
      art={<path d="M9 9h6v6H9V9Zm0 0V6.5a2.5 2.5 0 1 0-2.5 2.5H9Zm6 0V6.5a2.5 2.5 0 1 1 2.5 2.5H15Z" />}
      strokeD="M9 15v2.5a2.5 2.5 0 1 1-2.5-2.5H9Zm6 0v2.5a2.5 2.5 0 1 0 2.5-2.5H15Z"
    />
  );
}

export function MaximizeIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="6" y="6" width="12" height="12" rx="2" />}
      art={<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9" />}
      strokeD="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"
    />
  );
}

export function SearchIcon({ size = 16 }: IconProps) {
  return <LayerIcon size={size} bg={<circle cx="11" cy="11" r="6.5" />} art={<circle cx="11" cy="11" r="6.5" />} strokeD="m16 16 4 4" />;
}

export function CopyIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="9" y="9" width="10.5" height="10.5" rx="2" />}
      art={<rect x="9" y="9" width="10.5" height="10.5" rx="2" />}
      strokeD="M15 9V6.5a2 2 0 0 0-2-2H6.5a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2H9"
    />
  );
}

export function PrinterIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="7" y="13.5" width="10" height="6" rx="1" />}
      art={
        <>
          <path d="M7 8V4.5h10V8" />
          <rect x="4" y="8" width="16" height="8" rx="2" />
        </>
      }
      strokeD="M7 13.5h10v6H7v-6Z"
    />
  );
}

export function TrophyIcon({ size = 22 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M7 4.5h10v5a5 5 0 0 1-10 0v-5Z" />}
      art={<path d="M7 4.5h10v5a5 5 0 0 1-10 0v-5Zm0 2H4.5A1.5 1.5 0 0 0 3 8v1a3.5 3.5 0 0 0 3.5 3.5H7m10-6h2.5A1.5 1.5 0 0 1 21 8v1a3.5 3.5 0 0 1-3.5 3.5H17" />}
      strokeD="M12 14.5v5M8.5 19.5h7"
    />
  );
}
