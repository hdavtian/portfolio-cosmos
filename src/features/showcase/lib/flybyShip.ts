/**
 * Where the fly-by ship is on screen, for the project list to react to (the
 * titles it passes through get knocked aside). Viewport CSS pixels: `hull` is
 * the convex outline of its hull's box as drawn, `x`/`y` its center, `vx`/`vy`
 * its screen speed in px/s, and `front` whether it is drawn over the page's
 * text. `engine` is where its engines are, `tail` a point one ship length
 * behind them (the way its exhaust trails); either is null when behind the
 * viewer. Null between passes.
 */
export type ShipOnScreen = {
  x: number;
  y: number;
  hull: Array<{ x: number; y: number }>;
  vx: number;
  vy: number;
  front: boolean;
  engine: { x: number; y: number } | null;
  tail: { x: number; y: number } | null;
};

/** The convex hull of points (Andrew's monotone chain), counterclockwise in screen space. */
export const convexHull = (points: Array<{ x: number; y: number }>) => {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof sorted = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: typeof sorted = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const point = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
};

let current: ShipOnScreen | null = null;
const listeners = new Set<() => void>();

export const getShipOnScreen = () => current;

export const setShipOnScreen = (ship: ShipOnScreen | null) => {
  current = ship;
  if (ship) listeners.forEach((listener) => listener());
};

/** Called on every frame the ship is on screen. */
export const onShipOnScreen = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
