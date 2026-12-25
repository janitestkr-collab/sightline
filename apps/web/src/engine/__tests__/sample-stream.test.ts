import { describe, it, expect, vi } from "vitest";
import {
  SAMPLE_MATTE_FILL,
  SAMPLE_STREAM_FPS,
  SAMPLE_STREAM_HEIGHT,
  SAMPLE_STREAM_WIDTH,
  SampleStreamController,
  assertSameOriginSampleUrl,
  type SampleCanvasLike,
  type SampleVideoElementLike,
} from "../sample-stream";

describe("sample-stream same-origin untainted 640x480 WebRTC parity", () => {
  it("allows relative and same-origin sample URLs while rejecting cross-origin URLs", () => {
    expect(
      assertSameOriginSampleUrl("/samples/noaa-lightning-asl-18s.mp4", "https://sightline.pages.dev")
    ).toBe("https://sightline.pages.dev/samples/noaa-lightning-asl-18s.mp4");

    expect(
      assertSameOriginSampleUrl(
        "https://sightline.pages.dev/samples/west-wing-asl-18s.mp4",
        "https://sightline.pages.dev"
      )
    ).toBe("https://sightline.pages.dev/samples/west-wing-asl-18s.mp4");

    expect(() =>
      assertSameOriginSampleUrl(
        "https://upload.wikimedia.org/wikipedia/commons/sample.webm",
        "https://sightline.pages.dev"
      )
    ).toThrow(/same-origin/i);
  });

  it("extracts an untainted 640x480 @ 30fps canvas stream + silent audio track and disposes cleanly", async () => {
    const videoTrackStop = vi.fn();
    const audioTrackStop = vi.fn();
    const fakeVideoTrack = { kind: "video", stop: videoTrackStop } as unknown as MediaStreamTrack;
    const fakeAudioTrack = { kind: "audio", stop: audioTrackStop } as unknown as MediaStreamTrack;

    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const captureStream = vi.fn(() => ({
      getVideoTracks: () => [fakeVideoTrack],
      getAudioTracks: () => [],
      getTracks: () => [fakeVideoTrack],
    })) as unknown as (fps?: number) => MediaStream;

    const fakeCanvas: SampleCanvasLike = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        fillStyle: "#11151e",
        fillRect,
        drawImage,
      })),
      captureStream,
    };

    const listeners = new Map<string, Array<() => void>>();
    const fakeVideo: SampleVideoElementLike = {
      src: "",
      crossOrigin: null,
      muted: false,
      playsInline: false,
      loop: false,
      videoWidth: 640,
      videoHeight: 480,
      readyState: 2,
      paused: true,
      ended: false,
      currentTime: 0,
      play: vi.fn(async () => {
        fakeVideo.paused = false;
      }),
      pause: vi.fn(() => {
        fakeVideo.paused = true;
      }),
      load: vi.fn(),
      addEventListener: vi.fn((type: string, cb: () => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), cb]);
      }),
      removeEventListener: vi.fn(),
    };

    const closeAudioCtx = vi.fn(async () => {});
    const controller = new SampleStreamController({
      pageOrigin: "https://sightline.pages.dev",
      createCanvas: () => fakeCanvas,
      createVideo: () => fakeVideo,
      createSilentAudioTrack: () => ({
        track: fakeAudioTrack,
        dispose: closeAudioCtx,
      }),
    });

    const handle = await controller.prepare("/samples/noaa-lightning-asl-18s.mp4");
    expect(SAMPLE_MATTE_FILL).toBe("#11151e");
    expect(fakeCanvas.width).toBe(SAMPLE_STREAM_WIDTH);
    expect(fakeCanvas.height).toBe(SAMPLE_STREAM_HEIGHT);
    expect(captureStream).toHaveBeenCalledWith(SAMPLE_STREAM_FPS);
    expect(fakeVideo.crossOrigin).toBe("anonymous");
    expect(fakeVideo.muted).toBe(true);
    expect(fakeVideo.playsInline).toBe(true);
    expect(handle.videoTrack).toBe(fakeVideoTrack);
    expect(handle.audioTrack).toBe(fakeAudioTrack);

    await controller.play();
    expect(fakeVideo.play).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalled();

    await controller.dispose();
    expect(videoTrackStop).toHaveBeenCalledTimes(1);
    expect(audioTrackStop).toHaveBeenCalledTimes(1);
    expect(closeAudioCtx).toHaveBeenCalledTimes(1);
    expect(fakeVideo.pause).toHaveBeenCalled();
  });
});
