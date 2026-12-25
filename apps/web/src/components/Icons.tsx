import { LayerIcon, type IconProps } from './IconBase';

export {
  CameraIcon,
  CommandIcon,
  CopyIcon,
  LinkIcon,
  MaximizeIcon,
  MessageIcon,
  PinIcon,
  PrinterIcon,
  RedoIcon,
  RepeatIcon,
  SearchIcon,
  TrashIcon,
  TrophyIcon,
  UndoIcon,
  VolumeIcon,
  WaveformIcon,
} from './DialogIcons';

export function SightlineMarkIcon({ size = 22 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="4.5" />}
      art={
        <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      }
      strokeD="M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z"
    />
  );
}

export function SigningHandIcon({ size = 20 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="6.5" y="10" width="10.5" height="9.5" rx="4.75" />}
      art={
        <path d="M9.5 11.5V5.75a1.25 1.25 0 0 1 2.5 0V10m0 0V4.75a1.25 1.25 0 0 1 2.5 0V10.5m0 0V6.75a1.25 1.25 0 0 1 2.5 0V13.5a6.5 6.5 0 0 1-6.5 6.5h-1a6 6 0 0 1-5.1-2.85l-2-3.2a1.35 1.35 0 0 1 2.15-1.6l2.45 2.4V8.5a1.25 1.25 0 0 1 2.5 0v3" />
      }
      strokeD="M19.5 6.5c1.1 1 1.7 2.3 1.7 3.8"
    />
  );
}

export function MicrophoneIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="9" y="3.5" width="6" height="10.5" rx="3" />}
      art={
        <>
          <rect x="9" y="3.5" width="6" height="10.5" rx="3" />
          <path d="M12 18v3m-3 0h6" />
        </>
      }
      strokeD="M5.5 11.5a6.5 6.5 0 0 0 13 0"
    />
  );
}

export function ExportIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="5" y="13.5" width="14" height="6.5" rx="2" />}
      art={<path d="M5 13.5v4A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-4" />}
      strokeD="M12 15V4.5m0 0-3.5 3.5M12 4.5 15.5 8"
    />
  );
}

export function UploadIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="8" />}
      art={<path d="M5 12h14" />}
      strokeD="M12 5v14"
    />
  );
}

export function MoveIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="4.5" />}
      art={<path d="M12 3v18M3 12h18" />}
      strokeD="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"
    />
  );
}

export function ScaleIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="6" y="6" width="12" height="12" rx="2.5" />}
      art={<path d="M15 4h5v5M9 20H4v-5" />}
      strokeD="M20 4l-6.5 6.5M4 20l6.5-6.5"
    />
  );
}

export function AvatarIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="8" r="3.5" />}
      art={<circle cx="12" cy="8" r="3.5" />}
      strokeD="M5.5 19.5a6.5 6.5 0 0 1 13 0"
    />
  );
}

export function BackingIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="12" y="4" width="8" height="16" rx="2" />}
      art={
        <>
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M12 4v16" />
        </>
      }
      strokeD="M12 8h8M12 12h8M12 16h8"
    />
  );
}

export function StopIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="6" y="6" width="12" height="12" rx="2" />}
      art={<rect x="6" y="6" width="12" height="12" rx="2" />}
      strokeD="M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8"
    />
  );
}

export function PlayIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M7.5 5.5 18.5 12l-11 6.5v-13Z" />}
      art={<path d="M7.5 5.5 18.5 12l-11 6.5v-13Z" fill="currentColor" />}
      strokeD="M7.5 5.5 18.5 12l-11 6.5"
    />
  );
}

export function SlidersIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={
        <>
          <circle cx="16" cy="7" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="17" r="2" />
        </>
      }
      art={<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12" />}
      strokeD="M16 5a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm-6 5a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm8 5a2 2 0 1 0 0 4 2 2 0 1 0 0-4Z"
    />
  );
}

export function EditIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M4 20h4.5L19 9.5a2 2 0 0 0-2.83-2.83L5.67 17.17 4 20Z" />}
      art={<path d="M4 20h4.5L19 9.5a2 2 0 0 0-2.83-2.83L5.67 17.17 4 20Z" />}
      strokeD="M13.5 9.5 16.5 12.5"
    />
  );
}

export function CloseIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="7.5" />}
      art={<path d="M6 6l12 12" />}
      strokeD="M18 6 6 18"
    />
  );
}

export function CheckIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="8" />}
      art={<path d="M5 12.5 9.5 17 19 7.5" />}
      strokeD="M5 12.5 9.5 17 19 7.5"
      strokeClass="l-stroke check-draw-path"
    />
  );
}

export function ResetIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="7.5" />}
      art={<path d="M4.5 4.5V9H9" />}
      strokeD="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"
    />
  );
}

export function ShieldIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M12 3.5 5 6.5v5.2c0 4.2 3 7.7 7 8.8 4-1.1 7-4.6 7-8.8V6.5l-7-3Z" />}
      art={<path d="M12 3.5 5 6.5v5.2c0 4.2 3 7.7 7 8.8 4-1.1 7-4.6 7-8.8V6.5l-7-3Z" />}
      strokeD="M12 8.5v4.5m0 3h.01"
    />
  );
}

export function MenuIcon({ size = 20 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="4" y="6" width="16" height="12" rx="3" />}
      art={<path d="M4 7h16M4 17h16" />}
      strokeD="M4 12h16"
    />
  );
}

export function SettingsGearIcon({ size = 18 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="5" />}
      art={
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a1.9 1.9 0 1 1-2.69 2.69l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a1.9 1.9 0 0 1-3.8 0v-.09A1.65 1.65 0 0 0 9.4 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a1.9 1.9 0 1 1-2.69-2.69l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3.6a1.9 1.9 0 0 1 0-3.8h.09A1.65 1.65 0 0 0 5.2 9.4a1.65 1.65 0 0 0-.33-1.82l-.06-.06a1.9 1.9 0 1 1 2.69-2.69l.06.06a1.65 1.65 0 0 0 1.82.33H9.4a1.65 1.65 0 0 0 1-1.51V3.6a1.9 1.9 0 0 1 3.8 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a1.9 1.9 0 1 1 2.69 2.69l-.06.06a1.65 1.65 0 0 0-.33 1.82V9.4a1.65 1.65 0 0 0 1.51 1h.09a1.9 1.9 0 0 1 0 3.8h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      }
      strokeD="M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4Z"
    />
  );
}

export function ChevronDownIcon({ size = 16 }: IconProps) {
  return <LayerIcon size={size} bg={<circle cx="12" cy="12" r="7" />} art={<path d="m6.5 9.5 5.5 5.5 5.5-5.5" />} strokeD="m6.5 9.5 5.5 5.5 5.5-5.5" />;
}

export function ChevronLeftIcon({ size = 16 }: IconProps) {
  return <LayerIcon size={size} bg={<circle cx="12" cy="12" r="7" />} art={<path d="m14.5 6.5-5.5 5.5 5.5 5.5" />} strokeD="m14.5 6.5-5.5 5.5 5.5 5.5" />;
}

export function ChevronRightIcon({ size = 16 }: IconProps) {
  return <LayerIcon size={size} bg={<circle cx="12" cy="12" r="7" />} art={<path d="m9.5 6.5 5.5 5.5-5.5 5.5" />} strokeD="m9.5 6.5 5.5 5.5-5.5 5.5" />;
}

export function PauseIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={
        <>
          <rect x="6.5" y="5.5" width="3.8" height="13" rx="1.2" />
          <rect x="13.7" y="5.5" width="3.8" height="13" rx="1.2" />
        </>
      }
      art={
        <>
          <rect x="6.5" y="5.5" width="3.8" height="13" rx="1.2" fill="currentColor" stroke="none" />
          <rect x="13.7" y="5.5" width="3.8" height="13" rx="1.2" fill="currentColor" stroke="none" />
        </>
      }
      strokeD="M8.4 5.5v13M15.6 5.5v13"
    />
  );
}

export function LibraryIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={
        <>
          <rect x="3.5" y="4.5" width="7" height="6.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="7" height="6" rx="1.5" />
        </>
      }
      art={
        <>
          <rect x="3.5" y="4.5" width="7" height="6.5" rx="1.5" />
          <rect x="13.5" y="4.5" width="7" height="6.5" rx="1.5" />
          <rect x="3.5" y="13.5" width="7" height="6" rx="1.5" />
        </>
      }
      strokeD="M15 13.5h4a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 19 19.5h-4A1.5 1.5 0 0 1 13.5 18v-3A1.5 1.5 0 0 1 15 13.5Z"
    />
  );
}

export function CompareIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="12.5" y="12" width="5.5" height="4.5" rx="1" />}
      art={
        <>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <rect x="12.5" y="12" width="5.5" height="4.5" rx="1" />
        </>
      }
      strokeD="M7.5 9.5 12 13"
    />
  );
}

export function BookOpenIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H12v15.5H6.5A2.5 2.5 0 0 0 4 21V6.5Z" />}
      art={<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H12v15.5H6.5A2.5 2.5 0 0 0 4 21V6.5Zm16 0A2.5 2.5 0 0 0 17.5 4H12v15.5h5.5A2.5 2.5 0 0 1 20 21V6.5Z" />}
      strokeD="M12 4v15.5"
    />
  );
}

export function FlipHorizontalIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<path d="M8.5 7.5 4 12l4.5 4.5v-9Z" />}
      art={<path d="M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5" />}
      strokeD="M12 4v16"
    />
  );
}

export function QrCodeIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={
        <>
          <rect x="4" y="4" width="6" height="6" rx="1" />
          <rect x="14" y="4" width="6" height="6" rx="1" />
          <rect x="4" y="14" width="6" height="6" rx="1" />
        </>
      }
      art={
        <>
          <rect x="4" y="4" width="6" height="6" rx="1" />
          <rect x="14" y="4" width="6" height="6" rx="1" />
          <rect x="4" y="14" width="6" height="6" rx="1" />
        </>
      }
      strokeD="M14 14h2.5v2.5H14V14Zm3.5 3.5H20V20h-2.5v-2.5ZM14 20h1.5m4.5-6h-1.5"
    />
  );
}

export function MinimizeIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<rect x="8" y="8" width="8" height="8" rx="1.5" />}
      art={<path d="M4 9h3.5A1.5 1.5 0 0 0 9 7.5V4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4" />}
      strokeD="M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20M20 15h-3.5a1.5 1.5 0 0 0-1.5 1.5V20"
    />
  );
}

export function SparkTuneIcon({ size = 16 }: IconProps) {
  return (
    <LayerIcon
      size={size}
      bg={<circle cx="12" cy="12" r="7" />}
      art={<path d="M4 8h9M17 8h3M4 16h3M11 16h9" />}
      strokeD="M15 6a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm-6 8a2 2 0 1 0 0 4 2 2 0 1 0 0-4Z"
    />
  );
}
