/* Extension-origin camera preview for the on-page face bubble iframe */

let stream = null;

async function startPreview() {
  const video = document.getElementById("preview");
  if (!video) return;

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  if (!token) return;

  let auth;
  try {
    auth = await chrome.runtime.sendMessage({
      action: "authorize-face-bubble-preview",
      token,
    });
  } catch {
    return;
  }

  if (!auth?.allowed) return;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: DEFAULT_CAMERA_CONFIG,
      audio: false,
    });
    video.style.display = "block";
    video.srcObject = stream;
  } catch (err) {
    console.warn("Snappit face bubble preview failed:", err);
  }
}

window.addEventListener("beforeunload", () => {
  stream?.getTracks().forEach((t) => t.stop());
});

startPreview();