/* ScreenCap Chrome Extension - Popup Logic */

const APP_URL = "https://snappit.adityakhare.com";
const $ = (id) => document.getElementById(id);

const VIEW_IDS = ["loading", "unauth", "idle", "starting", "recording"];
let selectedCorner = DEFAULT_FACE_CORNER;

function showView(name) {
  VIEW_IDS.forEach((v) => {
    const el = $(v + "-view");
    if (el) el.classList.toggle("hidden", v !== name);
  });
}

function applyStatusToPopup(status) {
  if (!status) {
    showView("idle");
    return;
  }

  if (status.state === "starting") {
    showView("starting");
    const msg = $("startingMessage");
    if (msg) {
      msg.textContent =
        status.startingPhase === "countdown"
          ? "Starting in 3… 2… 1…"
          : "Choose a screen, window, or tab to share…";
    }
    return;
  }

  if (status.state === "recording") {
    showView("recording");
    const title = $("recordingTitle");
    const detail = $("recordingDetail");
    if (title) title.textContent = "Recording…";
    if (detail) {
      if (status.faceIncluded) {
        detail.textContent = "Screen + face bubble. Open the extension again to stop.";
      } else if (status.includeFace) {
        detail.textContent = "Screen only (camera unavailable). Open the extension to stop.";
      } else {
        detail.textContent = "Screen only. Open the extension to stop.";
      }
    }
    return;
  }

  showView("idle");
}

function syncCornerUi() {
  document.querySelectorAll("#cornerGrid button").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.corner === selectedCorner);
  });
}

function setCornerPickerEnabled(enabled) {
  const grid = $("cornerGrid");
  if (grid) {
    grid.querySelectorAll("button").forEach((btn) => {
      btn.disabled = !enabled;
      btn.style.opacity = enabled ? "1" : "0.5";
    });
  }
}

async function getCameraPermissionState() {
  if (!navigator.permissions?.query) return "prompt";
  try {
    const result = await navigator.permissions.query({ name: "camera" });
    return result.state;
  } catch {
    return "prompt";
  }
}

async function checkAuth() {
  try {
    const cookies = await chrome.cookies.getAll({ url: APP_URL });

    const sessionCookie = cookies.find((c) => c.name.includes("better-auth.session_token"));

    if (!sessionCookie) return false;

    const res = await fetch(`${APP_URL}/api/auth/get-session`, {
      headers: {
        Authorization: `Bearer ${sessionCookie.value}`,
      },
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.session?.userId || data?.user) {
        const user = data.user || data.session.user;
        $("userName").textContent = user.name || "User";
        $("userEmail").textContent = user.email || "";
        return true;
      }
    }
  } catch (err) {
    console.error("Auth check failed:", err);
  }
  return false;
}

function wireFaceControls() {
  const includeFaceEl = $("includeFace");
  includeFaceEl?.addEventListener("change", () => {
    setCornerPickerEnabled(includeFaceEl.checked);
  });

  $("cornerGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-corner]");
    if (!btn || btn.disabled) return;
    const corner = btn.dataset.corner;
    if (corner && FACE_BUBBLE_CORNERS.includes(corner)) {
      selectedCorner = corner;
      syncCornerUi();
    }
  });

  syncCornerUi();
  setCornerPickerEnabled(includeFaceEl?.checked !== false);
}

document.addEventListener("DOMContentLoaded", async () => {
  wireFaceControls();
  showView("loading");
  const isLoggedIn = await checkAuth();

  if (!isLoggedIn) {
    showView("unauth");
    return;
  }

  chrome.runtime.sendMessage({ action: "get-status" }, (res) => {
    applyStatusToPopup(res);
  });
});

$("signInBtn")?.addEventListener("click", () => {
  chrome.tabs.create({ url: APP_URL + "/sign-in" });
});

$("startBtn")?.addEventListener("click", async () => {
  const includeFace = $("includeFace")?.checked === true;
  const faceCorner = selectedCorner;

  $("startBtn").disabled = true;
  try {
    if (includeFace) {
      const cameraState = await getCameraPermissionState();
      if (cameraState !== "granted") {
        chrome.runtime.sendMessage(
          { action: "prepare-face-recording", includeFace: true, faceCorner },
          (res) => {
            $("startBtn").disabled = false;
            if (res?.ok) {
              showView("starting");
              $("startingMessage").textContent = "Allow camera access in the Snappit window…";
              window.close();
            } else {
              alert("Failed to start recording: " + (res?.error || "Unknown error"));
              showView("idle");
            }
          },
        );
        return;
      }
    }

    chrome.runtime.sendMessage(
      { action: "start-recording", includeFace, faceCorner },
      (res) => {
        $("startBtn").disabled = false;
        if (res?.ok) {
          showView("starting");
          $("startingMessage").textContent = "Choose a screen, window, or tab to share…";
          window.close();
        } else {
          alert("Failed to start recording: " + (res?.error || "Unknown error"));
          showView("idle");
        }
      },
    );
  } catch (err) {
    $("startBtn").disabled = false;
    alert("Failed to start recording: " + (err?.message || "Unknown error"));
    showView("idle");
  }
});

$("stopBtn")?.addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "stop-recording" }, () => {
    window.close();
  });
});