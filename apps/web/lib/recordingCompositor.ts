/**
 * Client-side screen + optional circular face PiP compositor for /record.
 * Screen-only returns the display stream unchanged; screen+face draws onto a
 * canvas, mixes mic + system audio, and yields one MediaStream for MediaRecorder.
 *
 * The paint loop must not rely on requestAnimationFrame alone: when the user
 * leaves the /record tab to demo another page, Chromium throttles rAF and the
 * canvas (screen + face) freezes in the recording. We drive paints from
 * requestVideoFrameCallback on the capture videos, plus a Worker heartbeat
 * while the document is hidden.
 */

import {
  DEFAULT_CAMERA_CONFIG,
  DEFAULT_VIDEO_CONFIG,
  FACE_BUBBLE_BORDER_RATIO,
  FACE_BUBBLE_MARGIN_RATIO,
  FACE_BUBBLE_SIZE_RATIO,
  type FaceBubbleCorner,
} from "@/constants";
import { faceBubbleRect } from "@/lib/faceBubbleLayout";

export type { FaceBubbleCorner };
export { faceBubbleRect };

export type RecordingComposition = {
  /** Stream to feed MediaRecorder and the live preview. */
  recordStream: MediaStream;
  displayStream: MediaStream;
  cameraStream: MediaStream | null;
  faceIncluded: boolean;
  /** True when the user asked for face but camera/mic permission failed. */
  faceFallbackToScreenOnly: boolean;
  /** getDisplayMedia displaySurface when reported (monitor | window | browser). */
  displaySurface: string | undefined;
  stop: () => void;
};

export type CreateRecordingCompositionOptions = {
  includeFace: boolean;
  faceCorner: FaceBubbleCorner;
};

type CanvasCaptureTrack = MediaStreamTrack & {
  requestFrame?: () => void;
};

function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const vw = video.videoWidth || dw;
  const vh = video.videoHeight || dh;
  if (!vw || !vh) return;

  const scale = Math.max(dw / vw, dh / vh);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

async function playVideoFromStream(stream: MediaStream): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  return video;
}

function mixAudioTracks(sources: MediaStream[]): {
  stream: MediaStream;
  close: () => void;
} {
  const audioTracks = sources.flatMap((source) => source.getAudioTracks());
  if (audioTracks.length === 0) {
    return { stream: new MediaStream(), close: () => undefined };
  }
  if (audioTracks.length === 1) {
    return {
      stream: new MediaStream([audioTracks[0]!]),
      close: () => undefined,
    };
  }

  const audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  for (const source of sources) {
    if (source.getAudioTracks().length === 0) continue;
    const node = audioContext.createMediaStreamSource(source);
    node.connect(destination);
  }
  void audioContext.resume();

  return {
    stream: destination.stream,
    close: () => {
      void audioContext.close();
    },
  };
}

function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Keeps compositing while /record is in the background.
 * - requestVideoFrameCallback follows live capture frames (not tied to rAF).
 * - rAF covers smooth painting while the tab is visible.
 * - A Worker interval keeps ticks coming when the document is hidden (main-thread
 *   timers are heavily throttled in Chromium background tabs).
 */
function startBackgroundSafePaintLoop(options: {
  paint: () => void;
  screenVideo: HTMLVideoElement;
  cameraVideo: HTMLVideoElement;
}): () => void {
  let stopped = false;
  let rafId = 0;
  let screenFrameId = 0;
  let cameraFrameId = 0;
  let fallbackTimer: ReturnType<typeof setInterval> | undefined;
  let worker: Worker | null = null;
  let workerUrl: string | null = null;

  const runPaint = () => {
    if (stopped) return;
    options.paint();
  };

  const armScreenFrames = () => {
    if (stopped) return;
    if (typeof options.screenVideo.requestVideoFrameCallback !== "function") return;
    screenFrameId = options.screenVideo.requestVideoFrameCallback(() => {
      runPaint();
      armScreenFrames();
    });
  };

  const armCameraFrames = () => {
    if (stopped) return;
    if (typeof options.cameraVideo.requestVideoFrameCallback !== "function") return;
    cameraFrameId = options.cameraVideo.requestVideoFrameCallback(() => {
      runPaint();
      armCameraFrames();
    });
  };

  const armRaf = () => {
    if (stopped) return;
    rafId = requestAnimationFrame(() => {
      if (document.visibilityState === "visible") {
        runPaint();
      }
      armRaf();
    });
  };

  try {
    const workerSource = `
      let timer = 0;
      self.onmessage = (event) => {
        if (event.data === "start") {
          clearInterval(timer);
          timer = setInterval(() => self.postMessage("tick"), 33);
        } else if (event.data === "stop") {
          clearInterval(timer);
        }
      };
    `;
    workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    worker = new Worker(workerUrl);
    worker.onmessage = () => {
      if (document.visibilityState === "hidden") {
        runPaint();
      }
    };
    worker.postMessage("start");
  } catch {
    // Blob workers can be blocked by CSP; fall back to a main-thread interval.
    fallbackTimer = setInterval(() => {
      if (document.visibilityState === "hidden") {
        runPaint();
      }
    }, 33);
  }

  armScreenFrames();
  armCameraFrames();
  armRaf();
  runPaint();

  return () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    if (typeof options.screenVideo.cancelVideoFrameCallback === "function") {
      options.screenVideo.cancelVideoFrameCallback(screenFrameId);
    }
    if (typeof options.cameraVideo.cancelVideoFrameCallback === "function") {
      options.cameraVideo.cancelVideoFrameCallback(cameraFrameId);
    }
    if (fallbackTimer) clearInterval(fallbackTimer);
    try {
      worker?.postMessage("stop");
      worker?.terminate();
    } catch {
      // ignore
    }
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  };
}

/**
 * Acquires display (and optional camera) media and returns a single recordable stream.
 * When face is unavailable after the user requested it, falls back to screen-only.
 */
export async function createRecordingComposition(
  options: CreateRecordingCompositionOptions,
): Promise<RecordingComposition> {
  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: DEFAULT_VIDEO_CONFIG,
    audio: true,
  });

  const displaySurface = displayStream.getVideoTracks()[0]?.getSettings().displaySurface;

  let cameraStream: MediaStream | null = null;
  let faceFallbackToScreenOnly = false;

  if (options.includeFace) {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: DEFAULT_CAMERA_CONFIG,
        audio: true,
      });
    } catch {
      try {
        cameraStream = await navigator.mediaDevices.getUserMedia({
          video: DEFAULT_CAMERA_CONFIG,
          audio: false,
        });
      } catch {
        cameraStream = null;
        faceFallbackToScreenOnly = true;
      }
    }
  }

  const faceIncluded = Boolean(cameraStream?.getVideoTracks().length);

  if (!faceIncluded) {
    return {
      recordStream: displayStream,
      displayStream,
      cameraStream: null,
      faceIncluded: false,
      faceFallbackToScreenOnly,
      displaySurface,
      stop: () => stopStream(displayStream),
    };
  }

  const screenVideo = await playVideoFromStream(displayStream);
  const cameraVideo = await playVideoFromStream(cameraStream!);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    stopStream(cameraStream);
    screenVideo.srcObject = null;
    cameraVideo.srcObject = null;
    throw new Error("Could not create a 2D canvas for face compositing.");
  }

  const syncCanvasSize = () => {
    const settings = displayStream.getVideoTracks()[0]?.getSettings();
    const width = Math.max(2, Math.round(settings?.width || screenVideo.videoWidth || 1920));
    const height = Math.max(2, Math.round(settings?.height || screenVideo.videoHeight || 1080));
    // Keep even dimensions for friendlier downstream encode.
    canvas.width = width - (width % 2);
    canvas.height = height - (height % 2);
  };
  syncCanvasSize();

  // 0 = push frames explicitly via requestFrame after each paint (when supported).
  const canvasStream = canvas.captureStream(0);
  const canvasTrack = canvasStream.getVideoTracks()[0] as CanvasCaptureTrack | undefined;

  const paint = () => {
    if (canvas.width < 2 || canvas.height < 2) syncCanvasSize();

    ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

    const { x, y, diameter } = faceBubbleRect(
      canvas.width,
      canvas.height,
      options.faceCorner,
      FACE_BUBBLE_SIZE_RATIO,
      FACE_BUBBLE_MARGIN_RATIO,
    );
    const centerX = x + diameter / 2;
    const centerY = y + diameter / 2;
    const radius = diameter / 2;

    ctx.save();
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    drawVideoCover(ctx, cameraVideo, x, y, diameter, diameter);
    ctx.restore();

    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(2, Math.round(diameter * FACE_BUBBLE_BORDER_RATIO));
    ctx.stroke();

    canvasTrack?.requestFrame?.();
  };

  const stopPaintLoop = startBackgroundSafePaintLoop({
    paint,
    screenVideo,
    cameraVideo,
  });

  const audioMix = mixAudioTracks(
    [displayStream, cameraStream].filter((stream): stream is MediaStream => Boolean(stream)),
  );

  const recordStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioMix.stream.getAudioTracks(),
  ]);

  let stopped = false;
  return {
    recordStream,
    displayStream,
    cameraStream,
    faceIncluded: true,
    faceFallbackToScreenOnly: false,
    displaySurface,
    stop: () => {
      if (stopped) return;
      stopped = true;
      stopPaintLoop();
      audioMix.close();
      stopStream(canvasStream);
      stopStream(recordStream);
      stopStream(displayStream);
      stopStream(cameraStream);
      screenVideo.srcObject = null;
      cameraVideo.srcObject = null;
    },
  };
}
