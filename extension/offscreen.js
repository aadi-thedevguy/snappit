/* Communicates with background service worker; recording runs in offscreen doc */

let mediaRecorder = null;
let chunks = [];
let composition = null;
let recorderHasStarted = false;
const DB_NAME = "snappit-temp";
const STORE_NAME = "pending-upload";
const KEY = "current";

let pendingOptions = {
  includeFace: true,
  faceCorner: DEFAULT_FACE_CORNER,
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function stopComposition() {
  if (composition) {
    composition.stop();
    composition = null;
  }
}

function abortRecording() {
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    try {
      mediaRecorder.stop();
    } catch {
      // ignore
    }
  }
  stopComposition();
  mediaRecorder = null;
  chunks = [];
  recorderHasStarted = false;
  chrome.runtime.sendMessage({ action: "recording-aborted" });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "offscreen-start") {
    recorderHasStarted = false;
    chunks = [];
    if (msg.includeFace !== undefined) {
      pendingOptions.includeFace = Boolean(msg.includeFace);
    }
    if (msg.faceCorner && isFaceBubbleCorner(msg.faceCorner)) {
      pendingOptions.faceCorner = msg.faceCorner;
    }
    startRecording();
  } else if (msg.action === "offscreen-stop") {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
    } else {
      abortRecording();
    }
  }
});

async function startRecording() {
  try {
    const db = await openDB();
    if (db.objectStoreNames.contains(STORE_NAME)) {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(KEY);
    }

    const includeFace = pendingOptions.includeFace;
    const faceCorner = pendingOptions.faceCorner;

    composition = await createRecordingComposition({ includeFace, faceCorner });
    const stream = composition.recordStream;

    chrome.runtime.sendMessage({
      action: "recording-composition-ready",
      faceIncluded: composition.faceIncluded,
      faceFallbackToScreenOnly: composition.faceFallbackToScreenOnly,
      includeFace,
      faceCorner,
    });

    if (composition.faceFallbackToScreenOnly) {
      chrome.runtime.sendMessage({ action: "face-fallback" });
    }

    if (!stream.active) {
      abortRecording();
      return;
    }

    chrome.runtime.sendMessage({ action: "show-countdown" });
    chrome.runtime.sendMessage({ action: "recording-countdown-started" });

    for (let i = 3; i > 0; i--) {
      if (!stream.active) {
        abortRecording();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    if (!stream.active) {
      abortRecording();
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";

    chunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      stopComposition();

      if (!recorderHasStarted || chunks.length === 0) {
        chrome.runtime.sendMessage({ action: "recording-aborted" });
        recorderHasStarted = false;
        mediaRecorder = null;
        return;
      }

      const recordedBlob = new Blob(chunks, { type: "video/webm" });
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result;
        chrome.runtime.sendMessage({ action: "get-status" }, (res) => {
          const duration = res?.elapsed || 0;
          openDB()
            .then((db) => {
              const tx = db.transaction(STORE_NAME, "readwrite");
              tx.objectStore(STORE_NAME).put({ dataUrl, type: recordedBlob.type, duration }, KEY);
              tx.oncomplete = () =>
                chrome.runtime.sendMessage({ action: "recording-stopped-by-user" });
            })
            .catch((err) => {
              console.error("Failed to save to IndexedDB", err);
              chrome.runtime.sendMessage({ action: "recording-aborted" });
            });
        });
      };
      reader.readAsDataURL(recordedBlob);
      recorderHasStarted = false;
      mediaRecorder = null;
    };

    const endedTrack = composition.displayStream.getVideoTracks()[0];
    if (endedTrack) {
      endedTrack.onended = () => {
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        }
      };
    }

    mediaRecorder.start(1000);
    recorderHasStarted = true;
    chrome.runtime.sendMessage({ action: "recording-media-started" });
  } catch (err) {
    console.error("Recording failed:", err);
    stopComposition();
    mediaRecorder = null;
    chunks = [];
    recorderHasStarted = false;
    chrome.runtime.sendMessage({ action: "recording-aborted" });
  }
}