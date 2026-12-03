import * as THREE from "three";
import { ShipRimLight } from "./careerGallery/falconHeatAndRim";
import { FALCON_SCALE } from "./scaleConfig";
import { EngineFlare } from "./engineGlow";

/**
 * Scripted Star Destroyer appearances. Nothing waits for them and they never
 * take control of the camera.
 *
 *  - Fly-over: after the Falcon arrives from the intro and the camera settles,
 *    the Destroyer travels a straight line described by a FlyoverSpec
 *    (relative to the camera at the start), crawling while its hull fills the
 *    view, then speeding away. The spec can be tuned live with the SD
 *    configurator (sdConfigurator/); "default" is derived from the constants
 *    below.
 *  - Escort: during some lightspeed trips it drops in beside the Falcon,
 *    holds formation while the jump lasts, then jumps away ahead.
 *
 * Between moments it is parked far out of view. It stays `visible` (it
 * carries point lights; changing the light count recompiles every lit
 * shader), so parking is done by position. Extra looks (engine glow sprites,
 * rim outline) are light-free.
 */

type Phase = "parked" | "flyover" | "preview" | "escort_in" | "escort_hold" | "escort_out";

export type StarDestroyerMomentsFrame = {
  camera: THREE.Camera;
  ship: THREE.Object3D | null;
  /** True while the Falcon is at lightspeed. */
  lightspeed: boolean;
};

/**
 * A fly-over path, relative to the camera when it starts: its position, its
 * horizontal forward (flattened), its horizontal right, and world up.
 */
export type FlyoverSpec = {
  /** Hull center at the start, in world units along the camera frame. */
  startRight: number;
  startUp: number;
  startForward: number;
  /** Line direction: turned left of the camera's forward, then tilted down. */
  yawLeftDeg: number;
  pitchDownDeg: number;
  /** Roll around the ship's own length. */
  bankDeg: number;
  /** Total distance travelled along the line. */
  lineLength: number;
  /** Distance covered at a steady crawl, over crawlSeconds. */
  crawlDistance: number;
  crawlSeconds: number;
  /** Then the rest of the line, speeding up smoothly, over exitSeconds. */
  exitSeconds: number;
};

export type FlyoverAnchor = {
  origin: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
};

export type FlyoverInfo = {
  hullLength: number;
  spec: FlyoverSpec;
  /**
   * HD-17: how far (degrees) the path was turned to keep clear of a planet,
   * moon or the sun; 0 when the usual path was already clear.
   */
  reroutedDeg: number;
  /** HD-17: how far (world units) the whole path was moved out from that body. */
  liftedBy: number;
  /** What it would have hit, when it was turned. */
  avoided: string | null;
};

/**
 * HD-17: something the Destroyer must not fly through (a planet, a moon, the
 * sun). Its position is read live: bodies orbit while it flies.
 */
export type FlyoverObstacle = {
  name: string;
  object: THREE.Object3D;
  radius: number;
};

/** Far below the universe and past the camera's far plane. */
const PARK_POSITION = new THREE.Vector3(0, -120_000, 0);
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** The Falcon model is fitted to 14 units before FALCON_SCALE (~0.7 long). */
const FALCON_LENGTH = 14 * FALCON_SCALE;
/**
 * True size of the Destroyer in its moments: this many Falcon lengths
 * (~8.5 units). Big next to the Falcon, a speck next to a moon (~60 across)
 * or Experience (~210). Its huge look in the fly-over comes from passing
 * close to the camera, not from scaling it up.
 */
const SD_LENGTH_FALCONS = 12;

/**
 * The built-in fly-over, tuned in the SD configurator from the recorded intro
 * view (exported preset "default").
 */
const DEFAULT_FLYOVER_SPEC: FlyoverSpec = {
  startRight: 9.906,
  startUp: 2.962,
  startForward: 4.952,
  yawLeftDeg: 48.91,
  pitchDownDeg: 4.13,
  bankDeg: 0,
  lineLength: 108.43,
  crawlDistance: 16.39,
  crawlSeconds: 26,
  exitSeconds: 16,
};

// ── Constants for the earlier formula-derived spec (reference only) ─────
/**
 * How big the hull looks: the gap between the camera and the belly (where
 * the path crosses above the camera) is chosen so the hull's width spans
 * this many screen widths at that distance.
 */
const FLYOVER_SCREEN_WIDTHS = 9;
const FLYOVER_MIN_BELLY_GAP = 0.3;
/** HD-17: the hull keeps this much space (plus half its length) above any body's surface. */
const FLYOVER_BODY_MARGIN = 3;
/** HD-17: how far (world units) the whole path may be moved out from a body, tried in order. */
const FLYOVER_LIFT_STEPS = [0, 4, 8, 12, 16, 24, 32, 48, 64];
const FLYOVER_OVERHEAD_SECONDS = 26;
const FLYOVER_EXIT_SECONDS = 16;
/** Start with the nose just past the top edge of the view. */
const FLYOVER_TOP_EDGE_MARGIN = 1.04;
/** The dive reaches the center of the view this many hull lengths ahead. */
const FLYOVER_AIM_AHEAD_LENGTHS = 2.5;
const FLYOVER_END_AHEAD_LENGTHS = 12;
/** Diagonal crossing: side offsets in hull lengths at the start and at the aim point. */
const FLYOVER_START_SIDE_LENGTHS = 0.2;
const FLYOVER_AIM_SIDE_LENGTHS = 0.8;
/** Which way it cuts across the view: -1 = toward the left, 1 = toward the right. */
const FLYOVER_DIRECTION = -1;
/** Shifts the whole path down by this many hull heights. */
const FLYOVER_LOWER_HEIGHTS = 0.1;
/** Turns the heading this far left of the camera's forward (radians). */
const FLYOVER_YAW_LEFT = 0.2;
const FLYOVER_BANK = 0;

/** Escort: formation spot relative to the Falcon (its +Z is forward). */
const ESCORT_AHEAD = 10;
const ESCORT_SIDE = 6;
const ESCORT_ABOVE = 1.5;
const ESCORT_IN_SECONDS = 1.6;
const ESCORT_IN_FROM_BEHIND = 420;
const ESCORT_MAX_HOLD_SECONDS = 6;
const ESCORT_OUT_SECONDS = 0.9;
const ESCORT_OUT_DISTANCE = 3200;

/** Engine glow: the model's nozzle material, and sprite size per nozzle radius. */
const ENGINE_GLOW_MATERIAL_NAME = "BlueEngineGlow";
const ENGINE_GLOW_SIZE = 3.2;
/** HD-18: the Destroyer's engines burn red (the Falcon's are blue). */
const ENGINE_GLOW_COLOR = 0xff7a5c;
const ENGINE_NOZZLE_COLOR = 0xff4a2e;
const ENGINE_LIGHT_COLOR = 0xff6a48;
/** Nozzle material brightness while shown (its own color sits below the bloom threshold). */
const ENGINE_MATERIAL_GLOW = 4;
/**
 * HD-18: the engines also answer its motion wherever it flies (the patrol
 * too): its speed (it cruises ~4,000 u/s on patrol), and a flare when it
 * speeds up or turns. A jump faster than this is a reposition (parking), not flight.
 */
const ENGINE_CRUISE_SPEED = 3000;
/** The patrol's sublight top speed (StarDestroyerCruiser's SUBLIGHT_MAX): a low glow up to it. */
const ENGINE_SUBLIGHT_SPEED = 9;
const ENGINE_SUBLIGHT_LOOK = 0.25;
const ENGINE_TELEPORT_SPEED = 40_000;
/** Cruising alone lights it this much; the flare takes it to full and swells the glow. */
const ENGINE_CRUISE_LOOK = 0.6;
const ENGINE_FLARE_SWELL = 0.7;
/** Below this the Destroyer is parked out of the universe (see park()). */
const PARKED_BELOW_Y = -50_000;

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

const createGlowTexture = (): THREE.Texture | null => {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  // HD-18: a red burn, white-hot at the core.
  grad.addColorStop(0, "rgba(255,240,230,1)");
  grad.addColorStop(0.3, "rgba(255,130,95,0.8)");
  grad.addColorStop(1, "rgba(255,40,20,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

/** Total seconds a spec takes. */
export const flyoverDuration = (spec: FlyoverSpec): number =>
  Math.max(0, spec.crawlSeconds) + Math.max(0, spec.exitSeconds);

/** Distance along the line at time t: steady crawl, then a smooth push to the end. */
export const flyoverDistanceAt = (spec: FlyoverSpec, t: number): number => {
  const crawl = Math.max(1e-3, spec.crawlSeconds);
  const exit = Math.max(1e-3, spec.exitSeconds);
  const speed = spec.crawlDistance / crawl;
  if (t <= crawl) return speed * Math.max(0, t);
  const tb = Math.min(t - crawl, exit);
  const remaining = spec.lineLength - spec.crawlDistance - speed * exit;
  const accel = Math.max(0, remaining) / Math.pow(exit, 3);
  return speed * (crawl + tb) + accel * tb * tb * tb;
};

/**
 * Camera frame a spec is relative to: flattened forward, horizontal right,
 * and the camera's own up.
 *
 * HD-17: "up" is the camera's up, not world up. In moon orbit (and in the
 * cockpit there) the camera's up points away from the moon and the Falcon is
 * level in that frame; a path built on world up came out rolled next to the
 * Falcon and could dive into the moon. Everywhere else the camera's up is
 * world up, so the intro fly-over is unchanged.
 */
export const captureFlyoverAnchor = (camera: THREE.Camera): FlyoverAnchor => {
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const up = camera.up.clone();
  if (up.lengthSq() < 1e-6) up.copy(WORLD_UP);
  up.normalize();
  const forward = camera.getWorldDirection(new THREE.Vector3());
  // Keep only a little of the forward's lean along up (as before with world y).
  const lean = forward.dot(up);
  forward.addScaledVector(up, -lean * 0.7);
  if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(forward, up).normalize();
  return { origin, forward, right, up };
};

/**
 * HD-17: the same anchor turned about its up (yaw) and then about its right
 * (pitch), so the whole path swings around the camera.
 */
const turnAnchor = (anchor: FlyoverAnchor, yawDeg: number, pitchDeg: number): FlyoverAnchor => {
  const yaw = THREE.MathUtils.degToRad(yawDeg);
  const pitch = THREE.MathUtils.degToRad(pitchDeg);
  const forward = anchor.forward.clone().applyAxisAngle(anchor.up, yaw);
  const right = anchor.right.clone().applyAxisAngle(anchor.up, yaw);
  forward.applyAxisAngle(right, pitch).normalize();
  const up = anchor.up.clone().applyAxisAngle(right, pitch).normalize();
  return { origin: anchor.origin.clone(), forward, right, up };
};

/** Time (s) at which a spec has covered a distance along its line. */
export const flyoverTimeAt = (spec: FlyoverSpec, distance: number): number => {
  const total = flyoverDuration(spec);
  if (distance <= 0) return 0;
  if (distance >= flyoverDistanceAt(spec, total)) return total;
  let lo = 0;
  let hi = total;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (flyoverDistanceAt(spec, mid) < distance) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

/** World-space start point (hull center at t = 0). */
export const flyoverStartPoint = (
  anchor: FlyoverAnchor,
  spec: FlyoverSpec,
  out = new THREE.Vector3(),
): THREE.Vector3 =>
  out
    .copy(anchor.origin)
    .addScaledVector(anchor.right, spec.startRight)
    .addScaledVector(anchor.up, spec.startUp)
    .addScaledVector(anchor.forward, spec.startForward);

/** World-space unit direction of travel. */
export const flyoverDirection = (
  anchor: FlyoverAnchor,
  spec: FlyoverSpec,
  out = new THREE.Vector3(),
): THREE.Vector3 => {
  const yaw = THREE.MathUtils.degToRad(spec.yawLeftDeg);
  const pitch = THREE.MathUtils.degToRad(spec.pitchDownDeg);
  out.copy(anchor.forward).applyAxisAngle(anchor.up, yaw).normalize();
  return out.multiplyScalar(Math.cos(pitch)).addScaledVector(anchor.up, -Math.sin(pitch)).normalize();
};

export class StarDestroyerMoments {
  private readonly sd: THREE.Group;
  private readonly baseScale: number;
  private readonly forwardOffset: THREE.Quaternion;
  /** Hull bounds in the Destroyer's own (unscaled group) space. */
  private readonly localSize = new THREE.Vector3(1, 1, 1);
  private readonly localMin = new THREE.Vector3();
  private readonly localCenter = new THREE.Vector3();
  private phase: Phase = "parked";
  private phaseTime = 0;

  // Running fly-over.
  private flyAnchor: FlyoverAnchor | null = null;
  private flySpec: FlyoverSpec | null = null;
  /** HD-17: when the hull is closest to where the camera was (s into the fly-over). */
  private flyClosestTime = 0;
  /** HD-17: planets, moons and the sun to keep clear of. */
  private obstacleSource: (() => FlyoverObstacle[]) | null = null;
  private flyObstacles: FlyoverObstacle[] = [];
  private readonly obstaclePosition = new THREE.Vector3();
  private readonly obstacleOffset = new THREE.Vector3();

  private escortAlong = 0;

  private readonly rim: ShipRimLight;
  private readonly glowTexture = createGlowTexture();
  private readonly glowMaterial: THREE.SpriteMaterial;
  private readonly glowSprites: THREE.Sprite[] = [];
  private readonly engineMaterials: THREE.MeshStandardMaterial[] = [];
  /** HD-18: the moments' own engine look (0..1), combined each frame with its motion. */
  private lookAmount = 0;
  private readonly engineFlare = new EngineFlare({ accel: 3000, turn: 0.35, underWay: 6 });
  private readonly lastEnginePosition = new THREE.Vector3();
  private readonly engineMotion = new THREE.Vector3();
  private readonly engineHeading = new THREE.Vector3(0, 0, 1);
  private readonly enginePosition = new THREE.Vector3();
  private hasEnginePosition = false;
  private motionLook = 0;

  private readonly shipForward = new THREE.Vector3();
  private readonly shipUp = new THREE.Vector3();
  private readonly shipRight = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly lookMatrix = new THREE.Matrix4();
  private readonly bankQuat = new THREE.Quaternion();
  private readonly localForwardAxis = new THREE.Vector3(0, 0, 1);
  private readonly cameraPosition = new THREE.Vector3();
  private readonly localCamera = new THREE.Vector3();
  private readonly inverseWorld = new THREE.Matrix4();
  private readonly direction = new THREE.Vector3();

  constructor(sd: THREE.Group) {
    this.sd = sd;
    this.baseScale = sd.scale.x;
    this.forwardOffset =
      (sd.userData.forwardOffset as THREE.Quaternion | undefined)?.clone() ??
      new THREE.Quaternion();
    this.measureHull();

    // Outline so the dark hull reads against space (no lights involved).
    this.rim = new ShipRimLight(sd);

    // Engine glow: the model has a "BlueEngineGlow" material on its nozzles.
    // Find those vertices, group them into nozzles, and put a glow sprite on
    // each one; the material itself is brightened while the ship is shown.
    this.glowMaterial = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: ENGINE_GLOW_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    for (const nozzle of this.findEngineNozzles()) {
      const sprite = new THREE.Sprite(this.glowMaterial);
      // Just behind the nozzle face, a bit larger than the nozzle.
      sprite.position.copy(nozzle.center);
      sprite.position.z -= nozzle.radius * 0.35;
      sprite.scale.setScalar(nozzle.radius * ENGINE_GLOW_SIZE);
      sprite.userData.baseScale = nozzle.radius * ENGINE_GLOW_SIZE;
      sprite.name = "StarDestroyerEngineGlow";
      sd.add(sprite);
      this.glowSprites.push(sprite);
    }
    // HD-18: red engines (the model's nozzles are plain blue colors, no maps).
    for (const material of this.engineMaterials) {
      material.color.setHex(ENGINE_NOZZLE_COLOR);
      material.emissive.setHex(ENGINE_NOZZLE_COLOR);
    }
    (sd.userData.engineLight as THREE.PointLight | undefined)?.color.setHex(ENGINE_LIGHT_COLOR);
  }

  /**
   * HD-18: every frame, wherever it flies (moments or the patrol): the
   * engines answer its speed and flare as it speeds up or turns, on top of
   * the moments' own look. Allocation-free.
   */
  private driveEngines(dt: number): void {
    const step = Math.min(Math.max(dt, 1 / 240), 0.1);
    const position = this.sd.getWorldPosition(this.enginePosition);
    let speed = 0;
    if (this.hasEnginePosition) {
      this.engineMotion.subVectors(position, this.lastEnginePosition);
      speed = this.engineMotion.length() / step;
    }
    const parked = position.y < PARKED_BELOW_Y;
    if (parked || speed > ENGINE_TELEPORT_SPEED) {
      // Parked, or just repositioned: no flight to read.
      this.engineFlare.reset();
      speed = 0;
    } else if (speed > 1) {
      this.engineHeading.copy(this.engineMotion).normalize();
    }
    this.lastEnginePosition.copy(position);
    this.hasEnginePosition = true;
    this.engineFlare.update(speed, this.engineHeading, step);
    const flare = this.engineFlare.level;
    const cruise = THREE.MathUtils.clamp(speed / ENGINE_CRUISE_SPEED, 0, 1);
    const sublight = THREE.MathUtils.clamp(speed / ENGINE_SUBLIGHT_SPEED, 0, 1);
    const target = parked
      ? 0
      : Math.min(1, Math.max(sublight * ENGINE_SUBLIGHT_LOOK, cruise * ENGINE_CRUISE_LOOK) + flare);
    this.motionLook += (target - this.motionLook) * (1 - Math.exp(-5 * step));
    const amount = Math.max(this.lookAmount, this.motionLook);

    const engine = this.sd.userData.engineLight as THREE.PointLight | undefined;
    // The point light is the patrol's (StarDestroyerCruiser drives it, red,
    // each frame); the moments take it only while they're showing the ship.
    if (engine && this.lookAmount > 0) {
      engine.intensity = 0.5 + amount * 8;
      engine.color.setHex(ENGINE_LIGHT_COLOR);
    }
    this.glowMaterial.opacity = amount * 0.9;
    const swell = 1 + flare * ENGINE_FLARE_SWELL;
    for (const sprite of this.glowSprites) {
      sprite.scale.setScalar(((sprite.userData.baseScale as number | undefined) ?? 1) * swell);
    }
    for (const material of this.engineMaterials) {
      material.emissiveIntensity = 1 + amount * (ENGINE_MATERIAL_GLOW - 1) * (1 + flare * 0.5);
    }
  }

  /**
   * Nozzles in the group's own space: vertices of the "BlueEngineGlow"
   * material, clustered on the rear face (x/y), each with a center and radius.
   */
  private findEngineNozzles(): Array<{ center: THREE.Vector3; radius: number }> {
    this.sd.updateMatrixWorld(true);
    const toLocal = new THREE.Matrix4().copy(this.sd.matrixWorld).invert();
    const meshToLocal = new THREE.Matrix4();
    const points: THREE.Vector3[] = [];
    this.sd.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const engine = materials.find((m) => m?.name === ENGINE_GLOW_MATERIAL_NAME) as
        | THREE.MeshStandardMaterial
        | undefined;
      if (!engine) return;
      this.engineMaterials.push(engine);
      const position = mesh.geometry.getAttribute("position");
      if (!position) return;
      meshToLocal.multiplyMatrices(toLocal, mesh.matrixWorld);
      for (let i = 0; i < position.count; i++) {
        points.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(meshToLocal));
      }
    });
    if (points.length === 0) return [];

    // Single-link clustering on the rear face; link distance relative to hull width.
    const link = this.localSize.x * 0.015;
    const assigned = new Array(points.length).fill(false);
    const nozzles: Array<{ center: THREE.Vector3; radius: number }> = [];
    for (let i = 0; i < points.length; i++) {
      if (assigned[i]) continue;
      assigned[i] = true;
      const stack = [i];
      const members: THREE.Vector3[] = [];
      while (stack.length) {
        const j = stack.pop()!;
        members.push(points[j]);
        for (let k = 0; k < points.length; k++) {
          if (assigned[k]) continue;
          if (Math.hypot(points[k].x - points[j].x, points[k].y - points[j].y) < link) {
            assigned[k] = true;
            stack.push(k);
          }
        }
      }
      const center = new THREE.Vector3();
      for (const p of members) center.add(p);
      center.divideScalar(members.length);
      let radius = 0;
      let rearZ = Infinity;
      for (const p of members) {
        radius = Math.max(radius, Math.hypot(p.x - center.x, p.y - center.y));
        rearZ = Math.min(rearZ, p.z);
      }
      center.z = rearZ;
      nozzles.push({ center, radius: Math.max(radius, this.localSize.x * 0.01) });
    }
    return nozzles;
  }

  isActive(): boolean {
    return this.phase !== "parked";
  }

  /** World length of the hull at its true size. */
  getHullLength(): number {
    return FALCON_LENGTH * SD_LENGTH_FALCONS;
  }

  /**
   * While the patrol is on, a moment that ends lets the ship go where it is
   * (the patrol carries on from there) instead of parking it.
   */
  releaseOnFinish = false;

  /** A moment has run its course: park the ship, or let the patrol have it. */
  private finish(): void {
    if (!this.releaseOnFinish) {
      this.park();
      return;
    }
    this.phase = "parked";
    this.phaseTime = 0;
    this.flyAnchor = null;
    this.flySpec = null;
    this.flyObstacles = [];
    this.setLook(0, false);
  }

  /** The ship at its true size (the patrol flies it at that size). */
  useTrueScale(): void {
    this.sd.scale.setScalar(this.trueScale());
  }

  park(): void {
    this.phase = "parked";
    this.phaseTime = 0;
    this.flyAnchor = null;
    this.flySpec = null;
    this.flyObstacles = [];
    this.sd.position.copy(PARK_POSITION);
    this.sd.scale.setScalar(this.baseScale);
    this.setLook(0, false);
  }

  /** The built-in fly-over (tuned in the SD configurator from the intro view). */
  getDefaultFlyoverSpec(_camera?: THREE.Camera): FlyoverSpec {
    return { ...DEFAULT_FLYOVER_SPEC };
  }

  /**
   * The earlier formula-derived fly-over (kept for reference; unused): nose
   * entering at the top edge, diving toward the view's center at a slight
   * diagonal, sized to pass close enough to fill the screen.
   */
  deriveFlyoverSpecFromConstants(camera: THREE.Camera): FlyoverSpec {
    const anchor = captureFlyoverAnchor(camera);
    const forward = anchor.forward.clone().applyAxisAngle(WORLD_UP, FLYOVER_YAW_LEFT).normalize();
    const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize();
    const side = FLYOVER_DIRECTION;

    const scale = this.trueScale();
    const length = this.localSize.z * scale;
    const width = this.localSize.x * scale;
    const height = this.localSize.y * scale;
    const halfHeight = height * 0.5;
    const halfLength = length * 0.5;

    const perspective = camera as THREE.PerspectiveCamera;
    const vFov = THREE.MathUtils.degToRad(perspective.isPerspectiveCamera ? perspective.fov : 45);
    const aspect = perspective.isPerspectiveCamera ? perspective.aspect : 16 / 9;
    const screenWidthPerDistance = 2 * Math.tan(vFov / 2) * aspect;
    const bellyGap = Math.max(
      FLYOVER_MIN_BELLY_GAP,
      width / (screenWidthPerDistance * FLYOVER_SCREEN_WIDTHS),
    );
    const baseHeight = halfHeight + bellyGap;
    const aimAlong = Math.max(1, length * FLYOVER_AIM_AHEAD_LENGTHS);
    const alongEnd = length * FLYOVER_END_AHEAD_LENGTHS;
    const lower = height * FLYOVER_LOWER_HEIGHTS;
    const heightAt = (along: number) => baseHeight * (1 - along / aimAlong) - lower;

    // Nose just past the top edge; always fully ahead of the camera.
    const tanHalf = Math.tan(vFov / 2) * FLYOVER_TOP_EDGE_MARGIN;
    const minStart = halfLength * 1.15;
    let alongStart = minStart;
    const step = Math.max(0.01, length * 0.02);
    for (let a = minStart; a < alongEnd; a += step) {
      const noseAlong = a + halfLength;
      if (heightAt(noseAlong) - halfHeight <= tanHalf * noseAlong) {
        alongStart = Math.max(minStart, a - step);
        break;
      }
    }

    const sideStart = -side * length * FLYOVER_START_SIDE_LENGTHS;
    const sideAim = side * length * FLYOVER_AIM_SIDE_LENGTHS;
    const sideAt = (along: number) =>
      THREE.MathUtils.lerp(sideStart, sideAim, (along - alongStart) / Math.max(1e-6, aimAlong - alongStart));
    const pointAt = (along: number) =>
      anchor.origin
        .clone()
        .addScaledVector(forward, along)
        .addScaledVector(right, sideAt(along))
        .addScaledVector(WORLD_UP, heightAt(along));

    const start = pointAt(alongStart);
    const end = pointAt(alongEnd);
    const lineLength = start.distanceTo(end);
    const direction = end.clone().sub(start).normalize();
    const relative = start.clone().sub(anchor.origin);
    const horizontal = new THREE.Vector3(direction.x, 0, direction.z).normalize();
    const yawLeft = Math.atan2(-horizontal.dot(anchor.right), horizontal.dot(anchor.forward));
    const alongToLine = lineLength / Math.max(1e-6, alongEnd - alongStart);
    const round = (value: number, digits = 3) => Number(value.toFixed(digits));

    return {
      startRight: round(relative.dot(anchor.right)),
      startUp: round(relative.y),
      startForward: round(relative.dot(anchor.forward)),
      yawLeftDeg: round(THREE.MathUtils.radToDeg(yawLeft), 2),
      pitchDownDeg: round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(-direction.y, -1, 1))), 2),
      bankDeg: round(THREE.MathUtils.radToDeg(FLYOVER_BANK), 2),
      lineLength: round(lineLength, 2),
      crawlDistance: round(length * 1.2 * alongToLine, 2),
      crawlSeconds: FLYOVER_OVERHEAD_SECONDS,
      exitSeconds: FLYOVER_EXIT_SECONDS,
    };
  }

  /** HD-17: where the planets, moons and the sun are, for the fly-over to keep clear of. */
  setObstacleSource(source: (() => FlyoverObstacle[]) | null): void {
    this.obstacleSource = source;
  }

  /** Run a fly-over (the default for this camera unless a spec is given). */
  startFlyover(camera: THREE.Camera, spec?: FlyoverSpec): FlyoverInfo {
    const resolved = spec ?? this.getDefaultFlyoverSpec(camera);
    this.flySpec = { ...resolved };
    this.flyObstacles = this.obstacleSource?.() ?? [];
    const cameraAnchor = captureFlyoverAnchor(camera);
    const route = this.clearAnchor(cameraAnchor, this.flySpec);
    this.flyAnchor = route.anchor;
    this.flyClosestTime = this.closestTime(this.flyAnchor, this.flySpec, cameraAnchor.origin);
    this.phase = "flyover";
    this.phaseTime = 0;
    this.sd.scale.setScalar(this.trueScale());
    this.poseOnFlyover(this.flyAnchor, this.flySpec, 0);
    this.keepClearOfBodies();
    return {
      hullLength: this.getHullLength(),
      spec: this.flySpec,
      reroutedDeg: route.turnedDeg,
      liftedBy: route.liftedBy,
      avoided: route.avoided,
    };
  }

  /**
   * HD-17: the fly-over is under way and the hull has reached the point
   * closest to where the camera was ("it has arrived").
   */
  isFlyoverArrived(): boolean {
    return this.phase === "flyover" && this.phaseTime >= this.flyClosestTime;
  }

  /** HD-17: a fly-over is under way. */
  isFlyingOver(): boolean {
    return this.phase === "flyover";
  }

  /** Gap the hull keeps from a body's surface: half its length plus a little. */
  private bodyPadding(): number {
    return this.getHullLength() * 0.5 + FLYOVER_BODY_MARGIN;
  }

  /**
   * HD-17: the closest any body comes to the path, less its radius and the
   * padding (negative: the ship would go through it), and which body.
   */
  private pathClearance(anchor: FlyoverAnchor, spec: FlyoverSpec): { clearance: number; name: string | null } {
    const start = flyoverStartPoint(anchor, spec, new THREE.Vector3());
    const direction = flyoverDirection(anchor, spec, new THREE.Vector3());
    const length = Math.max(0, spec.lineLength);
    const padding = this.bodyPadding();
    let clearance = Infinity;
    let name: string | null = null;
    for (const body of this.flyObstacles) {
      body.object.getWorldPosition(this.obstaclePosition);
      this.obstacleOffset.subVectors(this.obstaclePosition, start);
      const along = THREE.MathUtils.clamp(this.obstacleOffset.dot(direction), 0, length);
      const gap = this.obstacleOffset.addScaledVector(direction, -along).length() - body.radius - padding;
      if (gap < clearance) {
        clearance = gap;
        name = body.name;
      }
    }
    return { clearance, name };
  }

  /**
   * HD-17: the usual path if it's clear of every body; otherwise the path
   * swung round the camera by the smallest turn that is clear. Close to a
   * body (the Falcon orbits a moon only a few units up) no turn is enough,
   * because the path starts beside the camera: then the whole path is also
   * moved out, away from the body it would hit, a step at a time. If nothing
   * is clear, the one that stays farthest out. A body that moves into the
   * path later is handled frame by frame (keepClearOfBodies).
   */
  private clearAnchor(
    anchor: FlyoverAnchor,
    spec: FlyoverSpec,
  ): { anchor: FlyoverAnchor; turnedDeg: number; liftedBy: number; avoided: string | null } {
    const usual = this.pathClearance(anchor, spec);
    if (usual.clearance >= 0 || this.flyObstacles.length === 0) {
      return { anchor, turnedDeg: 0, liftedBy: 0, avoided: null };
    }
    // Out, away from what it would hit.
    const away = new THREE.Vector3();
    const blocker = this.flyObstacles.find((body) => body.name === usual.name);
    if (blocker) away.subVectors(anchor.origin, blocker.object.getWorldPosition(this.obstaclePosition));
    if (away.lengthSq() < 1e-6) away.copy(anchor.up);
    away.normalize();

    const turns: Array<{ yaw: number; pitch: number; cost: number }> = [];
    for (let yaw = -165; yaw <= 180; yaw += 15) {
      for (const pitch of [0, 10, -10, 20, -20]) {
        turns.push({ yaw, pitch, cost: Math.abs(yaw) + Math.abs(pitch) * 1.5 });
      }
    }
    turns.sort((a, b) => a.cost - b.cost);
    let best: { anchor: FlyoverAnchor; clearance: number; turned: number; lift: number } | null = null;
    for (const lift of FLYOVER_LIFT_STEPS) {
      for (const turn of turns) {
        if (lift === 0 && turn.yaw === 0 && turn.pitch === 0) continue;
        const moved = turnAnchor(anchor, turn.yaw, turn.pitch);
        moved.origin.addScaledVector(away, lift);
        const { clearance } = this.pathClearance(moved, spec);
        const turnedDeg = Math.hypot(turn.yaw, turn.pitch);
        if (clearance >= 0) return { anchor: moved, turnedDeg, liftedBy: lift, avoided: usual.name };
        if (!best || clearance > best.clearance) best = { anchor: moved, clearance, turned: turnedDeg, lift };
      }
    }
    return best
      ? { anchor: best.anchor, turnedDeg: best.turned, liftedBy: best.lift, avoided: usual.name }
      : { anchor, turnedDeg: 0, liftedBy: 0, avoided: usual.name };
  }

  /** Seconds into a fly-over when the hull is closest to a point (where the camera was). */
  private closestTime(anchor: FlyoverAnchor, spec: FlyoverSpec, point: THREE.Vector3): number {
    const start = flyoverStartPoint(anchor, spec, new THREE.Vector3());
    const direction = flyoverDirection(anchor, spec, new THREE.Vector3());
    const along = THREE.MathUtils.clamp(
      new THREE.Vector3().subVectors(point, start).dot(direction),
      0,
      Math.max(0, spec.lineLength),
    );
    return flyoverTimeAt(spec, along);
  }

  /**
   * HD-17 backstop: bodies keep moving along their orbits during the
   * fly-over, so each frame the hull is pushed out of any body it has
   * come within reach of.
   */
  private keepClearOfBodies(): void {
    if (this.flyObstacles.length === 0) return;
    const padding = this.bodyPadding();
    for (const body of this.flyObstacles) {
      body.object.getWorldPosition(this.obstaclePosition);
      this.obstacleOffset.subVectors(this.sd.position, this.obstaclePosition);
      const keep = body.radius + padding;
      const distance = this.obstacleOffset.length();
      if (distance >= keep) continue;
      if (distance < 1e-6) this.obstacleOffset.copy(this.flyAnchor?.up ?? WORLD_UP);
      this.sd.position.copy(this.obstaclePosition).addScaledVector(this.obstacleOffset.normalize(), keep);
    }
  }

  /** Configurator: hold the ship for manual posing (no autonomy, no escort). */
  beginPreview(): void {
    this.phase = "preview";
    this.phaseTime = 0;
    this.sd.scale.setScalar(this.trueScale());
    this.setLook(1, true);
  }

  /** Configurator: pose the ship on a spec's line at time t. */
  posePreview(anchor: FlyoverAnchor, spec: FlyoverSpec, t: number): void {
    if (this.phase !== "preview") return;
    this.poseOnFlyover(anchor, spec, t);
  }

  endPreview(): void {
    if (this.phase === "preview") this.park();
  }

  /** Drop out of lightspeed beside the Falcon. */
  startEscort(): void {
    this.phase = "escort_in";
    this.phaseTime = 0;
    this.escortAlong = -ESCORT_IN_FROM_BEHIND;
    this.sd.scale.setScalar(this.trueScale());
  }

  /** Call right before the main render (after the camera and ship moved). */
  update(dt: number, frame: StarDestroyerMomentsFrame): void {
    this.driveEngines(dt);
    if (this.phase === "parked" || this.phase === "preview") return;
    this.phaseTime += Math.min(dt, 0.1);

    if (this.phase === "flyover") {
      const anchor = this.flyAnchor;
      const spec = this.flySpec;
      if (!anchor || !spec) {
        this.park();
        return;
      }
      const t = this.phaseTime;
      this.poseOnFlyover(anchor, spec, t);
      this.keepClearOfBodies();
      this.liftClearOfCamera(frame.camera);
      const total = flyoverDuration(spec);
      // Fade the extra glow out as it gets small in the distance.
      this.setLook(1 - THREE.MathUtils.smoothstep(t / Math.max(1e-3, total), 0.85, 1), true);
      if (t >= total) this.finish();
      return;
    }

    const ship = frame.ship;
    if (!ship) {
      this.park();
      return;
    }
    this.shipForward.set(0, 0, 1).applyQuaternion(ship.quaternion).normalize();
    this.shipUp.set(0, 1, 0).applyQuaternion(ship.quaternion).normalize();
    this.shipRight.crossVectors(this.shipUp, this.shipForward).normalize();

    if (this.phase === "escort_in") {
      const u = Math.min(1, this.phaseTime / ESCORT_IN_SECONDS);
      this.escortAlong = THREE.MathUtils.lerp(-ESCORT_IN_FROM_BEHIND, ESCORT_AHEAD, easeOutCubic(u));
      if (u >= 1) this.enter("escort_hold");
    } else if (this.phase === "escort_hold") {
      this.escortAlong = ESCORT_AHEAD;
      if (!frame.lightspeed || this.phaseTime >= ESCORT_MAX_HOLD_SECONDS) this.enter("escort_out");
    } else if (this.phase === "escort_out") {
      const u = Math.min(1, this.phaseTime / ESCORT_OUT_SECONDS);
      this.escortAlong = ESCORT_AHEAD + ESCORT_OUT_DISTANCE * u * u * u;
      if (u >= 1) {
        this.finish();
        return;
      }
    }

    this.sd.position
      .copy(ship.position)
      .addScaledVector(this.shipForward, this.escortAlong)
      .addScaledVector(this.shipRight, ESCORT_SIDE)
      .addScaledVector(this.shipUp, ESCORT_ABOVE);
    this.aim(this.shipForward, this.shipUp);
    this.setLook(this.phase === "escort_out" ? 1 : 0.8, true);
  }

  dispose(): void {
    this.rim.dispose();
    for (const sprite of this.glowSprites) sprite.removeFromParent();
    this.glowMaterial.dispose();
    this.glowTexture?.dispose();
  }

  private enter(phase: Phase): void {
    this.phase = phase;
    this.phaseTime = 0;
  }

  /** Group scale that makes the hull SD_LENGTH_FALCONS Falcon lengths long. */
  private trueScale(): number {
    return this.getHullLength() / Math.max(1e-6, this.localSize.z);
  }

  private poseOnFlyover(anchor: FlyoverAnchor, spec: FlyoverSpec, t: number): void {
    flyoverDirection(anchor, spec, this.direction);
    flyoverStartPoint(anchor, spec, this.sd.position).addScaledVector(
      this.direction,
      flyoverDistanceAt(spec, t),
    );
    // HD-17: level in the camera's frame (the Falcon's, in moon orbit), not world up.
    this.aim(this.direction, anchor.up);
    this.bankQuat.setFromAxisAngle(this.localForwardAxis, THREE.MathUtils.degToRad(spec.bankDeg));
    this.sd.quaternion.multiply(this.bankQuat);
  }

  /**
   * The camera must never be inside the hull: test it against the hull's box
   * (plus a small margin) in the ship's own space and, if inside, lift the
   * ship until the belly clears it.
   */
  private liftClearOfCamera(camera: THREE.Camera): void {
    camera.getWorldPosition(this.cameraPosition);
    this.sd.updateMatrixWorld(true);
    this.inverseWorld.copy(this.sd.matrixWorld).invert();
    this.localCamera.copy(this.cameraPosition).applyMatrix4(this.inverseWorld);
    const scale = this.sd.scale.x;
    const margin = FLYOVER_MIN_BELLY_GAP / Math.max(1e-6, scale);
    const min = this.localMin;
    const size = this.localSize;
    const c = this.localCamera;
    if (
      c.x > min.x - margin && c.x < min.x + size.x + margin &&
      c.z > min.z - margin && c.z < min.z + size.z + margin &&
      c.y > min.y - margin && c.y < min.y + size.y + margin
    ) {
      // Along the hull's own up (HD-17: not always world up any more).
      this.shipUp.set(0, 1, 0).applyQuaternion(this.sd.quaternion);
      this.sd.position.addScaledVector(this.shipUp, (c.y - (min.y - margin)) * scale);
    }
  }

  /** Measures the hull in the group's own space (before its scale). */
  private measureHull(): void {
    this.sd.updateMatrixWorld(true);
    const toLocal = new THREE.Matrix4().copy(this.sd.matrixWorld).invert();
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const meshToLocal = new THREE.Matrix4();
    this.sd.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const geometryBox = mesh.geometry.boundingBox;
      if (!geometryBox) return;
      meshToLocal.multiplyMatrices(toLocal, mesh.matrixWorld);
      box.union(meshBox.copy(geometryBox).applyMatrix4(meshToLocal));
    });
    if (box.isEmpty()) return;
    box.getSize(this.localSize);
    box.getCenter(this.localCenter);
    this.localMin.copy(box.min);
  }

  /** Nose along `forward` (same convention as the cruiser: lookAt then forwardOffset). */
  private aim(forward: THREE.Vector3, up: THREE.Vector3): void {
    this.lookTarget.copy(this.sd.position).add(forward);
    this.lookMatrix.lookAt(this.sd.position, this.lookTarget, up);
    this.sd.quaternion.setFromRotationMatrix(this.lookMatrix).multiply(this.forwardOffset);
  }

  /** Engine glow, rim outline and brighter fill while on screen. */
  private setLook(amount: number, shown: boolean): void {
    // The engines themselves: driveEngines, each frame (with its motion).
    this.lookAmount = amount;
    const key = this.sd.userData.readabilityKey as THREE.PointLight | undefined;
    const rim = this.sd.userData.readabilityRim as THREE.PointLight | undefined;
    if (key) key.intensity = 0.22 + amount * 1.6;
    if (rim) rim.intensity = 0.2 + amount * 1.3;
    this.rim.setVisible(shown);
  }
}
