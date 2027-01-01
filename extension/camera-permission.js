/* Visible extension page that primes camera permission for offscreen capture. */

const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const allowBtn = document.getElementById("allowBtn");
const deniedActions = document.getElementById("deniedActions");
const continueBtn = document.getElementById("continueBtn");
const cancelBtn = document.getElementById("cancelBtn");

let requesting = false;

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function showError(text) {
  if (!errorEl) return;
  errorEl.textContent = text;
  errorEl.classList.remove("hidden");
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

async function requestCamera() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: DEFAULT_CAMERA_CONFIG,
      audio: true,
    });
  } catch (firstError) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: DEFAULT_CAMERA_CONFIG,
        audio: false,
      });
    } catch {
      throw firstError;
    }
  }
}

async function notify(result) {
  await chrome.runtime.sendMessage({
    action: "camera-permission-result",
    ...result,
  });
}

async function primeCameraPermission() {
  if (requesting) return;
  requesting = true;
  if (allowBtn) allowBtn.disabled = true;
  setStatus("Waiting for Chrome camera permission…");
  errorEl?.classList.add("hidden");
  deniedActions?.classList.add("hidden");

  try {
    const stream = await requestCamera();
    stopStream(stream);
    setStatus("Camera allowed. Starting recording…");
    await notify({ granted: true });
  } catch (err) {
    requesting = false;
    if (allowBtn) allowBtn.disabled = false;
    const denied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
    setStatus(denied ? "Camera permission was not granted." : "Could not open the camera.");
    showError(
      denied
        ? "Allow camera access to include your face, or continue with a screen-only recording."
        : err?.message || "No camera is available.",
    );
    deniedActions?.classList.remove("hidden");
  }
}

allowBtn?.addEventListener("click", () => {
  void primeCameraPermission();
});

continueBtn?.addEventListener("click", () => {
  void notify({ granted: false, continueWithoutFace: true });
});

cancelBtn?.addEventListener("click", () => {
  void notify({ granted: false, continueWithoutFace: false });
});

void primeCameraPermission();
