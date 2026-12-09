import * as THREE from "three";
import { attachMoonSurface, type MoonSurfaceController } from "../moonSurface";
import { addEmberEdges, type EmberUniforms } from "./emberEdges";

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
 *  - Past the middle of the way they join the disk's orbit and circle the
 *    hole three times, the disk's way, sinking and smaller each lap, then
 *    freeze at the photon ring, redden and fade: lost. A screenshot's
 *    edges catch as it nears the disk, glowing like embers, and burn
 *    inward lap by lap (emberEdges.ts).
 *  - When summoned (the visitor's button, once pages are circling) Mjolnir
 *    rescues some of them, for real: it flies in and hovers by the ship
 *    while the ship asks for its help, then joins the
 *    orbit, faster than they go, and circles the hole once, corralling; each
 *    page it passes close to is (mostly) pulled off its orbit with a crack
 *    of lightning and falls in behind it. Then it breaks away from the side
 *    of the hole and brings the string out past the camera on flickering
 *    lightning; the pages heal as they follow, fluttering like paper and
 *    whipping on the curves; some rescues slow as the string passes the
 *    camera, to read them.
 *  - Or (picked at random, when one is falling) it saves a moon: lightning
 *    catches it, Mjolnir circles it faster and faster, dragging it toward
 *    us while it spins and wobbles, then hurls it back out toward where the
 *    real one is in the solar system. Every throw is a little different. Only pages that were really falling are saved,
 *    and no screenshot (or moon) is ever in play twice.
 *
 * A few at a time (capped). Nothing new starts when not active; anything
 * already on its way finishes.
 */

const MAX_MARCHING = 20;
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
 * The spiral: past this share of its march (the way in) a page (or moon)
 * has joined the disk's orbit, between these radii (shares of the shadow
 * radius), and circles the hole LAPS times, sinking and faster as it goes,
 * until it freezes at the ring.
 */
const LAPS = 5;
/** Once on the orbit it picks up to this many times its joining speed over the first half lap (five laps take about a minute and a half). */
const ORBIT_PACE = 2;
/** Once Mjolnir is summoned, everything circles this much slower (eased in), so the rescues can keep up. */
const ORBIT_CALM = 0.6;
const ORBIT_FROM = 0.55;
const ORBIT_RADIUS_MIN = 3.0;
const ORBIT_RADIUS_MAX = 4.2;
/** Tidal stretch toward the hole: 1 + this * (shadow / r)^TIDE_POWER, at most TIDE_MAX. */
const TIDE = 5;
const TIDE_POWER = 2.5;
const TIDE_MAX = 3.2;
/**
 * Once far off, a page stops shrinking on screen: it keeps at least this
 * width for its distance from the camera (about 16 px on a laptop screen),
 * so it can be watched circling the disk. Big on the way in, it shrinks to
 * that over its first quarter lap on the orbit.
 */
const SEEN_WIDTH_PER_DISTANCE = 0.018;
/** Smaller each lap: by the last one it keeps only this much less of that width. */
const SEEN_SHRINK_BY_LAST_LAP = 0.55;
/**
 * The end, as seen from outside: it never quite crosses. It slows as it
 * nears the photon ring (sinking and circling), settles just outside it,
 * and reddens and fades there over FREEZE_S.
 */
const RING_RADIUS = 1.1;
const FREEZE_S = 5;
/** The disk's warm light on pages near it. */
const WARM = new THREE.Color(1.0, 0.7, 0.45);
/**
 * Ember edges: the rim starts to glow within EMBER_HEAT_FROM shadow radii
 * of the hole, hottest by EMBER_HEAT_TO; on the orbit it burns in from the
 * edges, to EMBER_BURN_BY_RING of the way to the middle by the ring and on
 * by EMBER_BURN_FROZEN more as it freezes there. The rim is kept at least
 * EMBER_RIM_PX wide on screen so it still reads on a far-off page.
 */
const EMBER_HEAT_FROM = 7;
const EMBER_HEAT_TO = 2.5;
const EMBER_BURN_BY_RING = 0.5;
const EMBER_BURN_FROZEN = 0.25;
const EMBER_RIM_PX = 1.8;
/** It can be summoned once this many pages are circling, this long (s) after "all is lost" was told. */
const RESCUE_MIN_IN_ORBIT = 3;
const SUMMON_AFTER_LOST_S = 12.5;
/** Most it brings out at once. */
const RESCUE_MAX_SAVED = 10;
/**
 * The summons (s): three bolts of lightning strike, one after another, at a
 * point far out in front (STRIKE_S); from where they meet it flies in head
 * first, spinning hard, braking close in front of us (ARRIVE_S); it turns up
 * into a cross, facing us, and holds (POSE_S) before the ship asks for its
 * help; as the plea starts to fade (PLEA_S) it goes to work. From then on it
 * keeps rescuing, pages or a moon at random, until the visit ends: back out
 * of the distance (RETURN_S) to wait beside the ship for the next.
 */
const STRIKE_S = 1.1;
const STRIKE_DISTANCE = 1400;
const STRIKE_BOLTS = 3;
/** Each bolt is a few strands together, for a thick, braided bolt (lines are a pixel wide). */
const STRIKE_STRANDS = 3;
const STRIKE_GAP_S = 0.18;
const SKY_BOLTS = STRIKE_BOLTS * STRIKE_STRANDS;
const SKY_BOLT_POINTS = 18;
const ARRIVE_S = 3;
/** How hard it spins coming in (times its cruising spin). */
const ENTRY_SPIN = 7;
/** How far in front it holds (units), and how high (share of that distance; the Falcon is below). */
const POSE_DISTANCE = 24;
const POSE_LIFT = 0.12;
/** How big it is coming in and in the cross (times its size): big enough to fill the view a little, easing back as it goes to work. */
const POSE_SCALE = 5;
/** Turning up into the cross, then holding a moment before the ship speaks. */
const POSE_S = 2.1;
/** The plea holds until 45% of its line's 10 s (BLACK_HOLE_STORY.mjolnir), then fades: it goes to work then. */
const PLEA_S = 4.5;
/** Its turn about its handle in the cross (radians), so the head is broadside to us. */
const POSE_ROLL = Math.PI / 2;
/** Back for more: in from the distance to beside the ship. */
const RETURN_S = 3.5;
const APPROACH_S = 4.5;
const CORRAL_LAP_S = 11;
const EXIT_S = 7;
/**
 * Saving a moon: it winds up between these many seconds, circling at its
 * fastest at these many radians a second, and hurls it at least this fast
 * (units a second); the moon flies this long before it's gone.
 */
const MOON_WIND_MIN_S = 8;
const MOON_WIND_MAX_S = 12;
const MOON_SPIN_MIN = 5;
const MOON_SPIN_MAX = 9;
const MOON_HURL_SPEED = 220;
const MOON_FLIGHT_S = 6;
/** The throw's path: how long (units), how much wider it gets far out, when it starts forming and is fully formed (share of the wind-up), how long it lingers after. */
const PATH_LENGTH = 3200;
const PATH_FLARE = 2.4;
/** The path's radius at the moon, in moon radii. */
const PATH_HUG = 1.5;
/** The path fades out this close to the camera (world units), so it never washes over the view. */
const PATH_NEAR_FADE = [60, 420] as const;
/** Overall strength of the path (it's additive). */
const PATH_STRENGTH = 0.45;
const PATH_FROM = 0.3;
const PATH_FULL = 0.85;
const PATH_LINGER_S = 1.8;
/** Share of page rescues that leave out into deep space to one side (the rest go past the camera). */
const EXIT_AWAY_SHARE = 0.35;
/** Thrown, the moon is drawn onto the path's line over this long (it's let go a little off it). */
const MOON_SETTLE_S = 0.7;
/** When both are possible, the share of summonses that go for a moon. */
const MOON_RESCUE_SHARE = 0.5;
/** It catches a page that comes this close (share of the shadow radius), this often: some get away. */
const CATCH_DISTANCE = 0.8;
const CATCH_CHANCE = 0.6;
/** A caught page is pulled to its place behind it over this long (s): the magnet pull. */
const PULL_S = 1.4;
/** A caught page heals (unstretched, its colors back) over this long (s). */
const HEAL_S = 3.5;
/** Gap between pages in the train behind it (s along its path). */
const TRAIN_GAP_S = 0.32;
/** How tightly each page holds its place in the train (1/s): the back ones lag, so the string whips on curves. */
const TRAIN_GRIP = 7;
const TRAIN_GRIP_FALLOFF = 0.18;
/** Some rescues slow right down as the string passes the camera, to read the pages. */
const SLOW_BEAT_SHARE = 0.5;
const SLOWEST_BEAT = 0.28;
/** The slow beat lasts at most this long (real seconds), then the rest whip past at speed. */
const SLOW_BEAT_MAX_S = 4;
/** The lightning tow from Mjolnir to the first pages (two arcs), and the crack when it catches one (the third). */
const TOW_ARCS = 3;
const ZAP_S = 0.4;
const TOW_POINTS = 12;

/**
 * The story: pages start falling ("lost", once a visit); summoned, Mjolnir
 * comes and the ship asks for its help ("mjolnir", every summons); and on
 * the first rescue of a visit the string it saved passes the camera ("hope"),
 * followed (by the screen, not here) by its lighter note ("moral").
 */
export type RescueStoryBeat = "lost" | "mjolnir" | "hope" | "moral";
/** "All is lost" once this many have come by on a visit. */
const STORY_LOST_AFTER = 3;
/** "Never lose hope" this long (s) into the way out, as the string nears the camera. */
const STORY_HOPE_AT_S = 2.5;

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
  /** Optional flourishes for its entrance: spin rate, a blaze of glow, a bolt of lightning. */
  setBorrowSpin?(multiplier: number): void;
  flare?(amount: number): void;
  strikeAt?(to: THREE.Vector3): void;
  /** Held in a pose (world rotation) instead of facing its motion, by `blend` (0..1), turned `roll` about its handle. */
  setBorrowPose?(pose: THREE.Quaternion | null, blend: number, roll?: number): void;
}

export interface FallingMoonSource {
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  color: string;
}

/** A moon being saved is "held" while Mjolnir winds it up, then "hurled". */
type Mode = "march" | "saved" | "held" | "hurled" | "gone";

/** One moon throw: the moon, how it's wound up (each throw varies), and how it's thrown. */
interface MoonThrow {
  target: Marcher;
  /** Where it was caught, and the point near the camera (beside the ship) it's hauled out to as it winds up. */
  hold: THREE.Vector3;
  pull: THREE.Vector3;
  /** The plane Mjolnir circles in (two axes in it) and which way round. */
  a: THREE.Vector3;
  b: THREE.Vector3;
  way: number;
  /** Circle size (share of its distance from the camera, so it reads on screen; at least minRadius), wind-up length (s), top speed (rad/s), how hard the moon swings. */
  radiusShare: number;
  minRadius: number;
  windS: number;
  spinTop: number;
  swing: number;
  angle: number;
  /** The moon's own spin, about an axis that precesses (the gyration). */
  spin: number;
  spinAxis: THREE.Vector3;
  precessAxis: THREE.Vector3;
  precess: number;
  /** Toward the real moon, and the throw: how fast, how it picks up. */
  home: THREE.Vector3;
  /** Where the throw's path starts (where the wind-up ends, set when it's caught: the path doesn't move), and how wide it is there. */
  pathFrom: THREE.Vector3;
  pathRadius: number;
  /** Thrown: how far it is off the path's line, closed over MOON_SETTLE_S. */
  settle: THREE.Vector3;
  settleLeft: number;
  speed: number;
  boost: number;
  released: boolean;
  /** Mjolnir's way out after the throw. */
  after: THREE.Vector3;
}

interface Marcher {
  kind: "shot" | "moon";
  /** Oriented with +Y toward the black hole; stretched along it near the edge. */
  holder: THREE.Group;
  body: THREE.Mesh;
  materials: THREE.Material[];
  baseColors: THREE.Color[];
  surface: MoonSurfaceController | null;
  /** A screenshot's burning edges (null for moons), and how burned it was when caught. */
  ember: EmberUniforms | null;
  burnAtCatch: number;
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
  /** Angle swept round the hole so far (radians); LAPS turns and it's at the ring. */
  swept: number;
  /** 0..1 through the end: held at the ring, reddening, fading. */
  freeze: number;
  /** What it shows (a screenshot's texture or a moon's mesh): never two in play at once. */
  source: unknown;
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
  /** Hurled (a moon): its velocity and how long it's been flying. */
  velocity: THREE.Vector3;
  flying: number;
}

const RED = new THREE.Color(1, 0.32, 0.18);
const Y = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const bezier = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, t: number, out: THREE.Vector3) => {
  const u = 1 - t;
  return out
    .copy(a)
    .multiplyScalar(u * u)
    .addScaledVector(b, 2 * u * t)
    .addScaledVector(c, t * t);
};

/** A soft round glow (white core, blue falloff), for where the bolts meet. */
function makeGlowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255, 255, 255, 1)");
  g.addColorStop(0.12, "rgba(225, 238, 255, 0.9)");
  g.addColorStop(0.4, "rgba(120, 170, 255, 0.28)");
  g.addColorStop(1, "rgba(60, 100, 255, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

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
  /** Seconds since "all is lost" was told this visit (the summons waits a little after it). */
  private sinceLost = 0;
  private lastCamera: THREE.PerspectiveCamera | null = null;
  private active = false;
  /** Summoned this visit: it keeps rescuing until the visit ends (and can't be summoned again till the next). */
  private engaged = false;
  /** Orbit pace (1, or ORBIT_CALM once summoned), eased. */
  private orbitCalm = 1;
  /** The story: who hears it, how far it has got this visit, and how many have come by. */
  onStory: ((beat: RescueStoryBeat) => void) | null = null;
  /** A flash of light over the whole view (0..1): the sky cracking as Mjolnir comes, and its landing. */
  onFlash: ((strength: number) => void) | null = null;
  private storyStage = 0;
  private visitSpawns = 0;
  private wasActive = false;
  private loading = false;
  private rescue: {
    phase: "strike" | "arrive" | "pose" | "plea" | "return" | "approach" | "corral" | "exit" | "windup" | "hurl";
    /** Hovering: seconds to its next crackle of lightning. */
    nextCrackle: number;
    /** How far it's turned into the cross (0..1), and how big it is for the summons (eases back to 1). */
    poseBlend: number;
    big: number;
    /** Pages (corral the orbit) or a moon (wind it up and throw it home). */
    moon: MoonThrow | null;
    forMoon: boolean;
    time: number;
    phaseTime: number;
    /** Arrive: in from the edge of the view to hover beside the ship; then from there on a curve that joins the orbit moving its way. */
    entry: THREE.Vector3;
    hover: THREE.Vector3;
    joinControl: THREE.Vector3;
    join: THREE.Vector3;
    /** Corral: its lane (radius), where it joined (angle), how far round it has gone, and how fast. */
    radius: number;
    joinAngle: number;
    swept: number;
    omega: number;
    /** Pages it has passed and missed (it doesn't try twice). */
    missed: Set<Marcher>;
    caught: number;
    /** Exit: a curve from where it breaks away past the camera, then on. */
    exitFrom: THREE.Vector3;
    exitControl: THREE.Vector3;
    exit: THREE.Vector3;
    /** Out into deep space (the string fades as it goes), not past the camera. */
    exitAway: boolean;
    /** Where it has been (time, place): the string follows it. */
    trail: { t: number; at: THREE.Vector3 }[];
    longest: number;
    /** The crack of lightning to a page it just caught. */
    zap: Marcher | null;
    zapLife: number;
    /** Whether this one slows as the string passes the camera, and the time scale now. */
    slowBeat: boolean;
    slow: number;
    slowFor: number;
    /** The rescue the story follows (the first of a visit). */
    story: boolean;
  } | null = null;
  private readonly pathTarget = new THREE.Vector3();
  private readonly prevPosition = new THREE.Vector3();
  private readonly holderInverse = new THREE.Quaternion();
  private readonly tow: { line: THREE.Line; positions: Float32Array; life: number; gap: number; rejag: number }[] = [];
  /** The summons: three bolts strike (each a few strands; the lead strand flashes the view), and a glow where they meet. */
  private readonly skyBolts: {
    line: THREE.Line;
    positions: Float32Array;
    from: THREE.Vector3;
    to: THREE.Vector3;
    life: number;
    rejag: number;
    delay: number;
    lead: boolean;
  }[] = [];
  private readonly strikeGlow: THREE.Sprite;
  private strikeGlowLife = 0;
  private readonly pose = new THREE.Quaternion();
  private readonly poseBasis = new THREE.Matrix4();
  /** The path a moon will be thrown along, forming as Mjolnir winds it up. */
  private readonly path: THREE.Mesh;
  private readonly pathUniforms = {
    uOpacity: { value: 0 },
    uReach: { value: 0 },
    uTime: { value: 0 },
    uPace: { value: 1 },
    uSurge: { value: -1 },
  };
  private pathLinger = 0;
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
    for (let i = 0; i < SKY_BOLTS; i++) {
      const positions = new Float32Array(SKY_BOLT_POINTS * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      const line = new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({
          color: new THREE.Color(2.2, 2.4, 3.2),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      line.frustumCulled = false;
      line.visible = false;
      this.group.add(line);
      this.skyBolts.push({
        line,
        positions,
        from: new THREE.Vector3(),
        to: new THREE.Vector3(),
        life: 0,
        rejag: 0,
        delay: 0,
        lead: false,
      });
    }
    this.strikeGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makeGlowTexture(),
        color: new THREE.Color(2.4, 2.6, 3.4),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    this.strikeGlow.visible = false;
    this.strikeGlow.frustumCulled = false;
    this.group.add(this.strikeGlow);
    this.path = this.makePath();
    this.group.add(this.path);
  }

  /**
   * The throw's path: a long tube of light, a little wider far out, bands
   * of gold flowing along it over electric blue, its outline glowing like
   * gas; it forms out from the moon (uReach), pulses quicker as the throw
   * nears (uPace), and a surge runs down it when the moon is let go.
   * Unit length along +Z; scaled per throw.
   */
  private makePath() {
    const geometry = new THREE.CylinderGeometry(PATH_FLARE, 1, 1, 40, 24, true);
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, 0, 0.5);
    const material = new THREE.ShaderMaterial({
      uniforms: this.pathUniforms,
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying float vAlong;
        varying float vAround;
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vNear;
        void main() {
          vAlong = clamp(position.z, 0.0, 1.0);
          vAround = uv.x;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          vNear = smoothstep(${PATH_NEAR_FADE[0].toFixed(1)}, ${PATH_NEAR_FADE[1].toFixed(1)}, -mv.z);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform float uOpacity;
        uniform float uReach;
        uniform float uTime;
        uniform float uPace;
        uniform float uSurge;
        varying float vAlong;
        varying float vAround;
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vNear;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                     mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          #include <logdepthbuf_fragment>
          // Formed this far out, with a bright, ragged growing front.
          float front = uReach + (noise(vec2(vAround * 20.0, uTime * 3.0)) - 0.5) * 0.03;
          float formed = 1.0 - smoothstep(front - 0.02, front, vAlong);
          float tip = exp(-pow((vAlong - front) * 40.0, 2.0)) * step(0.001, uReach) * (1.0 - step(0.999, uReach));
          // Gold bands flowing out along it, quicker as the throw nears.
          float bands = pow(0.5 + 0.5 * sin((vAlong * 26.0 - uTime * 2.2 * uPace) * 6.2832), 10.0);
          // Fine streaks of electric blue.
          float streaks = pow(noise(vec2(vAround * 56.0, vAlong * 9.0 - uTime * 1.6 * uPace)), 6.0) * 1.3;
          float edge = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
          // The surge as it's thrown: a bright pulse running down it.
          float surge = uSurge < 0.0 ? 0.0 : exp(-pow((vAlong - uSurge) * 14.0, 2.0)) * 1.3;
          float along = smoothstep(0.0, 0.03, vAlong) * pow(1.0 - vAlong, 1.2);
          vec3 blue = vec3(0.45, 0.75, 1.6);
          vec3 gold = vec3(1.6, 1.05, 0.4);
          vec3 color = blue * (edge * 0.55 + streaks) + gold * (bands * (0.25 + 0.75 * edge)) + vec3(1.6, 1.4, 1.1) * (tip * 1.5 + surge);
          float light = (edge * 0.35 + streaks * 0.5 + bands * 0.35 + tip + surge) * along * formed;
          gl_FragColor = vec4(color * along * formed * vNear * ${PATH_STRENGTH.toFixed(2)}, clamp(light, 0.0, 1.0) * uOpacity * vNear * ${PATH_STRENGTH.toFixed(2)});
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 2;
    return mesh;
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
    // A new visit: the story starts again.
    if (active && !this.wasActive) {
      this.storyStage = 0;
      this.visitSpawns = 0;
      this.sinceLost = 0;
      this.engaged = false;
    }
    this.wasActive = active;
    this.active = active;
    this.lastCamera = camera;
    this.orbitCalm = THREE.MathUtils.damp(this.orbitCalm, this.engaged ? ORBIT_CALM : 1, 0.5, step);
    if (this.storyStage >= 1) this.sinceLost += step;
    if (active && camera) {
      this.untilNext -= step;
      const marching = this.marchers.filter((m) => m.mode === "march").length;
      if (this.untilNext <= 0 && marching < MAX_MARCHING) {
        this.untilNext = SPAWN_MIN_S + Math.random() * (SPAWN_MAX_S - SPAWN_MIN_S);
        if (this.spawn(camera)) this.visitSpawns += 1;
        if (this.storyStage === 0 && this.visitSpawns >= STORY_LOST_AFTER) this.tell(1, "lost");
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
    this.updateSkyBolts(step);
    this.updateStrikeGlow(step);
    this.updatePath(step);
    this.group.visible = this.marchers.length > 0 || !!this.rescue || this.path.visible || this.strikeGlow.visible;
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

  private spawn(camera: THREE.PerspectiveCamera): boolean {
    // Never one already in play (falling, or being carried out).
    const inPlay = new Set(this.marchers.map((m) => m.source));
    const textures = Array.from(this.textures.values()).filter((t) => !inPlay.has(t));
    const moons = this.moons.filter((source) => !inPlay.has(source.mesh));
    const moon = moons.length > 0 && (textures.length === 0 || Math.random() < MOON_SHARE);
    if (!moon && textures.length === 0) return false;

    const moonSource = moon ? moons[Math.floor(Math.random() * moons.length)] : null;
    const texture = moon ? null : textures[Math.floor(Math.random() * textures.length)];
    const made = moonSource ? this.makeMoon(moonSource) : this.makeShot(texture!);
    if (!made) return false;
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
      ember: made.ember,
      burnAtCatch: 0,
      replayed: false,
      mode: "march",
      from,
      via,
      capture,
      orbitRadius,
      orbitAngle,
      orbitHeight,
      orbitSpeed,
      swept: 0,
      freeze: 0,
      source: moonSource ? moonSource.mesh : texture,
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
      velocity: new THREE.Vector3(),
      flying: 0,
    });
    return true;
  }

  /** Tells the next beat of the story (each once a visit, in order). */
  private tell(stage: number, beat: RescueStoryBeat) {
    this.storyStage = stage;
    this.onStory?.(beat);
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
    const ember = addEmberEdges(material, aspect);
    const body = new THREE.Mesh(this.planeGeometry, material);
    const width = 9 + Math.random() * 8;
    body.scale.set(width, width / aspect, 1);
    return { body, materials: [material] as THREE.Material[], surface: null, ember };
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
    return { body, materials: [material] as THREE.Material[], surface, ember: null };
  }

  // ── Per marcher ───────────────────────────────────────────────

  /** One step; false when it's gone. */
  private advance(m: Marcher, dt: number, camera: THREE.PerspectiveCamera | null): boolean {
    m.age += dt;
    m.fadeIn = Math.min(1, m.fadeIn + dt / 1.5);
    if (m.mode === "held" || m.mode === "hurled") return this.dressThrownMoon(m, dt);

    if (m.mode === "march") {
      // Slow at first (readable), quicker toward the end.
      m.progress = Math.min(1, (m.age / m.duration) ** 2.1);
      if (m.capture) this.spiral(m, dt);
      else bezier(m.from, m.via, this.center, m.progress, m.holder.position);
      m.size = SIZE_AT_EDGE + (1 - SIZE_AT_EDGE) * (1 - THREE.MathUtils.smoothstep(m.progress, 0.25, 1)) ** 0.9;
      // Far off, it keeps a size you can see (a page; moons are big enough).
      if (m.capture && m.kind === "shot" && camera) {
        const seen = (SEEN_WIDTH_PER_DISTANCE * m.holder.position.distanceTo(camera.position)) / m.body.scale.x;
        const laps = Math.min(1, m.swept / (LAPS * Math.PI * 2));
        const floor = seen * (1 - SEEN_SHRINK_BY_LAST_LAP * laps) * (1 - 0.3 * m.freeze);
        const onOrbit = THREE.MathUtils.smoothstep(m.swept, 0, Math.PI / 2);
        m.size = THREE.MathUtils.lerp(Math.max(m.size, floor), floor, onOrbit);
      }
      if (m.surface && !m.replayed && m.progress >= MOON_REVEAL_AT) {
        m.replayed = true;
        m.surface.replay();
      }
    } else if (m.mode === "saved") {
      // Behind Mjolnir: each holds a place on the path it flew, a little
      // further back, the back ones more loosely (so the string whips on
      // curves). Just caught, it's pulled there from its orbit, slowly at
      // first, like a magnet taking hold.
      m.savedFor += dt;
      const r = this.rescue;
      if (!r) return false;
      const target = this.trailAt(r.time - m.delay, this.pathTarget).add(m.spread);
      this.prevPosition.copy(m.holder.position);
      const pull = THREE.MathUtils.smoothstep(m.savedFor, 0, PULL_S);
      const grip = (TRAIN_GRIP / (1 + TRAIN_GRIP_FALLOFF * m.slot)) * (0.08 + 0.92 * pull);
      m.holder.position.lerp(target, 1 - Math.exp(-grip * dt));
      const moved = this.prevPosition.sub(m.holder.position).negate();
      if (moved.lengthSq() > 1e-6) m.motion.lerp(moved.normalize(), 1 - Math.exp(-dt * 6)).normalize();
    }

    const r = m.holder.position.distanceTo(this.center);
    if ((m.mode === "march" && r < this.shadowRadius * 1.02) || m.age > 240) return false;
    if (m.freeze >= 1) return false;

    if (m.mode === "saved") return this.dressSaved(m, r, dt, camera);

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
    if (m.ember) this.burnEdges(m, r, dt, camera, stretch, squeeze);
    return true;
  }

  /**
   * A falling screenshot's edges: they catch as it nears the disk (a glowing
   * rim, hotter when a hot spot flares) and, once it's circling, burn in
   * from the edges lap by lap, the last of it as it freezes at the ring.
   */
  private burnEdges(
    m: Marcher,
    r: number,
    dt: number,
    camera: THREE.PerspectiveCamera | null,
    stretch: number,
    squeeze: number,
  ) {
    const ember = m.ember!;
    ember.uTime.value += dt;
    const heat = THREE.MathUtils.smoothstep(
      r,
      this.shadowRadius * EMBER_HEAT_TO,
      this.shadowRadius * EMBER_HEAT_FROM,
    );
    const hot = 1 - heat;
    const laps = Math.min(1, m.swept / (LAPS * Math.PI * 2));
    const circling = THREE.MathUtils.smoothstep(m.swept, 0, Math.PI);
    // Just catching before the orbit (a little eaten), then lap by lap.
    const burn = m.capture
      ? 0.03 * hot + circling * EMBER_BURN_BY_RING * laps ** 1.2 + EMBER_BURN_FROZEN * m.freeze
      : 0.03 * hot + EMBER_BURN_BY_RING * THREE.MathUtils.smoothstep(m.progress, 0.6, 1);
    ember.uBurn.value = burn;
    ember.uGlow.value = hot * (0.75 + 0.5 * this.flaring());
    this.setRimWidth(m, camera, stretch, squeeze);
  }

  /** The rim at least EMBER_RIM_PX across on screen (page-height units), so a far page still shows it. */
  private setRimWidth(m: Marcher, camera: THREE.PerspectiveCamera | null, stretch: number, squeeze: number) {
    if (!camera || !m.ember) return;
    const distance = Math.max(1, m.holder.position.distanceTo(camera.position));
    // The page's smaller side on screen (it's stretched one way, squeezed the other).
    const side = m.body.scale.y * m.size * Math.min(stretch, squeeze);
    const viewHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const px = (side / viewHeight) * (typeof window !== "undefined" ? window.innerHeight : 900);
    m.ember.uBand.value = THREE.MathUtils.clamp(EMBER_RIM_PX / Math.max(1, px), 0.025, 0.2);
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
    // LAPS turns round the hole, sinking as it goes, to the ring.
    const laps = Math.min(1, m.swept / (LAPS * Math.PI * 2));
    const ring = this.shadowRadius * RING_RADIUS;
    const radius = m.orbitRadius - (m.orbitRadius - ring) * laps ** 1.2;
    // Faster inward (Kepler), then held back on the last stretch, and
    // almost still once it's at the ring, where it reddens and fades.
    if (laps >= 1) m.freeze = Math.min(1, m.freeze + dt / FREEZE_S);
    const held = (1 - 0.85 * THREE.MathUtils.smoothstep(laps, 0.85, 1)) * (1 - m.freeze);
    const pace = 1 + (ORBIT_PACE - 1) * THREE.MathUtils.smoothstep(m.swept, 0, Math.PI);
    const turn = m.orbitSpeed * pace * (m.orbitRadius / radius) ** 1.5 * held * this.orbitCalm * dt;
    m.swept += turn;
    m.orbitAngle += turn;
    this.orbitPoint(radius, m.orbitAngle, m.orbitHeight * (1 - laps) ** 2, m.holder.position);
  }

  /**
   * A saved page: pulled off its orbit, stretched along its way and still
   * reddened, it heals as it follows Mjolnir, so it's crisp by the time it
   * reaches the camera; it keeps a size you can see while far off, flutters
   * like paper in a slipstream, less as it passes close (to be read), and
   * fades right at the camera.
   */
  private dressSaved(m: Marcher, r: number, dt: number, camera: THREE.PerspectiveCamera | null): boolean {
    const heal = THREE.MathUtils.smoothstep(m.savedFor, 0, HEAL_S);
    const toCamera = camera ? m.holder.position.distanceTo(camera.position) : Infinity;
    if (camera) m.size = Math.max(1, (SEEN_WIDTH_PER_DISTANCE * toCamera) / m.body.scale.x);

    const stretch = 1 + 2.2 * (1 - heal) ** 2;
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
    // Leaving into deep space: the string fades out as it goes.
    const leaving = this.rescue?.phase === "exit" && this.rescue.exitAway ? this.rescue.phaseTime - m.delay : -1;
    const awayFade = leaving < 0 ? 1 : 1 - THREE.MathUtils.smoothstep(leaving, EXIT_S * 0.45, EXIT_S);
    const redden = Math.max(
      1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.3, this.shadowRadius * 3.5),
      (1 - heal) * 0.6,
    );
    const bright = (0.35 + 0.65 * fade) * (0.55 + 0.45 * heal);
    // Still in the disk's warm light while near it.
    const warm = 1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.5, this.shadowRadius * 6);
    m.materials.forEach((material, i) => {
      material.opacity = fade * m.fadeOut * nearFade * awayFade;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (!color) return;
      color.copy(m.baseColors[i]).lerp(RED, redden * 0.85).multiplyScalar(bright);
      color.multiply(this.tint.setRGB(1, 1, 1).lerp(WARM, warm * 0.6)).multiplyScalar(1 + warm * 0.45);
    });
    // Its embers go out as it's pulled clear, and the burned edges heal back.
    if (m.ember) {
      m.ember.uTime.value += dt;
      m.ember.uBurn.value = m.burnAtCatch * (1 - heal);
      m.ember.uGlow.value = 1 - THREE.MathUtils.smoothstep(m.savedFor, 0, HEAL_S * 0.5);
      this.setRimWidth(m, camera, stretch, squeeze);
    }
    return true;
  }

  /** Slows the rescue's clock (some rescues) while the string passes close to the camera. */
  private updateSlowBeat(dt: number, camera: THREE.PerspectiveCamera | null) {
    const r = this.rescue;
    if (!r) return;
    let target = 1;
    if (r.slow < 0.9) r.slowFor += dt;
    if (r.slowBeat && r.phase === "exit" && camera && r.slowFor < SLOW_BEAT_MAX_S) {
      let nearest = Infinity;
      for (const m of this.marchers) {
        if (m.mode === "saved") {
          nearest = Math.min(nearest, m.holder.position.distanceTo(camera.position));
        }
      }
      target = SLOWEST_BEAT + (1 - SLOWEST_BEAT) * THREE.MathUtils.smoothstep(nearest, 45, 260);
    }
    r.slow += (target - r.slow) * (1 - Math.exp(-dt * 3));
  }

  /**
   * Lightning flickering from Mjolnir to the first page, and from it to the
   * next: towing them; and a crack to a page as it's caught.
   */
  private updateTow(dt: number) {
    const r = this.rescue;
    const hammer = this.hammer;
    if (r && r.zapLife > 0) r.zapLife -= dt;
    const moonHeld = r?.moon && (r.phase === "approach" || r.phase === "windup") ? [r.moon.target] : null;
    const leaders = moonHeld
      ? moonHeld
      : r && (r.phase === "corral" || r.phase === "exit")
        ? this.marchers
            .filter((m) => m.mode === "saved" && m.slot < 2 && m.savedFor > PULL_S * 0.6)
            .sort((a, b) => a.slot - b.slot)
        : [];
    this.tow.forEach((arc, i) => {
      const zap = i === 2;
      const to = zap ? (r && r.zapLife > 0 ? r.zap?.holder : null) : leaders[i]?.holder;
      const from = i === 1 ? leaders[0]?.holder.position : hammer?.root.position;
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
        const b = to.position;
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
  // It comes in past the camera and joins the orbit, going the disk's way
  // but faster, and circles the hole once, corralling: each page it passes
  // close to is (mostly) pulled off its orbit with a crack of lightning and
  // falls in behind it. Then it breaks away from the side of the hole and
  // brings the string out past the camera. Only pages that were really
  // falling are saved; one already frozen at the ring is lost.

  /** A page it could still catch: circling, not yet held at the ring. */
  private catchable(m: Marcher) {
    return (
      m.mode === "march" &&
      m.kind === "shot" &&
      !!m.capture &&
      m.age / m.duration >= ORBIT_FROM &&
      m.swept < LAPS * Math.PI * 2 * 0.95 &&
      m.freeze === 0
    );
  }

  /** A moon it could still save: circling, not yet held at the ring. */
  private catchableMoon(m: Marcher) {
    return (
      m.mode === "march" &&
      m.kind === "moon" &&
      !!m.capture &&
      m.age / m.duration >= ORBIT_FROM &&
      m.swept < LAPS * Math.PI * 2 * 0.85 &&
      m.freeze === 0
    );
  }

  private pagesToSave() {
    return this.marchers.filter((m) => this.catchable(m)).length >= RESCUE_MIN_IN_ORBIT;
  }

  private moonsToSave() {
    return this.marchers.filter((m) => this.catchableMoon(m));
  }

  /**
   * Whether the visitor can summon Mjolnir now: after "all is lost" has
   * had its moment, with pages (or a moon) circling to save, and Mjolnir free.
   */
  get canSummon(): boolean {
    const hammer = this.hammer;
    return (
      this.active &&
      !this.engaged &&
      !this.rescue &&
      !!this.lastCamera &&
      !!this.diskNormal &&
      this.storyStage >= 1 &&
      this.sinceLost >= SUMMON_AFTER_LOST_S &&
      !!hammer &&
      hammer.isLoaded &&
      !hammer.isAway &&
      (this.pagesToSave() || this.moonsToSave().length > 0)
    );
  }

  /** The visitor's summons: Mjolnir comes, and keeps rescuing for the rest of the visit (false if it can't now). */
  summon(): boolean {
    if (!this.canSummon || !this.lastCamera) return false;
    if (!this.startRescue(this.lastCamera)) return false;
    this.engaged = true;
    return true;
  }

  /** What it saves next, at random: the pages, or a moon (null when there's nothing yet). */
  private pickWork(): "pages" | "moon" | null {
    const moons = this.moonsToSave().length > 0;
    const pages = this.pagesToSave();
    if (!moons && !pages) return null;
    return moons && (!pages || Math.random() < MOON_RESCUE_SHARE) ? "moon" : "pages";
  }

  /** Off to work from `at`: catches a moon, or plans its lane through the pages (false when there's nothing yet). */
  private goToWork(at: THREE.Vector3, camera: THREE.PerspectiveCamera | null): boolean {
    const r = this.rescue!;
    const work = this.pickWork();
    if (!work) return false;
    r.forMoon = work === "moon";
    r.phase = "approach";
    r.phaseTime = 0;
    r.entry.copy(at);
    if (!(r.forMoon && this.catchMoon(camera))) this.planLane(camera);
    return true;
  }

  /** Where the camera is, as an angle round the hole in the disk's frame. */
  private cameraAngle(camera: THREE.PerspectiveCamera) {
    const rel = this.tmp.copy(camera.position).sub(this.center);
    return Math.atan2(rel.dot(this.diskV), rel.dot(this.diskU));
  }

  /** The way the orbit runs at an angle (the disk's way round). */
  private orbitTangent(angle: number, out: THREE.Vector3) {
    return out.copy(this.diskV).multiplyScalar(Math.cos(angle)).addScaledVector(this.diskU, -Math.sin(angle));
  }

  private startRescue(camera: THREE.PerspectiveCamera): boolean {
    const hammer = this.hammer;
    if (!hammer || !hammer.isLoaded || hammer.isAway || !this.diskNormal) return false;
    if (!this.pickWork()) return false;
    // It holds close in front of us, a little high; the bolts strike far out beyond.
    this.cameraBasis(camera);
    const hover = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this.forward, POSE_DISTANCE)
      .addScaledVector(this.up, POSE_DISTANCE * POSE_LIFT);
    // The bolts strike somewhere different each time: center, left, right, higher or lower (above the Falcon).
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * STRIKE_DISTANCE;
    const halfWidth = halfHeight * camera.aspect;
    const entry = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this.forward, STRIKE_DISTANCE)
      .addScaledVector(this.right, (Math.random() * 2 - 1) * 0.6 * halfWidth)
      .addScaledVector(this.up, (-0.05 + Math.random() * 0.5) * halfHeight);
    if (!hammer.borrow(entry)) return false;
    // Already head first toward us, so it doesn't swing round as it comes.
    hammer.teleport(entry, this.tmp.subVectors(hover, entry));
    hammer.setBorrowHidden(true);
    this.strike(entry, camera);
    this.rescue = this.newRescue("strike", entry, hover);
    return true;
  }

  /** Back for more: in from the distance, off to one side, to wait beside the ship for the next. */
  private continueRescue(camera: THREE.PerspectiveCamera | null): boolean {
    const hammer = this.hammer;
    if (!hammer || !camera) return false;
    // The pages it brought out are saved (restored, past the camera): they're
    // done, not towed on behind it (they'd follow the next rescue's trail).
    for (let i = this.marchers.length - 1; i >= 0; i--) if (this.marchers[i].mode === "saved") this.remove(i);
    this.cameraBasis(camera);
    const side = Math.random() < 0.5 ? -1 : 1;
    const hover = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this.forward, 34)
      .addScaledVector(this.right, side * 9)
      .addScaledVector(this.up, 3);
    const entry = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this.forward, 700)
      .addScaledVector(this.right, side * 520)
      .addScaledVector(this.up, 160);
    hammer.teleport(entry, this.tmp.subVectors(hover, entry));
    hammer.setBorrowHidden(false);
    hammer.setBorrowSpin?.(1);
    this.rescue = this.newRescue("return", entry, hover);
    return true;
  }

  private newRescue(phase: "strike" | "return", entry: THREE.Vector3, hover: THREE.Vector3): NonNullable<BlackHoleInfall["rescue"]> {
    return {
      phase,
      nextCrackle: 0.8,
      poseBlend: 0,
      big: phase === "strike" ? POSE_SCALE : 1,
      moon: null,
      forMoon: false,
      time: 0,
      phaseTime: 0,
      entry,
      hover,
      // Planned when it goes to work (planLane): the pages sink while it waits.
      joinControl: new THREE.Vector3(),
      join: new THREE.Vector3(),
      radius: 0,
      joinAngle: 0,
      swept: 0,
      omega: (Math.PI * 2) / CORRAL_LAP_S,
      missed: new Set(),
      caught: 0,
      exitFrom: new THREE.Vector3(),
      exitControl: new THREE.Vector3(),
      exit: new THREE.Vector3(),
      exitAway: false,
      trail: [{ t: 0, at: entry.clone() }],
      longest: 0,
      zap: null,
      zapLife: 0,
      slowBeat: Math.random() < SLOW_BEAT_SHARE,
      slow: 1,
      slowFor: 0,
      // The first rescue of a visit ends with "never lose hope".
      story: this.storyStage < 3,
    };
  }

  // ── Saving a moon ─────────────────────────────────────────────
  //
  // Lightning catches it as Mjolnir leaves its hover, and holds it. Mjolnir
  // flies to it and circles it, faster and faster, dragging it toward us,
  // while it spins up and wobbles (its axis precessing: gyration) and
  // swings against the pull. Once it's at speed, it lets go the moment it's
  // swinging the right way, and the moon flies back out toward where the
  // real one is in the solar system.

  /** Catches a moon (picked at random) and plans this throw, each a little different. */
  private catchMoon(camera: THREE.PerspectiveCamera | null): boolean {
    const r = this.rescue!;
    const moons = this.moonsToSave();
    if (moons.length === 0 || !camera) return false;
    const target = moons[Math.floor(Math.random() * moons.length)];
    target.mode = "held";
    const hold = target.holder.position.clone();
    const geometry = target.body.geometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const moonRadius = (geometry.boundingSphere?.radius ?? 1) * target.body.scale.x * 0.7;
    // Hauled right out of the hole to near us: off to one side, above the
    // ship, about a dozen of its own widths away (big on screen).
    this.cameraBasis(camera);
    const pull = camera.position
      .clone()
      .addScaledVector(this.forward, moonRadius * (12 + Math.random() * 5))
      .addScaledVector(this.right, (Math.random() < 0.5 ? -1 : 1) * moonRadius * (3.6 + Math.random() * 2))
      .addScaledVector(this.up, moonRadius * (0.6 + Math.random() * 1.4));
    // Its plane: open to the camera, tilted a random amount, so the circle reads.
    const normal = this.forward
      .clone()
      .negate()
      .lerp(this.tmp.randomDirection(), 0.2 + Math.random() * 0.5)
      .normalize();
    const a = new THREE.Vector3().crossVectors(normal, this.up).normalize();
    if (a.lengthSq() < 1e-6) a.copy(this.right);
    const b = new THREE.Vector3().crossVectors(normal, a).normalize();
    const home = new THREE.Vector3();
    (target.source as THREE.Object3D).getWorldPosition(home);
    home.sub(hold).normalize();
    r.moon = {
      target,
      hold,
      pull,
      a,
      b,
      way: Math.random() < 0.5 ? 1 : -1,
      radiusShare: 0.1 + Math.random() * 0.07,
      minRadius: moonRadius * 1.8,
      windS: MOON_WIND_MIN_S + Math.random() * (MOON_WIND_MAX_S - MOON_WIND_MIN_S),
      spinTop: MOON_SPIN_MIN + Math.random() * (MOON_SPIN_MAX - MOON_SPIN_MIN),
      swing: 0.5 + Math.random() * 0.9,
      angle: Math.random() * Math.PI * 2,
      spin: 0,
      spinAxis: new THREE.Vector3().randomDirection(),
      precessAxis: new THREE.Vector3().randomDirection(),
      precess: 0,
      home,
      pathFrom: pull.clone(),
      // Hugs the moon, not Mjolnir's circle: that circle sits near the camera and a tube that wide fills the screen.
      pathRadius: moonRadius * PATH_HUG,
      speed: MOON_HURL_SPEED * (1 + Math.random() * 0.6),
      boost: 0.5 + Math.random(),
      released: false,
      after: new THREE.Vector3(),
      settle: new THREE.Vector3(),
      settleLeft: 0,
    };
    r.zap = target;
    r.zapLife = ZAP_S;
    return true;
  }

  /** Where Mjolnir is on its circle round the held moon, and where the moon swings to (against it). */
  private windupPoints(mt: MoonThrow, u: number, at: THREE.Vector3) {
    // Out of the hole on an easing curve: slow to break free, fast across, settling near us.
    const center = this.tmp.copy(mt.hold).lerp(mt.pull, THREE.MathUtils.smootherstep(Math.min(1, u * 1.15), 0, 1));
    const away = this.lastCamera ? center.distanceTo(this.lastCamera.position) : 0;
    const radius = Math.max(mt.minRadius, away * mt.radiusShare) * (1 - 0.25 * u);
    const c = Math.cos(mt.angle);
    const s = Math.sin(mt.angle);
    at.copy(center).addScaledVector(mt.a, c * radius).addScaledVector(mt.b, s * radius);
    // The moon swings round against it, wider as it picks up speed (a hammer thrower's lean).
    const lean = radius * (0.06 + 0.3 * u * mt.swing);
    mt.target.holder.position.copy(center).addScaledVector(mt.a, -c * lean).addScaledVector(mt.b, -s * lean);
  }

  /** A held or hurled moon: healing, spinning (its axis precessing), flying home and fading. */
  private dressThrownMoon(m: Marcher, dt: number): boolean {
    const mt = this.rescue?.moon?.target === m ? this.rescue.moon : null;
    if (m.mode === "held" && !mt) {
      // Its rescue was called off: it drifts away and fades.
      m.mode = "hurled";
      m.velocity.set(0, 0, 0);
    }
    if (m.mode === "hurled") {
      m.flying += dt;
      m.holder.position.addScaledVector(m.velocity, dt);
      if (m.flying > MOON_FLIGHT_S) return false;
    }
    // Healing: its size and colors back, unstretched.
    m.size += (Math.max(m.size, 0.7) - m.size) * (1 - Math.exp(-dt * 0.8));
    m.holder.quaternion.identity();
    m.holder.scale.setScalar(m.size);
    // Spinning up, and the axis wanders (precesses), more as it speeds up.
    const pace = mt ? THREE.MathUtils.clamp(mt.spin / 40, 0, 1) : 1;
    if (mt) {
      mt.precess += dt * (0.8 + 3 * pace);
      const axis = this.tmp.copy(mt.spinAxis).applyAxisAngle(mt.precessAxis, mt.precess).normalize();
      this.wobbleQuat.setFromAxisAngle(axis, mt.spin);
      m.body.quaternion.copy(this.wobbleQuat);
    } else {
      m.body.rotateY(dt * 6);
    }
    const fade = m.mode === "hurled" ? 1 - THREE.MathUtils.smoothstep(m.flying, MOON_FLIGHT_S * 0.55, MOON_FLIGHT_S) : 1;
    const heal = m.mode === "hurled" ? 1 : THREE.MathUtils.clamp(pace * 1.5, 0, 1);
    m.materials.forEach((material, i) => {
      material.opacity = fade;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (color) color.copy(m.baseColors[i]).lerp(RED, (1 - heal) * 0.5);
    });
    return true;
  }

  /**
   * Its lane: through the middle of where they're circling now. It joins a
   * little before the camera's side of the hole, so its lap starts in view.
   */
  private planLane(camera: THREE.PerspectiveCamera | null) {
    const r = this.rescue!;
    const circling = this.marchers.filter((m) => this.catchable(m));
    if (circling.length > 0) {
      r.radius =
        circling.reduce((sum, m) => sum + this.tmp.copy(m.holder.position).sub(this.center).length(), 0) /
        circling.length;
    }
    if (camera) r.joinAngle = this.cameraAngle(camera) - 0.8;
    this.orbitPoint(r.radius, r.joinAngle, 0, r.join);
    r.joinControl.copy(r.join).addScaledVector(this.orbitTangent(r.joinAngle, this.tmp), -r.radius * 0.7);
  }

  /** Three bolts strike, one after another, out of the sky round `center` and meeting there; a blaze of light where they meet. */
  private strike(center: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    this.cameraBasis(camera);
    const span = center.distanceTo(camera.position) * 0.5;
    this.skyBolts.forEach((bolt, i) => {
      const which = Math.floor(i / STRIKE_STRANDS);
      // From the upper left, above and the upper right (out of the sky), not quite even.
      const a = Math.PI / 2 + (which - 1) * 0.95 + (Math.random() - 0.5) * 0.35;
      bolt.to.copy(center);
      bolt.from
        .copy(center)
        .addScaledVector(this.right, Math.cos(a) * span)
        .addScaledVector(this.up, Math.sin(a) * span * 0.75)
        .addScaledVector(this.forward, (Math.random() - 0.3) * span * 0.4);
      bolt.delay = which * STRIKE_GAP_S;
      bolt.lead = i % STRIKE_STRANDS === 0;
      bolt.life = STRIKE_S - bolt.delay + 0.2;
      bolt.rejag = 0;
    });
    this.onFlash?.(0.6);
    this.strikeGlow.position.copy(center);
    this.strikeGlowLife = STRIKE_S + 0.7;
  }

  private updateStrikeGlow(dt: number) {
    const glow = this.strikeGlow;
    if (this.strikeGlowLife <= 0) {
      glow.visible = false;
      return;
    }
    this.strikeGlowLife -= dt;
    const age = STRIKE_S + 0.7 - this.strikeGlowLife;
    // Builds with each bolt, throbbing, and fades as it flies out of it.
    const grow = Math.min(1, age / (STRIKE_GAP_S * STRIKE_BOLTS + 0.15));
    const size = this.lastCamera ? glow.position.distanceTo(this.lastCamera.position) * 0.1 : 140;
    glow.scale.setScalar(size * (0.35 + 0.65 * grow) * (1 + 0.12 * Math.sin(age * 45)));
    glow.material.opacity = Math.min(1, this.strikeGlowLife / 0.6) * (0.85 + 0.15 * Math.random());
    glow.visible = true;
  }

  private updateSkyBolts(dt: number) {
    for (const bolt of this.skyBolts) {
      if (bolt.delay > 0) {
        // Waiting its turn; the lead strand of each bolt flashes the view as it strikes.
        bolt.delay -= dt;
        bolt.line.visible = false;
        if (bolt.delay <= 0 && bolt.lead) this.onFlash?.(0.6);
        continue;
      }
      if (bolt.life <= 0) {
        bolt.line.visible = false;
        continue;
      }
      bolt.life -= dt;
      // Flickering: on most frames, not all.
      bolt.line.visible = bolt.life > 0 && Math.random() > 0.2;
      bolt.rejag -= dt;
      if (bolt.rejag <= 0) {
        bolt.rejag = 0.06;
        const jag = bolt.from.distanceTo(bolt.to) * 0.09;
        for (let p = 0; p < SKY_BOLT_POINTS; p++) {
          const t = p / (SKY_BOLT_POINTS - 1);
          this.tmp.copy(bolt.from).lerp(bolt.to, t);
          this.tmp2.randomDirection().multiplyScalar(jag * Math.sin(Math.PI * t) * Math.random());
          this.tmp.add(this.tmp2);
          bolt.positions.set([this.tmp.x, this.tmp.y, this.tmp.z], p * 3);
        }
        (bolt.line.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      }
      (bolt.line.material as THREE.LineBasicMaterial).opacity = Math.min(1, bolt.life / 0.15);
    }
  }

  /** The throw's path: forming out from the moon through the wind-up; after the throw, a surge and it fades. */
  private updatePath(dt: number) {
    const r = this.rescue;
    const mt = r?.moon ?? null;
    const uniforms = this.pathUniforms;
    uniforms.uTime.value += dt;
    let opacity = 0;
    if (mt && r && r.phase === "windup" && !mt.released) {
      const u = Math.min(1, r.phaseTime / mt.windS);
      uniforms.uReach.value = THREE.MathUtils.smoothstep(u, PATH_FROM, PATH_FULL);
      uniforms.uPace.value = 1 + 3 * u * u;
      opacity = THREE.MathUtils.smoothstep(u, PATH_FROM - 0.05, PATH_FROM + 0.1);
      this.path.position.copy(mt.pathFrom);
      this.path.quaternion.setFromUnitVectors(Z_AXIS, mt.home);
      this.path.scale.set(mt.pathRadius, mt.pathRadius, PATH_LENGTH);
    }
    if (this.pathLinger > 0) {
      // Thrown: a surge runs down it, and it fades.
      this.pathLinger -= dt;
      uniforms.uReach.value = 1;
      if (uniforms.uSurge.value >= 0) uniforms.uSurge.value += dt * 0.7;
      opacity = Math.max(0, this.pathLinger / PATH_LINGER_S);
      if (this.pathLinger <= 0) uniforms.uSurge.value = -1;
    }
    uniforms.uOpacity.value = opacity;
    this.path.visible = opacity > 0.001;
  }

  /** Where Mjolnir was at time t of the rescue (its trail; the string follows it). */
  private trailAt(t: number, out: THREE.Vector3) {
    const trail = this.rescue!.trail;
    if (t <= trail[0].t) return out.copy(trail[0].at);
    let lo = 0;
    let hi = trail.length - 1;
    if (t >= trail[hi].t) return out.copy(trail[hi].at);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (trail[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = trail[lo];
    const b = trail[hi];
    return out.copy(a.at).lerp(b.at, (t - a.t) / Math.max(1e-6, b.t - a.t));
  }

  /** On its lap: any page close enough is (mostly) caught and joins the string. */
  private corral(at: THREE.Vector3) {
    const r = this.rescue!;
    const reach = this.shadowRadius * CATCH_DISTANCE;
    for (const m of this.marchers) {
      if (r.caught >= RESCUE_MAX_SAVED) return;
      if (!this.catchable(m) || r.missed.has(m)) continue;
      if (m.holder.position.distanceTo(at) > reach) continue;
      if (Math.random() > CATCH_CHANCE) {
        r.missed.add(m);
        continue;
      }
      m.mode = "saved";
      m.slot = r.caught;
      m.delay = (r.caught + 1) * TRAIN_GAP_S;
      m.savedFor = 0;
      m.burnAtCatch = m.ember?.uBurn.value ?? 0;
      m.spread
        .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .multiplyScalar(this.shadowRadius * 0.08);
      m.motion.subVectors(at, m.holder.position).normalize();
      r.caught += 1;
      r.zap = m;
      r.zapLife = ZAP_S;
    }
  }

  /** Breaks away from its lap toward the camera, on past one side of it (clear of the Falcon). */
  private beginExit(at: THREE.Vector3, angle: number, camera: THREE.PerspectiveCamera | null) {
    const r = this.rescue!;
    r.phase = "exit";
    r.phaseTime = 0;
    r.longest = (r.caught + 1) * TRAIN_GAP_S;
    // The string thins out as it nears the camera.
    for (const m of this.marchers) if (m.mode === "saved") m.spread.multiplyScalar(0.02);
    r.exitFrom.copy(at);
    r.exitControl.copy(at).addScaledVector(this.orbitTangent(angle, this.tmp), r.radius * 1.1);
    if (camera) {
      // A different way out each time: past the camera at any angle round it
      // (but not down through the Falcon), or off into deep space to one side.
      this.cameraBasis(camera);
      r.exitAway = Math.random() < EXIT_AWAY_SHARE;
      if (r.exitAway) {
        const side = Math.random() < 0.5 ? -1 : 1;
        r.exit
          .copy(camera.position)
          .addScaledVector(this.forward, 250 + Math.random() * 300)
          .addScaledVector(this.right, side * (600 + Math.random() * 300))
          .addScaledVector(this.up, -50 + Math.random() * 400);
      } else {
        const a = THREE.MathUtils.degToRad(-35 + Math.random() * 250);
        const reach = 16 + Math.random() * 20;
        r.exit
          .copy(camera.position)
          .addScaledVector(this.right, Math.cos(a) * reach)
          .addScaledVector(this.up, Math.sin(a) * reach * 0.7)
          .addScaledVector(this.forward, -60);
      }
    } else {
      r.exit.copy(at);
    }
  }

  /** The way out, `s` seconds after it breaks away: past the camera, then on. */
  private exitPath(s: number, out: THREE.Vector3) {
    const r = this.rescue!;
    const u = Math.max(0, s) / EXIT_S;
    const f = u <= 1 ? 1 - (1 - u) ** 1.4 : 1 + 0.35 * (u - 1);
    if (f <= 1) return bezier(r.exitFrom, r.exitControl, r.exit, f, out);
    const tangent = this.tmp.subVectors(r.exit, r.exitControl).multiplyScalar(2);
    return out.copy(r.exit).addScaledVector(tangent, f - 1);
  }

  private updateRescue(dt: number, camera: THREE.PerspectiveCamera | null, active: boolean) {
    const r = this.rescue!;
    const hammer = this.hammer;
    r.time += dt;
    r.phaseTime += dt;
    const done =
      (r.phase === "exit" && r.phaseTime > EXIT_S + r.longest + 3) || (r.phase === "hurl" && r.phaseTime > 4);
    const notYetAtWork =
      r.phase === "strike" ||
      r.phase === "arrive" ||
      r.phase === "pose" ||
      r.phase === "plea" ||
      r.phase === "return" ||
      (r.phase === "approach" && !r.moon);
    const stuck = r.phaseTime > 60 && r.phase !== "return";
    if (done || stuck || !hammer || !hammer.isLoaded || (!active && notYetAtWork)) {
      // Summoned: it keeps at it for the rest of the visit.
      if (done && active && this.engaged && hammer?.isLoaded && this.continueRescue(camera)) return;
      hammer?.release();
      this.rescue = null;
      return;
    }
    if (camera) this.cameraBasis(camera);
    const at = this.tmp2;
    if (r.phase === "strike") {
      // Hidden, far out, while the bolts strike where it will come from.
      at.copy(r.entry);
      if (r.phaseTime >= STRIKE_S) {
        r.phase = "arrive";
        r.phaseTime = 0;
        hammer.setBorrowHidden(false);
        hammer.setBorrowSpin?.(ENTRY_SPIN);
        hammer.flare?.(1.6);
      }
    } else if (r.phase === "arrive") {
      // Out of the strike, head first, spinning hard, braking close in front of us.
      const u = Math.min(1, r.phaseTime / ARRIVE_S);
      at.copy(r.entry).lerp(r.hover, 1 - (1 - u) ** 3);
      hammer.setBorrowSpin?.(1 + (ENTRY_SPIN - 1) * (1 - u) ** 2);
      if (u >= 1) {
        // (No blaze of glow here: this close, and this big, it would white out the view.)
        r.phase = "pose";
        r.phaseTime = 0;
      }
    } else if (r.phase === "pose" || r.phase === "plea") {
      // Turned up into a cross, facing us, hovering; the ship asks once it's still.
      at.copy(r.hover).addScaledVector(this.up, Math.sin(r.time * 2) * 0.25);
      if (r.phase === "plea") this.crackle(r, at, dt, POSE_DISTANCE / 34);
      if (r.phase === "pose" && r.phaseTime >= POSE_S) {
        r.phase = "plea";
        r.phaseTime = 0;
        // The ship asks for its help.
        this.onStory?.("mjolnir");
        if (this.storyStage < 2) this.storyStage = 2;
      } else if (r.phase === "plea" && r.phaseTime >= PLEA_S && !this.goToWork(at, camera)) {
        // Nothing to save yet: it waits here.
        r.phase = "return";
        r.phaseTime = RETURN_S;
        r.entry.copy(r.hover);
      }
    } else if (r.phase === "return") {
      // In from the distance to beside the ship; it waits there, crackling, till there's something to save.
      const u = Math.min(1, r.phaseTime / RETURN_S);
      at.copy(r.entry).lerp(r.hover, 1 - (1 - u) ** 3);
      if (u >= 1) {
        at.addScaledVector(this.up, Math.sin(r.time * 2.2) * 0.6);
        this.crackle(r, at, dt, 1);
        this.goToWork(at, camera);
      }
    } else if (r.phase === "approach" && r.moon) {
      // Out to the held moon, to the start of its circle.
      const mt = r.moon;
      const u = Math.min(1, r.phaseTime / APPROACH_S);
      this.windupPoints(mt, 0, this.pathTarget);
      at.copy(r.entry).lerp(this.pathTarget, 1 - (1 - u) ** 1.6);
      if (u >= 1) {
        r.phase = "windup";
        r.phaseTime = 0;
      }
    } else if (r.phase === "windup") {
      // Round and round it, faster and faster; it lets go when the moon swings the right way.
      const mt = r.moon!;
      const u = Math.min(1, r.phaseTime / mt.windS);
      const omega = 1.2 + (mt.spinTop - 1.2) * u ** 1.6;
      mt.angle += omega * mt.way * dt;
      mt.spin += dt * (0.6 + 14 * u * u);
      this.windupPoints(mt, u, at);
      // The moon's way round (it swings against Mjolnir): the tangent at its spot.
      const tangent = this.tmp
        .copy(mt.a)
        .multiplyScalar(Math.sin(mt.angle))
        .addScaledVector(mt.b, -Math.cos(mt.angle))
        .multiplyScalar(mt.way);
      const aimed = tangent.dot(mt.home) > 0.6;
      if (u >= 1 && (aimed || r.phaseTime > mt.windS + 3)) {
        const moon = mt.target;
        moon.mode = "hurled";
        moon.flying = 0;
        // Thrown home, straight down the path it was shown.
        moon.velocity.copy(mt.home).multiplyScalar(mt.speed);
        // ...from a little off it (it swings against Mjolnir): drawn onto its line.
        mt.settle.subVectors(mt.pathFrom, moon.holder.position);
        mt.settle.addScaledVector(mt.home, -mt.settle.dot(mt.home));
        mt.settleLeft = MOON_SETTLE_S;
        this.pathUniforms.uSurge.value = 0;
        this.pathLinger = PATH_LINGER_S;
        mt.released = true;
        mt.after.copy(tangent).negate().addScaledVector(mt.home, -0.3).normalize();
        r.zap = moon;
        r.zapLife = ZAP_S;
        r.phase = "hurl";
        r.phaseTime = 0;
      }
    } else if (r.phase === "hurl") {
      // Spent, it flies off the other way and is gone.
      const mt = r.moon!;
      // It picks up speed for a moment as it goes (some throws more than others).
      mt.target.velocity.multiplyScalar(1 + dt * mt.boost * 0.25);
      if (mt.settleLeft > 0) {
        const step = Math.min(dt, mt.settleLeft);
        mt.target.holder.position.addScaledVector(mt.settle, step / MOON_SETTLE_S);
        mt.settleLeft -= step;
      }
      at.copy(hammer.root.position).addScaledVector(mt.after, dt * 60 * (1 + r.phaseTime));
      if (r.story && this.storyStage === 2 && r.phaseTime >= 1.2) this.tell(3, "hope");
      if (r.phaseTime > 2.5) hammer.setBorrowHidden(true);
    } else if (r.phase === "approach") {
      // From beside the ship, joining the orbit already moving its way.
      const u = Math.min(1, r.phaseTime / APPROACH_S);
      bezier(r.entry, r.joinControl, r.join, u ** 1.3, at);
      if (u >= 1) {
        r.phase = "corral";
        r.phaseTime = 0;
      }
    } else if (r.phase === "corral") {
      // Round the hole, weaving a little across the lane to sweep it.
      r.swept += r.omega * dt;
      const angle = r.joinAngle + r.swept;
      this.orbitPoint(r.radius * (1 + 0.12 * Math.sin(r.swept * 3)), angle, 0, at);
      this.corral(at);
      // Breaks away once round, from the side of the hole (not from behind
      // it, straight at us, through the black), or sooner when it's full.
      const fromCamera = camera ? Math.abs(Math.cos(angle - this.cameraAngle(camera))) : 0;
      const lapDone = r.swept >= Math.PI * 2 && fromCamera < 0.6;
      const full = r.caught >= RESCUE_MAX_SAVED && r.swept >= Math.PI && fromCamera < 0.6;
      if (lapDone || full || r.swept >= Math.PI * 2.8) this.beginExit(at, angle, camera);
    } else {
      this.exitPath(r.phaseTime, at);
      if (r.story && this.storyStage === 2 && r.caught > 0 && r.phaseTime >= STORY_HOPE_AT_S) this.tell(3, "hope");
      if (r.phaseTime > EXIT_S + 1.5) hammer.setBorrowHidden(true);
    }
    hammer.root.position.copy(at);
    // Where it's been, for the string to follow (kept as long as the string is).
    r.trail.push({ t: r.time, at: at.clone() });
    const keep = (RESCUE_MAX_SAVED + 2) * TRAIN_GAP_S + 1;
    while (r.trail.length > 2 && r.trail[1].t < r.time - keep) r.trail.shift();
    // Big enough to see from afar (it's only about a ship's length); flying
    // in, less so, so it grows as it comes.
    // (its glow and lightning find it; the hammer itself stays small by the disk).
    const posing = r.phase === "pose" || r.phase === "plea";
    const summoning = posing || r.phase === "strike" || r.phase === "arrive";
    r.big = THREE.MathUtils.damp(r.big, summoning ? POSE_SCALE : 1, 1.2, dt);
    if (camera) {
      const away = at.distanceTo(camera.position);
      hammer.setBorrowScale(Math.max(r.big, summoning ? away / 250 : away / 60));
    }
    // The cross: head up, handle down, broadside to us; eased in, and out as it goes to work.
    r.poseBlend = THREE.MathUtils.damp(r.poseBlend, posing ? 1 : 0, posing ? 2.2 : 4, dt);
    if (camera && r.poseBlend > 0.001) {
      this.poseBasis.makeBasis(this.right, this.tmp.crossVectors(this.up, this.right), this.up);
      this.pose.setFromRotationMatrix(this.poseBasis);
      hammer.setBorrowPose?.(this.pose, r.poseBlend, POSE_ROLL);
    } else {
      hammer.setBorrowPose?.(null, 0);
    }
  }

  /** Now and then, lightning from it to a point round it (`scale`: how far, relative to beside the ship). */
  private crackle(r: NonNullable<BlackHoleInfall["rescue"]>, at: THREE.Vector3, dt: number, scale: number) {
    r.nextCrackle -= dt;
    if (r.nextCrackle > 0) return;
    r.nextCrackle = 1 + Math.random() * 1.2;
    const a = Math.random() * Math.PI * 2;
    this.hammer?.strikeAt?.(
      this.pathTarget
        .copy(at)
        .addScaledVector(this.right, Math.cos(a) * (6 + Math.random() * 6) * scale)
        .addScaledVector(this.up, Math.sin(a) * (4 + Math.random() * 5) * scale),
    );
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
    for (const bolt of this.skyBolts) {
      bolt.line.geometry.dispose();
      (bolt.line.material as THREE.Material).dispose();
    }
    this.path.geometry.dispose();
    (this.path.material as THREE.Material).dispose();
    this.strikeGlow.material.map?.dispose();
    this.strikeGlow.material.dispose();
    if (this.rescue) this.hammer?.release();
    this.rescue = null;
    while (this.marchers.length) this.remove(this.marchers.length - 1);
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.planeGeometry.dispose();
    this.group.removeFromParent();
  }
}
