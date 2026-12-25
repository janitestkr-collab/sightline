import { describe, it, expect, vi } from "vitest";
import {
  AlphaCompositor,
  DEFAULT_MATTE_STAGE_BG_HEX,
  SLG3_ALPHA_FRAGMENT_SHADER,
  SLG3_ALPHA_VERTEX_SHADER,
  compositeDoubleHeightFrameCpu,
  compositeDoubleHeightPixel,
  computeSeamClampedUvs,
  generateSyntheticDoubleHeightFrame,
  hexToNormalizedRgb,
  normalizeStageBgHex,
  smoothstep,
  type CompositorCanvasLike,
  type VideoFrameSourceLike,
} from "../alpha-compositor";

function createFake2dContext() {
  const puts: Array<{ width: number; height: number; data: Uint8ClampedArray }> = [];
  let sourceImageData: Uint8ClampedArray | null = null;
  let sourceWidth = 0;
  let sourceHeight = 0;

  return {
    puts,
    setSourceFrame(data: Uint8ClampedArray, width: number, height: number) {
      sourceImageData = data;
      sourceWidth = width;
      sourceHeight = height;
    },
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      if (sourceImageData && w === sourceWidth && h === sourceHeight) {
        return { data: new Uint8ClampedArray(sourceImageData), width: w, height: h };
      }
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    }),
    putImageData: vi.fn((img: { data: Uint8ClampedArray; width: number; height: number }) => {
      puts.push({
        width: img.width,
        height: img.height,
        data: new Uint8ClampedArray(img.data),
      });
    }),
    createImageData: vi.fn((w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    })),
  };
}

describe("alpha-compositor shader & pixel math", () => {
  it("exports the WebGL2 double-height fragment shader with seam padding, luminance matte, smoothstep, despill, and premultiplied alpha", () => {
    expect(SLG3_ALPHA_VERTEX_SHADER).toContain("#version 300 es");
    expect(SLG3_ALPHA_FRAGMENT_SHADER).toContain("#version 300 es");
    expect(SLG3_ALPHA_FRAGMENT_SHADER).toContain("float seamPad = u_texelSize.y * 1.5;");
    expect(SLG3_ALPHA_FRAGMENT_SHADER).toContain("dot(matteSample, vec3(0.299, 0.587, 0.114))");
    expect(SLG3_ALPHA_FRAGMENT_SHADER).toContain("smoothstep(u_alphaLow, u_alphaHigh, rawAlpha)");
    expect(SLG3_ALPHA_FRAGMENT_SHADER).toContain("fragColor = vec4(cleanRgb * alpha, alpha);");
  });

  it("clamps RGB and Alpha UVs 1.5 texels inward from the 0.5 seam", () => {
    const height = 1024;
    const seamPad = 1.5 / height;

    const atBottomOfRgb = computeSeamClampedUvs(0.5, 1.0, height);
    expect(atBottomOfRgb.seamPad).toBeCloseTo(seamPad, 8);
    expect(atBottomOfRgb.rgbV).toBeCloseTo(0.5 - seamPad, 8);
    expect(atBottomOfRgb.alphaV).toBeCloseTo(1.0 - seamPad, 8);

    const atTopOfRgb = computeSeamClampedUvs(0.25, 0.0, height);
    expect(atTopOfRgb.rgbV).toBeCloseTo(seamPad, 8);
    expect(atTopOfRgb.alphaV).toBeCloseTo(0.5 + seamPad, 8);
  });

  it("suppresses dark YUV floor below 0.06 and restores opaque core above 0.94 with premultiplied alpha", () => {
    expect(smoothstep(0.06, 0.94, 0.05)).toBe(0);
    expect(smoothstep(0.06, 0.94, 0.95)).toBe(1);

    const bgPixel = compositeDoubleHeightPixel([0.8, 0.5, 0.3], [0.04, 0.04, 0.04]);
    expect(bgPixel).toEqual([0, 0, 0, 0]);

    const opaquePixel = compositeDoubleHeightPixel([0.8, 0.5, 0.3], [0.96, 0.96, 0.96]);
    expect(opaquePixel[0]).toBeCloseTo(0.8, 5);
    expect(opaquePixel[1]).toBeCloseTo(0.5, 5);
    expect(opaquePixel[2]).toBeCloseTo(0.3, 5);
    expect(opaquePixel[3]).toBe(1);
  });

  it("applies subtle edge despill toward stage surface neutral (#272729 or #000000) on semi-transparent finger edges", () => {
    const stageRgb = hexToNormalizedRgb("#272729");
    expect(stageRgb[0]).toBeCloseTo(39 / 255, 5);
    expect(stageRgb[2]).toBeCloseTo(41 / 255, 5);

    const edgeNoDespill = compositeDoubleHeightPixel([0.9, 0.9, 0.9], [0.35, 0.35, 0.35], {
      stageBg: "#272729",
      despillStrength: 0,
    });
    const edgeWithDespill = compositeDoubleHeightPixel([0.9, 0.9, 0.9], [0.35, 0.35, 0.35], {
      stageBg: "#272729",
      despillStrength: 0.25,
    });

    expect(edgeWithDespill[3]).toBeCloseTo(edgeNoDespill[3], 6);
    expect(edgeWithDespill[0]).toBeLessThan(edgeNoDespill[0]);
  });

  it("generates a deterministic double-height RGB+Alpha test frame and composites transparent background vs opaque core", () => {
    const frame = generateSyntheticDoubleHeightFrame({ width: 32, avatarHeight: 24 });
    expect(frame.width).toBe(32);
    expect(frame.avatarHeight).toBe(24);
    expect(frame.stackedHeight).toBe(48);
    expect(frame.rgba.length).toBe(32 * 48 * 4);

    const composited = compositeDoubleHeightFrameCpu(frame.rgba, frame.width, frame.stackedHeight, {
      stageBg: "#272729",
    });
    expect(composited.length).toBe(32 * 24 * 4);

    // Top-left corner (0,0) is outside the synthetic signer silhouette -> fully transparent
    expect(composited[3]).toBe(0);

    // Center pixel of avatar torso is inside opaque core -> alpha === 255
    const centerOffset = (Math.floor(24 / 2) * 32 + Math.floor(32 / 2)) * 4;
    expect(composited[centerOffset + 3]).toBe(255);

    // Solid backing composites top RGB half over opaque stageBg (#272729 / #000000) without exposing raw bottom matte
    const solidDark = compositeDoubleHeightFrameCpu(frame.rgba, frame.width, frame.stackedHeight, {
      stageBg: "#272729",
      solidBacking: true,
    });
    expect(solidDark[0]).toBe(39);
    expect(solidDark[1]).toBe(39);
    expect(solidDark[2]).toBe(41);
    expect(solidDark[3]).toBe(255);
    expect(solidDark[centerOffset + 3]).toBe(255);

    const solidBlack = compositeDoubleHeightPixel([0.8, 0.5, 0.3], [0.02, 0.02, 0.02], {
      stageBg: "#000000",
      solidBacking: true,
    });
    expect(solidBlack).toEqual([0, 0, 0, 1]);
  });

  it("supports Architectural Matte obsidian-slate hex colors (#11151e, #0c1018) alongside #000000 and #272729 without clamping", () => {
    expect(DEFAULT_MATTE_STAGE_BG_HEX).toBe("#11151e");
    expect(normalizeStageBgHex("#11151e")).toBe("#11151e");
    expect(normalizeStageBgHex("#0C1018")).toBe("#0c1018");
    expect(normalizeStageBgHex("#000000")).toBe("#000000");
    expect(normalizeStageBgHex("#272729")).toBe("#272729");
    expect(normalizeStageBgHex("invalid-bg")).toBe("#11151e");

    const obsidianRgb = hexToNormalizedRgb("#11151e");
    expect(obsidianRgb[0]).toBeCloseTo(17 / 255, 6);
    expect(obsidianRgb[1]).toBeCloseTo(21 / 255, 6);
    expect(obsidianRgb[2]).toBeCloseTo(30 / 255, 6);

    const deepSlateRgb = hexToNormalizedRgb("#0c1018");
    expect(deepSlateRgb[0]).toBeCloseTo(12 / 255, 6);
    expect(deepSlateRgb[1]).toBeCloseTo(16 / 255, 6);
    expect(deepSlateRgb[2]).toBeCloseTo(24 / 255, 6);

    const solidObsidian = compositeDoubleHeightPixel([0.8, 0.5, 0.3], [0.02, 0.02, 0.02], {
      stageBg: "#11151e",
      solidBacking: true,
    });
    expect(solidObsidian[0]).toBeCloseTo(17 / 255, 6);
    expect(solidObsidian[1]).toBeCloseTo(21 / 255, 6);
    expect(solidObsidian[2]).toBeCloseTo(30 / 255, 6);
    expect(solidObsidian[3]).toBe(1);
  });
});

function makeMockCanvas(
  getContextImpl: (kind: string) => unknown,
  listeners?: Map<string, Array<(ev: unknown) => void>>
): CompositorCanvasLike {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn(getContextImpl) as unknown as CompositorCanvasLike["getContext"],
    addEventListener: vi.fn((type: string, cb: (ev: unknown) => void) => {
      if (listeners) {
        listeners.set(type, [...(listeners.get(type) ?? []), cb]);
      }
    }),
    removeEventListener: vi.fn(),
  };
}

describe("AlphaCompositor lifecycle & fallback ladder", () => {
  it("falls back automatically to Canvas2D (capped at 15 fps) when WebGL2 is unavailable and tracks dynamic video resizes", () => {
    const outputCtx = createFake2dContext();
    const stagingCtx = createFake2dContext();
    const synthetic = generateSyntheticDoubleHeightFrame({ width: 16, avatarHeight: 12 });
    stagingCtx.setSourceFrame(synthetic.rgba, 16, 24);

    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const outputCanvas = makeMockCanvas(
      (kind) => (kind === "2d" ? outputCtx : null),
      listeners
    );
    const stagingCanvas = makeMockCanvas((kind) => (kind === "2d" ? stagingCtx : null));

    const video: VideoFrameSourceLike = {
      videoWidth: 16,
      videoHeight: 24,
      readyState: 2,
    };

    const tierChanges: Array<{ tier: string; reason: string }> = [];
    const compositor = new AlphaCompositor(outputCanvas, {
      stageBg: "#272729",
      createStagingCanvas: () => stagingCanvas,
      onTierChange: (tier, reason) => tierChanges.push({ tier, reason }),
    });

    expect(compositor.getMetrics().tier).toBe("canvas2d");
    expect(tierChanges[0]).toEqual({ tier: "canvas2d", reason: "webgl2_unavailable" });

    // First frame renders
    expect(compositor.renderFrame(video, 1000)).toBe(true);
    expect(outputCanvas.width).toBe(16);
    expect(outputCanvas.height).toBe(12);
    expect(outputCtx.puts).toHaveLength(1);

    // Frame only 20ms later is skipped due to 15 fps (~66.67ms) Canvas2D cap
    expect(compositor.renderFrame(video, 1020)).toBe(false);
    expect(outputCtx.puts).toHaveLength(1);

    // Frame 70ms later renders and adapts when video resolution changes dynamically
    const resized = generateSyntheticDoubleHeightFrame({ width: 20, avatarHeight: 14 });
    stagingCtx.setSourceFrame(resized.rgba, 20, 28);
    video.videoWidth = 20;
    video.videoHeight = 28;
    expect(compositor.renderFrame(video, 1070)).toBe(true);
    expect(outputCanvas.width).toBe(20);
    expect(outputCanvas.height).toBe(14);
    expect(compositor.getMetrics().avatarHeight).toBe(14);
  });

  it("degrades to solid (#272729 / #000000) if measured FPS stays below 18 fps for 3s or High-Contrast Backing is enabled", () => {
    const outputCtx = createFake2dContext();
    const stagingCtx = createFake2dContext();
    const synthetic = generateSyntheticDoubleHeightFrame({ width: 8, avatarHeight: 8 });
    stagingCtx.setSourceFrame(synthetic.rgba, 8, 16);

    const outputCanvas = makeMockCanvas((kind) => (kind === "2d" ? outputCtx : null));
    const stagingCanvas = makeMockCanvas((kind) => (kind === "2d" ? stagingCtx : null));

    const video: VideoFrameSourceLike = { videoWidth: 8, videoHeight: 16, readyState: 2 };
    const tierChanges: Array<{ tier: string; reason: string }> = [];
    const compositor = new AlphaCompositor(outputCanvas, {
      stageBg: "#272729",
      createStagingCanvas: () => stagingCanvas,
      onTierChange: (tier, reason) => tierChanges.push({ tier, reason }),
    });

    // Simulate slow 10 fps frames (100ms apart) across > 3000ms
    for (let t = 0; t <= 3500; t += 100) {
      compositor.renderFrame(video, t);
    }

    expect(compositor.getMetrics().tier).toBe("solid");
    expect(tierChanges.some((c) => c.tier === "solid" && c.reason === "sustained_low_fps")).toBe(
      true
    );

    // High-contrast backing toggles directly to solid with #000000 stageBg and STILL renders opaque top RGB half
    compositor.setStageBg("#000000");
    compositor.setHighContrastBacking(true);
    expect(compositor.getMetrics().tier).toBe("solid");
    expect(compositor.getMetrics().stageBg).toBe("#000000");
    expect(compositor.getMetrics().highContrastBacking).toBe(true);

    const putsBefore = outputCtx.puts.length;
    expect(compositor.renderFrame(video, 3600)).toBe(true);
    expect(outputCtx.puts.length).toBe(putsBefore + 1);
    const lastPut = outputCtx.puts[outputCtx.puts.length - 1]!;
    expect(lastPut.height).toBe(8);
    // Corner pixel is opaque #000000 (solid backing), never raw bottom matte
    expect(lastPut.data[0]).toBe(0);
    expect(lastPut.data[1]).toBe(0);
    expect(lastPut.data[2]).toBe(0);
    expect(lastPut.data[3]).toBe(255);
  });

  it("renders on WebGL2 with dynamic u_texelSize and degrades immediately to Canvas2D on webglcontextlost", () => {
    const uniforms: Record<string, unknown[]> = {};
    const fakeGl = {
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      ARRAY_BUFFER: 34962,
      STATIC_DRAW: 35044,
      FLOAT: 5126,
      TEXTURE_2D: 3553,
      TEXTURE0: 33984,
      TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243,
      TEXTURE_MIN_FILTER: 10241,
      TEXTURE_MAG_FILTER: 10240,
      CLAMP_TO_EDGE: 33071,
      LINEAR: 9729,
      UNPACK_FLIP_Y_WEBGL: 37440,
      COLOR_BUFFER_BIT: 16384,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
      TRIANGLE_STRIP: 5,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      createVertexArray: vi.fn(() => ({})),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      createTexture: vi.fn(() => ({})),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      pixelStorei: vi.fn(),
      deleteTexture: vi.fn(),
      getUniformLocation: vi.fn((_prog: unknown, name: string) => name),
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      texImage2D: vi.fn(),
      uniform1i: vi.fn((loc: string, val: number) => {
        uniforms[loc] = [val];
      }),
      uniform1f: vi.fn((loc: string, val: number) => {
        uniforms[loc] = [val];
      }),
      uniform2f: vi.fn((loc: string, a: number, b: number) => {
        uniforms[loc] = [a, b];
      }),
      uniform3f: vi.fn((loc: string, a: number, b: number, c: number) => {
        uniforms[loc] = [a, b, c];
      }),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const outputCtx = createFake2dContext();
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const canvas = makeMockCanvas(
      (kind) => (kind === "webgl2" ? fakeGl : kind === "2d" ? outputCtx : null),
      listeners
    );

    const tierChanges: Array<{ tier: string; reason: string }> = [];
    const compositor = new AlphaCompositor(canvas, {
      stageBg: "#272729",
      onTierChange: (tier, reason) => tierChanges.push({ tier, reason }),
    });

    expect(compositor.getMetrics().tier).toBe("webgl2");
    const video: VideoFrameSourceLike = { videoWidth: 688, videoHeight: 1024, readyState: 2 };
    expect(compositor.renderFrame(video, 100)).toBe(true);
    expect(canvas.width).toBe(688);
    expect(canvas.height).toBe(512);
    expect(uniforms["u_texelSize"]).toEqual([1 / 688, 1 / 1024]);
    expect(uniforms["u_alphaLow"]).toEqual([0.06]);
    expect(uniforms["u_alphaHigh"]).toEqual([0.94]);
    expect(uniforms["u_solidBacking"]).toEqual([0]);

    // Toggling highContrastBacking mid-session renders solid backing inside WebGL2 (u_solidBacking = 1)
    compositor.setStageBg("#000000");
    compositor.setHighContrastBacking(true);
    expect(compositor.getMetrics().tier).toBe("solid");
    expect(compositor.renderFrame(video, 120)).toBe(true);
    expect(uniforms["u_solidBacking"]).toEqual([1]);
    expect(fakeGl.clearColor).toHaveBeenLastCalledWith(0, 0, 0, 1);
    compositor.setHighContrastBacking(false);
    expect(compositor.getMetrics().tier).toBe("webgl2");

    // Trigger webglcontextlost -> automatic Canvas2D fallback
    const preventDefault = vi.fn();
    for (const cb of listeners.get("webglcontextlost") ?? []) {
      cb({ preventDefault });
    }
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(compositor.getMetrics().tier).toBe("canvas2d");
    expect(tierChanges).toContainEqual({ tier: "canvas2d", reason: "webgl_context_lost" });
    compositor.dispose();
  });

  it("uploads exact obsidian-slate #11151e and #0c1018 u_stageBg uniforms on WebGL2 without coercing to #272729", () => {
    const uniforms: Record<string, number[]> = {};
    const fakeGl = {
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      ARRAY_BUFFER: 34962,
      STATIC_DRAW: 35044,
      FLOAT: 5126,
      TEXTURE_2D: 3553,
      TEXTURE0: 33984,
      TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243,
      TEXTURE_MIN_FILTER: 10241,
      TEXTURE_MAG_FILTER: 10240,
      CLAMP_TO_EDGE: 33071,
      LINEAR: 9729,
      UNPACK_FLIP_Y_WEBGL: 37440,
      COLOR_BUFFER_BIT: 16384,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
      TRIANGLE_STRIP: 5,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      createVertexArray: vi.fn(() => ({})),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      createTexture: vi.fn(() => ({})),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      pixelStorei: vi.fn(),
      deleteTexture: vi.fn(),
      getUniformLocation: vi.fn((_prog: unknown, name: string) => name),
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      texImage2D: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn((loc: string, a: number, b: number, c: number) => {
        uniforms[loc] = [a, b, c];
      }),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const canvas = makeMockCanvas((kind) => (kind === "webgl2" ? fakeGl : null));
    const compositor = new AlphaCompositor(canvas, { stageBg: "#11151e" });
    const video: VideoFrameSourceLike = { videoWidth: 640, videoHeight: 960, readyState: 2 };

    expect(compositor.getMetrics().stageBg).toBe("#11151e");
    expect(compositor.renderFrame(video, 100)).toBe(true);
    expect(uniforms["u_stageBg"]?.[0]).toBeCloseTo(17 / 255, 6);
    expect(uniforms["u_stageBg"]?.[1]).toBeCloseTo(21 / 255, 6);
    expect(uniforms["u_stageBg"]?.[2]).toBeCloseTo(30 / 255, 6);

    compositor.setStageBg("#0c1018");
    expect(compositor.getMetrics().stageBg).toBe("#0c1018");
    expect(compositor.renderFrame(video, 140)).toBe(true);
    expect(uniforms["u_stageBg"]?.[0]).toBeCloseTo(12 / 255, 6);
    expect(uniforms["u_stageBg"]?.[1]).toBeCloseTo(16 / 255, 6);
    expect(uniforms["u_stageBg"]?.[2]).toBeCloseTo(24 / 255, 6);
    compositor.dispose();
  });

  it("updates u_alphaLow, u_alphaHigh, and u_despillStrength live via setShaderParams without clobbering undefined fields", () => {
    const uniforms: Record<string, number[]> = {};
    const fakeGl = {
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      ARRAY_BUFFER: 34962,
      STATIC_DRAW: 35044,
      FLOAT: 5126,
      TEXTURE_2D: 3553,
      TEXTURE0: 33984,
      TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243,
      TEXTURE_MIN_FILTER: 10241,
      TEXTURE_MAG_FILTER: 10240,
      CLAMP_TO_EDGE: 33071,
      LINEAR: 9729,
      UNPACK_FLIP_Y_WEBGL: 37440,
      COLOR_BUFFER_BIT: 16384,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
      TRIANGLE_STRIP: 5,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      createVertexArray: vi.fn(() => ({})),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      createTexture: vi.fn(() => ({})),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      pixelStorei: vi.fn(),
      deleteTexture: vi.fn(),
      getUniformLocation: vi.fn((_prog: unknown, name: string) => name),
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      texImage2D: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn((loc: string, val: number) => {
        uniforms[loc] = [val];
      }),
      uniform2f: vi.fn(),
      uniform3f: vi.fn((loc: string, a: number, b: number, c: number) => {
        uniforms[loc] = [a, b, c];
      }),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const canvas = makeMockCanvas((kind) => (kind === "webgl2" ? fakeGl : null));
    const compositor = new AlphaCompositor(canvas, { stageBg: "#11151e" });
    const video: VideoFrameSourceLike = { videoWidth: 640, videoHeight: 960, readyState: 2 };

    // Live update pushes uniforms immediately even before next renderFrame
    compositor.setShaderParams({ alphaLow: 0.16, alphaHigh: 0.86, despillStrength: 0.55 });
    expect(compositor.getShaderParams()).toMatchObject({
      alphaLow: 0.16,
      alphaHigh: 0.86,
      despillStrength: 0.55,
      stageBg: "#11151e",
    });
    expect(uniforms["u_alphaLow"]).toEqual([0.16]);
    expect(uniforms["u_alphaHigh"]).toEqual([0.86]);
    expect(uniforms["u_despillStrength"]).toEqual([0.55]);

    // Partial update with undefined fields preserves existing finite values and clamps out-of-range inputs
    compositor.setShaderParams({ alphaLow: undefined, alphaHigh: 1.4, despillStrength: -0.2 });
    expect(compositor.getShaderParams()).toMatchObject({
      alphaLow: 0.16,
      alphaHigh: 1,
      despillStrength: 0,
    });
    expect(compositor.renderFrame(video, 200)).toBe(true);
    expect(uniforms["u_alphaLow"]).toEqual([0.16]);
    expect(uniforms["u_alphaHigh"]).toEqual([1]);
    expect(uniforms["u_despillStrength"]).toEqual([0]);
    compositor.dispose();
  });
});
