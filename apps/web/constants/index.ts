// Metadata Constants
export const SITE_URL = "https://snappit.adityakhare.com";
export const APP_TITLE = "Snappit - Record your Product Demos with ease";
export const APP_DESCRIPTION =
  "A powerful, screen recording platform so you can record and share your product demos and workflows seamlessly with anyone.";
export const DEFAULT_VIDEO_THUMBNAIL_URL = "/assets/images/thumbnail.png";
export const THUMBNAIL_URL = `${SITE_URL}/assets/images/thumbnail.png`;
export const FAVICON_URL = `${SITE_URL}/assets/icons/favicon.ico`;
export const APPLE_ICON_URL = `${SITE_URL}/assets/icons/apple-icon.png`;
export const MANIFEST_URL = `${SITE_URL}/assets/manifest.json`;

// Size Constants
export { MAX_VIDEO_SIZE } from "@snappit/validation";
export const MAX_THUMBNAIL_SIZE = 10 * 1024 * 1024; //10mb
export const PUBLIC_VIDEO_ID_LENGTH = 9;
export const PUBLIC_VIDEO_ID_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export const PUBLIC_VIDEO_ID_MAX_ATTEMPTS = 5;

export const DEFAULT_AVATAR_URL = "https://api.dicebear.com/9.x/avataaars-neutral/svg";

export const CDN = {
  VIDEO_URL: (storageKey: string) =>
    `https://d1hcgom628c9br.cloudfront.net/${storageKey.split("/").map(encodeURIComponent).join("/")}`,
};

// Display-capture constraints (no camera-only keys like facingMode)
export const DEFAULT_VIDEO_CONFIG = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};

/** Front-facing webcam constraints for the face bubble on /record. */
export const DEFAULT_CAMERA_CONFIG = {
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 30 },
  facingMode: "user" as const,
};

/** Face PiP diameter as a fraction of the shorter canvas side. */
export const FACE_BUBBLE_SIZE_RATIO = 0.22;

/** Face PiP edge inset as a fraction of the shorter canvas side. */
export const FACE_BUBBLE_MARGIN_RATIO = 0.03;

/** White stroke around the circular face bubble (px at 1080p-ish; scaled with diameter). */
export const FACE_BUBBLE_BORDER_RATIO = 0.04;

export type { FaceBubbleCorner } from "@/lib/faceBubbleLayout";
export { FACE_BUBBLE_CORNERS } from "@/lib/faceBubbleLayout";

// Bitrate defaults; mimeType is chosen at runtime via buildMediaRecorderOptions
export const DEFAULT_RECORDING_CONFIG = {
  audioBitsPerSecond: 128000,
  videoBitsPerSecond: 2500000,
};

export const DEFAULT_RECORDING_DESCRIPTION =
  "This video has been recorded by Snappit. Generate yours at snappit.adityakhare.com";

/** Matches product terms (recordings retained about one month). */
export const VIDEO_RETENTION_DAYS = 30;

/**
 * Soft wall-clock budget for one cleanup invocation (Vercel-friendly).
 * The route early-stops before this so email/response still fit.
 */
export const CLEANUP_RUN_BUDGET_MS = 5_000;

/** Max candidate rows loaded per cleanup run. */
export const CLEANUP_CANDIDATE_LIMIT = 40;

/** How long /record waits for an extension clip to land in IndexedDB. */
export const EXTENSION_TRANSFER_TIMEOUT_MS = 30_000;

/** Poll interval while /record waits for an extension clip transfer. */
export const EXTENSION_TRANSFER_POLL_MS = 250;
