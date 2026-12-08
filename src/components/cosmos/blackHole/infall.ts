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
 *  - Every so often Mjolnir comes by and saves some: it flies to the front of
 *    the line, arcs round, and the screenshots near the front follow it like
 *    metal to a magnet; then it speeds off (sometimes right past the camera)
 *    and they pick up speed after it and blur away.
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
/** Seconds between rescues (random in this range), and how many it saves. */
const RESCUE_MIN_S = 32;
const RESCUE_MAX_S = 55;
const RESCUE_MIN_SAVED = 3;
const RESCUE_MAX_SAVED = 7;

/** What it needs of Mjolnir. */
export interface RescueHammer {
  readonly root: THREE.Object3D;
  readonly isLoaded: boolean;
  readonly isAway: boolean;
  borrow(at: THREE.Vector3): boolean;
  setBorrowScale(scale: number): void;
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
  duration: number;
  age: number;
  progress: number;
  /** Size multiplier from shrinking, and a slow tumble/wobble. */
  size: number;
  wobble: THREE.Vector3;
  fadeIn: number;
  /** Saved: its place in Mjolnir's train, and its own motion. */
  slot: number;
  velocity: THREE.Vector3;
  savedFor: number;
  fadeOut: number;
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
  private untilRescue = 26;
  private loading = false;
  private rescue: {
    time: number;
    entry: THREE.Vector3;
    front: THREE.Vector3;
    exit: THREE.Vector3;
    arcAxis: THREE.Vector3;
    arcRadius: number;
    past: boolean;
    velocity: THREE.Vector3;
    last: THREE.Vector3;
  } | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly wobbleQuat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();

  constructor(center: THREE.Vector3, shadowRadius: number) {
    this.center = center.clone();
    this.shadowRadius = shadowRadius;
    this.group.name = "black-hole-infall";
    this.loader.setCrossOrigin("anonymous");
  }

  setSources(images: string[], moons: FallingMoonSource[], hammer: RescueHammer | null) {
    this.images = images.slice();
    this.moons = moons.slice();
    this.hammer = hammer;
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
    if (this.rescue) this.updateRescue(step, camera, active);
    for (let i = this.marchers.length - 1; i >= 0; i--) {
      if (!this.advance(this.marchers[i], step, camera)) this.remove(i);
    }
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
      duration: MARCH_MIN_S + Math.random() * (MARCH_MAX_S - MARCH_MIN_S),
      age: 0,
      progress: 0,
      size: 1,
      wobble: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      fadeIn: 0,
      slot: 0,
      velocity: new THREE.Vector3(),
      savedFor: 0,
      fadeOut: 1,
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
      bezier(m.from, m.via, this.center, m.progress, m.holder.position);
      m.size = SIZE_AT_EDGE + (1 - SIZE_AT_EDGE) * (1 - THREE.MathUtils.smoothstep(m.progress, 0.25, 1)) ** 0.9;
      if (m.surface && !m.replayed && m.progress >= MOON_REVEAL_AT) {
        m.replayed = true;
        m.surface.replay();
      }
    } else if (m.mode === "saved") {
      m.savedFor += dt;
      m.holder.position.addScaledVector(m.velocity, dt);
      // Saved: it keeps its size, and fades once it's well away.
      if (!this.rescue) m.fadeOut = Math.max(0, m.fadeOut - dt / 1.6);
      if (m.fadeOut <= 0 || m.savedFor > 20) return false;
    }

    const r = m.holder.position.distanceTo(this.center);
    if (r < this.shadowRadius * 1.02 || m.age > 140) return false;

    // Facing the camera (so a screenshot reads), with a slow wobble; moons tumble.
    m.body.rotation.set(0, 0, 0);
    if (m.kind === "shot" && camera) {
      this.euler.set(
        Math.sin(m.age * 0.4 + m.wobble.x) * 0.35,
        Math.sin(m.age * 0.33 + m.wobble.y) * 0.45,
        Math.sin(m.age * 0.21 + m.wobble.z) * 0.3,
      );
      m.body.quaternion.copy(camera.quaternion).multiply(this.wobbleQuat.setFromEuler(this.euler));
    } else {
      m.body.rotation.set(m.wobble.x + m.age * 0.05, m.wobble.y + m.age * 0.08, 0);
    }

    // Near the edge: stretched toward the hole, squeezed across, reddened, fading.
    const closeness = this.shadowRadius / r;
    let stretch = 1 + 3.5 * closeness ** 4;
    this.tmp.copy(this.center).sub(m.holder.position).normalize();
    if (m.mode === "saved") {
      // Streaking after Mjolnir: stretched along its motion instead.
      const speed = m.velocity.length();
      if (speed > 1e-3) this.tmp.copy(m.velocity).divideScalar(speed);
      stretch = 1 + Math.min(6, speed / 400);
    }
    const squeeze = 1 / Math.sqrt(stretch);
    m.holder.quaternion.setFromUnitVectors(Y, this.tmp);
    m.holder.scale.set(squeeze * m.size, stretch * m.size, squeeze * m.size);
    const fade = THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.05, this.shadowRadius * 2.2);
    // Saved ones streaking back past the camera blur away rather than fill the view.
    const nearFade =
      m.mode === "saved" && camera ? THREE.MathUtils.smoothstep(m.holder.position.distanceTo(camera.position), 60, 320) : 1;
    const redden = 1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.3, this.shadowRadius * 3.5);
    m.materials.forEach((material, i) => {
      material.opacity = m.fadeIn * fade * m.fadeOut * nearFade;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (color) color.copy(m.baseColors[i]).lerp(RED, redden * 0.8).multiplyScalar(0.35 + 0.65 * fade);
    });
    return true;
  }

  // ── Mjolnir's rescue ──────────────────────────────────────────

  private startRescue(camera: THREE.PerspectiveCamera): boolean {
    const hammer = this.hammer;
    if (!hammer || !hammer.isLoaded || hammer.isAway) return false;
    // The front of the line: screenshots well on their way, not yet at the edge.
    const line = this.marchers
      .filter((m) => m.kind === "shot" && m.mode === "march" && m.progress > 0.12 && m.progress < 0.8)
      .sort((a, b) => b.progress - a.progress);
    if (line.length < RESCUE_MIN_SAVED) return false;
    const saved = line.slice(0, RESCUE_MIN_SAVED + Math.floor(Math.random() * (RESCUE_MAX_SAVED - RESCUE_MIN_SAVED + 1)));
    const front = saved[0].holder.position.clone().lerp(this.center, 0.05);
    const entry = this.edgePoint(camera, new THREE.Vector3(), 40, 120);
    if (!hammer.borrow(entry)) return false;
    saved.forEach((m, i) => {
      m.slot = i;
    });
    // Out past the camera now and then; otherwise off in a random direction
    // (not into the black hole).
    const past = Math.random() < 0.4;
    this.cameraBasis(camera);
    const exit = new THREE.Vector3();
    if (past) {
      exit
        .copy(camera.position)
        .addScaledVector(this.right, (Math.random() - 0.5) * 60)
        .addScaledVector(this.up, (Math.random() - 0.5) * 30)
        .addScaledVector(this.forward, -2500);
    } else {
      const away = this.tmp.randomDirection();
      if (away.dot(this.forward) > 0.2) away.addScaledVector(this.forward, -1.2).normalize();
      exit.copy(front).addScaledVector(away, 6000);
    }
    const toHole = this.tmp2.copy(this.center).sub(front).normalize();
    const arcAxis = new THREE.Vector3().crossVectors(toHole, this.up).normalize();
    if (arcAxis.lengthSq() < 1e-6) arcAxis.copy(this.right);
    this.rescue = {
      time: 0,
      entry,
      front,
      exit,
      arcAxis,
      arcRadius: front.distanceTo(camera.position) * 0.08,
      past,
      velocity: new THREE.Vector3(),
      last: entry.clone(),
    };
    for (const m of saved) m.mode = "saved";
    // Saved ones start from rest (they were barely moving), then follow.
    for (const m of saved) m.velocity.set(0, 0, 0);
    return true;
  }

  /** Mjolnir's path: in to the front, round it, and off. Returns its point at time t. */
  private hammerPoint(t: number, out: THREE.Vector3) {
    const r = this.rescue!;
    const IN = 4;
    const ARC = 3;
    const OUT = 5;
    if (t < IN) {
      const k = THREE.MathUtils.smootherstep(t / IN, 0, 1);
      const mid = this.tmp.copy(r.entry).lerp(r.front, 0.5).addScaledVector(r.arcAxis, r.arcRadius * 2);
      return bezier(r.entry, mid, r.front, k, out);
    }
    if (t < IN + ARC) {
      // Round the front of the line, in a loop that turns it back the way it came.
      const k = (t - IN) / ARC;
      const toHole = this.tmp2.copy(this.center).sub(r.front).normalize();
      const angle = k * Math.PI * 1.5;
      return out
        .copy(r.front)
        .addScaledVector(toHole, Math.sin(angle) * r.arcRadius)
        .addScaledVector(r.arcAxis, (1 - Math.cos(angle)) * r.arcRadius);
    }
    const k = Math.min(1, (t - IN - ARC) / OUT);
    const start = this.tmp2.copy(r.front).addScaledVector(r.arcAxis, r.arcRadius * 2).addScaledVector(
      this.tmp.copy(this.center).sub(r.front).normalize(),
      -r.arcRadius,
    );
    // Picking up speed all the way out.
    return out.copy(start).lerp(r.exit, k * k * k);
  }

  private updateRescue(dt: number, camera: THREE.PerspectiveCamera | null, active: boolean) {
    const r = this.rescue!;
    const hammer = this.hammer;
    r.time += dt;
    const done = r.time > 12 || !hammer || !hammer.isLoaded;
    if (done || !active) {
      hammer?.release();
      this.rescue = null;
      return;
    }
    const at = this.hammerPoint(r.time, this.tmp.set(0, 0, 0));
    r.velocity.copy(at).sub(r.last).divideScalar(Math.max(dt, 1e-3));
    r.last.copy(at);
    hammer.root.position.copy(at);
    // Big enough to see from far off (it's only about a ship's length).
    if (camera) hammer.setBorrowScale(Math.max(1, at.distanceTo(camera.position) / 22));

    // The saved follow it like metal to a magnet: each to its place in a
    // train behind it, pulled harder as it speeds off.
    const speed = r.velocity.length();
    const behind = speed > 1e-3 ? this.tmp2.copy(r.velocity).divideScalar(-speed) : this.tmp2.set(0, 0, 0);
    const spacing = camera ? Math.max(8, at.distanceTo(camera.position) * 0.035) : 30;
    const pull = r.time < 4 ? 0.25 : r.time < 7 ? 1.2 : 2.6;
    for (const m of this.marchers) {
      if (m.mode !== "saved") continue;
      const target = this.tmp.copy(at).addScaledVector(behind, spacing * (m.slot + 1));
      const toTarget = target.sub(m.holder.position);
      m.velocity.addScaledVector(toTarget, pull * dt).multiplyScalar(Math.exp(-dt * (r.time < 7 ? 1.4 : 0.6)));
    }
  }

  private remove(index: number) {
    const m = this.marchers[index];
    m.holder.removeFromParent();
    m.surface?.dispose();
    m.materials.forEach((material) => material.dispose());
    this.marchers.splice(index, 1);
  }

  dispose() {
    if (this.rescue) this.hammer?.release();
    this.rescue = null;
    while (this.marchers.length) this.remove(this.marchers.length - 1);
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.planeGeometry.dispose();
    this.group.removeFromParent();
  }
}
