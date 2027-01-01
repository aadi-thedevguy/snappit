/* Background service worker – manages recording state & offscreen document */

importScripts("recordingConstants.js");

const APP_URL = "https://snappit.adityakhare.com";

/** @typedef {'idle' | 'starting' | 'recording'} RecordingState */

/** @type {RecordingState} */
let recordingState = "idle";
/** @type {'picking' | 'countdown' | null} */
let startingPhase = null;
let recordingStartTime = 0;

let includeFaceRequested = false;
let faceCorner = DEFAULT_FACE_CORNER;
let faceIncludedInRecording = false;

let overlayActive = false;

/** @type {{ includeFace: boolean, faceCorner: string } | null} */
let pendingFaceStart = null;
/** @type {number | null} */
let cameraPermissionWindowId = null;
let cameraPermissionSettled = false;

async function ensureOffscreen() {
  const existing = await chrome.offscreen.hasDocument();
  if (!existing) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification:
        "Screen and optional webcam capture, in-browser face compositing, and MediaRecorder.",
    });
  }
}

function resetSession() {
  recordingState = "idle";
  startingPhase = null;
  recordingStartTime = 0;
  includeFaceRequested = false;
  faceCorner = DEFAULT_FACE_CORNER;
  faceIncludedInRecording = false;
  overlayActive = false;
  pendingFaceStart = null;
  cameraPermissionSettled = false;
}

function isCameraPermissionSender(sender) {
  return sender.url === chrome.runtime.getURL("camera-permission.html");
}

async function closeCameraPermissionWindow() {
  const windowId = cameraPermissionWindowId;
  cameraPermissionWindowId = null;
  if (windowId == null) return;
  try {
    await chrome.windows.remove(windowId);
  } catch {
    // Window may already be closed.
  }
}

async function openCameraPermissionWindow() {
  if (cameraPermissionWindowId != null) {
    try {
      await chrome.windows.update(cameraPermissionWindowId, { focused: true });
      return;
    } catch {
      cameraPermissionWindowId = null;
    }
  }

  const created = await chrome.windows.create({
    url: chrome.runtime.getURL("camera-permission.html"),
    type: "popup",
    width: 440,
    height: 420,
    focused: true,
  });
  cameraPermissionWindowId = created.id ?? null;
}

async function beginRecordingSession(options) {
  if (recordingState !== "idle") {
    throw new Error("A recording is already in progress.");
  }

  includeFaceRequested = options.includeFace !== false;
  updateCornerIfNeeded(options.faceCorner);
  faceIncludedInRecording = false;
  recordingState = "starting";
  startingPhase = "picking";

  await ensureOffscreen();

  chrome.runtime.sendMessage({
    action: "offscreen-start",
    includeFace: includeFaceRequested,
    faceCorner,
  });
}

function getStatusPayload() {
  let elapsed = 0;
  if (recordingState === "recording" && recordingStartTime > 0) {
    elapsed = Math.max(0, Math.floor((Date.now() - recordingStartTime) / 1000));
  }
  return {
    state: recordingState,
    startingPhase,
    elapsed,
    includeFace: includeFaceRequested,
    faceIncluded: faceIncludedInRecording,
    faceCorner,
  };
}

function isInjectableUrl(url) {
  if (!url) return false;
  if (
    url.startsWith("chrome://") ||
    url.startsWith("chrome-extension://") ||
    url.startsWith("chrome-devtools://") ||
    url.startsWith("edge://") ||
    url.startsWith("about:") ||
    url.includes("chrome.google.com/webstore")
  ) {
    return false;
  }
  return url.startsWith("http://") || url.startsWith("https://");
}

async function injectOverlayOnTab(tabId) {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (tabId == null) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["faceBubbleOverlay.js"],
    });
    await chrome.tabs.sendMessage(tabId, {
      action: "snappit-face-bubble-show",
      faceCorner,
    });
  } catch {
    // Restricted or not ready tab — skip.
  }
}

async function hideOverlayOnTab(tabId) {
  if (tabId == null) return;
  try {
    await chrome.tabs.sendMessage(tabId, { action: "snappit-face-bubble-hide" });
  } catch {
    // Content script may not be present.
  }
}

async function syncOverlayForWindow(windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  const activeTab = tabs.find((t) => t.active);
  for (const tab of tabs) {
    if (tab.id == null || !isInjectableUrl(tab.url)) continue;
    if (activeTab?.id === tab.id && overlayActive && faceIncludedInRecording) {
      await injectOverlayOnTab(tab.id);
    } else {
      await hideOverlayOnTab(tab.id);
    }
  }
}

async function syncOverlaysActiveTabsOnly() {
  const windows = await chrome.windows.getAll();
  await Promise.all(windows.map((win) => syncOverlayForWindow(win.id)));
}

async function removeAllOverlays() {
  overlayActive = false;
  chrome.runtime.sendMessage({ action: "offscreen-stop-face-preview" });
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => hideOverlayOnTab(tab.id)));
}

function setOverlayVisible(visible) {
  if (visible && faceIncludedInRecording && includeFaceRequested) {
    overlayActive = true;
    void syncOverlaysActiveTabsOnly();
  } else {
    void removeAllOverlays();
  }
}

function broadcastPreviewFrame(dataUrl) {
  if (!overlayActive || !faceIncludedInRecording || recordingState === "idle") return;
  chrome.windows.getAll({ populate: true }, (windows) => {
    for (const win of windows) {
      const activeTab = win.tabs?.find((t) => t.active);
      if (!activeTab?.id || !isInjectableUrl(activeTab.url)) continue;
      chrome.tabs
        .sendMessage(activeTab.id, {
          action: "snappit-face-preview-frame",
          dataUrl,
        })
        .catch(() => {});
    }
  });
}

function updateCornerIfNeeded(nextCorner) {
  if (nextCorner && FACE_BUBBLE_CORNERS.includes(nextCorner)) {
    faceCorner = nextCorner;
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (changeInfo.status !== "complete") return;
  if (!tab.active || tab.windowId == null) return;
  if (!isInjectableUrl(tab.url)) return;
  void syncOverlayForWindow(tab.windowId);
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  if (!overlayActive || !faceIncludedInRecording) return;
  void syncOverlayForWindow(activeInfo.windowId);
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  void syncOverlayForWindow(windowId);
});

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId !== cameraPermissionWindowId) return;
  cameraPermissionWindowId = null;
  if (cameraPermissionSettled) return;
  if (!pendingFaceStart) return;
  pendingFaceStart = null;
  resetSession();
  void removeAllOverlays();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "get-status") {
    sendResponse(getStatusPayload());
    return true;
  }

  if (msg.action === "face-preview-frame" && sender.url?.includes("offscreen")) {
    broadcastPreviewFrame(msg.dataUrl);
    return false;
  }

  if (msg.action === "prepare-face-recording") {
    (async () => {
      try {
        if (recordingState !== "idle" || pendingFaceStart) {
          sendResponse({ ok: false, error: "A recording is already in progress." });
          return;
        }

        pendingFaceStart = {
          includeFace: true,
          faceCorner: FACE_BUBBLE_CORNERS.includes(msg.faceCorner)
            ? msg.faceCorner
            : DEFAULT_FACE_CORNER,
        };
        cameraPermissionSettled = false;
        await openCameraPermissionWindow();
        sendResponse({ ok: true });
      } catch (err) {
        pendingFaceStart = null;
        cameraPermissionWindowId = null;
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "camera-permission-result" && isCameraPermissionSender(sender)) {
    (async () => {
      try {
        if (!pendingFaceStart) {
          sendResponse({ ok: false, error: "No face recording is waiting for camera permission." });
          return;
        }

        const startOptions = pendingFaceStart;
        pendingFaceStart = null;
        cameraPermissionSettled = true;
        await closeCameraPermissionWindow();

        if (msg.granted) {
          await beginRecordingSession({
            includeFace: true,
            faceCorner: startOptions.faceCorner,
          });
          sendResponse({ ok: true });
          return;
        }

        if (msg.continueWithoutFace) {
          await beginRecordingSession({
            includeFace: false,
            faceCorner: startOptions.faceCorner,
          });
          sendResponse({ ok: true });
          return;
        }

        resetSession();
        sendResponse({ ok: true });
      } catch (err) {
        resetSession();
        void removeAllOverlays();
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "start-recording") {
    (async () => {
      try {
        await beginRecordingSession({
          includeFace: msg.includeFace !== false,
          faceCorner: msg.faceCorner,
        });
        sendResponse({ ok: true });
      } catch (err) {
        resetSession();
        void removeAllOverlays();
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "stop-recording") {
    chrome.runtime.sendMessage({ action: "offscreen-stop" });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-composition-ready" && sender.url?.includes("offscreen")) {
    if (typeof msg.includeFace === "boolean") {
      includeFaceRequested = msg.includeFace;
    }
    faceIncludedInRecording = Boolean(msg.faceIncluded);
    updateCornerIfNeeded(msg.faceCorner);
    if (faceIncludedInRecording) {
      setOverlayVisible(true);
    }
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "face-fallback" && sender.url?.includes("offscreen")) {
    faceIncludedInRecording = false;
    void removeAllOverlays();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-countdown-started" && sender.url?.includes("offscreen")) {
    startingPhase = "countdown";
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-media-started" && sender.url?.includes("offscreen")) {
    recordingState = "recording";
    startingPhase = null;
    recordingStartTime = Date.now();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-aborted" && sender.url?.includes("offscreen")) {
    resetSession();
    void removeAllOverlays();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-stopped-by-user" && sender.url?.includes("offscreen")) {
    resetSession();
    void removeAllOverlays();
    chrome.tabs.create({ url: APP_URL + "/upload?from=extension" });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "show-countdown") {
    startingPhase = "countdown";
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.scripting
          .executeScript({
            target: { tabId: tabs[0].id },
            func: () => {
              const overlay = document.createElement("div");
              overlay.id = "snappit-countdown-overlay";
              overlay.style.cssText =
                "position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.8);color:white;display:flex;align-items:center;justify-content:center;font-size:10rem;font-weight:bold;z-index:2147483647;font-family:sans-serif;pointer-events:none;";
              document.body.appendChild(overlay);
              let count = 3;
              overlay.innerText = String(count);
              const int = setInterval(() => {
                count -= 1;
                if (count > 0) {
                  overlay.innerText = String(count);
                } else {
                  clearInterval(int);
                  overlay.remove();
                }
              }, 1000);
            },
          })
          .catch((err) => console.error("Could not inject countdown overlay:", err));
      }
    });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "get-recording") {
    const dbReq = indexedDB.open("snappit-temp", 1);
    dbReq.onsuccess = () => {
      const db = dbReq.result;
      if (!db.objectStoreNames.contains("pending-upload")) return sendResponse(null);
      const tx = db.transaction("pending-upload", "readonly");
      const req = tx.objectStore("pending-upload").get("current");
      req.onsuccess = () => sendResponse(req.result);
      req.onerror = () => sendResponse(null);
    };
    dbReq.onerror = () => sendResponse(null);
    return true;
  }

  if (msg.action === "clear-recording") {
    const dbReq = indexedDB.open("snappit-temp", 1);
    dbReq.onsuccess = () => {
      const db = dbReq.result;
      if (db.objectStoreNames.contains("pending-upload")) {
        const tx = db.transaction("pending-upload", "readwrite");
        tx.objectStore("pending-upload").delete("current");
      }
    };
    sendResponse({ ok: true });
    return true;
  }

  return false;
});