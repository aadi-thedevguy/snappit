/* Persistent recording window — live face preview + stop while capture runs */

const $ = (id) => document.getElementById(id);
let cameraStream = null;

function readOptionsFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const includeFace = params.get("face") !== "0";
  const corner = params.get("corner");
  const faceCorner =
    corner && FACE_BUBBLE_CORNERS.includes(corner) ? corner : DEFAULT_FACE_CORNER;
  return { includeFace, faceCorner };
}

async function startFacePreview(includeFace) {
  if (!includeFace) return;

  const previewSection = $("previewSection");
  const video = $("facePreview");
  if (!previewSection || !video) return;

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: DEFAULT_CAMERA_CONFIG,
      audio: false,
    });
    video.srcObject = cameraStream;
    previewSection.classList.remove("hidden");
  } catch {
    const note = $("fallbackNote");
    if (note) note.classList.remove("hidden");
  }
}

function stopFacePreview() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  const video = $("facePreview");
  if (video) video.srcObject = null;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "recording-face-fallback") {
    stopFacePreview();
    $("previewSection")?.classList.add("hidden");
    $("fallbackNote")?.classList.remove("hidden");
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  const { includeFace } = readOptionsFromUrl();
  await startFacePreview(includeFace);

  $("stopBtn")?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "stop-recording" }, () => {
      stopFacePreview();
      window.close();
    });
  });
});

window.addEventListener("beforeunload", () => {
  stopFacePreview();
});