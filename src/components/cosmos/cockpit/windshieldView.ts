/**
 * HD-27: where the windshield is on screen, relative to the straight-ahead
 * (front) view. The universe is drawn behind the cockpit across the whole
 * window as if looking out of the middle of it; when the cockpit turns to a
 * wall (or zooms into a screen), the painting moves and scales, and the
 * view through the glass has to move and scale with it, or the scene seen
 * through the windshield is the part beside the ship's heading and the ship
 * seems to travel sideways.
 *
 * The cockpit registers a reader of its painting's live transform (so a pan
 * in progress is followed frame by frame); the universe asks it each frame.
 */
export interface WindshieldView {
  /** How much bigger the painting is than in the front view. */
  scale: number;
  /** Where the front view's top-left corner is now, in window pixels. */
  offsetX: number;
  offsetY: number;
}

let source: (() => WindshieldView | null) | null = null;

export const setWindshieldViewSource = (next: (() => WindshieldView | null) | null) => {
  source = next;
};

/** The windshield's move from the front view, or null when it's straight ahead. */
export const getWindshieldView = (): WindshieldView | null => source?.() ?? null;

/**
 * The move from one placement of the painting (front) to another (now):
 * screen = tx + panorama * k, so now = scale * front + offset.
 */
export const windshieldMove = (
  front: { k: number; tx: number; ty: number },
  now: { k: number; tx: number; ty: number },
): WindshieldView | null => {
  const scale = now.k / front.k;
  const offsetX = now.tx - scale * front.tx;
  const offsetY = now.ty - scale * front.ty;
  if (Math.abs(scale - 1) < 1e-4 && Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) return null;
  return { scale, offsetX, offsetY };
};
