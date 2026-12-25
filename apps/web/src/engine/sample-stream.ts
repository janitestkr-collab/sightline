export const SAMPLE_STREAM_WIDTH = 640;
export const SAMPLE_STREAM_HEIGHT = 480;
export const SAMPLE_STREAM_FPS = 30;
export const SAMPLE_MATTE_FILL = "#11151e";

export interface SampleCanvasContext2dLike {
  fillStyle: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  drawImage(
    image: unknown,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void;
}

export interface SampleCanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): SampleCanvasContext2dLike | null;
  captureStream(frameRate?: number): MediaStream;
}

export interface SampleVideoElementLike {
  src: string;
  crossOrigin: string | null;
  muted: boolean;
  playsInline: boolean;
  loop: boolean;
  videoWidth: number;
  videoHeight: number;
  readonly readyState: number;
  paused: boolean;
  ended: boolean;
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export interface SilentAudioHandle {
  readonly track: MediaStreamTrack;
  readonly dispose: () => Promise<void> | void;
}

export interface SampleStreamHandle {
  readonly sampleUrl: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly videoTrack: MediaStreamTrack;
  readonly audioTrack: MediaStreamTrack | null;
  readonly stream: MediaStream;
  readonly videoElement: SampleVideoElementLike;
}

export interface SampleStreamControllerOptions {
  readonly pageOrigin?: string;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly createCanvas?: () => SampleCanvasLike;
  readonly createVideo?: () => SampleVideoElementLike;
  readonly createSilentAudioTrack?: () => SilentAudioHandle | null;
  readonly onEnded?: () => void;
}

/**
 * Verifies a sample clip URL is strictly same-origin so offscreen canvas.captureStream(30)
 * remains untainted across Chrome, Edge, Firefox, and Safari.
 */
export function assertSameOriginSampleUrl(
  sampleUrl: string,
  pageOrigin?: string
): string {
  const origin =
    pageOrigin ??
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost");
  const resolved = new URL(sampleUrl, origin);
  const expectedOrigin = new URL(origin).origin;
  if (resolved.origin !== expectedOrigin) {
    throw new Error(
      `Sample stream URL must be same-origin (${expectedOrigin}) to prevent canvas tainting; received ${resolved.origin}.`
    );
  }
  return resolved.toString();
}

export function createBrowserSilentAudioTrack(): SilentAudioHandle | null {
  if (typeof AudioContext === "undefined") {
    return null;
  }
  try {
    const audioCtx = new AudioContext();
    const oscillator = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0;
    const destination = audioCtx.createMediaStreamDestination();
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start();

    const track = destination.stream.getAudioTracks()[0];
    if (!track) {
      void audioCtx.close();
      return null;
    }

    return {
      track,
      dispose: async () => {
        try {
          oscillator.stop();
        } catch {
          // Ignore already-stopped oscillator
        }
        track.stop();
        if (audioCtx.state !== "closed") {
          await audioCtx.close();
        }
      },
    };
  } catch {
    return null;
  }
}

export class SampleStreamController {
  private readonly pageOrigin?: string;
  private readonly width: number;
  private readonly height: number;
  private readonly fps: number;
  private readonly createCanvas: () => SampleCanvasLike;
  private readonly createVideo: () => SampleVideoElementLike;
  private readonly createSilentAudioTrack: () => SilentAudioHandle | null;
  private readonly onEnded?: () => void;

  private ctx2d: SampleCanvasContext2dLike | null = null;
  private video: SampleVideoElementLike | null = null;
  private activeStream: MediaStream | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private silentAudio: SilentAudioHandle | null = null;
  private pumping = false;
  private vfcHandle: number | null = null;
  private rafHandle: number | null = null;

  private readonly handleVideoEnded = (): void => {
    this.stopPump();
    this.onEnded?.();
  };

  constructor(options: SampleStreamControllerOptions = {}) {
    this.pageOrigin = options.pageOrigin;
    this.width = options.width ?? SAMPLE_STREAM_WIDTH;
    this.height = options.height ?? SAMPLE_STREAM_HEIGHT;
    this.fps = options.fps ?? SAMPLE_STREAM_FPS;
    this.onEnded = options.onEnded;
    this.createCanvas =
      options.createCanvas ??
      (() => {
        if (typeof document === "undefined") {
          throw new Error("Document is unavailable; supply createCanvas in non-DOM environments.");
        }
        return document.createElement("canvas") as unknown as SampleCanvasLike;
      });
    this.createVideo =
      options.createVideo ??
      (() => {
        if (typeof document === "undefined") {
          throw new Error("Document is unavailable; supply createVideo in non-DOM environments.");
        }
        return document.createElement("video") as unknown as SampleVideoElementLike;
      });
    this.createSilentAudioTrack =
      options.createSilentAudioTrack ?? createBrowserSilentAudioTrack;
  }

  public async prepare(sampleUrl: string): Promise<SampleStreamHandle> {
    await this.dispose();

    const safeUrl = assertSameOriginSampleUrl(sampleUrl, this.pageOrigin);
    const canvas = this.createCanvas();
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) {
      throw new Error("Unable to acquire 2D canvas context for sample WebRTC stream.");
    }
    ctx2d.fillStyle = SAMPLE_MATTE_FILL;
    ctx2d.fillRect(0, 0, this.width, this.height);

    const video = this.createVideo();
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.loop = false;
    video.src = safeUrl;
    video.addEventListener("ended", this.handleVideoEnded);

    await this.waitForVideoReady(video);

    const capturedStream = canvas.captureStream(this.fps);
    const videoTrack = capturedStream.getVideoTracks()[0];
    if (!videoTrack) {
      throw new Error("Offscreen canvas.captureStream() did not expose a video track.");
    }

    const silentAudio = this.createSilentAudioTrack();
    this.ctx2d = ctx2d;
    this.video = video;
    this.activeStream = capturedStream;
    this.videoTrack = videoTrack;
    this.silentAudio = silentAudio;

    this.drawCurrentFrame();

    return {
      sampleUrl: safeUrl,
      width: this.width,
      height: this.height,
      fps: this.fps,
      videoTrack,
      audioTrack: silentAudio?.track ?? null,
      stream: capturedStream,
      videoElement: video,
    };
  }

  private waitForVideoReady(video: SampleVideoElementLike): Promise<void> {
    if (video.readyState >= 2) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener("loadeddata", onLoaded);
        video.removeEventListener("error", onError);
      };
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(`Failed to load sample media: ${video.src}`));
      };
      video.addEventListener("loadeddata", onLoaded);
      video.addEventListener("error", onError);
      video.load();
    });
  }

  public drawCurrentFrame(): void {
    if (!this.ctx2d || !this.video) return;
    this.ctx2d.fillStyle = SAMPLE_MATTE_FILL;
    this.ctx2d.fillRect(0, 0, this.width, this.height);

    const vw = this.video.videoWidth || this.width;
    const vh = this.video.videoHeight || this.height;
    const scale = Math.min(this.width / vw, this.height / vh);
    const dw = Math.round(vw * scale);
    const dh = Math.round(vh * scale);
    const dx = Math.floor((this.width - dw) / 2);
    const dy = Math.floor((this.height - dh) / 2);

    this.ctx2d.drawImage(this.video, dx, dy, dw, dh);
  }

  public async play(): Promise<void> {
    if (!this.video) {
      throw new Error("Call prepare() before play().");
    }
    this.video.currentTime = 0;
    await this.video.play();
    this.drawCurrentFrame();
    this.startPump();
  }

  public pause(): void {
    this.stopPump();
    this.video?.pause();
  }

  private startPump(): void {
    if (this.pumping || !this.video) return;
    this.pumping = true;
    this.scheduleNextFrame();
  }

  private scheduleNextFrame(): void {
    if (!this.pumping || !this.video) return;
    if (typeof this.video.requestVideoFrameCallback === "function") {
      this.vfcHandle = this.video.requestVideoFrameCallback(() => {
        this.vfcHandle = null;
        if (!this.pumping) return;
        this.drawCurrentFrame();
        this.scheduleNextFrame();
      });
      return;
    }

    if (typeof requestAnimationFrame === "function") {
      this.rafHandle = requestAnimationFrame(() => {
        this.rafHandle = null;
        if (!this.pumping) return;
        this.drawCurrentFrame();
        this.scheduleNextFrame();
      });
    }
  }

  private stopPump(): void {
    this.pumping = false;
    if (
      this.vfcHandle !== null &&
      this.video &&
      typeof this.video.cancelVideoFrameCallback === "function"
    ) {
      this.video.cancelVideoFrameCallback(this.vfcHandle);
    }
    this.vfcHandle = null;
    if (this.rafHandle !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafHandle);
    }
    this.rafHandle = null;
  }

  public getStream(): MediaStream | null {
    return this.activeStream;
  }

  public async dispose(): Promise<void> {
    this.stopPump();
    if (this.video) {
      this.video.pause();
      this.video.removeEventListener("ended", this.handleVideoEnded);
      this.video.src = "";
    }
    if (this.videoTrack) {
      this.videoTrack.stop();
    }
    if (this.silentAudio) {
      this.silentAudio.track.stop();
      await this.silentAudio.dispose();
    }
    this.ctx2d = null;
    this.video = null;
    this.activeStream = null;
    this.videoTrack = null;
    this.silentAudio = null;
  }
}
