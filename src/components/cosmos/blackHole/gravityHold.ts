/**
 * HD-28: holding position at the Event Horizon, one cycle at a time (the
 * camera is settled behind the Falcon, which faces the black hole):
 *
 *  - pull (18 s): the black hole drags it slowly in, faster as it goes, and
 *    swings it a little;
 *  - burn: the engines rev, in 1 to 4 tries (the caller picks), each burst
 *    stronger and hotter (blue toward orange and red, lightning at the hard
 *    ones) while it keeps sliding in, slower and slower, until they catch
 *    and it stops; then it climbs slowly back as they cool to blue;
 *  - rest (2 s), then the next cycle. It is never pulled in.
 *
 * Where it comes back to differs a little each time (the caller picks each
 * cycle's end spot; `out` says how far along the climb back it is), like a
 * car slipping on an icy hill and reversing: never the same line twice.
 *
 * Pure: a pose for a time into the cycle, so it can be tested without a scene.
 */

export const HOLD_PULL_S = 18;
/** The climb back, once the engines catch. */
export const HOLD_RETURN_S = 6;
export const HOLD_REST_S = 2;
export const HOLD_MAX_TRIES = 4;

/** How far the pull drags it before the engines start, in ship lengths. */
const PULL_BACK = 1.4;
/** First burst, and the gap between tries (s). */
const FIRST_TRY_AT = 0.3;
const TRY_GAP = 1.4;
/** How long the last try takes to catch fully (s). */
const CATCH_S = 1.3;
/** How far it swings round at most (radians). */
const MAX_SWING = 1.9;
const MAX_ROLL = 0.22;
/** Speed at the end of the pull (ship lengths / s). */
const PULL_END_SPEED = (2 * PULL_BACK) / HOLD_PULL_S;

const clampTries = (tries: number) => Math.min(HOLD_MAX_TRIES, Math.max(1, Math.round(tries)));

/** Revving time before the engines catch, for this many tries. */
export const revSeconds = (tries: number) => FIRST_TRY_AT + (clampTries(tries) - 1) * TRY_GAP + CATCH_S;
export const holdCycleSeconds = (tries: number) => HOLD_PULL_S + revSeconds(tries) + HOLD_RETURN_S + HOLD_REST_S;
/** Furthest it slides (still sliding while revving, slowing to a stop). */
const peakBack = (tries: number) => PULL_BACK + PULL_END_SPEED * (revSeconds(tries) / 2);
export const HOLD_MAX_BACK = peakBack(HOLD_MAX_TRIES);

export type HoldPhase = "pull" | "burn" | "rest";

export interface HoldPose {
  phase: HoldPhase;
  /** Dragged toward the black hole, in ship lengths. */
  back: number;
  /** Swung round about its own up axis, radians (the caller picks the way). */
  swing: number;
  roll: number;
  /** Engines: 0 off .. 1 full. */
  burn: number;
  /** Straining: the blue glow runs orange and red, 0 .. 1. */
  heat: number;
  /** How likely lightning crackles across the engines right now, 0 .. 1. */
  arcing: number;
  /** 0 .. 1: how far it has climbed back toward this cycle's end spot. */
  out: number;
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Revving: a rising idle with bursts that flare and die back, each stronger; the last one catches. */
const revLevel = (t: number, tries: number) => {
  const rev = revSeconds(tries);
  let level = 0.08 + 0.12 * (t / rev);
  for (let i = 0; i < tries; i++) {
    const at = FIRST_TRY_AT + i * TRY_GAP;
    if (t < at) continue;
    const since = t - at;
    if (i === tries - 1) {
      // It catches: up and staying up.
      level = Math.max(level, smooth(0, 0.15, since));
      continue;
    }
    const peak = 0.4 + (0.45 * i) / Math.max(1, tries - 2);
    const burst = peak * Math.min(1, since / 0.12) * Math.exp(-Math.max(0, since - 0.12) / 0.55);
    level = Math.max(level, burst);
  }
  return Math.min(1, level);
};

/**
 * @param seconds time into this cycle
 * @param tries how many goes the engines take to catch (1–4)
 */
export const holdPose = (seconds: number, tries = 3): HoldPose => {
  const n = clampTries(tries);
  const rev = revSeconds(n);
  const t = Math.max(0, seconds);
  if (t < HOLD_PULL_S) {
    const u = t / HOLD_PULL_S;
    return {
      phase: "pull",
      back: PULL_BACK * u * u,
      swing: MAX_SWING * u * u,
      roll: MAX_ROLL * u * u,
      burn: 0,
      heat: 0,
      arcing: 0,
      out: 0,
    };
  }
  const b = t - HOLD_PULL_S;
  if (b < rev) {
    // Still sliding in, slowing to a stop as the engines find their power.
    const slide = PULL_END_SPEED * (b - (b * b) / (2 * rev));
    const level = revLevel(b, n);
    const progress = b / rev;
    return {
      phase: "burn",
      back: PULL_BACK + slide,
      swing: MAX_SWING,
      roll: MAX_ROLL,
      burn: level,
      // Hotter with each burst; lightning at the hard ones.
      heat: level * (0.45 + 0.55 * progress),
      arcing: level > 0.55 ? level * (0.5 + 0.5 * progress) : 0,
      out: 0,
    };
  }
  if (b < rev + HOLD_RETURN_S) {
    // Climbing back out, slowly.
    const r = (b - rev) / HOLD_RETURN_S;
    const out = smooth(0, 1, r);
    return {
      phase: "burn",
      back: peakBack(n) * (1 - out),
      swing: MAX_SWING * (1 - smooth(0, 0.7, r)),
      roll: MAX_ROLL * (1 - smooth(0, 0.7, r)),
      burn: 1 - 0.6 * smooth(0.75, 1, r),
      // Once it's climbing out, the engines cool back to blue.
      heat: 0.85 * (1 - smooth(0, 0.45, r)),
      arcing: 0.5 * (1 - smooth(0, 0.2, r)),
      out,
    };
  }
  const w = Math.min(1, (b - rev - HOLD_RETURN_S) / HOLD_REST_S);
  return { phase: "rest", back: 0, swing: 0, roll: 0, burn: 0.4 * (1 - smooth(0, 0.6, w)), heat: 0, arcing: 0, out: 1 };
};
