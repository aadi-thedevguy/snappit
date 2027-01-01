/**
 * Loom-style circular face preview — pixels live only inside a closed shadow tree
 * so host-page JavaScript cannot read img.src or draw the preview to a canvas.
 */

const CLOSED_SHADOW_MODE = "closed";

/** @type {HTMLImageElement | null} */
let previewImage = null;
/** @type {HTMLElement | null} */
let hostElement = null;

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
  previewImage = null;
  hostElement?.remove();
  hostElement = null;
}

function showOverlay(faceCorner) {
  removeOverlay();

  hostElement = document.createElement("div");
  applyStyles(hostElement, {
    all: "initial",
    position: "fixed",
    inset: "0",
    width: "0",
    height: "0",
    overflow: "visible",
    pointerEvents: "none",
    zIndex: "2147483646",
  });

  const shadow = hostElement.attachShadow({ mode: CLOSED_SHADOW_MODE });

  const bubble = document.createElement("div");
  applyStyles(bubble, {
    ...cornerPosition(faceCorner),
    borderRadius: "50%",
    overflow: "hidden",
    border: "3px solid #ffffff",
    boxShadow: "0 8px 28px rgba(0, 0, 0, 0.28)",
    background: "rgba(0,0,0,0.06)",
  });

  previewImage = document.createElement("img");
  previewImage.alt = "";
  applyStyles(previewImage, {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  });

  bubble.appendChild(previewImage);
  shadow.appendChild(bubble);
  (document.documentElement || document.body).appendChild(hostElement);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "snappit-face-bubble-show") {
    showOverlay(msg.faceCorner || "bottom-right");
  } else if (msg.action === "snappit-face-bubble-hide") {
    removeOverlay();
  } else if (msg.action === "snappit-face-preview-frame") {
    if (previewImage && msg.dataUrl) {
      previewImage.src = msg.dataUrl;
    }
  }
});