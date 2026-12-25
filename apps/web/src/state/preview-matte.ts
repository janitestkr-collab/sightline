/**
 * Re-exports the dependency-free shared preview matte kernel so UI stage components
 * and the WebRTC/WebGL2 engine share identical framing and dark-curtain key math.
 */
export {
  computeBottomAnchoredPortraitAlpha,
  computeDarkCurtainMatteAlpha,
  computePreviewSourceCrop,
  DESKTOP_NOAA_CROP_WIDTH_RATIO,
  PORTRAIT_NOAA_CROP_WIDTH_RATIO,
  type PreviewCropMode,
  type PreviewMatteTuning,
  type PreviewSourceCropRect,
} from '../engine/matte-kernel';
