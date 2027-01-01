/**
 * Screen + optional circular face PiP compositor for the Chrome extension.
 * Ported from apps/web/lib/recordingCompositor.ts — keep behavior in sync.
 */

function drawVideoCover(ctx, video, dx, dy, dw, dh) {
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

async function playVideoFromStream(stream) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  return video;
}

function mixAudioTracks(sources) {
  const audioTracks = sources.flatMap((source) => source.getAudioTracks());
  if (audioTracks.length === 0) {
    return { stream: new MediaStream(), close: () => undefined };
  }
  if (audioTracks.length === 1) {
    return {
      stream: new MediaStream([audioTracks[0]]),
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

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function startBackgroundSafePaintLoop(options) {
  let stopped = false;
  let rafId = 0;
  let screenFrameId = 0;
  let cameraFrameId = 0;
  let fallbackTimer;
  let worker = null;
  let workerUrl = null;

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
 * @param {{ includeFace: boolean, faceCorner: string }} options
 */
async function createRecordingComposition(options) {
  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: DEFAULT_VIDEO_CONFIG,
    audio: true,
  });

  const displaySurface = displayStream.getVideoTracks()[0]?.getSettings().displaySurface;

  let cameraStream = null;
  let faceFallbackToScreenOnly = false;

  if (options.includeFace) {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: DEFAULT_CAMERA_CONFIG,
        audio: true,
      });
    } catch (cameraWithMicError) {
      try {
        cameraStream = await navigator.mediaDevices.getUserMedia({
          video: DEFAULT_CAMERA_CONFIG,
          audio: false,
        });
      } catch (cameraError) {
        console.warn(
          "Snappit camera capture failed; falling back to screen-only.",
          cameraError || cameraWithMicError,
        );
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
  const cameraVideo = await playVideoFromStream(cameraStream);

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
    canvas.width = width - (width % 2);
    canvas.height = height - (height % 2);
  };
  syncCanvasSize();

  const canvasStream = canvas.captureStream(0);
  const canvasTrack = canvasStream.getVideoTracks()[0];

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
    [displayStream, cameraStream].filter((stream) => Boolean(stream)),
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
    /** Live camera element for extension-only preview broadcast (never exposed to web pages). */
    previewVideo: cameraVideo,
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