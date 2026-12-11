export const FACE_BUBBLE_CORNERS = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;

export type FaceBubbleCorner = (typeof FACE_BUBBLE_CORNERS)[number];

/** Pure geometry for the circular face PiP (no DOM / MediaStream deps). */
export function faceBubbleRect(
  canvasWidth: number,
  canvasHeight: number,
  corner: FaceBubbleCorner,
  sizeRatio = 0.22,
  marginRatio = 0.03,
): { x: number; y: number; diameter: number } {
  const shorter = Math.min(canvasWidth, canvasHeight);
  const diameter = Math.max(48, Math.round(shorter * sizeRatio));
  const margin = Math.max(8, Math.round(shorter * marginRatio));

  switch (corner) {
    case "top-left":
      return { x: margin, y: margin, diameter };
    case "top-right":
      return { x: canvasWidth - margin - diameter, y: margin, diameter };
    case "bottom-left":
      return { x: margin, y: canvasHeight - margin - diameter, diameter };
    case "bottom-right":
      return {
        x: canvasWidth - margin - diameter,
        y: canvasHeight - margin - diameter,
        diameter,
      };
  }
}
