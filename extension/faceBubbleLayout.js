/** Pure geometry for the circular face PiP (ported from apps/web/lib/faceBubbleLayout.ts). */

function faceBubbleRect(
  canvasWidth,
  canvasHeight,
  corner,
  sizeRatio = FACE_BUBBLE_SIZE_RATIO,
  marginRatio = FACE_BUBBLE_MARGIN_RATIO,
) {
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
    default:
      return {
        x: canvasWidth - margin - diameter,
        y: canvasHeight - margin - diameter,
        diameter,
      };
  }
}

function isFaceBubbleCorner(value) {
  return FACE_BUBBLE_CORNERS.includes(value);
}