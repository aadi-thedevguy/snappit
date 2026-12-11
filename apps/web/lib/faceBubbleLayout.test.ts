import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { faceBubbleRect } from "./faceBubbleLayout";

describe("faceBubbleRect", () => {
  it("places a circle in each corner with margin", () => {
    const width = 1920;
    const height = 1080;
    const shorter = Math.min(width, height);
    const diameter = Math.max(48, Math.round(shorter * 0.22));
    const margin = Math.max(8, Math.round(shorter * 0.03));

    assert.deepEqual(faceBubbleRect(width, height, "top-left"), {
      x: margin,
      y: margin,
      diameter,
    });
    assert.deepEqual(faceBubbleRect(width, height, "top-right"), {
      x: width - margin - diameter,
      y: margin,
      diameter,
    });
    assert.deepEqual(faceBubbleRect(width, height, "bottom-left"), {
      x: margin,
      y: height - margin - diameter,
      diameter,
    });
    assert.deepEqual(faceBubbleRect(width, height, "bottom-right"), {
      x: width - margin - diameter,
      y: height - margin - diameter,
      diameter,
    });
  });

  it("keeps a usable minimum diameter on tiny canvases", () => {
    const rect = faceBubbleRect(100, 80, "bottom-right", 0.01, 0.01);
    assert.equal(rect.diameter, 48);
  });
});
