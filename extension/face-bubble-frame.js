/* Extension-origin camera preview for the on-page face bubble iframe */

let stream = null;

async function startPreview() {
  const video = document.getElementById("preview");
  if (!video) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: DEFAULT_CAMERA_CONFIG,
      audio: false,
    });
    video.srcObject = stream;
  } catch (err) {
    console.warn("Snappit face bubble preview failed:", err);
    parent.postMessage({ type: "snappit-face-bubble-error" }, "*");
  }
}

window.addEventListener("beforeunload", () => {
  stream?.getTracks().forEach((t) => t.stop());
});

startPreview();