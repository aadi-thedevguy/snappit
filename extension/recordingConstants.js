/* Recording layout constants — keep in sync with apps/web/constants/index.ts */

const DEFAULT_VIDEO_CONFIG = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};

const DEFAULT_CAMERA_CONFIG = {
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 30 },
  facingMode: "user",
};

const FACE_BUBBLE_SIZE_RATIO = 0.22;
const FACE_BUBBLE_MARGIN_RATIO = 0.03;
const FACE_BUBBLE_BORDER_RATIO = 0.04;

const FACE_BUBBLE_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];

const DEFAULT_FACE_CORNER = "bottom-right";