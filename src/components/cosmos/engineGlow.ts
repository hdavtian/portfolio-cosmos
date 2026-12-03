import * as THREE from "three";

/**
 * Ship engine glow, driven from speed. Two parts:
 * - the hull material's emissive intensity (its emissive map lights only the
 *   engine grille, so this brightens just the engines, and bloom does the rest)
 * - soft additive sprites sitting along the grille, which swell at high speed.
 */

export type EngineGlowMaterial = {
  material: THREE.MeshStandardMaterial;
  baseIntensity: number;
};

/** Cap so bloom doesn't white out the grille. */
const MAX_HULL_ENGINE_INTENSITY = 6;
/** Speed (units / sec) at which the "punch it" boost is fully on. */
const PUNCH_SPEED = 2400;
const PUNCH_MAX = 2.5;

/**
 * HD-18: the engines flare when the ship works: speeding up or turning. The
 * About fly-by's look (full punch) came only from its huge speed; ordinary
 * trips cruise at ~700 u/s, a third of PUNCH_SPEED, so they never got there.
 * This measures acceleration and turn rate, rises fast and falls back slowly,
 * and gives the speed the glow should be driven at: the real speed plus the
 * flare's share of a full punch. At light speed the real speed does it alone.
 * No allocations per frame.
 */
/** Acceleration (u/s²) and turn rate (rad/s) that flare the engines fully. */
const FLARE_ACCEL = 900;
const FLARE_TURN = 0.9;
/** Rise and fall rates (per second): quick to light, slow to settle. */
const FLARE_RISE = 7;
const FLARE_FALL = 1.6;
/** The flare's top, as a share of a full punch (PUNCH_MAX × PUNCH_SPEED). */
const FLARE_PUNCH_SHARE = 0.85;
/** How fast speed and heading are smoothed before their rates are taken (per second). */
const SMOOTHING_RATE = 5;

export class EngineFlare {
  private readonly lastForward = new THREE.Vector3();
  private readonly smoothForward = new THREE.Vector3();
  private lastSpeed = 0;
  private smoothSpeed = 0;
  private primed = false;
  private flare = 0;
  private readonly options: { accel?: number; turn?: number; underWay?: number };

  constructor(options: { accel?: number; turn?: number; underWay?: number } = {}) {
    this.options = options;
  }

  /** Starts over (after a teleport or a jump, so it doesn't read as a burst). */
  reset(): void {
    this.primed = false;
    this.flare = 0;
  }

  /**
   * @param speed forward speed this frame (units / sec)
   * @param forward the ship's heading (unit vector)
   * @returns the speed to drive the glow's punch with
   */
  update(speed: number, forward: THREE.Vector3, dt: number): number {
    const step = Math.max(dt, 1 / 240);
    let target = 0;
    if (!this.primed) {
      this.smoothSpeed = speed;
      this.lastSpeed = speed;
      this.smoothForward.copy(forward);
      this.lastForward.copy(forward);
    }
    // Speed and heading measured frame to frame jitter with the frame times
    // (a steady cruise read as constant bursts): smoothed first, then their rates.
    const smoothing = 1 - Math.exp(-SMOOTHING_RATE * step);
    this.smoothSpeed += (speed - this.smoothSpeed) * smoothing;
    this.smoothForward.lerp(forward, smoothing).normalize();
    if (this.primed) {
      const accel = (this.smoothSpeed - this.lastSpeed) / step;
      const turnRate = this.lastForward.angleTo(this.smoothForward) / step;
      // Turning only counts under way (not spinning in place in orbit).
      const underWay = THREE.MathUtils.clamp(this.smoothSpeed / (this.options.underWay ?? 40), 0, 1);
      target = Math.max(
        THREE.MathUtils.clamp(accel / (this.options.accel ?? FLARE_ACCEL), 0, 1),
        THREE.MathUtils.clamp(turnRate / (this.options.turn ?? FLARE_TURN), 0, 1) * underWay,
      );
    }
    this.primed = true;
    this.lastSpeed = this.smoothSpeed;
    this.lastForward.copy(this.smoothForward);
    const rate = target > this.flare ? FLARE_RISE : FLARE_FALL;
    this.flare += (target - this.flare) * (1 - Math.exp(-rate * step));
    return speed + this.flare * FLARE_PUNCH_SHARE * PUNCH_MAX * PUNCH_SPEED;
  }

  /** 0 settled .. 1 fully flared. */
  get level(): number {
    return this.flare;
  }
}

/**
 * @param travelGlow 0 idle .. 1 cruising (from the engine light's intensity)
 * @param speedUnitsPerSec the ship's current speed, for the punch boost
 */
export const applyEngineGlow = (
  ship: THREE.Object3D,
  engineLight: THREE.PointLight,
  travelGlow: number,
  speedUnitsPerSec: number,
  elapsedSeconds: number,
): void => {
  const glow = THREE.MathUtils.clamp(travelGlow, 0, 1);
  const punch = THREE.MathUtils.clamp(speedUnitsPerSec / PUNCH_SPEED, 0, PUNCH_MAX);
  // Engines burn; a steady glow reads as a painted light.
  const flicker =
    1 +
    Math.sin(elapsedSeconds * 23) * 0.04 +
    Math.sin(elapsedSeconds * 37 + 1.3) * 0.03;

  const materials = ship.userData.engineGlowMaterials as EngineGlowMaterial[] | undefined;
  materials?.forEach(({ material, baseIntensity }) => {
    material.emissiveIntensity = Math.min(
      MAX_HULL_ENGINE_INTENSITY,
      baseIntensity * (1 + glow * 1.5 + punch * 1.4) * (glow > 0 ? flicker : 1),
    );
  });

  const sprites = engineLight.userData.glowSprites as THREE.Sprite[] | undefined;
  sprites?.forEach((sprite) => {
    const material = sprite.material as THREE.SpriteMaterial;
    const baseScale = (sprite.userData.baseScale as number | undefined) ?? 1;
    const baseOpacity = (sprite.userData.baseOpacity as number | undefined) ?? 1;
    material.opacity = THREE.MathUtils.clamp(
      (glow * 0.75 + Math.min(1, punch) * 0.25) * baseOpacity * flicker,
      0,
      1,
    );
    sprite.scale.setScalar(baseScale * (1 + glow * 0.4 + punch * 0.9) * flicker);
  });
};
