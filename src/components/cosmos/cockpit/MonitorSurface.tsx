import React from "react";

/**
 * HD-16: live content on a painted monitor, seen from across the cockpit.
 * The content is laid out at full size (width x height), then mapped onto the
 * monitor's glass by its four corners with a projective transform, so it
 * takes the screen's true perspective: angled, keystoned, whatever the
 * painting shows. It lives inside the panorama's own layer, so zooming into
 * the monitor carries it in one continuous move.
 */

export type Point = [number, number];

interface Props {
  /** The glass's corners in panorama pixels: top-left, top-right, bottom-right, bottom-left. */
  corners: [Point, Point, Point, Point];
  /** The size the content is laid out at before mapping. */
  width: number;
  height: number;
  /** It can be read and clicked (zoomed in); otherwise it's only seen. */
  interactive?: boolean;
  children: React.ReactNode;
}

/**
 * The CSS matrix3d that maps a width x height box onto the quadrilateral
 * (the unit-square-to-quad homography, scaled to the box).
 */
function quadTransform(corners: [Point, Point, Point, Point], width: number, height: number): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = det === 0 ? 0 : (dx3 * dy2 - dx2 * dy3) / det;
  const h = det === 0 ? 0 : (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  // Column-major, with the box's own size divided out.
  const m = [a / width, d / width, 0, g / width, b / height, e / height, 0, h / height, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((value) => +value.toFixed(9)).join(",")})`;
}

const MonitorSurface: React.FC<Props> = ({ corners, width, height, interactive = false, children }) => (
  <div
    className={`cockpit-surface${interactive ? " is-interactive" : ""}`}
    aria-hidden={interactive ? undefined : true}
    style={{ width, height, transform: quadTransform(corners, width, height) }}
  >
    {children}
  </div>
);

export default MonitorSurface;
