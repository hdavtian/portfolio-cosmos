import * as THREE from "three";
import {
  createGlowTexture,
  prepareMjolnirModel,
  trailFragmentShader,
  trailVertexShader,
  type GltfLoaderLike,
} from "../aboutJourney/MjolnirRider";

/**
 * HD-16: Mjolnir, loose in the universe.
 *
 * It roams on its own: it flies to a planet, a moon or one of the other
 * places and circles it for a while, now and then throwing lightning at it;
 * far legs it crosses at light speed (a moment's spin-up and flash, a streak,
 * a flash where it drops out). Now and then it comes to the Falcon and
 * circles it close, passing across the windshield; if the Falcon jumps while
 * it's there, it keeps pace alongside at light speed. Then it's off again.
 *
 * While the About ride runs, its hammer is this one: it jumps out at light
 * speed and is gone (setAway), and comes back out of light speed after.
 *
 * It flies head first, spinning about its handle. Everything is per second,
 * so it flies the same at any frame rate. The same model as the About ride
 * (MjolnirRider), at the universe's scale.
 */

export interface MjolnirDestination {
  name: string;
  /** Live position (orbiting bodies move). */
  getWorldPosition: () => THREE.Vector3;
  kind?: "planet" | "moon" | "anchor";
  /** Its radius (world units), for how far off to circle it. */
  radius?: number;
  available?: () => boolean;
}

export interface MjolnirHooks {
  getFalcon?: () => THREE.Object3D | null;
  /** The main camera, for its trail to face. */
  getCamera?: () => THREE.Camera | null | undefined;
  /** True while the Falcon is at light speed. */
  isFalconTraveling?: () => boolean;
  reducedMotion?: () => boolean;
  /** Lightning thrown at the Falcon (a warning shot): the cockpit's screens react. */
  onFalconStrike?: () => void;
}

type State = "idle" | "cruise" | "spool" | "jump" | "linger" | "visit" | "gone";

// ── Tuning ───────────────────────────────────────────────────────

/** Its length (world units). The Falcon is ~0.7 long; it's a little bigger, to be seen. */
export const MJOLNIR_SIZE = 1.1;
const SELF_ILLUMINATION = 0.8;

/** Sublight: top speed, acceleration, braking (units/s, /s²), and how fast it turns (1/s). */
const CRUISE = 70;
const ACCEL = 40;
const BRAKE = 30;
const TURN = 1.6;
/** Farther than this, it goes at light speed. */
const JUMP_MIN = 1600;
/** Light speed: spin-up (s), then the streak at about this speed (units/s), within these times. */
const SPOOL_SECONDS = 0.8;
const LIGHTSPEED = 14_000;
const JUMP_MIN_SECONDS = 0.7;
const JUMP_MAX_SECONDS = 2.2;
/** It drops out of light speed this far short, and closes the rest at sublight. */
const JUMP_SHORT = 120;

/** Circling a place: how long (s), how fast along the circle (units/s). */
const LINGER_MIN = 18;
const LINGER_MAX = 40;
const LINGER_SPEED = 9;
/** Lightning at what it circles, every so often (s). */
const BOLT_MIN = 4;
const BOLT_MAX = 9;

/** Visiting the Falcon: how long (s), how far out it circles, how fast (rad/s). */
const VISIT_CHANCE = 0.3;
const VISIT_MIN = 16;
const VISIT_MAX = 28;
const VISIT_RADIUS = 4.5;
const VISIT_TURN = 0.32;
/** Within this of its goal, it has arrived. */
const ARRIVED = 3;
/** Still closing in after this long (s), it settles where it is. */
const CRUISE_GIVE_UP = 25;

/** Spinning about its handle (rad/s): cruising, spinning up for a jump. */
const SPIN_CRUISE = 2.4;
const SPIN_SPOOL = 14;

const TRAIL_POINTS = 36;
const TRAIL_WIDTH = MJOLNIR_SIZE * 0.55;
const TRAIL_COLOR = new THREE.Color(0.8, 0.82, 1);

const BOLT_POOL = 6;
const BOLT_POINTS = 14;
const BOLT_LIFE = 0.38;
const BOLT_REJAG = 0.06;
// Over 1 (not tone mapped), so the bloom gives the bolts a halo.
const BOLT_COLOR = new THREE.Color(2.4, 2.8, 3.6);
/** Each strike is this many strands, jagged apart, so it reads as a thick bolt. */
const BOLT_STRANDS = 2;
/** Warning shots past the Falcon per visit, the first after this wait (s), then this far apart. */
const FALCON_SHOTS = 3;
const FIRST_SHOT_MIN = 3;
const FIRST_SHOT_MAX = 6;
const SHOT_GAP_MIN = 6;
const SHOT_GAP_MAX = 9;

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const easeInOutQuint = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);

interface Bolt {
  line: THREE.LineSegments;
  /** The burst of light where it lands. */
  impact: THREE.Sprite;
  positions: Float32Array;
  from: THREE.Vector3;
  to: THREE.Vector3;
  life: number;
  rejag: number;
}

export class MjolnirWanderer {
  readonly root = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly glow: THREE.Sprite;
  private readonly trail: THREE.Mesh;
  private readonly trailMaterial: THREE.ShaderMaterial;
  private readonly trailPositions: Float32Array;
  private readonly trailHistory: THREE.Vector3[] = [];
  private readonly bolts: Bolt[] = [];
  private shotsLeft = 0;
  private readonly boltMaterial: THREE.LineBasicMaterial;

  private hooks: MjolnirHooks = {};
  private destinations: MjolnirDestination[] = [];
  private loaded = false;
  private placed = false;

  private state: State = "idle";
  private stateTime = 0;
  private duration = 0;
  private target: MjolnirDestination | null = null;
  private toFalcon = false;
  private called = false;
  private readonly offset = new THREE.Vector3();

  private speed = 0;
  private readonly direction = new THREE.Vector3(0, 0, 1);
  private readonly heading = new THREE.Vector3(0, 0, 1);
  private readonly lastPosition = new THREE.Vector3();
  private measuredSpeed = 0;
  private roll = 0;
  private flash = 0;
  private nextBolt = 0;
  private circleAngle = 0;
  private readonly circleAxis = new THREE.Vector3(0, 1, 0);

  private readonly jumpFrom = new THREE.Vector3();
  private jumpSeconds = 1;
  private readonly lastFalcon = new THREE.Vector3();
  private hasFalcon = false;

  /** Sent away (the About ride has it): leaving at light speed. */
  private leaving = false;
  private readonly exitPoint = new THREE.Vector3();

  private refusal = 0;
  private warmFrames = 2;

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly matrix = new THREE.Matrix4();

  constructor() {
    this.root.name = "Mjolnir";
    this.root.visible = false;
    this.root.add(this.spin);

    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createGlowTexture(),
        color: 0xa9d2ff,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.glow.scale.setScalar(MJOLNIR_SIZE * 2.6);
    this.root.add(this.glow);

    // A camera-facing ribbon of where it has just been (the About ride's vapor).
    this.trailPositions = new Float32Array(TRAIL_POINTS * 2 * 3);
    const uvs = new Float32Array(TRAIL_POINTS * 2 * 2);
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const u = i / (TRAIL_POINTS - 1);
      uvs.set([u, 0, u, 1], i * 4);
    }
    const indices: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.trailPositions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    this.trailMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uStrength: { value: 0 }, uColor: { value: TRAIL_COLOR.clone() } },
      vertexShader: trailVertexShader,
      fragmentShader: trailFragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.trail = new THREE.Mesh(geometry, this.trailMaterial);
    this.trail.name = "MjolnirTrail";
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    for (let i = 0; i < TRAIL_POINTS; i++) this.trailHistory.push(new THREE.Vector3());

    // Lightning: a few jagged lines, reused.
    this.boltMaterial = new THREE.LineBasicMaterial({
      color: BOLT_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    for (let i = 0; i < BOLT_POOL; i++) {
      const positions = new Float32Array((BOLT_POINTS - 1) * 2 * 3);
      const boltGeometry = new THREE.BufferGeometry();
      boltGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      const material = this.boltMaterial.clone();
      const line = new THREE.LineSegments(boltGeometry, material);
      line.name = "MjolnirBolt";
      line.frustumCulled = false;
      // Drawn (invisibly) for the first frames, so its shader is built before the first strike.
      line.visible = true;
      const impact = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: createGlowTexture(),
          color: 0xcfe0ff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      impact.name = "MjolnirBoltImpact";
      this.bolts.push({ line, impact, positions, from: new THREE.Vector3(), to: new THREE.Vector3(), life: 0, rejag: 0 });
    }
  }

  addTo(scene: THREE.Object3D): void {
    scene.add(this.root);
    scene.add(this.trail);
    for (const bolt of this.bolts) scene.add(bolt.line, bolt.impact);
  }

  async load(loader: GltfLoaderLike, url: string): Promise<void> {
    const gltf = await loader.loadAsync(url);
    this.spin.add(prepareMjolnirModel(gltf.scene, MJOLNIR_SIZE, SELF_ILLUMINATION));
    this.loaded = true;
  }

  setHooks(hooks: MjolnirHooks): void {
    this.hooks = hooks;
  }

  setDestinations(destinations: MjolnirDestination[]): void {
    this.destinations = destinations;
  }

  /** The hammer itself (spinning, no glow), for the navicomputer's copy. */
  get model(): THREE.Object3D {
    return this.spin;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /** Come to the Falcon now (the ship's log's tool). Already there, it stays longer. */
  call(): void {
    if (this.state === "visit") {
      this.duration = Math.max(this.duration, this.stateTime + VISIT_MAX);
      return;
    }
    this.called = true;
    this.state = "idle";
  }

  /**
   * Away (the About ride needs it): it jumps out at light speed and is gone.
   * Back: it drops out of light speed at one of the places and roams again.
   */
  setAway(away: boolean): void {
    // Called every frame: it only acts when something has to change.
    if (!this.loaded || this.borrowed) return;
    if (away) {
      if (this.state === "gone" || this.leaving) return;
      if (!this.root.visible) {
        this.hide();
        return;
      }
      this.leaving = true;
      this.toFalcon = false;
      this.called = false;
      this.exitPoint.copy(this.root.position).add(this.tmp.copy(this.heading).setY(0.3).normalize().multiplyScalar(30_000));
      this.enter("spool");
    } else if (this.state === "gone") {
      // Back out of light speed, somewhere out at the places.
      this.placed = false;
      this.flash = 1;
    }
  }

  /** HD-17: it has reached the Falcon and is circling it. */
  get isWithFalcon(): boolean {
    return this.state === "visit";
  }

  /** True while it's away (the About ride has it). */
  get isAway(): boolean {
    return this.state === "gone" || this.leaving;
  }

  private hide() {
    this.leaving = false;
    this.state = "gone";
    this.stateTime = 0;
    this.speed = 0;
    this.root.visible = false;
    this.trail.visible = false;
    for (const bolt of this.bolts) {
      bolt.life = 0;
      bolt.line.visible = false;
    }
  }

  /**
   * A warning shot past the Falcon now (testing). Not here yet: it's called,
   * and fires soon after it arrives.
   */
  strikeNow(): string {
    if (this.state === "visit") {
      this.shotsLeft = Math.max(this.shotsLeft, 1);
      this.nextBolt = 0;
      this.forceShot = true;
      return "Strike";
    }
    this.call();
    return "Called; it strikes once it's circling the Falcon";
  }

  private forceShot = false;

  // HD-28: lent out (the black hole's rescues): someone else moves it; it
  // only faces its motion, spins, glows and trails.
  private borrowed = false;
  private readonly borrowPrev = new THREE.Vector3();
  private trailScale = 1;
  private borrowHidden = false;
  private borrowSpin = 1;
  /** While borrowed: a pose to hold (world rotation), how far into it, and its turn about the handle. */
  private readonly borrowPose = new THREE.Quaternion();
  private borrowPoseBlend = 0;
  private borrowPoseRoll = 0;

  /** Takes it over, placed at `at` (no trail streaking from where it was). False when it can't come. */
  borrow(at: THREE.Vector3): boolean {
    if (!this.loaded || this.isAway || this.borrowed) return false;
    this.borrowed = true;
    this.called = false;
    this.toFalcon = false;
    this.root.position.copy(at);
    this.borrowPrev.copy(at);
    this.lastPosition.copy(at);
    for (const point of this.trailHistory) point.copy(at);
    this.placed = true;
    this.root.visible = true;
    return true;
  }

  /** While borrowed: how big it is (and its trail), so it can be seen from far off. */
  setBorrowScale(scale: number): void {
    this.root.scale.setScalar(scale);
    this.trailScale = scale;
  }

  /** While borrowed: how fast it spins about its handle (times its cruising spin). */
  setBorrowSpin(multiplier: number): void {
    this.borrowSpin = multiplier;
  }

  /** While borrowed: held in a pose instead of facing its motion, by `blend` (0..1), turned `roll` about its handle; null lets go. */
  setBorrowPose(pose: THREE.Quaternion | null, blend: number, roll = 0): void {
    this.borrowPoseBlend = pose ? THREE.MathUtils.clamp(blend, 0, 1) : 0;
    if (pose) this.borrowPose.copy(pose);
    this.borrowPoseRoll = roll;
  }

  /** While borrowed: a blaze of its glow (0..1+), fading by itself. */
  flare(amount: number): void {
    this.flash = Math.max(this.flash, amount);
  }

  /** While borrowed: it throws lightning at a point. */
  strikeAt(to: THREE.Vector3): void {
    this.strike(to);
  }

  /** While borrowed: out of sight (inside the black hole). */
  setBorrowHidden(hidden: boolean): void {
    this.borrowHidden = hidden;
  }

  /** While borrowed: moved somewhere at once, without a trail streaking there. */
  teleport(at: THREE.Vector3, facing?: THREE.Vector3): void {
    this.root.position.copy(at);
    // Already pointing the way it's going, so it doesn't swing round.
    if (facing && facing.lengthSq() > 1e-8) this.heading.copy(facing).normalize();
    this.borrowPrev.copy(at);
    this.lastPosition.copy(at);
    for (const point of this.trailHistory) point.copy(at);
  }

  get isBorrowed(): boolean {
    return this.borrowed;
  }

  /** Hands it back: it roams on from wherever it was left. */
  release(): void {
    if (!this.borrowed) return;
    this.borrowed = false;
    this.borrowHidden = false;
    this.borrowSpin = 1;
    this.borrowPoseBlend = 0;
    this.root.scale.setScalar(1);
    this.trailScale = 1;
    for (const point of this.trailHistory) point.copy(this.root.position);
    this.speed = 0;
    this.target = null;
    this.state = "idle";
    this.stateTime = 0;
  }

  /** Someone tried to lift it. It shrugs them off. */
  lift(): string {
    this.refusal = 1;
    return "You are not worthy.";
  }

  /** What it's doing, for the ship's log. */
  describe(): string {
    if (this.borrowed) return "Rescuing screenshots at the Event Horizon";
    const where = this.toFalcon ? "the Falcon" : (this.target?.name ?? "deep space");
    switch (this.state) {
      case "cruise":
        return `Inbound to ${where}`;
      case "spool":
      case "jump":
        return `At light speed to ${where}`;
      case "linger":
        return `Circling ${where}`;
      case "gone":
        return "Gone (on the About ride)";
      case "visit":
        return this.hooks.isFalconTraveling?.() ? "Keeping pace with the Falcon" : "Circling the Falcon";
      default:
        return "Wandering";
    }
  }

  // ── Per frame ─────────────────────────────────────────────────

  update(dt: number): void {
    if (!this.loaded || dt <= 0) return;
    const falcon = this.hooks.getFalcon?.() ?? null;
    if (this.state === "gone" && this.placed) return;
    if (!this.placed) this.placeAtStart(falcon);
    const reduced = this.hooks.reducedMotion?.() ?? false;

    if (this.borrowed) {
      // Moved by whoever borrowed it: face the motion, spin, glow, trail.
      this.lastPosition.copy(this.borrowPrev);
      const moved = this.tmp.subVectors(this.root.position, this.lastPosition).length();
      this.measuredSpeed = THREE.MathUtils.lerp(this.measuredSpeed, moved / dt, 1 - Math.exp(-dt * 6));
      this.speed = Math.min(CRUISE, this.measuredSpeed);
      this.orient(dt, reduced);
      this.borrowPrev.copy(this.root.position);
      this.updateGlow(dt);
      this.updateBolts(dt);
      this.updateTrail(dt);
      this.root.visible = !this.borrowHidden;
      if (this.borrowHidden) this.trail.visible = false;
      return;
    }

    this.stateTime += dt;
    this.carryWithFalcon(falcon);
    this.lastPosition.copy(this.root.position);

    switch (this.state) {
      case "idle":
        if (this.leaving) this.enter("spool");
        else this.pickNext(falcon);
        break;
      case "cruise":
        this.cruise(dt, falcon);
        break;
      case "spool":
        this.speed = Math.max(0, this.speed - BRAKE * 2 * dt);
        this.root.position.addScaledVector(this.direction, this.speed * dt);
        this.turnToward(this.goalPoint(falcon), dt * 2);
        if (this.stateTime >= SPOOL_SECONDS) this.startJump(falcon);
        break;
      case "jump":
        this.jump(falcon);
        break;
      case "linger":
        this.linger(dt);
        break;
      case "visit":
        this.visit(dt, falcon);
        break;
    }

    // How fast it's really going (the Falcon's own motion left out while it's alongside).
    const moved = this.tmp.subVectors(this.root.position, this.lastPosition).length();
    this.measuredSpeed = THREE.MathUtils.lerp(this.measuredSpeed, moved / dt, 1 - Math.exp(-dt * 6));

    if ((this.state as State) === "gone") return;
    this.orient(dt, reduced);
    this.updateGlow(dt);
    this.updateBolts(dt);
    this.updateTrail(dt);
    this.root.visible = true;
  }

  /**
   * Right before a render: alongside the Falcon, it's carried with it, so it
   * holds its place even at light speed (the Falcon moves after update()).
   */
  syncToFalcon(): void {
    if (!this.alongside()) return;
    this.carryWithFalcon(this.hooks.getFalcon?.() ?? null);
  }

  // ── Legs ──────────────────────────────────────────────────────

  private placeAtStart(falcon: THREE.Object3D | null) {
    // Somewhere out at one of the places, not on top of the Falcon.
    const options = this.available();
    const start = options[Math.floor(Math.random() * options.length)];
    if (start) {
      this.offset.randomDirection().multiplyScalar((start.radius ?? 30) * 1.7 + 12);
      this.root.position.copy(start.getWorldPosition()).add(this.offset);
    } else if (falcon) {
      falcon.getWorldPosition(this.root.position).add(this.tmp.set(3000, 200, 0));
    }
    this.target = start ?? null;
    for (const point of this.trailHistory) point.copy(this.root.position);
    this.placed = true;
    this.state = "linger";
    this.stateTime = 0;
    this.duration = rand(LINGER_MIN * 0.5, LINGER_MAX * 0.5);
    this.beginCircle();
  }

  private available(): MjolnirDestination[] {
    return this.destinations.filter((d) => !d.available || d.available());
  }

  private pickNext(falcon: THREE.Object3D | null) {
    const traveling = this.hooks.isFalconTraveling?.() ?? false;
    const visit = !!falcon && (this.called || (!traveling && Math.random() < VISIT_CHANCE));
    this.called = false;
    this.toFalcon = visit;
    if (visit) {
      this.target = null;
      this.offset.randomDirection().setY(0.25).normalize().multiplyScalar(VISIT_RADIUS * 2.5);
    } else {
      const options = this.available().filter((d) => d !== this.target);
      if (options.length === 0) {
        this.toFalcon = !!falcon;
        if (!falcon) return;
      } else {
        this.target = options[Math.floor(Math.random() * options.length)];
        const radius = this.target.radius ?? 30;
        this.offset.randomDirection().multiplyScalar(radius * 1.7 + 12);
      }
    }
    const distance = this.root.position.distanceTo(this.goalPoint(falcon));
    this.enter(distance > JUMP_MIN ? "spool" : "cruise");
  }

  private goalPoint(falcon: THREE.Object3D | null): THREE.Vector3 {
    if (this.leaving) return this.goal.copy(this.exitPoint);
    if (this.toFalcon && falcon) return falcon.getWorldPosition(this.goal).add(this.offset);
    if (this.target) return this.goal.copy(this.target.getWorldPosition()).add(this.offset);
    return this.goal.copy(this.root.position);
  }

  private cruise(dt: number, falcon: THREE.Object3D | null) {
    const goal = this.goalPoint(falcon);
    const distance = this.root.position.distanceTo(goal);
    // Slow enough near the goal to turn onto it (it would loop round it otherwise).
    const wanted = Math.min(CRUISE, Math.sqrt(2 * BRAKE * distance) + 1, distance * TURN * 0.6 + 1.5);
    this.speed += THREE.MathUtils.clamp(wanted - this.speed, -BRAKE * dt * 3, ACCEL * dt);
    this.turnToward(goal, dt);
    this.root.position.addScaledVector(this.direction, Math.min(this.speed * dt, distance));
    // Close and still not quite there after a while: it settles in anyway.
    const settle = this.stateTime > CRUISE_GIVE_UP && distance < 60;
    if (settle || distance < ARRIVED + this.speed * dt) {
      if (this.toFalcon) {
        this.enter("visit");
        this.duration = rand(VISIT_MIN, VISIT_MAX);
        this.circleAngle = Math.atan2(this.offset.z, this.offset.x);
      } else {
        this.enter("linger");
        this.duration = rand(LINGER_MIN, LINGER_MAX);
        this.beginCircle();
      }
    } else if (distance > JUMP_MIN * 1.5 && this.stateTime > 4) {
      // What it's going to has moved far off (the Falcon jumped): jump after it.
      this.enter("spool");
    }
  }

  private startJump(falcon: THREE.Object3D | null) {
    const distance = this.root.position.distanceTo(this.goalPoint(falcon));
    this.jumpFrom.copy(this.root.position);
    this.jumpSeconds = THREE.MathUtils.clamp(distance / LIGHTSPEED, JUMP_MIN_SECONDS, JUMP_MAX_SECONDS);
    this.flash = 1;
    this.enter("jump");
  }

  private jump(falcon: THREE.Object3D | null) {
    const goal = this.goalPoint(falcon);
    // Drops out short of the goal, on the line it came in on.
    this.tmp.subVectors(goal, this.jumpFrom);
    const length = this.tmp.length();
    const end = this.tmp2.copy(this.jumpFrom).addScaledVector(this.tmp, Math.max(0, 1 - JUMP_SHORT / Math.max(length, 1)));
    const t = Math.min(1, this.stateTime / this.jumpSeconds);
    this.root.position.lerpVectors(this.jumpFrom, end, easeInOutQuint(t));
    if (length > 1) this.direction.copy(this.tmp).normalize();
    if (t >= 1) {
      if (this.leaving) {
        this.hide();
        return;
      }
      this.flash = 1;
      this.speed = CRUISE;
      this.enter("cruise");
    }
  }

  private beginCircle() {
    // A circle around what it visits, on a plane tipped at random.
    this.circleAxis.randomDirection();
    if (Math.abs(this.circleAxis.y) < 0.5) this.circleAxis.y = 0.5 * Math.sign(this.circleAxis.y || 1);
    this.circleAxis.normalize();
    this.nextBolt = rand(BOLT_MIN * 0.5, BOLT_MAX * 0.5);
  }

  private linger(dt: number) {
    const target = this.target;
    if (!target) {
      this.enter("idle");
      return;
    }
    const center = target.getWorldPosition();
    // Around the axis, keeping its distance out.
    const radius = this.offset.length();
    this.offset.applyAxisAngle(this.circleAxis, (LINGER_SPEED / Math.max(radius, 1)) * dt);
    this.goal.copy(center).add(this.offset);
    this.root.position.lerp(this.goal, 1 - Math.exp(-dt * 1.5));
    this.speed = LINGER_SPEED;

    this.nextBolt -= dt;
    if (this.nextBolt <= 0 && target.kind !== "anchor") {
      this.nextBolt = rand(BOLT_MIN, BOLT_MAX);
      const surface = this.tmp.subVectors(this.root.position, center).setLength(target.radius ?? 30).add(center);
      this.strike(surface);
    }
    if (this.stateTime >= this.duration) this.enter("idle");
  }

  private visit(dt: number, falcon: THREE.Object3D | null) {
    if (!falcon) {
      this.enter("idle");
      return;
    }
    // Circles the Falcon in its own frame, rising and dipping a little, so
    // it crosses in front of the windshield.
    this.circleAngle += VISIT_TURN * dt;
    const a = this.circleAngle;
    this.tmp.set(Math.cos(a) * VISIT_RADIUS, Math.sin(a * 0.5) * VISIT_RADIUS * 0.3 + VISIT_RADIUS * 0.12, Math.sin(a) * VISIT_RADIUS);
    this.tmp.applyQuaternion(falcon.getWorldQuaternion(this.quat));
    this.goal.copy(this.lastFalcon).add(this.tmp);
    this.root.position.lerp(this.goal, 1 - Math.exp(-dt * 1.2));
    this.speed = VISIT_TURN * VISIT_RADIUS;

    // Warning shots across the Falcon's bow, a few a visit (not at light
    // speed), each when it's ahead of the ship so the pilot sees it.
    const traveling = this.hooks.isFalconTraveling?.() ?? false;
    this.nextBolt -= dt;
    if (this.nextBolt <= 0 && this.shotsLeft > 0 && !traveling) {
      const nose = this.tmp2.copy(FORWARD).applyQuaternion(this.quat);
      const ahead = this.tmp.subVectors(this.root.position, this.lastFalcon).normalize().dot(nose) > 0.35;
      if (ahead || this.forceShot) {
        this.forceShot = false;
        this.shotsLeft--;
        this.nextBolt = rand(SHOT_GAP_MIN, SHOT_GAP_MAX);
        // Just in front of the windshield, off to the side away from the hammer.
        const side = this.tmp.crossVectors(nose, UP).normalize();
        const away = this.root.position.clone().sub(this.lastFalcon).dot(side) > 0 ? -1 : 1;
        const target = this.lastFalcon.clone().addScaledVector(nose, 2.2).addScaledVector(side, away * 1.2).addScaledVector(UP, 0.4);
        this.strike(target);
        this.hooks.onFalconStrike?.();
      }
    }
    // It stays while the Falcon is at light speed, and leaves after.
    if (this.stateTime >= this.duration && !traveling) {
      this.toFalcon = false;
      this.enter("idle");
    }
  }

  private enter(state: State) {
    this.state = state;
    this.stateTime = 0;
    if (state === "visit") {
      this.nextBolt = rand(FIRST_SHOT_MIN, FIRST_SHOT_MAX);
      this.shotsLeft = FALCON_SHOTS;
    }
  }

  /** Circling the Falcon, or closing in on it: carried with it, so it's after a still target. */
  private alongside(): boolean {
    return this.state === "visit" || (this.state === "cruise" && this.toFalcon);
  }

  /** Alongside the Falcon, its motion is the hammer's too. */
  private carryWithFalcon(falcon: THREE.Object3D | null) {
    if (!falcon) {
      this.hasFalcon = false;
      return;
    }
    falcon.getWorldPosition(this.tmp2);
    if (this.alongside() && this.hasFalcon) {
      this.root.position.add(this.tmp.subVectors(this.tmp2, this.lastFalcon));
      this.lastPosition.add(this.tmp);
    }
    this.lastFalcon.copy(this.tmp2);
    this.hasFalcon = true;
  }

  private turnToward(goal: THREE.Vector3, dt: number) {
    this.tmp.subVectors(goal, this.root.position);
    if (this.tmp.lengthSq() < 1e-6) return;
    this.direction.lerp(this.tmp.normalize(), 1 - Math.exp(-dt * TURN)).normalize();
  }

  // ── Looks ─────────────────────────────────────────────────────

  private orient(dt: number, reduced: boolean) {
    // Head first along its motion (in the Falcon's frame when alongside).
    // At light speed alongside the Falcon, it points where the Falcon does.
    const falcon = this.hooks.getFalcon?.();
    const escorting = this.state === "visit" && !!falcon && (this.hooks.isFalconTraveling?.() ?? false);
    const motion = this.tmp.subVectors(this.root.position, this.lastPosition);
    const wanted = escorting
      ? motion.copy(FORWARD).applyQuaternion(falcon.getWorldQuaternion(this.quat))
      : this.state === "jump" || this.state === "spool"
        ? this.direction
        : motion.lengthSq() > 1e-8
          ? motion.normalize()
          : this.heading;
    this.heading.lerp(wanted, 1 - Math.exp(-dt * 4)).normalize();
    this.matrix.lookAt(this.tmp2.set(0, 0, 0), this.tmp.copy(this.heading).negate(), Math.abs(this.heading.y) > 0.98 ? FORWARD : UP);
    this.root.quaternion.setFromRotationMatrix(this.matrix);
    // Lent out and posed (the summons' cross): eased toward the pose, its spin stilled.
    const posed = this.borrowed ? this.borrowPoseBlend : 0;
    if (posed > 0) this.root.quaternion.slerp(this.borrowPose, posed);

    const spinRate = reduced
      ? 0
      : this.borrowed
        ? SPIN_CRUISE * this.borrowSpin * Math.min(1, 0.3 + this.speed / CRUISE)
        : this.state === "spool" || this.state === "jump"
          ? SPIN_SPOOL
          : SPIN_CRUISE * Math.min(1, 0.3 + this.speed / CRUISE);
    this.roll += spinRate * (1 - posed) * dt;
    if (posed > 0) {
      const settled = this.borrowPoseRoll + Math.round((this.roll - this.borrowPoseRoll) / (Math.PI * 2)) * Math.PI * 2;
      this.roll = THREE.MathUtils.lerp(this.roll, settled, posed * (1 - Math.exp(-dt * 5)));
    }
    this.spin.rotation.set(0, 0, this.roll);
    // Refused a lift: a hard shake about its handle, settling.
    if (this.refusal > 0) {
      this.refusal = Math.max(0, this.refusal - dt * 0.8);
      const shake = Math.sin(this.refusal * 60) * 0.25 * this.refusal;
      this.spin.rotation.x = shake;
      this.spin.rotation.y = -shake * 0.6;
    }
  }

  private updateGlow(dt: number) {
    this.flash = Math.max(0, this.flash - dt * 2.2);
    const spool = this.state === "spool" ? this.stateTime / SPOOL_SECONDS : this.state === "jump" ? 1 : 0;
    const material = this.glow.material;
    material.opacity = Math.min(1, 0.35 + 0.4 * spool + 0.65 * this.flash + 0.3 * this.refusal);
    this.glow.scale.setScalar(MJOLNIR_SIZE * (2.6 + 3 * spool + 9 * this.flash));
  }

  private strike(to: THREE.Vector3) {
    if (this.hooks.reducedMotion?.()) return;
    for (let i = 0; i < BOLT_STRANDS; i++) {
      const bolt = this.bolts.find((b) => b.life <= 0) ?? this.bolts[i];
      bolt.from.copy(this.root.position);
      bolt.to.copy(to);
      bolt.life = BOLT_LIFE * (i === 0 ? 1 : 0.8);
      bolt.rejag = 0;
      // Only the main strand lights where it lands.
      bolt.impact.position.copy(to);
      bolt.impact.userData.lit = i === 0;
    }
    this.flash = Math.max(this.flash, 0.8);
  }

  private updateBolts(dt: number) {
    if (this.warmFrames > 0) {
      this.warmFrames--;
      if (this.warmFrames === 0) {
        for (const bolt of this.bolts) {
          bolt.line.visible = false;
          bolt.impact.visible = false;
        }
      }
      return;
    }
    for (const bolt of this.bolts) {
      if (bolt.life <= 0) continue;
      bolt.life -= dt;
      const material = bolt.line.material as THREE.LineBasicMaterial;
      if (bolt.life <= 0) {
        bolt.line.visible = false;
        bolt.impact.visible = false;
        material.opacity = 0;
        continue;
      }
      bolt.from.copy(this.root.position);
      bolt.rejag -= dt;
      if (bolt.rejag <= 0) {
        bolt.rejag = BOLT_REJAG;
        this.jag(bolt);
      }
      // Bright, then flickering out.
      const t = bolt.life / BOLT_LIFE;
      material.opacity = t * (0.6 + 0.4 * Math.random());
      bolt.line.visible = true;
      // The burst where it lands: big and bright, shrinking as it fades.
      if (bolt.impact.userData.lit) {
        bolt.impact.visible = true;
        bolt.impact.material.opacity = Math.min(1, t * 1.4);
        bolt.impact.scale.setScalar(MJOLNIR_SIZE * (0.8 + 1.6 * t));
      }
    }
  }

  /** A jagged path from the hammer to where it strikes, kinks biggest midway. */
  private jag(bolt: Bolt) {
    const along = this.tmp.subVectors(bolt.to, bolt.from);
    const length = along.length();
    const side = this.tmp2.copy(along).cross(UP);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const lift = new THREE.Vector3().crossVectors(side, along).normalize();
    let px = bolt.from.x;
    let py = bolt.from.y;
    let pz = bolt.from.z;
    for (let i = 1; i < BOLT_POINTS; i++) {
      const t = i / (BOLT_POINTS - 1);
      const kink = i === BOLT_POINTS - 1 ? 0 : Math.sin(Math.PI * t) * length * 0.07;
      const a = (Math.random() - 0.5) * 2 * kink;
      const b = (Math.random() - 0.5) * 2 * kink;
      const x = bolt.from.x + along.x * t + side.x * a + lift.x * b;
      const y = bolt.from.y + along.y * t + side.y * a + lift.y * b;
      const z = bolt.from.z + along.z * t + side.z * a + lift.z * b;
      const v = (i - 1) * 6;
      bolt.positions.set([px, py, pz, x, y, z], v);
      px = x;
      py = y;
      pz = z;
    }
    const attribute = bolt.line.geometry.attributes.position as THREE.BufferAttribute;
    attribute.needsUpdate = true;
  }

  private updateTrail(dt: number) {
    const oldest = this.trailHistory.pop() ?? new THREE.Vector3();
    this.trailHistory.unshift(oldest.copy(this.root.position));

    const camera = this.hooks.getCamera?.();
    const cameraPosition = camera ? camera.getWorldPosition(new THREE.Vector3()) : null;
    const history = this.trailHistory;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const point = history[i];
      const next = history[Math.min(TRAIL_POINTS - 1, i + 1)];
      const prev = history[Math.max(0, i - 1)];
      const tangent = this.tmp.subVectors(prev, next);
      if (tangent.lengthSq() < 1e-8) tangent.copy(this.heading);
      const side = cameraPosition ? this.tmp2.subVectors(cameraPosition, point).cross(tangent) : this.tmp2.crossVectors(tangent, UP);
      if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
      const fade = 1 - i / (TRAIL_POINTS - 1);
      side.normalize().multiplyScalar(TRAIL_WIDTH * this.trailScale * 0.5 * (0.35 + 0.9 * (1 - fade)));
      const v = i * 6;
      this.trailPositions[v] = point.x + side.x;
      this.trailPositions[v + 1] = point.y + side.y;
      this.trailPositions[v + 2] = point.z + side.z;
      this.trailPositions[v + 3] = point.x - side.x;
      this.trailPositions[v + 4] = point.y - side.y;
      this.trailPositions[v + 5] = point.z - side.z;
    }
    const fast = this.state === "jump" ? 1.4 : Math.min(1, this.measuredSpeed / CRUISE) * 0.9;
    this.trailMaterial.uniforms.uStrength.value = fast;
    this.trailMaterial.uniforms.uTime.value += dt;
    (this.trail.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.trail.visible = fast > 0.03;
  }

  dispose(): void {
    const objects: THREE.Object3D[] = [this.root, this.trail, ...this.bolts.flatMap((b) => [b.line, b.impact])];
    for (const object of objects) {
      object.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
        materials.forEach((material) => {
          (material as THREE.MeshStandardMaterial).map?.dispose();
          material.dispose();
        });
      });
      object.removeFromParent();
    }
    this.boltMaterial.dispose();
  }
}
