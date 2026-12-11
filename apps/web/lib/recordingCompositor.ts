/**
 * Client-side screen + optional circular face PiP compositor for /record.
 * Screen-only returns the display stream unchanged; screen+face draws onto a
 * canvas, mixes mic + system audio, and yields one MediaStream for MediaRecorder.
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
  stop: () => void;
};

export type CreateRecordingCompositionOptions = {
  includeFace: boolean;
  faceCorner: FaceBubbleCorner;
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

  let animationFrame = 0;
  let stopped = false;

  const drawFrame = () => {
    if (stopped) return;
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

    animationFrame = requestAnimationFrame(drawFrame);
  };
  drawFrame();

  const canvasStream = canvas.captureStream(30);
  const audioMix = mixAudioTracks(
    [displayStream, cameraStream].filter((stream): stream is MediaStream => Boolean(stream)),
  );

  const recordStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioMix.stream.getAudioTracks(),
  ]);

  return {
    recordStream,
    displayStream,
    cameraStream,
    faceIncluded: true,
    faceFallbackToScreenOnly: false,
    stop: () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(animationFrame);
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
