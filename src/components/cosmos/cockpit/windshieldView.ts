/**
 * HD-27: the universe seen through the windshield follows the glass.
 *
 * The universe is drawn behind the cockpit across the whole window, as if
 * looking out of the middle of it. Turned to a wall (or zoomed into a
 * screen), the cockpit painting moves and scales so the windshield is off to
 * one side; drawn as before, the glass showed the scene beside the ship's
 * heading, and the ship seemed to travel sideways.
 *
 * So the universe's element gets the same move as the painting: the same
 * transform, with the same transition, applied in the same frame. The
 * browser animates both together on the compositor, so they stay in step
 * however slowly the 3D scene renders. (Following the painting from the
 * render loop instead, through the camera, made the moon judder against the
 * glass: the scene renders every 30-50 ms, with stalls, while the painting
 * animates at 60 fps.)
 */
let scene: HTMLElement | null = null;

/** The universe's element (the 3D view's mount), while it exists. */
export const setWindshieldScene = (element: HTMLElement | null) => {
  scene = element;
};

export const getWindshieldScene = () => scene;

export interface Placement {
  k: number;
  tx: number;
  ty: number;
}

/**
 * The move that takes the front view's painting to another placement:
 * screen = tx + panorama * k, so now = scale * front + offset. Null when it's
 * the front view (no move).
 */
export const windshieldMove = (front: Placement, now: Placement) => {
  const scale = now.k / front.k;
  const offsetX = now.tx - scale * front.tx;
  const offsetY = now.ty - scale * front.ty;
  if (Math.abs(scale - 1) < 1e-4 && Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) return null;
  return { scale, offsetX, offsetY };
};
