/* Background service worker – manages recording state & offscreen document */

importScripts("recordingConstants.js");

const APP_URL = "https://snappit.adityakhare.com";

let recordingState = "idle"; // idle | recording
let startTime = 0;
/** @type {number | null} */
let recordingWindowId = null;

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

async function closeRecordingWindow() {
  if (recordingWindowId == null) return;
  try {
    await chrome.windows.remove(recordingWindowId);
  } catch {
    // Window may already be closed.
  }
  recordingWindowId = null;
}

async function openRecordingWindow(options) {
  await closeRecordingWindow();

  const faceParam = options.includeFace ? "1" : "0";
  const corner = encodeURIComponent(options.faceCorner || DEFAULT_FACE_CORNER);
  const url = chrome.runtime.getURL(
    `recording.html?face=${faceParam}&corner=${corner}`,
  );

  const win = await chrome.windows.create({
    url,
    type: "popup",
    width: 320,
    height: options.includeFace ? 380 : 200,
    focused: true,
  });

  recordingWindowId = win.id ?? null;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "get-status") {
    let elapsed = 0;
    if (recordingState === "recording") {
      elapsed = Math.floor((Date.now() - startTime) / 1000);
    }
    sendResponse({ state: recordingState, elapsed });
    return true;
  }

  if (msg.action === "start-recording") {
    (async () => {
      try {
        const includeFace = msg.includeFace !== false;
        const faceCorner =
          msg.faceCorner && FACE_BUBBLE_CORNERS.includes(msg.faceCorner)
            ? msg.faceCorner
            : DEFAULT_FACE_CORNER;

        await ensureOffscreen();

        chrome.runtime.sendMessage({
          action: "offscreen-start",
          includeFace,
          faceCorner,
        });
        void openRecordingWindow({ includeFace, faceCorner });
        recordingState = "recording";
        startTime = Date.now() + 3000;
        sendResponse({ ok: true });
      } catch (err) {
        await closeRecordingWindow();
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "stop-recording") {
    chrome.runtime.sendMessage({ action: "offscreen-stop" });
    void closeRecordingWindow();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "face-fallback" && _sender.url?.includes("offscreen")) {
    chrome.runtime.sendMessage({ action: "recording-face-fallback" });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "recording-stopped-by-user") {
    recordingState = "idle";
    startTime = 0;
    void closeRecordingWindow();

    chrome.tabs.create({ url: APP_URL + "/upload?from=extension" });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "show-countdown") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].id) {
        chrome.scripting
          .executeScript({
            target: { tabId: tabs[0].id },
            func: () => {
              const overlay = document.createElement("div");
              overlay.style.cssText =
                "position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.8);color:white;display:flex;align-items:center;justify-content:center;font-size:10rem;font-weight:bold;z-index:2147483647;font-family:sans-serif;pointer-events:none;";
              document.body.appendChild(overlay);
              let count = 3;
              overlay.innerText = count;
              const int = setInterval(() => {
                count--;
                if (count > 0) {
                  overlay.innerText = count;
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