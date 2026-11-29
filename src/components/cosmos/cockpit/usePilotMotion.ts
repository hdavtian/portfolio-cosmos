import { useEffect } from "react";
import * as THREE from "three";

/**
 * HD-16: what the pilot feels, from the Falcon's real motion. Each frame the
 * ship's velocity is taken from its position, in its own directions, and the
 * change in it (the acceleration) moves the pilot's head the way a body moves:
 * speeding up pushes it back, braking throws it forward, a turn throws it
 * sideways, a climb or the nose lifting presses it down. The console and seats, in front of the
 * walls, show it: they shrink or grow toward the windshield's middle and slide
 * against the turn (CSS variables on their layers: --surge, --sway, --heave,
 * each about -1..1).
 *
 * Smoothed like a body on a seat (it eases in and settles, no jitter) and
 * compressed so the gentlest move registers a little and a light-speed jump
 * reaches the limit without going past it. Any movement gets it, including
 * ones added later; nothing lists the flight modes.
 */

// Accelerations (world units / s²) where the effect is about half its limit.
const SURGE_HALF = 600;
const SWAY_HALF = 300;
const HEAVE_HALF = 300;
// Turning on the spot still throws you sideways, and lifting the nose presses
// you into the seat: radians / s at half the limit.
const YAW_HALF = 0.6;
const PITCH_HALF = 0.35;
// The ship is moved by the universe's render loop on its own timing, so a
// frame-to-frame difference is noisy; velocity and acceleration are each taken
// over this window (seconds) instead.
const WINDOW = 0.25;
// How quickly the body takes up what it feels, and how slowly it settles back
// (seconds): quick in, slow out, so a push lingers and nothing rocks.
const BODY_ATTACK = 0.3;
const BODY_RELEASE = 1.0;
// Longer gaps than this (a hidden tab, a stall) start over rather than jolt.
const MAX_STEP = 0.25;

const squash = (value: number, half: number) => {
  // 0 at rest, 0.5 at `half`, approaching ±1 for anything much larger.
  const x = Math.abs(value) / half;
  return Math.sign(value) * (x / (1 + x));
};

export interface PilotMotionDebug {
  speed: number;
  forward: number;
  lateral: number;
  vertical: number;
  yawRate: number;
  pitchRate: number;
  surge: number;
  sway: number;
  heave: number;
}

export function usePilotMotion(
  getShip: (() => THREE.Object3D | null) | undefined,
  layers: React.RefObject<Array<HTMLElement | null>>,
  enabled: boolean,
) {
  useEffect(() => {
    if (!getShip || !enabled) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const position = new THREE.Vector3();
    const velocity = new THREE.Vector3();
    const accel = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const inverse = new THREE.Quaternion();
    const nose = new THREE.Vector3();
    // Recent positions and headings, and recent velocities (oldest first).
    let positions: Array<{ t: number; p: THREE.Vector3; heading: number; pitch: number }> = [];
    let velocities: Array<{ t: number; v: THREE.Vector3 }> = [];
    let yawRate = 0;
    let pitchRate = 0;
    let lastTime = 0;
    const body = { surge: 0, sway: 0, heave: 0 };
    const written = { surge: NaN, sway: NaN, heave: NaN };
    let frame = 0;
    // The layers as they are now (React keeps the array; its entries change).
    const elements = layers.current;

    /** The newest entry at least WINDOW old, if any. */
    const windowStart = <T extends { t: number }>(list: T[], now: number) => {
      let found: T | null = null;
      for (const entry of list) {
        if (now - entry.t >= WINDOW) found = entry;
        else break;
      }
      return found;
    };

    const write = () => {
      const changed =
        Math.abs(body.surge - written.surge) > 0.002 ||
        Math.abs(body.sway - written.sway) > 0.002 ||
        Math.abs(body.heave - written.heave) > 0.002 ||
        Number.isNaN(written.surge);
      if (!changed) return;
      written.surge = body.surge;
      written.sway = body.sway;
      written.heave = body.heave;
      for (const element of elements ?? []) {
        if (!element) continue;
        element.style.setProperty("--surge", body.surge.toFixed(3));
        element.style.setProperty("--sway", body.sway.toFixed(3));
        element.style.setProperty("--heave", body.heave.toFixed(3));
      }
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const ship = getShip();
      if (!ship) return;
      const t = now / 1000;
      const dt = t - lastTime;
      lastTime = t;
      ship.getWorldPosition(position);
      ship.getWorldQuaternion(quaternion);
      nose.set(0, 0, 1).applyQuaternion(quaternion);
      const heading = Math.atan2(nose.x, -nose.z);
      const pitch = Math.asin(Math.max(-1, Math.min(1, nose.y)));
      // A stall: start over (the body still settles, from where it was).
      if (dt <= 0 || dt > MAX_STEP) {
        positions = [];
        velocities = [];
        yawRate = 0;
        pitchRate = 0;
      }
      positions.push({ t, p: position.clone(), heading, pitch });
      while (positions.length > 2 && t - positions[1].t >= WINDOW) positions.shift();

      // Velocity and turning rate over the window; acceleration from the
      // velocity a window ago.
      const from = windowStart(positions, t);
      if (from) {
        const span = t - from.t;
        velocity.copy(position).sub(from.p).divideScalar(span);
        let turn = heading - from.heading;
        if (turn > Math.PI) turn -= Math.PI * 2;
        if (turn < -Math.PI) turn += Math.PI * 2;
        yawRate = turn / span;
        pitchRate = (pitch - from.pitch) / span;
        velocities.push({ t, v: velocity.clone() });
        while (velocities.length > 2 && t - velocities[1].t >= WINDOW) velocities.shift();
      }
      const before = windowStart(velocities, t);
      if (before) accel.copy(velocity).sub(before.v).divideScalar(t - before.t);
      else accel.set(0, 0, 0);

      // In the ship's own directions: nose +Z, up +Y, right -X.
      inverse.copy(quaternion).invert();
      accel.applyQuaternion(inverse);
      const forward = accel.z;
      const lateral = -accel.x;
      const vertical = accel.y;

      // What the body does, easing toward it like a body on a seat. Speeding
      // up pushes the head back (+surge: the console and seats recede); a turn
      // throws it to the outside; a climb presses it down.
      const target = {
        surge: squash(forward, SURGE_HALF),
        sway: Math.max(-1, Math.min(1, squash(lateral, SWAY_HALF) + squash(yawRate, YAW_HALF))),
        heave: Math.max(-1, Math.min(1, squash(vertical, HEAVE_HALF) + squash(pitchRate, PITCH_HALF))),
      };
      const step = Math.min(Math.max(dt, 0), MAX_STEP);
      const ease = (current: number, toward: number) => {
        // Taking up more of a push is quick; letting it go is slow.
        const growing = Math.abs(toward) > Math.abs(current) && Math.sign(toward) !== -Math.sign(current);
        const k = 1 - Math.exp(-step / (growing ? BODY_ATTACK : BODY_RELEASE));
        return current + (toward - current) * k;
      };
      body.surge = ease(body.surge, target.surge);
      body.sway = ease(body.sway, target.sway);
      body.heave = ease(body.heave, target.heave);
      write();

      // For tuning in the browser console (development only).
      if (import.meta.env.DEV) {
        (window as unknown as { __pilotMotion?: PilotMotionDebug }).__pilotMotion = {
          speed: velocity.length(),
          forward,
          lateral,
          vertical,
          yawRate,
          pitchRate,
          ...body,
        };
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      for (const element of elements ?? []) {
        element?.style.removeProperty("--surge");
        element?.style.removeProperty("--sway");
        element?.style.removeProperty("--heave");
      }
    };
  }, [getShip, layers, enabled]);
}
