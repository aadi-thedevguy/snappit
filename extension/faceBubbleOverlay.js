/**
 * Loom-style circular face preview on the host page.
 * Preview pixels come from the offscreen document via the background — no page-origin
 * or web-accessible extension iframe, and no getUserMedia in the page context.
 */

const ROOT_ID = "snappit-face-bubble-root";
const PREVIEW_IMG_ID = "snappit-face-preview-img";

function cornerPosition(corner) {
  const inset = "20px";
  const size = "148px";
  const base = {
    position: "fixed",
    zIndex: "2147483646",
    width: size,
    height: size,
    margin: 0,
    padding: 0,
    border: "none",
    pointerEvents: "none",
    boxSizing: "border-box",
  };

  switch (corner) {
    case "top-left":
      return { ...base, top: inset, left: inset };
    case "top-right":
      return { ...base, top: inset, right: inset };
    case "bottom-left":
      return { ...base, bottom: inset, left: inset };
    case "bottom-right":
    default:
      return { ...base, bottom: inset, right: inset };
  }
}

function applyStyles(el, styles) {
  for (const [key, value] of Object.entries(styles)) {
    el.style[key] = value;
  }
}

function removeOverlay() {
  document.getElementById(ROOT_ID)?.remove();
}

function showOverlay(faceCorner) {
  removeOverlay();

  const root = document.createElement("div");
  root.id = ROOT_ID;
  applyStyles(root, {
    ...cornerPosition(faceCorner),
    borderRadius: "50%",
    overflow: "hidden",
    border: "3px solid #ffffff",
    boxShadow: "0 8px 28px rgba(0, 0, 0, 0.28)",
    background: "rgba(0,0,0,0.06)",
  });

  const img = document.createElement("img");
  img.id = PREVIEW_IMG_ID;
  img.alt = "";
  applyStyles(img, {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  });

  root.appendChild(img);
  (document.documentElement || document.body).appendChild(root);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "snappit-face-bubble-show") {
    showOverlay(msg.faceCorner || "bottom-right");
  } else if (msg.action === "snappit-face-bubble-hide") {
    removeOverlay();
  } else if (msg.action === "snappit-face-preview-frame") {
    const img = document.getElementById(PREVIEW_IMG_ID);
    if (img && msg.dataUrl) {
      img.src = msg.dataUrl;
    }
  }
});