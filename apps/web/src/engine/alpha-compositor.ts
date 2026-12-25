import type {
  AlphaShaderParams,
  CompositorMetrics,
  CompositorTier,
  StageSurfaceHex,
} from "./types";

const VALID_STAGE_HEX_RE = /^#[0-9a-f]{6}$/i;

export const DEFAULT_MATTE_STAGE_BG_HEX: StageSurfaceHex = "#11151e";

export function normalizeStageBgHex(
  hex?: string | null,
  fallback: StageSurfaceHex = DEFAULT_MATTE_STAGE_BG_HEX
): StageSurfaceHex {
  if (typeof hex === "string") {
    const trimmed = hex.trim();
    if (VALID_STAGE_HEX_RE.test(trimmed)) {
      return trimmed.toLowerCase() as StageSurfaceHex;
    }
  }
  return fallback;
}

export const DEFAULT_ALPHA_SHADER_PARAMS: AlphaShaderParams = {
  alphaLow: 0.06,
  alphaHigh: 0.94,
  stageBg: DEFAULT_MATTE_STAGE_BG_HEX,
  despillStrength: 0.25,
};

export const CANVAS2D_MAX_FPS = 15;
export const CANVAS2D_FRAME_INTERVAL_MS = 1000 / CANVAS2D_MAX_FPS;
export const LOW_FPS_THRESHOLD = 18;
export const LOW_FPS_SUSTAINED_MS = 3000;

export const SLG3_ALPHA_VERTEX_SHADER = `#version 300 es
precision mediump float;

layout(location = 0) in vec2 a_position;
out vec2 v_uv;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = vec2((a_position.x + 1.0) * 0.5, (1.0 - a_position.y) * 0.5);
}
`;

export const SLG3_ALPHA_FRAGMENT_SHADER = `#version 300 es
precision mediump float;

in vec2 v_uv;
uniform sampler2D u_video;
uniform vec2 u_texelSize;
uniform float u_alphaLow;
uniform float u_alphaHigh;
uniform vec3 u_stageBg;
uniform float u_despillStrength;
uniform float u_solidBacking;

out vec4 fragColor;

void main() {
  float seamPad = u_texelSize.y * 1.5;
  vec2 rgbUv   = vec2(v_uv.x, clamp(v_uv.y * 0.5, seamPad, 0.5 - seamPad));
  vec2 alphaUv = vec2(v_uv.x, clamp(0.5 + v_uv.y * 0.5, 0.5 + seamPad, 1.0 - seamPad));

  vec3 rgb = texture(u_video, rgbUv).rgb;
  vec3 matteSample = texture(u_video, alphaUv).rgb;
  float rawAlpha = dot(matteSample, vec3(0.299, 0.587, 0.114));
  float alpha = smoothstep(u_alphaLow, u_alphaHigh, rawAlpha);

  float edgeFactor = (1.0 - alpha) * smoothstep(0.02, 0.55, alpha);
  vec3 cleanRgb = mix(rgb, mix(rgb, u_stageBg, 0.35), edgeFactor * u_despillStrength);

  if (u_solidBacking > 0.5) {
    vec3 solidRgb = mix(u_stageBg, cleanRgb, alpha);
    fragColor = vec4(solidRgb, 1.0);
  } else {
    fragColor = vec4(cleanRgb * alpha, alpha);
  }
}
`;

export type CompositorTierReason =
  | "initial"
  | "webgl2_unavailable"
  | "webgl2_init_failed"
  | "webgl_context_lost"
  | "sustained_low_fps"
  | "high_contrast_backing"
  | "restored";

export interface ImageDataLike {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface Canvas2dContextLike {
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(image: unknown, dx: number, dy: number, dw?: number, dh?: number): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageDataLike;
  putImageData(imageData: ImageDataLike, dx: number, dy: number): void;
  createImageData(sw: number, sh: number): ImageDataLike;
}

export interface CompositorCanvasLike {
  width: number;
  height: number;
  getContext(
    contextId: "webgl2",
    options?: WebGLContextAttributes
  ): WebGL2RenderingContext | null;
  getContext(
    contextId: "2d",
    options?: CanvasRenderingContext2DSettings
  ): Canvas2dContextLike | null;
  getContext(contextId: string, options?: unknown): unknown;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface VideoFrameSourceLike {
  videoWidth: number;
  videoHeight: number;
  readonly readyState: number;
  requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export interface AlphaCompositorOptions {
  readonly stageBg?: StageSurfaceHex;
  readonly alphaLow?: number;
  readonly alphaHigh?: number;
  readonly despillStrength?: number;
  readonly highContrastBacking?: boolean;
  readonly lowFpsThreshold?: number;
  readonly lowFpsSustainedMs?: number;
  readonly createStagingCanvas?: () => CompositorCanvasLike;
  readonly onTierChange?: (tier: CompositorTier, reason: CompositorTierReason) => void;
  readonly onResize?: (width: number, avatarHeight: number) => void;
}

export interface SyntheticFrameOptions {
  readonly width?: number;
  readonly avatarHeight?: number;
  readonly subjectRgb?: readonly [number, number, number];
  readonly backdropRgb?: readonly [number, number, number];
}

export interface SyntheticDoubleHeightFrame {
  readonly width: number;
  readonly avatarHeight: number;
  readonly stackedHeight: number;
  readonly rgba: Uint8ClampedArray;
}

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function clampRange(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) {
    return x < edge0 ? 0 : 1;
  }
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function hexToNormalizedRgb(hex: StageSurfaceHex): readonly [number, number, number] {
  const normalized = normalizeStageBgHex(hex, DEFAULT_MATTE_STAGE_BG_HEX);
  if (normalized === "#000000") {
    return [0, 0, 0];
  }
  const clean = normalized.slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

export function computeSeamClampedUvs(
  u: number,
  v: number,
  videoHeight: number
): {
  readonly rgbU: number;
  readonly rgbV: number;
  readonly alphaU: number;
  readonly alphaV: number;
  readonly seamPad: number;
} {
  const safeHeight = Math.max(4, videoHeight);
  const seamPad = 1.5 / safeHeight;
  const clampedU = clamp01(u);
  const clampedV = clamp01(v);
  return {
    rgbU: clampedU,
    rgbV: clampRange(clampedV * 0.5, seamPad, 0.5 - seamPad),
    alphaU: clampedU,
    alphaV: clampRange(0.5 + clampedV * 0.5, 0.5 + seamPad, 1.0 - seamPad),
    seamPad,
  };
}

export function compositeDoubleHeightPixel(
  rgb: readonly [number, number, number],
  matte: readonly [number, number, number],
  params: Partial<AlphaShaderParams> = {}
): readonly [number, number, number, number] {
  const alphaLow = params.alphaLow ?? DEFAULT_ALPHA_SHADER_PARAMS.alphaLow;
  const alphaHigh = params.alphaHigh ?? DEFAULT_ALPHA_SHADER_PARAMS.alphaHigh;
  const stageBg = normalizeStageBgHex(params.stageBg, DEFAULT_ALPHA_SHADER_PARAMS.stageBg);
  const despillStrength =
    params.despillStrength ?? DEFAULT_ALPHA_SHADER_PARAMS.despillStrength;

  const rawAlpha = matte[0] * 0.299 + matte[1] * 0.587 + matte[2] * 0.114;
  const alpha = smoothstep(alphaLow, alphaHigh, rawAlpha);
  const stageRgb = hexToNormalizedRgb(stageBg);
  const solidBacking = Boolean(params.solidBacking);

  if (alpha <= 0) {
    if (solidBacking) {
      return [stageRgb[0], stageRgb[1], stageRgb[2], 1];
    }
    return [0, 0, 0, 0];
  }

  const edgeFactor = (1 - alpha) * smoothstep(0.02, 0.55, alpha);
  const blend = edgeFactor * despillStrength;

  const cleanR = rgb[0] + ((rgb[0] + (stageRgb[0] - rgb[0]) * 0.35) - rgb[0]) * blend;
  const cleanG = rgb[1] + ((rgb[1] + (stageRgb[1] - rgb[1]) * 0.35) - rgb[1]) * blend;
  const cleanB = rgb[2] + ((rgb[2] + (stageRgb[2] - rgb[2]) * 0.35) - rgb[2]) * blend;

  if (solidBacking) {
    return [
      stageRgb[0] * (1 - alpha) + cleanR * alpha,
      stageRgb[1] * (1 - alpha) + cleanG * alpha,
      stageRgb[2] * (1 - alpha) + cleanB * alpha,
      1,
    ];
  }

  return [cleanR * alpha, cleanG * alpha, cleanB * alpha, alpha];
}

export function compositeDoubleHeightFrameCpu(
  stackedRgba: Uint8ClampedArray,
  width: number,
  stackedHeight: number,
  params: Partial<AlphaShaderParams> = {}
): Uint8ClampedArray {
  const avatarHeight = Math.floor(stackedHeight / 2);
  const out = new Uint8ClampedArray(width * avatarHeight * 4);
  if (width <= 0 || avatarHeight <= 0) {
    return out;
  }

  for (let y = 0; y < avatarHeight; y++) {
    const v = avatarHeight > 1 ? y / (avatarHeight - 1) : 0;
    const { rgbV, alphaV } = computeSeamClampedUvs(0, v, stackedHeight);
    const rgbRow = Math.min(avatarHeight - 1, Math.max(0, Math.round(rgbV * (stackedHeight - 1))));
    const alphaRow = Math.min(
      stackedHeight - 1,
      Math.max(avatarHeight, Math.round(alphaV * (stackedHeight - 1)))
    );

    for (let x = 0; x < width; x++) {
      const rgbIdx = (rgbRow * width + x) * 4;
      const alphaIdx = (alphaRow * width + x) * 4;
      const outIdx = (y * width + x) * 4;

      const rgb: readonly [number, number, number] = [
        (stackedRgba[rgbIdx] ?? 0) / 255,
        (stackedRgba[rgbIdx + 1] ?? 0) / 255,
        (stackedRgba[rgbIdx + 2] ?? 0) / 255,
      ];
      const matte: readonly [number, number, number] = [
        (stackedRgba[alphaIdx] ?? 0) / 255,
        (stackedRgba[alphaIdx + 1] ?? 0) / 255,
        (stackedRgba[alphaIdx + 2] ?? 0) / 255,
      ];

      const [rPremul, gPremul, bPremul, alpha] = compositeDoubleHeightPixel(rgb, matte, params);
      if (alpha <= 0) {
        out[outIdx] = 0;
        out[outIdx + 1] = 0;
        out[outIdx + 2] = 0;
        out[outIdx + 3] = 0;
      } else {
        // Canvas2D putImageData expects straight RGBA
        out[outIdx] = Math.round(clamp01(rPremul / alpha) * 255);
        out[outIdx + 1] = Math.round(clamp01(gPremul / alpha) * 255);
        out[outIdx + 2] = Math.round(clamp01(bPremul / alpha) * 255);
        out[outIdx + 3] = Math.round(clamp01(alpha) * 255);
      }
    }
  }

  return out;
}

/**
 * Generates a deterministic double-height RGB+Alpha test frame matching Sign-Speak's
 * slg.3 transparent stream layout (top half = RGB signer silhouette, bottom half = soft grayscale matte).
 */
export function generateSyntheticDoubleHeightFrame(
  options: SyntheticFrameOptions = {}
): SyntheticDoubleHeightFrame {
  const width = Math.max(8, Math.floor(options.width ?? 256));
  const avatarHeight = Math.max(8, Math.floor(options.avatarHeight ?? 256));
  const stackedHeight = avatarHeight * 2;
  const subjectRgb = options.subjectRgb ?? [216, 178, 152];
  const backdropRgb = options.backdropRgb ?? [39, 39, 41];

  const rgba = new Uint8ClampedArray(width * stackedHeight * 4);
  const cx = width * 0.5;
  const cy = avatarHeight * 0.55;
  const rx = width * 0.28;
  const ry = avatarHeight * 0.36;

  for (let y = 0; y < avatarHeight; y++) {
    for (let x = 0; x < width; x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const torsoDist = Math.hypot(nx, ny);

      const headNx = (x - cx) / (width * 0.14);
      const headNy = (y - avatarHeight * 0.24) / (avatarHeight * 0.14);
      const headDist = Math.hypot(headNx, headNy);

      const minDist = Math.min(torsoDist, headDist);
      const softAlpha = 1 - smoothstep(0.82, 1.08, minDist);
      const matteByte = Math.round(clamp01(softAlpha) * 255);

      const topIdx = (y * width + x) * 4;
      const bottomIdx = ((y + avatarHeight) * width + x) * 4;

      if (softAlpha > 0.01) {
        rgba[topIdx] = subjectRgb[0];
        rgba[topIdx + 1] = subjectRgb[1];
        rgba[topIdx + 2] = subjectRgb[2];
        rgba[topIdx + 3] = 255;
      } else {
        rgba[topIdx] = backdropRgb[0];
        rgba[topIdx + 1] = backdropRgb[1];
        rgba[topIdx + 2] = backdropRgb[2];
        rgba[topIdx + 3] = 255;
      }

      rgba[bottomIdx] = matteByte;
      rgba[bottomIdx + 1] = matteByte;
      rgba[bottomIdx + 2] = matteByte;
      rgba[bottomIdx + 3] = 255;
    }
  }

  return {
    width,
    avatarHeight,
    stackedHeight,
    rgba,
  };
}

interface GlResources {
  readonly gl: WebGL2RenderingContext;
  readonly program: WebGLProgram;
  readonly texture: WebGLTexture;
  readonly vao: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly uVideo: WebGLUniformLocation | null;
  readonly uTexelSize: WebGLUniformLocation | null;
  readonly uAlphaLow: WebGLUniformLocation | null;
  readonly uAlphaHigh: WebGLUniformLocation | null;
  readonly uStageBg: WebGLUniformLocation | null;
  readonly uDespillStrength: WebGLUniformLocation | null;
  readonly uSolidBacking: WebGLUniformLocation | null;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function initWebGl2(canvas: CompositorCanvasLike): GlResources | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: "high-performance",
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const vert = compileShader(gl, gl.VERTEX_SHADER, SLG3_ALPHA_VERTEX_SHADER);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, SLG3_ALPHA_FRAGMENT_SHADER);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  if (!vao || !buffer || !texture) {
    if (vao) gl.deleteVertexArray(vao);
    if (buffer) gl.deleteBuffer(buffer);
    if (texture) gl.deleteTexture(texture);
    gl.deleteProgram(program);
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);

  return {
    gl,
    program,
    texture,
    vao,
    buffer,
    uVideo: gl.getUniformLocation(program, "u_video"),
    uTexelSize: gl.getUniformLocation(program, "u_texelSize"),
    uAlphaLow: gl.getUniformLocation(program, "u_alphaLow"),
    uAlphaHigh: gl.getUniformLocation(program, "u_alphaHigh"),
    uStageBg: gl.getUniformLocation(program, "u_stageBg"),
    uDespillStrength: gl.getUniformLocation(program, "u_despillStrength"),
    uSolidBacking: gl.getUniformLocation(program, "u_solidBacking"),
  };
}

export class AlphaCompositor {
  private readonly canvas: CompositorCanvasLike;
  private readonly createStagingCanvas: () => CompositorCanvasLike;
  private readonly onTierChange?: (tier: CompositorTier, reason: CompositorTierReason) => void;
  private readonly onResize?: (width: number, avatarHeight: number) => void;
  private readonly lowFpsThreshold: number;
  private readonly lowFpsSustainedMs: number;

  private params: AlphaShaderParams;
  private tier: CompositorTier = "webgl2";
  private highContrastBacking: boolean;
  private glRes: GlResources | null = null;
  private ctx2d: Canvas2dContextLike | null = null;
  private stagingCanvas: CompositorCanvasLike | null = null;
  private stagingCtx: Canvas2dContextLike | null = null;

  private videoWidth = 0;
  private avatarHeight = 0;
  private framesRendered = 0;
  private measuredFps = 0;
  private lastArrivalMs: number | null = null;
  private lastCanvas2dRenderMs: number | null = null;
  private lowFpsDurationMs = 0;

  private running = false;
  private activeVideo: VideoFrameSourceLike | null = null;
  private vfcHandle: number | null = null;
  private rafHandle: number | null = null;
  private disposed = false;

  private readonly handleContextLost = (event: unknown): void => {
    if (
      typeof event === "object" &&
      event !== null &&
      "preventDefault" in event &&
      typeof (event as { preventDefault: unknown }).preventDefault === "function"
    ) {
      (event as { preventDefault: () => void }).preventDefault();
    }
    this.releaseGlResources();
    const ctx2d = this.canvas.getContext("2d", { alpha: true });
    if (ctx2d) {
      this.ctx2d = ctx2d;
    }
    if (this.tier !== "solid") {
      if (this.ctx2d) {
        this.setTier("canvas2d", "webgl_context_lost");
      } else {
        this.setTier("solid", "webgl_context_lost");
      }
    }
  };

  constructor(canvas: CompositorCanvasLike, options: AlphaCompositorOptions = {}) {
    this.canvas = canvas;
    this.params = {
      alphaLow: options.alphaLow ?? DEFAULT_ALPHA_SHADER_PARAMS.alphaLow,
      alphaHigh: options.alphaHigh ?? DEFAULT_ALPHA_SHADER_PARAMS.alphaHigh,
      stageBg: normalizeStageBgHex(options.stageBg, DEFAULT_ALPHA_SHADER_PARAMS.stageBg),
      despillStrength:
        options.despillStrength ?? DEFAULT_ALPHA_SHADER_PARAMS.despillStrength,
    };
    this.highContrastBacking = options.highContrastBacking ?? false;
    this.lowFpsThreshold = options.lowFpsThreshold ?? LOW_FPS_THRESHOLD;
    this.lowFpsSustainedMs = options.lowFpsSustainedMs ?? LOW_FPS_SUSTAINED_MS;
    this.onTierChange = options.onTierChange;
    this.onResize = options.onResize;
    this.createStagingCanvas =
      options.createStagingCanvas ??
      (() => {
        if (typeof document === "undefined") {
          throw new Error("Document is unavailable; supply createStagingCanvas in non-DOM environments.");
        }
        return document.createElement("canvas") as unknown as CompositorCanvasLike;
      });

    this.canvas.addEventListener("webglcontextlost", this.handleContextLost);

    this.initializeRenderContext();
    if (this.highContrastBacking) {
      this.setTier("solid", "high_contrast_backing");
    } else if (this.glRes) {
      this.tier = "webgl2";
    } else if (this.ctx2d) {
      this.setTier("canvas2d", "webgl2_unavailable");
    } else {
      this.setTier("solid", "webgl2_unavailable");
    }
  }

  private initializeRenderContext(): void {
    const glRes = initWebGl2(this.canvas);
    if (glRes) {
      this.glRes = glRes;
      return;
    }
    const ctx2d = this.canvas.getContext("2d", { alpha: true });
    if (ctx2d) {
      this.ctx2d = ctx2d;
    }
  }

  private initializePreferredTier(): void {
    const glRes = initWebGl2(this.canvas);
    if (glRes) {
      this.glRes = glRes;
      this.tier = "webgl2";
      return;
    }
    this.transitionToCanvas2d("webgl2_unavailable");
  }

  private transitionToCanvas2d(reason: CompositorTierReason): void {
    const ctx2d = this.canvas.getContext("2d", { alpha: true });
    if (ctx2d) {
      this.ctx2d = ctx2d;
      this.setTier("canvas2d", reason);
      return;
    }
    this.setTier("solid", reason);
  }

  private setTier(nextTier: CompositorTier, reason: CompositorTierReason): void {
    const changed = this.tier !== nextTier || reason !== "initial";
    this.tier = nextTier;
    if (changed) {
      this.onTierChange?.(nextTier, reason);
    }
  }

  private ensureStagingCanvas(width: number, height: number): Canvas2dContextLike | null {
    if (!this.stagingCanvas) {
      this.stagingCanvas = this.createStagingCanvas();
      this.stagingCtx = this.stagingCanvas.getContext("2d", {
        willReadFrequently: true,
      });
    }
    if (!this.stagingCanvas || !this.stagingCtx) {
      return null;
    }
    if (this.stagingCanvas.width !== width || this.stagingCanvas.height !== height) {
      this.stagingCanvas.width = width;
      this.stagingCanvas.height = height;
    }
    return this.stagingCtx;
  }

  private syncDimensions(width: number, stackedHeight: number): number {
    const halfH = Math.floor(stackedHeight / 2);
    if (width <= 0 || halfH <= 0) {
      return 0;
    }
    if (this.videoWidth !== width || this.avatarHeight !== halfH) {
      this.videoWidth = width;
      this.avatarHeight = halfH;
      this.canvas.width = width;
      this.canvas.height = halfH;
      if (this.glRes) {
        this.glRes.gl.viewport(0, 0, width, halfH);
      }
      this.onResize?.(width, halfH);
    }
    return halfH;
  }

  private updateFpsTelemetry(nowMs: number): void {
    if (this.lastArrivalMs !== null) {
      const deltaMs = nowMs - this.lastArrivalMs;
      if (deltaMs > 0) {
        this.measuredFps = 1000 / deltaMs;
        if (this.measuredFps < this.lowFpsThreshold) {
          this.lowFpsDurationMs += deltaMs;
          if (this.lowFpsDurationMs >= this.lowFpsSustainedMs && this.tier !== "solid") {
            this.setTier("solid", "sustained_low_fps");
          }
        } else {
          this.lowFpsDurationMs = 0;
        }
      }
    }
    this.lastArrivalMs = nowMs;
  }

  public setStageBg(stageBg: StageSurfaceHex): void {
    this.params = {
      ...this.params,
      stageBg: normalizeStageBgHex(stageBg, this.params.stageBg),
    };
    if (this.glRes) {
      const { gl, program } = this.glRes;
      const stageRgb = hexToNormalizedRgb(this.params.stageBg);
      gl.useProgram(program);
      gl.uniform3f(this.glRes.uStageBg, stageRgb[0], stageRgb[1], stageRgb[2]);
    }
  }

  public setShaderParams(partial: Partial<AlphaShaderParams>): void {
    const nextAlphaLow =
      typeof partial.alphaLow === "number" && Number.isFinite(partial.alphaLow)
        ? clamp01(partial.alphaLow)
        : this.params.alphaLow;
    const nextAlphaHigh =
      typeof partial.alphaHigh === "number" && Number.isFinite(partial.alphaHigh)
        ? clamp01(partial.alphaHigh)
        : this.params.alphaHigh;
    const nextDespillStrength =
      typeof partial.despillStrength === "number" && Number.isFinite(partial.despillStrength)
        ? clamp01(partial.despillStrength)
        : this.params.despillStrength;
    const nextStageBg =
      partial.stageBg !== undefined
        ? normalizeStageBgHex(partial.stageBg, this.params.stageBg)
        : this.params.stageBg;
    const nextSolidBacking =
      partial.solidBacking !== undefined ? partial.solidBacking : this.params.solidBacking;

    this.params = {
      alphaLow: nextAlphaLow,
      alphaHigh: nextAlphaHigh,
      stageBg: nextStageBg,
      despillStrength: nextDespillStrength,
      ...(nextSolidBacking !== undefined ? { solidBacking: nextSolidBacking } : {}),
    };

    if (this.glRes) {
      const { gl, program } = this.glRes;
      const stageRgb = hexToNormalizedRgb(this.params.stageBg);
      gl.useProgram(program);
      gl.uniform1f(this.glRes.uAlphaLow, this.params.alphaLow);
      gl.uniform1f(this.glRes.uAlphaHigh, this.params.alphaHigh);
      gl.uniform3f(this.glRes.uStageBg, stageRgb[0], stageRgb[1], stageRgb[2]);
      gl.uniform1f(this.glRes.uDespillStrength, this.params.despillStrength);
    }
  }

  public getShaderParams(): AlphaShaderParams {
    return { ...this.params };
  }

  public setHighContrastBacking(enabled: boolean): void {
    this.highContrastBacking = enabled;
    if (enabled) {
      this.setTier("solid", "high_contrast_backing");
      return;
    }
    this.lowFpsDurationMs = 0;
    if (this.glRes) {
      this.setTier("webgl2", "restored");
    } else if (this.ctx2d) {
      this.setTier("canvas2d", "restored");
    } else {
      this.initializePreferredTier();
    }
  }

  public getMetrics(): CompositorMetrics {
    return {
      tier: this.tier,
      videoWidth: this.videoWidth,
      avatarHeight: this.avatarHeight,
      fps: Number(this.measuredFps.toFixed(1)),
      framesRendered: this.framesRendered,
      lowFpsDurationMs: this.lowFpsDurationMs,
      highContrastBacking: this.highContrastBacking,
      stageBg: this.params.stageBg,
    };
  }

  public renderFrame(video: VideoFrameSourceLike, nowMs: number = performance.now()): boolean {
    if (this.disposed || video.readyState < 2) {
      return false;
    }
    const width = video.videoWidth;
    const stackedHeight = video.videoHeight;
    const halfH = this.syncDimensions(width, stackedHeight);
    if (halfH <= 0) {
      return false;
    }

    this.updateFpsTelemetry(nowMs);

    const solidBacking = this.tier === "solid" || this.highContrastBacking;

    // Render top RGB half composited on solid stageBg (#272729 / #000000) when solid backing
    // is active or degraded, so the raw bottom grayscale matte is NEVER exposed.
    if (this.glRes) {
      const { gl, program, texture, vao } = this.glRes;
      const stageRgb = hexToNormalizedRgb(this.params.stageBg);

      gl.viewport(0, 0, width, halfH);
      if (solidBacking) {
        gl.clearColor(stageRgb[0], stageRgb[1], stageRgb[2], 1);
      } else {
        gl.clearColor(0, 0, 0, 0);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        video as unknown as TexImageSource
      );

      gl.uniform1i(this.glRes.uVideo, 0);
      gl.uniform2f(this.glRes.uTexelSize, 1 / width, 1 / stackedHeight);
      gl.uniform1f(this.glRes.uAlphaLow, this.params.alphaLow);
      gl.uniform1f(this.glRes.uAlphaHigh, this.params.alphaHigh);
      gl.uniform3f(this.glRes.uStageBg, stageRgb[0], stageRgb[1], stageRgb[2]);
      gl.uniform1f(this.glRes.uDespillStrength, this.params.despillStrength);
      gl.uniform1f(this.glRes.uSolidBacking, solidBacking ? 1 : 0);

      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);

      this.framesRendered += 1;
      return true;
    }

    if (this.ctx2d) {
      if (
        this.lastCanvas2dRenderMs !== null &&
        nowMs - this.lastCanvas2dRenderMs < CANVAS2D_FRAME_INTERVAL_MS
      ) {
        return false;
      }
      const staging = this.ensureStagingCanvas(width, stackedHeight);
      if (!staging) {
        this.setTier("solid", "webgl2_init_failed");
        return false;
      }

      staging.drawImage(video, 0, 0, width, stackedHeight);
      const raw = staging.getImageData(0, 0, width, stackedHeight);
      const composited = compositeDoubleHeightFrameCpu(
        raw.data,
        width,
        stackedHeight,
        { ...this.params, solidBacking }
      );
      const outImg = this.ctx2d.createImageData(width, halfH);
      outImg.data.set(composited);
      this.ctx2d.clearRect(0, 0, width, halfH);
      this.ctx2d.putImageData(outImg, 0, 0);

      this.lastCanvas2dRenderMs = nowMs;
      this.framesRendered += 1;
      return true;
    }

    return false;
  }

  public start(video: VideoFrameSourceLike): void {
    if (this.disposed) return;
    this.stop();
    this.activeVideo = video;
    this.running = true;
    this.scheduleNextFrame();
  }

  private scheduleNextFrame(): void {
    if (!this.running || !this.activeVideo) return;
    const video = this.activeVideo;
    if (typeof video.requestVideoFrameCallback === "function") {
      this.vfcHandle = video.requestVideoFrameCallback((now) => {
        this.vfcHandle = null;
        if (!this.running || !this.activeVideo) return;
        this.renderFrame(this.activeVideo, now);
        this.scheduleNextFrame();
      });
      return;
    }

    if (typeof requestAnimationFrame === "function") {
      this.rafHandle = requestAnimationFrame((now) => {
        this.rafHandle = null;
        if (!this.running || !this.activeVideo) return;
        this.renderFrame(this.activeVideo, now);
        this.scheduleNextFrame();
      });
    }
  }

  public stop(): void {
    this.running = false;
    if (
      this.vfcHandle !== null &&
      this.activeVideo &&
      typeof this.activeVideo.cancelVideoFrameCallback === "function"
    ) {
      this.activeVideo.cancelVideoFrameCallback(this.vfcHandle);
    }
    this.vfcHandle = null;
    if (this.rafHandle !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafHandle);
    }
    this.rafHandle = null;
    this.activeVideo = null;
  }

  private releaseGlResources(): void {
    if (!this.glRes) return;
    const { gl, program, texture, vao, buffer } = this.glRes;
    try {
      gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    } catch {
      // Context may already be lost; ignore cleanup errors.
    }
    this.glRes = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.releaseGlResources();
    this.ctx2d = null;
    this.stagingCanvas = null;
    this.stagingCtx = null;
    this.disposed = true;
  }
}
