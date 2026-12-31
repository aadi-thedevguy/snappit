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
/** @type {string | null} */
let facePreviewSessionToken = null;

function createFacePreviewToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function issueFacePreviewToken() {
  facePreviewSessionToken = createFacePreviewToken();
  return facePreviewSessionToken;
}

function invalidateFacePreviewToken() {
  facePreviewSessionToken = null;
}

function isFacePreviewAuthorized(token) {
  return (
    typeof token === "string" &&
    token.length > 0 &&
    facePreviewSessionToken !== null &&
    token === facePreviewSessionToken &&
    recordingState !== "idle" &&
    faceIncludedInRecording &&
    overlayActive
  );
}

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
  invalidateFacePreviewToken();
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

function faceBubbleFrameUrl() {
  if (!facePreviewSessionToken) return null;
  const params = new URLSearchParams({
    corner: faceCorner,
    token: facePreviewSessionToken,
  });
  return chrome.runtime.getURL(`face-bubble.html?${params.toString()}`);
}

async function injectOverlayOnTab(tabId) {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (tabId == null) return;

  const frameUrl = faceBubbleFrameUrl();
  if (!frameUrl) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["faceBubbleOverlay.js"],
    });
    await chrome.tabs.sendMessage(tabId, {
      action: "snappit-face-bubble-show",
      faceCorner,
      frameUrl,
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

async function syncOverlaysAllTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!isInjectableUrl(tab.url)) continue;
    if (overlayActive && faceIncludedInRecording) {
      await injectOverlayOnTab(tab.id);
    } else {
      await hideOverlayOnTab(tab.id);
    }
  }
}

async function removeAllOverlays() {
  overlayActive = false;
  invalidateFacePreviewToken();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => hideOverlayOnTab(tab.id)));
}

function setOverlayVisible(visible) {
  if (visible && faceIncludedInRecording && includeFaceRequested) {
    overlayActive = true;
    issueFacePreviewToken();
    void syncOverlaysAllTabs();
  } else {
    void removeAllOverlays();
  }
}

function updateCornerIfNeeded(nextCorner) {
  if (nextCorner && FACE_BUBBLE_CORNERS.includes(nextCorner)) {
    faceCorner = nextCorner;
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (changeInfo.status !== "complete") return;
  if (!isInjectableUrl(tab.url)) return;
  void injectOverlayOnTab(tabId);
});

chrome.tabs.onCreated.addListener((tab) => {
  if (!overlayActive || !faceIncludedInRecording) return;
  if (tab.status === "complete" && isInjectableUrl(tab.url)) {
    void injectOverlayOnTab(tab.id);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "get-status") {
    sendResponse(getStatusPayload());
    return true;
  }

  if (msg.action === "authorize-face-bubble-preview") {
    const fromBubbleFrame =
      typeof sender.url === "string" && sender.url.includes("face-bubble.html");
    const allowed = fromBubbleFrame && isFacePreviewAuthorized(msg.token);
    sendResponse({ allowed });
    return true;
  }

  if (msg.action === "start-recording") {
    (async () => {
      try {
        if (recordingState !== "idle") {
          sendResponse({ ok: false, error: "A recording is already in progress." });
          return;
        }

        includeFaceRequested = msg.includeFace !== false;
        updateCornerIfNeeded(msg.faceCorner);
        faceIncludedInRecording = false;
        recordingState = "starting";
        startingPhase = "picking";

        await ensureOffscreen();

        chrome.runtime.sendMessage({
          action: "offscreen-start",
          includeFace: includeFaceRequested,
          faceCorner,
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