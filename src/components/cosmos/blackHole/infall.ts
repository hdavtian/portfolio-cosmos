import * as THREE from "three";
import { attachMoonSurface, type MoonSurfaceController } from "../moonSurface";

/**
 * HD-28: while the Falcon holds at the Event Horizon, project screenshots
 * and copies of the job moons march slowly to their end in the black hole.
 *
 *  - They come in past the camera from the edges of the screen, close enough
 *    to read, and drift away down a stream into the black hole, smaller and
 *    smaller (perspective, and they shrink as they go), slow at first and
 *    quicker at the end. At the edge they stretch toward it, redden and
 *    fade, and are gone.
 *  - The moons (every company but Stormscape) wear their company skin, and
 *    as they near the hole the scan that revealed it runs over them again;
 *    the real moons stay where they are.
 *  - Every so often Mjolnir rescues some: it shoots past the camera and
 *    dives straight into the black hole, then bursts back out of the black
 *    disk toward the camera (sometimes round from behind it) towing a
 *    string of pages on flickering lightning. They come out stretched and
 *    reddened, as things go in, and heal as they follow, fluttering like
 *    paper and whipping on the curves; some rescues slow as the string
 *    passes the camera, to read them, then they stream past and are gone.
 *
 * A few at a time (capped). Nothing new starts when not active; anything
 * already on its way finishes.
 */

const MAX_MARCHING = 16;
const SPAWN_MIN_S = 2.2;
const SPAWN_MAX_S = 4.2;
/** One in this many arrivals is a moon (when there are moons). */
const MOON_SHARE = 0.22;
/** How long a march takes, start to edge (s). */
const MARCH_MIN_S = 38;
const MARCH_MAX_S = 52;
/** How small things are by the edge (share of their size, before perspective). */
const SIZE_AT_EDGE = 0.12;
/** A moon's scan replays over its skin this far along its march (near the hole). */
const MOON_REVEAL_AT = 0.6;
/**
 * The spiral: past this share of its march a page (or moon) has joined the
 * disk's orbit, between these radii (shares of the shadow radius), and
 * circles in, faster as it goes, until the black hole takes it.
 */
const ORBIT_FROM = 0.55;
const ORBIT_RADIUS_MIN = 3.0;
const ORBIT_RADIUS_MAX = 4.2;
/** Tidal stretch toward the hole: 1 + this * (shadow / r)^TIDE_POWER, at most TIDE_MAX. */
const TIDE = 5;
const TIDE_POWER = 2.5;
const TIDE_MAX = 3.2;
/**
 * Once far off, a page stops shrinking on screen: it keeps at least this
 * width for its distance from the camera (about 40 px on a laptop screen),
 * so it can be watched circling the disk.
 */
const SEEN_WIDTH_PER_DISTANCE = 0.045;
/**
 * The end, as seen from outside: it never quite crosses. It slows as it
 * nears the photon ring (sinking and circling), settles just outside it,
 * and reddens and fades there over FREEZE_S.
 */
const RING_RADIUS = 1.1;
const FREEZE_S = 5;
/** The disk's warm light on pages near it. */
const WARM = new THREE.Color(1.0, 0.7, 0.45);
/** Seconds between rescues (random in this range), and how many it saves. */
const RESCUE_MIN_S = 32;
const RESCUE_MAX_S = 55;
const RESCUE_MIN_SAVED = 6;
const RESCUE_MAX_SAVED = 10;
/** Rescue timing (s): the dive in, the beat inside, the way back out. */
const DIVE_S = 4.5;
const INSIDE_S = 1.6;
const OUT_S = 7;
/** Coming round from behind the black hole instead (a longer way): this share of rescues, and its time. */
const ARC_SHARE = 0.4;
const ARC_OUT_S = 9;
/** Gap between pages in the train behind it (s along its path). */
const TRAIN_GAP_S = 0.32;
/** How tightly each page holds its place in the train (1/s): the back ones lag, so the string whips on curves. */
const TRAIN_GRIP = 7;
const TRAIN_GRIP_FALLOFF = 0.18;
/** Out of the hole, a page heals (unstretched, its colors back) over this share of the way out. */
const HEAL_SHARE = 0.55;
/** Some rescues slow right down as the string passes the camera, to read the pages. */
const SLOW_BEAT_SHARE = 0.5;
const SLOWEST_BEAT = 0.28;
/** The slow beat lasts at most this long (real seconds), then the rest whip past at speed. */
const SLOW_BEAT_MAX_S = 4;
/** The lightning tow from Mjolnir to the first pages. */
const TOW_ARCS = 2;
const TOW_POINTS = 12;

/** What it needs of Mjolnir. */
export interface RescueHammer {
  readonly root: THREE.Object3D;
  readonly isLoaded: boolean;
  readonly isAway: boolean;
  borrow(at: THREE.Vector3): boolean;
  setBorrowScale(scale: number): void;
  setBorrowHidden(hidden: boolean): void;
  teleport(at: THREE.Vector3, facing?: THREE.Vector3): void;
  release(): void;
}

export interface FallingMoonSource {
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  color: string;
}

type Mode = "march" | "saved" | "gone";

interface Marcher {
  kind: "shot" | "moon";
  /** Oriented with +Y toward the black hole; stretched along it near the edge. */
  holder: THREE.Group;
  body: THREE.Mesh;
  materials: THREE.Material[];
  baseColors: THREE.Color[];
  surface: MoonSurfaceController | null;
  replayed: boolean;
  mode: Mode;
  /** March path (a curve into the black hole) and how far along. */
  from: THREE.Vector3;
  via: THREE.Vector3;
  /** The spiral: where it joins the orbit, at what radius and angle (in the disk's frame), its height above the plane, and the angle it has swept. */
  capture: THREE.Vector3 | null;
  orbitRadius: number;
  orbitAngle: number;
  orbitHeight: number;
  orbitSpeed: number;
  /** 0..1 through the end: held at the ring, reddening, fading. */
  freeze: number;
  duration: number;
  age: number;
  progress: number;
  /** Size multiplier from shrinking, and a slow tumble/wobble. */
  size: number;
  wobble: THREE.Vector3;
  fadeIn: number;
  /** Saved: its place in Mjolnir's train, and its own motion. */
  /** Saved: its place in the train (seconds behind Mjolnir) and its sideways offset. */
  delay: number;
  spread: THREE.Vector3;
  savedFor: number;
  fadeOut: number;
  /** Saved: its place in the train, and which way it's moving (it's stretched along that while it heals). */
  slot: number;
  motion: THREE.Vector3;
}

const RED = new THREE.Color(1, 0.32, 0.18);
const Y = new THREE.Vector3(0, 1, 0);

const bezier = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, t: number, out: THREE.Vector3) => {
  const u = 1 - t;
  return out
    .copy(a)
    .multiplyScalar(u * u)
    .addScaledVector(b, 2 * u * t)
    .addScaledVector(c, t * t);
};

export class BlackHoleInfall {
  readonly group = new THREE.Group();
  private readonly center: THREE.Vector3;
  private readonly shadowRadius: number;
  private readonly marchers: Marcher[] = [];
  private readonly loader = new THREE.TextureLoader();
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly planeGeometry = new THREE.PlaneGeometry(1, 1);
  private images: string[] = [];
  private moons: FallingMoonSource[] = [];
  private hammer: RescueHammer | null = null;
  private untilNext = 0.3;
  private untilRescue = 18;
  private loading = false;
  private rescue: {
    time: number;
    /** Where it starts its dive (beside the camera). */
    entry: THREE.Vector3;
    /** Where it comes back out (just off the black disk), and where it passes the camera. */
    emerge: THREE.Vector3;
    exit: THREE.Vector3;
    /** Coming round from behind: the curve's control point (wide of the hole); null comes straight out. */
    around: THREE.Vector3 | null;
    outSeconds: number;
    out: boolean;
    longest: number;
    /** Whether this one slows as the string passes the camera, and the time scale now. */
    slowBeat: boolean;
    slow: number;
    slowFor: number;
  } | null = null;
  private readonly pathTarget = new THREE.Vector3();
  private readonly prevPosition = new THREE.Vector3();
  private readonly holderInverse = new THREE.Quaternion();
  private readonly tow: { line: THREE.Line; positions: Float32Array; life: number; gap: number; rejag: number }[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly wobbleQuat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  /** The disk's plane (normal and two axes in it, U x V = normal), and how hard it flares. */
  private diskNormal: THREE.Vector3 | null = null;
  private readonly diskU = new THREE.Vector3();
  private readonly diskV = new THREE.Vector3();
  private flaring: () => number = () => 0;
  private readonly tint = new THREE.Color();

  constructor(center: THREE.Vector3, shadowRadius: number) {
    this.center = center.clone();
    this.shadowRadius = shadowRadius;
    this.group.name = "black-hole-infall";
    this.loader.setCrossOrigin("anonymous");
    for (let i = 0; i < TOW_ARCS; i++) {
      const positions = new Float32Array(TOW_POINTS * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      // Over 1 (not tone mapped), so the bloom gives it a halo.
      const material = new THREE.LineBasicMaterial({
        color: new THREE.Color(1.7, 1.9, 2.8),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const line = new THREE.Line(geometry, material);
      line.frustumCulled = false;
      line.visible = false;
      this.group.add(line);
      this.tow.push({ line, positions, life: 0, gap: 0, rejag: 0 });
    }
  }

  setSources(images: string[], moons: FallingMoonSource[], hammer: RescueHammer | null) {
    this.images = images.slice();
    this.moons = moons.slice();
    this.hammer = hammer;
  }

  /** The disk's plane (so pages join its orbit, turning its way) and its flares (so they light up). */
  setDisk(normal: THREE.Vector3, flaring: () => number) {
    this.diskNormal = normal.clone().normalize();
    this.diskU.set(1, 0, 0);
    if (Math.abs(this.diskNormal.x) > 0.9) this.diskU.set(0, 1, 0);
    this.diskU.addScaledVector(this.diskNormal, -this.diskU.dot(this.diskNormal)).normalize();
    this.diskV.crossVectors(this.diskNormal, this.diskU);
    this.flaring = flaring;
  }

  get count() {
    return this.marchers.length;
  }

  /** Loads a selection of screenshots the first time it's needed. */
  private ensureTextures() {
    if (this.loading || this.images.length === 0) return;
    this.loading = true;
    const pick = this.images
      .slice()
      .sort(() => Math.random() - 0.5)
      .slice(0, 30);
    for (const url of pick) {
      this.loader.load(
        url,
        (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 4;
          this.textures.set(url, texture);
        },
        undefined,
        () => {
          /* a missing image just isn't thrown in */
        },
      );
    }
  }

  update(dt: number, active: boolean, camera: THREE.PerspectiveCamera | null) {
    const step = Math.min(dt, 0.1);
    if (active) this.ensureTextures();
    if (active && camera) {
      this.untilNext -= step;
      const marching = this.marchers.filter((m) => m.mode === "march").length;
      if (this.untilNext <= 0 && marching < MAX_MARCHING) {
        this.untilNext = SPAWN_MIN_S + Math.random() * (SPAWN_MAX_S - SPAWN_MIN_S);
        this.spawn(camera);
      }
      this.untilRescue -= step;
      if (this.untilRescue <= 0 && !this.rescue) {
        // Too few in line yet (or Mjolnir busy): look again shortly.
        this.untilRescue = this.startRescue(camera) ? RESCUE_MIN_S + Math.random() * (RESCUE_MAX_S - RESCUE_MIN_S) : 4;
      }
    }
    // The rescue (Mjolnir and the saved pages) runs on its own clock, which
    // some rescues slow as the string passes the camera.
    const slow = this.rescue?.slow ?? 1;
    if (this.rescue) this.updateRescue(step * slow, camera, active);
    for (let i = this.marchers.length - 1; i >= 0; i--) {
      const m = this.marchers[i];
      if (!this.advance(m, m.mode === "saved" ? step * slow : step, camera)) this.remove(i);
    }
    this.updateSlowBeat(step, camera);
    this.updateTow(step);
    this.group.visible = this.marchers.length > 0;
  }

  // ── Arrivals ──────────────────────────────────────────────────

  private cameraBasis(camera: THREE.PerspectiveCamera) {
    camera.getWorldDirection(this.forward);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  }

  /** A point just outside the view, near the camera (a little behind to a little ahead). */
  private edgePoint(camera: THREE.PerspectiveCamera, out: THREE.Vector3, minDepth: number, maxDepth: number) {
    this.cameraBasis(camera);
    const depth = minDepth + Math.random() * (maxDepth - minDepth);
    const angle = Math.random() * Math.PI * 2;
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const halfW = halfH * camera.aspect;
    // Distance to the view's edge in this direction, at a depth of 1.
    const edge = 1 / Math.sqrt((Math.cos(angle) / halfW) ** 2 + (Math.sin(angle) / halfH) ** 2);
    const lateral = Math.max(depth, 30) * edge * (1.15 + Math.random() * 0.25);
    return out
      .copy(camera.position)
      .addScaledVector(this.forward, depth)
      .addScaledVector(this.right, Math.cos(angle) * lateral)
      .addScaledVector(this.up, Math.sin(angle) * lateral);
  }

  private spawn(camera: THREE.PerspectiveCamera) {
    const textures = Array.from(this.textures.values());
    const moon = this.moons.length > 0 && (textures.length === 0 || Math.random() < MOON_SHARE);
    if (!moon && textures.length === 0) return;

    const made = moon
      ? this.makeMoon(this.moons[Math.floor(Math.random() * this.moons.length)])
      : this.makeShot(textures[Math.floor(Math.random() * textures.length)]);
    if (!made) return;
    const from = this.edgePoint(camera, new THREE.Vector3(), moon ? 450 : -15, moon ? 800 : 30);
    // The stream: everything bends onto a line into the black hole, about a
    // third of the way there, each a little off it.
    const toHole = this.tmp.copy(this.center).sub(camera.position);
    const via = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(toHole, 0.32)
      .add(this.tmp2.randomDirection().multiplyScalar(toHole.length() * 0.04));

    // Where it joins the disk's orbit: below the line it was on, at an orbit
    // radius, arriving already moving the way the disk turns (the curve's
    // middle point sits back along the orbit), so there's no kink.
    let capture: THREE.Vector3 | null = null;
    let orbitRadius = 0;
    let orbitAngle = 0;
    let orbitHeight = 0;
    let orbitSpeed = 0;
    const duration = MARCH_MIN_S + Math.random() * (MARCH_MAX_S - MARCH_MIN_S);
    if (this.diskNormal) {
      const rel = this.tmp.copy(via).sub(this.center);
      orbitHeight = rel.dot(this.diskNormal) * 0.35;
      orbitAngle = Math.atan2(rel.dot(this.diskV), rel.dot(this.diskU));
      orbitRadius = this.shadowRadius * (ORBIT_RADIUS_MIN + Math.random() * (ORBIT_RADIUS_MAX - ORBIT_RADIUS_MIN));
      capture = this.orbitPoint(orbitRadius, orbitAngle, orbitHeight, new THREE.Vector3());
      // Back along the orbit from the capture point: the curve arrives moving along it.
      const tangent = this.tmp2
        .copy(this.diskV)
        .multiplyScalar(Math.cos(orbitAngle))
        .addScaledVector(this.diskU, -Math.sin(orbitAngle));
      via.copy(capture).addScaledVector(tangent, -orbitRadius * 0.9);
      // Its speed where it joins (the curve's end speed), as an angular rate.
      const curveSeconds = ORBIT_FROM * duration;
      orbitSpeed = (2 * orbitRadius * 0.9 * 1.5) / curveSeconds / orbitRadius;
    }

    const holder = new THREE.Group();
    holder.position.copy(from);
    holder.add(made.body);
    this.group.add(holder);
    this.marchers.push({
      kind: moon ? "moon" : "shot",
      holder,
      body: made.body,
      materials: made.materials,
      baseColors: made.materials.map((m) => ((m as THREE.MeshBasicMaterial).color ?? new THREE.Color(1, 1, 1)).clone()),
      surface: made.surface,
      replayed: false,
      mode: "march",
      from,
      via,
      capture,
      orbitRadius,
      orbitAngle,
      orbitHeight,
      orbitSpeed,
      freeze: 0,
      duration,
      age: 0,
      progress: 0,
      size: 1,
      wobble: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      fadeIn: 0,
      delay: 0,
      spread: new THREE.Vector3(),
      savedFor: 0,
      fadeOut: 1,
      slot: 0,
      motion: new THREE.Vector3(0, 1, 0),
    });
  }

  private makeShot(texture: THREE.Texture) {
    const image = texture.image as { width?: number; height?: number } | undefined;
    const aspect = image?.width && image?.height ? image.width / image.height : 16 / 10;
    // Dimmed: the scene's bloom would otherwise blow a lit screenshot out to white.
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.42, 0.42, 0.42),
      map: texture,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const body = new THREE.Mesh(this.planeGeometry, material);
    const width = 9 + Math.random() * 8;
    body.scale.set(width, width / aspect, 1);
    return { body, materials: [material] as THREE.Material[], surface: null };
  }

  private makeMoon(source: FallingMoonSource) {
    const sourceMaterial = Array.isArray(source.mesh.material) ? source.mesh.material[0] : source.mesh.material;
    const material = sourceMaterial.clone() as THREE.MeshStandardMaterial;
    material.transparent = true;
    material.opacity = 0;
    const body = new THREE.Mesh(source.mesh.geometry, material);
    source.mesh.getWorldScale(body.scale);
    // Its company skin on from the start; the scan replays near the hole (replay() below).
    const surface = attachMoonSurface(body, source.canvas, source.color, {
      isMainCamera: () => false,
      isTarget: () => false,
    });
    surface.show();
    return { body, materials: [material] as THREE.Material[], surface };
  }

  // ── Per marcher ───────────────────────────────────────────────

  /** One step; false when it's gone. */
  private advance(m: Marcher, dt: number, camera: THREE.PerspectiveCamera | null): boolean {
    m.age += dt;
    m.fadeIn = Math.min(1, m.fadeIn + dt / 1.5);

    if (m.mode === "march") {
      // Slow at first (readable), quicker toward the end.
      m.progress = Math.min(1, (m.age / m.duration) ** 2.1);
      if (m.capture) this.spiral(m, dt);
      else bezier(m.from, m.via, this.center, m.progress, m.holder.position);
      m.size = SIZE_AT_EDGE + (1 - SIZE_AT_EDGE) * (1 - THREE.MathUtils.smoothstep(m.progress, 0.25, 1)) ** 0.9;
      // Far off, it keeps a size you can see (a page; moons are big enough).
      if (m.capture && m.kind === "shot" && camera) {
        const seen = (SEEN_WIDTH_PER_DISTANCE * m.holder.position.distanceTo(camera.position)) / m.body.scale.x;
        m.size = Math.max(m.size, seen * (1 - 0.3 * m.freeze));
      }
      if (m.surface && !m.replayed && m.progress >= MOON_REVEAL_AT) {
        m.replayed = true;
        m.surface.replay();
      }
    } else if (m.mode === "saved") {
      // Following Mjolnir out of the black hole: each holds a place on its
      // path a little behind it, the back ones more loosely (so the string
      // whips on curves).
      m.savedFor += dt;
      const r = this.rescue;
      if (!r || m.savedFor > r.outSeconds + m.delay + 4) return false;
      const target = this.outPath(r.time - DIVE_S - INSIDE_S - m.delay, this.pathTarget);
      target.addScaledVector(m.spread, THREE.MathUtils.clamp((m.savedFor - m.delay) / r.outSeconds, 0, 1));
      if (m.savedFor - m.delay <= 0) {
        m.holder.position.copy(target);
      } else {
        this.prevPosition.copy(m.holder.position);
        const grip = TRAIN_GRIP / (1 + TRAIN_GRIP_FALLOFF * m.slot);
        m.holder.position.lerp(target, 1 - Math.exp(-grip * dt));
        const moved = this.prevPosition.sub(m.holder.position).negate();
        if (moved.lengthSq() > 1e-6) m.motion.lerp(moved.normalize(), 1 - Math.exp(-dt * 6)).normalize();
      }
    }

    const r = m.holder.position.distanceTo(this.center);
    if ((m.mode === "march" && r < this.shadowRadius * 1.02) || m.age > 140) return false;
    if (m.freeze >= 1) return false;

    if (m.mode === "saved") return this.dressSaved(m, r, camera);

    // Near the edge: stretched toward the hole, squeezed across, reddened, fading.
    const closeness = this.shadowRadius / r;
    const stretch = Math.min(TIDE_MAX, 1 + TIDE * closeness ** TIDE_POWER);
    this.tmp.copy(this.center).sub(m.holder.position).normalize();
    const squeeze = 1 / Math.sqrt(stretch);
    m.holder.quaternion.setFromUnitVectors(Y, this.tmp);
    m.holder.scale.set(squeeze * m.size, stretch * m.size, squeeze * m.size);

    // Facing the camera (so a screenshot reads), with a slow wobble; moons tumble.
    m.body.rotation.set(0, 0, 0);
    if (m.kind === "shot" && camera) {
      this.euler.set(
        Math.sin(m.age * 0.4 + m.wobble.x) * 0.35,
        Math.sin(m.age * 0.33 + m.wobble.y) * 0.45,
        Math.sin(m.age * 0.21 + m.wobble.z) * 0.3,
      );
      // Square on to the camera in the world, upright, whatever way the
      // holder points (it turns toward the hole for the stretch; without
      // undoing that turn the pages came out upside down).
      this.holderInverse.copy(m.holder.quaternion).invert();
      m.body.quaternion
        .copy(this.holderInverse)
        .multiply(camera.quaternion)
        .multiply(this.wobbleQuat.setFromEuler(this.euler));
    } else {
      m.body.rotation.set(m.wobble.x + m.age * 0.05, m.wobble.y + m.age * 0.08, 0);
    }
    // Spiraling ones fade as they freeze at the ring; the others near the edge.
    const fade = m.capture
      ? 1 - THREE.MathUtils.smoothstep(m.freeze, 0.15, 1)
      : THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.05, this.shadowRadius * 2.2);
    const redden = Math.max(
      1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.3, this.shadowRadius * 3.5),
      m.freeze,
    );
    m.materials.forEach((material, i) => {
      material.opacity = m.fadeIn * fade * m.fadeOut;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (!color) return;
      color.copy(m.baseColors[i]).lerp(RED, redden * (0.8 + 0.15 * m.freeze)).multiplyScalar(0.35 + 0.65 * fade);
      // The disk's warm light, stronger near it and when a hot spot flares
      // (moons are lit by the real light already).
      if (m.kind === "shot") {
        const warm = 1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.5, this.shadowRadius * 6);
        const lit = warm * (0.45 + 0.9 * this.flaring());
        color.multiply(this.tint.setRGB(1, 1, 1).lerp(WARM, warm * 0.6)).multiplyScalar(1 + lit);
      }
    });
    return true;
  }

  /** A point on the orbit (radius, angle in the disk's frame, height above it). */
  private orbitPoint(radius: number, angle: number, height: number, out: THREE.Vector3) {
    return out
      .copy(this.center)
      .addScaledVector(this.diskU, Math.cos(angle) * radius)
      .addScaledVector(this.diskV, Math.sin(angle) * radius)
      .addScaledVector(this.diskNormal!, height);
  }

  /**
   * The march with the spiral: in from the edge of the view on a curve
   * that joins the disk's orbit, then round with the disk (the way it turns),
   * falling inward and settling into its plane, faster as it goes (Kepler),
   * until the black hole takes it.
   */
  private spiral(m: Marcher, dt: number) {
    const t = m.age / m.duration;
    if (t < ORBIT_FROM) {
      // Slow at first (readable), quicker as it nears the orbit.
      const a = (t / ORBIT_FROM) ** 1.5;
      bezier(m.from, m.via, m.capture!, a, m.holder.position);
      return;
    }
    const s = Math.min(1, (t - ORBIT_FROM) / (1 - ORBIT_FROM));
    // Sinking slows as it nears the ring (it never quite gets there)...
    const ring = this.shadowRadius * RING_RADIUS;
    const radius = m.orbitRadius - (m.orbitRadius - ring) * (1 - (1 - s) ** 2.2);
    // ...and so does its circling: faster inward (Kepler), then held back
    // near the ring, almost still once it's there.
    m.freeze = Math.min(1, Math.max(0, (m.age - m.duration) / FREEZE_S));
    const held = (1 - 0.85 * THREE.MathUtils.smoothstep(s, 0.55, 1)) * (1 - m.freeze);
    m.orbitAngle += m.orbitSpeed * (m.orbitRadius / radius) ** 1.5 * held * dt;
    this.orbitPoint(radius, m.orbitAngle, m.orbitHeight * (1 - s) ** 2, m.holder.position);
  }

  /**
   * A saved page: it leaves the hole the way things go in (stretched along
   * its way, reddened, dim) and heals as it follows Mjolnir out, so it's
   * crisp by the time it reaches the camera; it flutters like paper in a
   * slipstream, less as it passes close (to be read), and fades right at
   * the camera.
   */
  private dressSaved(m: Marcher, r: number, camera: THREE.PerspectiveCamera | null): boolean {
    const rescue = this.rescue;
    const out = rescue ? m.savedFor - m.delay : 0;
    const heal = rescue ? THREE.MathUtils.smoothstep(out, 0, rescue.outSeconds * HEAL_SHARE) : 1;
    const toCamera = camera ? m.holder.position.distanceTo(camera.position) : Infinity;

    const stretch = 1 + 2.8 * (1 - heal) ** 2;
    const squeeze = 1 / Math.sqrt(stretch);
    m.holder.quaternion.setFromUnitVectors(Y, m.motion);
    m.holder.scale.set(squeeze * m.size, stretch * m.size, squeeze * m.size);
    if (camera) {
      const calm = 0.45 + 0.55 * THREE.MathUtils.smoothstep(toCamera, 40, 220);
      this.euler.set(
        Math.sin(m.age * 1.9 + m.wobble.x) * 0.45 * calm,
        Math.sin(m.age * 2.4 + m.wobble.y) * 0.5 * calm,
        Math.sin(m.age * 1.3 + m.wobble.z) * 0.25 * calm,
      );
      // Square on to the camera in the world, whatever way the holder points.
      this.holderInverse.copy(m.holder.quaternion).invert();
      m.body.quaternion
        .copy(this.holderInverse)
        .multiply(camera.quaternion)
        .multiply(this.wobbleQuat.setFromEuler(this.euler));
    }

    const fade = THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.05, this.shadowRadius * 2.2);
    const nearFade = THREE.MathUtils.smoothstep(toCamera, 10, 40);
    // Unseen until its turn in the string comes.
    const appear = rescue ? THREE.MathUtils.smoothstep(out, 0, 0.6) : 1;
    const redden = Math.max(1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.3, this.shadowRadius * 3.5), 1 - heal);
    const bright = (0.35 + 0.65 * fade) * (0.4 + 0.6 * heal);
    m.materials.forEach((material, i) => {
      material.opacity = appear * fade * m.fadeOut * nearFade;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (color) color.copy(m.baseColors[i]).lerp(RED, redden * 0.85).multiplyScalar(bright);
    });
    return true;
  }

  /** Slows the rescue's clock (some rescues) while the string passes close to the camera. */
  private updateSlowBeat(dt: number, camera: THREE.PerspectiveCamera | null) {
    const r = this.rescue;
    if (!r) return;
    let target = 1;
    if (r.slow < 0.9) r.slowFor += dt;
    if (r.slowBeat && r.out && camera && r.slowFor < SLOW_BEAT_MAX_S) {
      let nearest = Infinity;
      for (const m of this.marchers) {
        if (m.mode === "saved" && m.savedFor - m.delay > 0) {
          nearest = Math.min(nearest, m.holder.position.distanceTo(camera.position));
        }
      }
      target = SLOWEST_BEAT + (1 - SLOWEST_BEAT) * THREE.MathUtils.smoothstep(nearest, 45, 260);
    }
    r.slow += (target - r.slow) * (1 - Math.exp(-dt * 3));
  }

  /** Lightning flickering from Mjolnir to the first page, and from it to the next: towing them. */
  private updateTow(dt: number) {
    const r = this.rescue;
    const hammer = this.hammer;
    const leaders = r?.out
      ? this.marchers
          .filter((m) => m.mode === "saved" && m.slot < TOW_ARCS && m.savedFor - m.delay > 0.2)
          .sort((a, b) => a.slot - b.slot)
      : [];
    this.tow.forEach((arc, i) => {
      const to = leaders[i];
      const from = i === 0 ? hammer?.root.position : leaders[i - 1]?.holder.position;
      const live = !!to && !!from && !!hammer?.root.visible;
      if (!live) {
        arc.line.visible = false;
        arc.life = 0;
        return;
      }
      // Strikes on and off: a crackle, a gap, a crackle.
      if (arc.life > 0) arc.life -= dt;
      else {
        arc.gap -= dt;
        if (arc.gap <= 0) {
          arc.life = 0.12 + Math.random() * 0.22;
          arc.gap = 0.04 + Math.random() * 0.3;
          arc.rejag = 0;
        }
      }
      arc.line.visible = arc.life > 0;
      if (!arc.line.visible) return;
      arc.rejag -= dt;
      if (arc.rejag <= 0) {
        arc.rejag = 0.045;
        const a = from;
        const b = to.holder.position;
        const jag = a.distanceTo(b) * 0.07;
        for (let p = 0; p < TOW_POINTS; p++) {
          const t = p / (TOW_POINTS - 1);
          this.tmp.copy(a).lerp(b, t);
          const pinned = Math.sin(Math.PI * t);
          this.tmp2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(jag * 2 * pinned);
          this.tmp.add(this.tmp2);
          arc.positions[p * 3] = this.tmp.x;
          arc.positions[p * 3 + 1] = this.tmp.y;
          arc.positions[p * 3 + 2] = this.tmp.z;
        }
        (arc.line.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      }
      (arc.line.material as THREE.LineBasicMaterial).opacity = Math.min(1, arc.life / 0.06);
    });
  }

  // ── Mjolnir's rescue ──────────────────────────────────────────
  //
  // It shoots past the camera and dives straight into the black hole; a
  // beat later it bursts back out of the black disk toward the camera with
  // a train of pages behind it, specks at first, readable as they come,
  // and they stream past the camera and are gone.

  private startRescue(camera: THREE.PerspectiveCamera): boolean {
    const hammer = this.hammer;
    const textures = Array.from(this.textures.values());
    if (!hammer || !hammer.isLoaded || hammer.isAway || textures.length === 0) return false;
    this.cameraBasis(camera);
    const entry = this.edgePoint(camera, new THREE.Vector3(), 4, 18);
    if (!hammer.borrow(entry)) return false;

    // Straight out of the disk on the camera's side, a little off center; or
    // (sometimes) round from behind the black hole, swinging wide past its
    // edge. Either way on past the camera to one side (clear of the Falcon).
    const toCamera = this.tmp.copy(camera.position).sub(this.center).normalize();
    const side = Math.random() < 0.5 ? -1 : 1;
    const R = this.shadowRadius;
    let around: THREE.Vector3 | null = null;
    const emerge = new THREE.Vector3();
    if (Math.random() < ARC_SHARE) {
      const sideways = new THREE.Vector3()
        .addScaledVector(this.right, side)
        .addScaledVector(this.up, (Math.random() - 0.5) * 0.8)
        .normalize();
      emerge.copy(this.center).addScaledVector(toCamera, -R * 1.3).addScaledVector(sideways, R * 0.6);
      around = new THREE.Vector3()
        .copy(this.center)
        .addScaledVector(sideways, R * (2.4 + Math.random() * 0.8))
        .addScaledVector(toCamera, R * 0.4);
    } else {
      emerge
        .copy(this.center)
        .addScaledVector(toCamera, R * 1.05)
        .addScaledVector(this.right, (Math.random() - 0.5) * R * 0.8)
        .addScaledVector(this.up, (Math.random() - 0.5) * R * 0.5);
    }
    const exit = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this.right, side * (14 + Math.random() * 22))
      .addScaledVector(this.up, (Math.random() - 0.5) * 16)
      .addScaledVector(this.forward, -60);

    const count = RESCUE_MIN_SAVED + Math.floor(Math.random() * (RESCUE_MAX_SAVED - RESCUE_MIN_SAVED + 1));
    for (let i = 0; i < count; i++) {
      const made = this.makeShot(textures[Math.floor(Math.random() * textures.length)]);
      const holder = new THREE.Group();
      holder.position.copy(emerge);
      holder.add(made.body);
      this.group.add(holder);
      const spread = new THREE.Vector3()
        .addScaledVector(this.right, (Math.random() - 0.5) * 2)
        .addScaledVector(this.up, (Math.random() - 0.5) * 1.2)
        .multiplyScalar(10 + i * 2.5);
      this.marchers.push({
        kind: "shot",
        holder,
        body: made.body,
        materials: made.materials,
        baseColors: made.materials.map((m) => (m as THREE.MeshBasicMaterial).color.clone()),
        surface: null,
        replayed: true,
        mode: "saved",
        from: emerge.clone(),
        via: emerge.clone(),
        capture: null,
        orbitRadius: 0,
        orbitAngle: 0,
        orbitHeight: 0,
        orbitSpeed: 0,
        freeze: 0,
        duration: 1,
        age: 0,
        progress: 0,
        size: 1,
        wobble: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        fadeIn: 1,
        delay: (i + 1) * TRAIN_GAP_S,
        spread,
        savedFor: -(DIVE_S + INSIDE_S),
        fadeOut: 1,
        slot: i,
        motion: new THREE.Vector3().subVectors(around ?? exit, emerge).normalize(),
      });
    }
    this.rescue = {
      time: 0,
      entry,
      emerge,
      exit,
      around,
      outSeconds: around ? ARC_OUT_S : OUT_S,
      out: false,
      longest: (count + 1) * TRAIN_GAP_S,
      slowBeat: Math.random() < SLOW_BEAT_SHARE,
      slow: 1,
      slowFor: 0,
    };
    return true;
  }

  /** The way back out, `s` seconds after it emerges: from the disk past the camera, then on. */
  private outPath(s: number, out: THREE.Vector3) {
    const r = this.rescue!;
    const u = Math.max(0, s) / r.outSeconds;
    // Quick out of the hole, easing a little as it nears, then on past at speed.
    const f = u <= 1 ? 1 - (1 - u) ** 1.7 : 1 + 0.35 * (u - 1);
    if (f <= 1) return r.around ? bezier(r.emerge, r.around, r.exit, f, out) : out.copy(r.emerge).lerp(r.exit, f);
    // Past the camera: on the way it was going.
    const tangent = r.around
      ? this.tmp.subVectors(r.exit, r.around).multiplyScalar(2)
      : this.tmp.subVectors(r.exit, r.emerge);
    return out.copy(r.exit).addScaledVector(tangent, f - 1);
  }

  /** Which way it's heading as it comes out (so it faces us already, no turning round). */
  private outHeading(out: THREE.Vector3) {
    const r = this.rescue!;
    return out.subVectors(r.around ?? r.exit, r.emerge).normalize();
  }

  private updateRescue(dt: number, camera: THREE.PerspectiveCamera | null, active: boolean) {
    const r = this.rescue!;
    const hammer = this.hammer;
    r.time += dt;
    const end = DIVE_S + INSIDE_S + r.outSeconds + r.longest + 3;
    if (r.time > end || !hammer || !hammer.isLoaded || (!active && r.time < DIVE_S)) {
      hammer?.release();
      this.rescue = null;
      return;
    }
    const at = this.tmp2;
    let shrink = 1;
    if (r.time < DIVE_S) {
      // The dive: speeding up, straight in.
      const k = (r.time / DIVE_S) ** 2;
      at.copy(r.entry).lerp(this.center, k);
      const dist = at.distanceTo(this.center);
      shrink = 0.25 + 0.75 * THREE.MathUtils.smoothstep(dist, this.shadowRadius, this.shadowRadius * 3);
      hammer.setBorrowHidden(dist < this.shadowRadius * 1.03);
    } else if (r.time < DIVE_S + INSIDE_S) {
      hammer.setBorrowHidden(true);
      return;
    } else {
      if (!r.out) {
        r.out = true;
        hammer.teleport(r.emerge, this.outHeading(new THREE.Vector3()));
        hammer.setBorrowHidden(false);
      }
      this.outPath(r.time - DIVE_S - INSIDE_S, at);
      if (r.time - DIVE_S - INSIDE_S > r.outSeconds + 1.5) hammer.setBorrowHidden(true);
    }
    hammer.root.position.copy(at);
    // Big enough to see from afar (it's only about a ship's length).
    if (camera) hammer.setBorrowScale(Math.max(1, (at.distanceTo(camera.position) / 24) * shrink));
  }

  private remove(index: number) {
    const m = this.marchers[index];
    m.holder.removeFromParent();
    m.surface?.dispose();
    m.materials.forEach((material) => material.dispose());
    this.marchers.splice(index, 1);
  }

  dispose() {
    for (const arc of this.tow) {
      arc.line.geometry.dispose();
      (arc.line.material as THREE.Material).dispose();
    }
    if (this.rescue) this.hammer?.release();
    this.rescue = null;
    while (this.marchers.length) this.remove(this.marchers.length - 1);
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.planeGeometry.dispose();
    this.group.removeFromParent();
  }
}
