import type * as THREE from "three";

type ThreeModule = typeof import("three");

/**
 * HD-12: the freighter that now and then flies past over whatever scene is
 * showing, in the quick peek and the slow tour. It is the same ship model the
 * Universe flies (loaded late, a few seconds after the first scene shows, and
 * shared with the Universe through the browser cache). If the model can't be
 * loaded, an original ship built from plain geometry stands in (buildShip).
 *
 * It has its own small scene, camera and renderer, drawing on its own
 * transparent canvas laid over the scene layer, so no scene had to change.
 * That canvas sits outside the toned layer: the ship keeps its own colors
 * and its blue engine whatever tone the scene is in. It only draws while a
 * pass is flying (or its last laser bolts are still in the air).
 *
 * Now and then a pass fires a burst or two of red laser bolts from the
 * front of the ship, straight along its heading.
 */

export interface Flyby {
  /** Starts loading the ship model (once); passes wait until it is in. */
  preload(): void;
  /**
   * Starts a pass now, unless one is already flying or the ship isn't ready.
   * `lasers` forces the pass to fire (true) or not (false); left out, it's by chance.
   */
  launch(options?: { lasers?: boolean; kind?: PassKind }): void;
  /**
   * An attack run on a point on screen (x and y from -1 to 1, as three.js
   * projects them): the ship comes in over the viewer's shoulder toward it,
   * holding its fire for fireAt(), then banks away. Replaces a pass that is
   * flying. False if the ship isn't loaded yet.
   */
  attack(target: { x: number; y: number }): boolean;
  /**
   * A burst aimed at a point on screen, landing in `arriveIn` seconds with a
   * flash. From the ship's guns while it is in view; otherwise from just off
   * screen below the viewer, as if it were out of sight.
   */
  fireAt(target: { x: number; y: number }, arriveIn: number, bolts: number): void;
  /**
   * The ship's footprint on screen now: the corners of its hull's box,
   * projected (-1..1 across, as three.js projects), and its center; null
   * between passes or while it is behind the viewer.
   */
  readonly onScreen: {
    x: number;
    y: number;
    corners: Array<{ x: number; y: number }>;
    /** The engines, and a point a ship length behind them (null if behind the viewer). */
    engine: { x: number; y: number } | null;
    tail: { x: number; y: number } | null;
  } | null;
  /** Whether a pass is on screen. */
  readonly flying: boolean;
  /**
   * Whether the ship is close enough to draw in front of the page's text
   * (its canvas is raised over the content then, and lowered under it again
   * as the ship pulls away), so it seems to fly over the text and then behind it.
   */
  readonly inFront: boolean;
  /** For checking flight paths in the browser: where the ship is and what it's doing, or null between passes. */
  readonly debug: { position: THREE.Vector3; comingBack: boolean; brokeAway: boolean } | null;
  update(dt: number): void;
  /** Draws the ship on its canvas (and clears it once a pass is over). */
  render(): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** The stand-in ship, about 6 units across, nose along -Z. */
function buildShip(THREE: ThreeModule) {
  const ship = new THREE.Group();
  const hullMaterial = new THREE.MeshStandardMaterial({ color: "#b9b6ae", roughness: 0.72, metalness: 0.25, flatShading: true });
  const panelMaterial = new THREE.MeshStandardMaterial({ color: "#8f8b83", roughness: 0.8, metalness: 0.2, flatShading: true });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: "#4b4944", roughness: 0.9, metalness: 0.3, flatShading: true });
  const rustMaterial = new THREE.MeshStandardMaterial({ color: "#8a5a3c", roughness: 0.95, metalness: 0.1, flatShading: true });

  // The disc: a low, wide hull, slightly domed top and bottom.
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.1, 0.55, 40, 1), hullMaterial);
  ship.add(disc);
  for (const side of [1, -1]) {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.9, 40, 8, 0, Math.PI * 2, 0, Math.PI / 2), hullMaterial);
    dome.scale.set(1, 0.16, 1);
    dome.rotation.x = side === 1 ? 0 : Math.PI;
    dome.position.y = side * 0.27;
    ship.add(dome);
  }
  // A ring of darker trim round the rim, and raised plating on top.
  const rim = new THREE.Mesh(new THREE.TorusGeometry(3.05, 0.09, 6, 48), darkMaterial);
  rim.rotation.x = Math.PI / 2;
  ship.add(rim);
  for (let index = 0; index < 26; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const radius = rand(0.8, 2.6);
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(rand(0.25, 0.7), rand(0.05, 0.14), rand(0.2, 0.6)),
      Math.random() < 0.2 ? rustMaterial : Math.random() < 0.5 ? panelMaterial : darkMaterial,
    );
    plate.position.set(Math.cos(angle) * radius, 0.5 - radius * 0.07, Math.sin(angle) * radius);
    plate.rotation.y = -angle + rand(-0.4, 0.4);
    ship.add(plate);
  }

  // Split cargo prongs at the front, a gap between them.
  for (const side of [1, -1]) {
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.38, 2.4), panelMaterial);
    prong.position.set(side * 0.72, 0, -3.3);
    ship.add(prong);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.3, 0.4), darkMaterial);
    tip.position.set(side * 0.72, 0, -4.55);
    ship.add(tip);
  }

  // The cockpit pod, out on the right on a short neck, its canopy lit.
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 1.8, 10), hullMaterial);
  neck.rotation.x = Math.PI / 2;
  neck.position.set(2.75, 0, -1.6);
  ship.add(neck);
  const pod = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), hullMaterial);
  pod.scale.set(1, 0.9, 1.15);
  pod.position.set(2.75, 0, -2.55);
  ship.add(pod);
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.4),
    new THREE.MeshStandardMaterial({ color: "#2a3b4a", emissive: "#7fd3ff", emissiveIntensity: 0.55, roughness: 0.2, metalness: 0.6 }),
  );
  canopy.rotation.x = -Math.PI / 2;
  canopy.position.set(2.75, 0.02, -2.95);
  ship.add(canopy);

  // A dish on top, offset, and a turret below.
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.12, 0.18, 14), darkMaterial);
  dish.position.set(-1.2, 0.72, -0.6);
  dish.rotation.z = 0.3;
  ship.add(dish);
  const turret = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), panelMaterial);
  turret.scale.y = 0.6;
  turret.position.set(0.2, -0.45, 0.2);
  ship.add(turret);

  // The engine strip along the back edge, glowing blue.
  const engineMaterial = new THREE.MeshBasicMaterial({ color: "#8fe0ff" });
  const engine = new THREE.Mesh(new THREE.TorusGeometry(2.95, 0.13, 6, 32, Math.PI * 0.62), engineMaterial);
  engine.rotation.x = Math.PI / 2;
  engine.rotation.z = Math.PI / 2 - Math.PI * 0.31;
  engine.position.y = 0.02;
  ship.add(engine);

  return { ship, engineMaterial };
}

/** A soft round glow, drawn once on a canvas (a sprite without a texture is a square). */
function glowTexture(
  THREE: ThreeModule,
  stops: [string, string, string] = ["rgba(220, 245, 255, 1)", "rgba(120, 210, 255, 0.55)", "rgba(60, 160, 255, 0)"],
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, stops[0]);
    gradient.addColorStop(0.3, stops[1]);
    gradient.addColorStop(1, stops[2]);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The real ship: the same model the Universe flies, shared through the browser cache. */
const SHIP_MODEL_URL = "/models/falcon2/falcon2.glb";
/** The ship's length, in the fly-by's units (the passes are laid out for this). */
const SHIP_SIZE = 7;
/** The engine flare's largest size and a trail glow's, in world units (for the on-screen check). */
const FLARE_SIZE = 3.7;
const TRAIL_SIZE = 2.6;
/** Imported engines can be authored very bright; capped so the grille stays readable. */
const MAX_EMISSIVE = 1.2;

/** Loads and prepares the model the way the Universe does: fitted, centered, gear up. */
async function loadShipModel(THREE: ThreeModule) {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const gltf = await new GLTFLoader().loadAsync(SHIP_MODEL_URL);
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.scale.setScalar(SHIP_SIZE / Math.max(size.x, size.y, size.z, 0.0001));
  box.setFromObject(model);
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const engines: Array<{ material: THREE.MeshStandardMaterial; base: number }> = [];
  model.traverse((object) => {
    // Always in flight here: no landing gear.
    if (/landing[\s_]*gear/i.test(object.name)) object.visible = false;
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const standard = material as THREE.MeshStandardMaterial;
      if (!standard.isMeshStandardMaterial) continue;
      standard.emissiveIntensity = Math.min(standard.emissiveIntensity, MAX_EMISSIVE);
      // The hull's emissive map is black except the engine grille.
      if (standard.emissiveMap) engines.push({ material: standard, base: standard.emissiveIntensity });
    }
  });
  const ship = new THREE.Group();
  ship.add(model);
  box.setFromObject(ship);
  // The model's nose is +Z, so the engines are at the back, -Z.
  // The belly is the lowest point of the hull, -Y, measured from the visible
  // parts only: the hidden landing gear hangs below it.
  ship.updateMatrixWorld(true);
  const hull = new THREE.Box3();
  ship.traverseVisible((object) => {
    if ((object as THREE.Mesh).isMesh) hull.expandByObject(object);
  });
  const bellyY = hull.isEmpty() ? box.min.y : hull.min.y;
  return { ship, engines, rearZ: box.min.z, bellyY, halfWidth: box.max.x };
}

/*
 * Flight. A ship this heavy doesn't follow a curve drawn through points: it
 * holds a steady cruise speed along its heading and changes heading only at a
 * limited turn rate, so it flies straight lines and wide arcs. It banks into
 * each turn by the coordinated-turn angle, atan(turn rate x speed / g), eased
 * in and out, and pitches only gently. Passes are set up in camera space
 * (camera at the origin, looking down -Z), so they read the same over every
 * scene, and mirrored left/right at random.
 */
interface Pass {
  position: THREE.Vector3;
  heading: THREE.Vector3;
  /** Cruise speed, units per second. */
  speed: number;
  /** Turn rate (radians/second about world up; positive turns left) over time. */
  yawRate: (t: number) => number;
  /** Pitch rate (radians/second; positive noses up) over time. */
  pitchRate: (t: number) => number;
}

/** "g" for the bank angle: tuned so a 0.5 rad/s turn at speed 50 banks about 40 degrees. */
const BANK_G = 30;
const MAX_BANK = 1.0;

const smooth = (from: number, to: number, t: number) => {
  const x = Math.max(0, Math.min(1, (t - from) / Math.max(1e-6, to - from)));
  return x * x * (3 - 2 * x);
};
/** A rate that eases in at `from`, holds, and eases out after `to`. */
const turn = (rate: number, from: number, to: number) => (t: number) =>
  rate * smooth(from, from + 0.7, t) * (1 - smooth(to, to + 0.7, t));
const none = () => 0;

export type PassKind = "flyover" | "overShoulder" | "passBy" | "bankAway" | "climbOut" | "outAndBack";
const PASSES: PassKind[] = ["flyover", "overShoulder", "passBy", "bankAway", "climbOut", "outAndBack"];

function makePass(THREE: ThreeModule, kind: PassKind): Pass {
  const side = Math.random() < 0.5 ? 1 : -1;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x * side, y, z);
  switch (kind) {
    case "flyover":
      // Across the view at mid distance, easing into a gentle curve away.
      return {
        position: v(-75, rand(-3, 9), -60),
        heading: v(1, 0.02, -0.12).normalize(),
        speed: 46,
        yawRate: turn(side * 0.14, 1.0, 3.5),
        pitchRate: none,
      };
    case "overShoulder":
      // From behind the viewer, out over their shoulder and away, then a
      // banked turn as it recedes.
      return {
        position: v(9, 4, 16),
        heading: v(-0.14, -0.05, -1).normalize(),
        speed: 52,
        yawRate: turn(side * 0.42, 1.0, 4),
        pitchRate: none,
      };
    case "passBy": {
      // Far off, coming at the viewer, and roaring past close to one side.
      const position = v(-6, -1, -260);
      return {
        position,
        heading: v(18, 5, 20).sub(position).normalize(),
        speed: 68,
        yawRate: turn(side * 0.1, 2.6, 5),
        pitchRate: turn(0.05, 2.6, 5),
      };
    }
    case "bankAway":
      // In from one side heading slightly toward the viewer, then a hard
      // banked turn that carries it away into the distance.
      return {
        position: v(-60, -3, -75),
        heading: v(1, 0.04, 0.35).normalize(),
        speed: 50,
        yawRate: turn(side * 0.55, 0.6, 4.5),
        pitchRate: turn(0.04, 0.6, 3),
      };
    case "outAndBack":
      // From just behind the viewer straight away down the middle, far out,
      // where it turns back and comes in again (see COME_BACK_AT).
      return {
        position: v(rand(2, 5), rand(-3, 1), 14),
        heading: v(-0.03, 0.035, -1).normalize(),
        speed: 60,
        yawRate: none,
        pitchRate: none,
      };
    default:
      // Low on one side, climbing across the view and out of the top, leveling a little.
      return {
        position: v(-50, -32, -75),
        heading: v(0.8, 0.42, -0.25).normalize(),
        speed: 50,
        yawRate: turn(-side * 0.08, 0.5, 3),
        pitchRate: turn(-0.06, 0.8, 3),
      };
  }
}

/*
 * Coming back. A pass that carries the ship far out while it is still well on
 * screen and heading away doesn't just fade off: it banks round and comes
 * back toward the camera, then close in breaks away left, right, up or down,
 * or flies straight past the viewer. The turn is steered (the heading turns
 * toward an aim point at a limited rate, banking with it) and is tight enough
 * at that distance to keep the ship on screen while it comes round.
 */
/**
 * Distance from the camera at which a receding ship turns back: from here on
 * wide screens, farther on narrow ones (where the turn needs more room), but
 * never past the far limit, where it would be a speck.
 */
const COME_BACK_AT = 170;
const COME_BACK_AT_MAX = 450;
/** It turns back only while this close to the middle of the view (0 center, 1 edge). */
const COME_BACK_CENTRAL = 0.5;
/** The turn's radius, as a share of the half-view at that distance, and its rate limits (rad/s). */
const COME_BACK_RADIUS_SHARE = 0.3;
const COME_BACK_RATE: [number, number] = [0.45, 1.4];
/** A heavy ship turning hard loses speed: this share of cruise through the turn, back to full once it points in. */
const TURN_SPEED_SHARE = 0.55;
/** Distance at which the inbound ship breaks away, and how hard it turns doing it. */
const BREAK_AT = 70;
const BREAK_RATE = 0.8;
type Break = "left" | "right" | "up" | "down" | "straight";
const BREAKS: Break[] = ["left", "right", "up", "down", "straight"];

/*
 * Lasers. A pass fires by chance; when it does, one burst comes a moment after
 * the ship is on screen and sometimes a second follows. A burst is a few bolts
 * from alternating muzzles at the front, slightly staggered, flying straight
 * on along the heading much faster than the ship. There's no bloom on this
 * canvas, so each bolt is a hot core inside a wider, fainter red sheath.
 */
const LASER_CHANCE = 0.5;
const SECOND_BURST_CHANCE = 0.4;
/** Seconds after the ship comes into view that the first burst fires. */
const FIRST_BURST_DELAY_S: [number, number] = [0.3, 1.4];
const SECOND_BURST_GAP_S: [number, number] = [0.6, 1.2];
const BURST_BOLTS: [number, number] = [3, 5];
const BOLT_STAGGER_S = 0.085;
/** Units per second; the ship cruises at 46-68. */
const BOLT_SPEED = 260;
const BOLT_LENGTH = 6;
const BOLT_CORE = 0.09;
const BOLT_SHEATH = 0.32;
const BOLT_LIFE_S = 1.3;
/** Bolts spread off the heading by up to this (radians). */
const BOLT_SPREAD = 0.012;
const MUZZLE_FLASH_S = 0.07;
/** How far below the belly the guns sit, so bolts start outside the hull (world units). */
const BELLY_CLEARANCE = 0.15;
const BOLT_POOL = 16;
/** How long an aimed bolt's impact flash lasts. */
const IMPACT_S = 0.3;

/*
 * In front of the text or behind it, by distance from the camera: nearer
 * than FRONT_ENTER it comes over the text, past FRONT_LEAVE it goes behind.
 * The gap between them keeps it from flipping back and forth at the edge.
 * The over-the-shoulder and close pass-by passes cross it; the far passes
 * (60-100 units out) stay behind the text.
 */
const FRONT_ENTER = 42;
const FRONT_LEAVE = 52;

/*
 * A pass ends once the ship has been seen and has left the view, or has
 * shrunk into the distance to a dot this many CSS pixels long. It never just
 * vanishes while it can still be made out. The camera sees far enough
 * (CAMERA_FAR) that it always becomes a dot before it could be clipped.
 */
const DOT_PX = 3;
const CAMERA_FAR = 6000;
/** A backstop only, should a pass ever hang on screen; normal passes end well before it. */
const PASS_MAX_SECONDS = 90;

export function createFlyby(THREE: ThreeModule, canvas: HTMLCanvasElement): Flyby {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setClearColor(0x000000, 0);
  // Filmic response, so the hull keeps its contrast instead of washing out.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  let drawn = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, CAMERA_FAR);
  // Screen pixels per world unit at distance 1, for telling when the ship is a
  // dot and whether any of it is still on screen.
  let pxPerUnit = 1;
  let halfWidthPx = 1;
  let halfHeightPx = 1;
  const updateScreen = (width: number, height: number) => {
    pxPerUnit = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    halfWidthPx = Math.max(1, width / 2);
    halfHeightPx = Math.max(1, height / 2);
  };
  const screenPoint = new THREE.Vector3();
  /** Whether anything within `radius` world units of `point` is on screen. */
  const showsOnScreen = (point: THREE.Vector3, radius: number) => {
    // The camera sits at the origin looking down -Z; nothing behind it shows.
    if (point.z >= 0) return false;
    screenPoint.copy(point).project(camera);
    if (screenPoint.z >= 1) return false;
    const radiusPx = (radius * pxPerUnit) / Math.max(1, point.length());
    return (
      Math.abs(screenPoint.x) * halfWidthPx < halfWidthPx + radiusPx &&
      Math.abs(screenPoint.y) * halfHeightPx < halfHeightPx + radiusPx
    );
  };
  scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1610, 0.45));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
  key.position.set(-30, 45, 25);
  scene.add(key);
  const rimLight = new THREE.DirectionalLight(0x86c8ff, 1.4);
  rimLight.position.set(35, -10, -45);
  scene.add(rimLight);

  // The body flies; the ship inside it is the real model once loaded, or
  // the built one if the model can't be had.
  const body = new THREE.Group();
  body.visible = false;
  scene.add(body);
  let engines: Array<{ material: THREE.MeshStandardMaterial; base: number }> = [];
  let builtEngine: THREE.MeshBasicMaterial | null = null;
  let rearZ = -SHIP_SIZE / 2;
  let bellyY = -SHIP_SIZE / 6;
  let halfWidth = SHIP_SIZE / 2;
  let ready = false;
  let loading = false;
  const useBuiltShip = () => {
    const { ship, engineMaterial } = buildShip(THREE);
    // The built ship's nose is -Z; turn it to match the model (+Z).
    ship.rotation.y = Math.PI;
    ship.scale.setScalar(SHIP_SIZE / 9.6);
    // Measured before it joins the body, so the box is in the body's own frame.
    ship.updateMatrixWorld(true);
    bellyY = new THREE.Box3().setFromObject(ship).min.y;
    body.add(ship);
    builtEngine = engineMaterial;
    rearZ = -3.1 * (SHIP_SIZE / 9.6);
    halfWidth = 3.1 * (SHIP_SIZE / 9.6);
    ready = true;
  };

  // Engine glow and a short trail of fading glows behind it.
  const glow = glowTexture(THREE);
  const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(flare);
  const trail = Array.from({ length: 10 }, (_, index) => {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.45 * (1 - index / 10) }),
    );
    sprite.scale.setScalar(TRAIL_SIZE * (1 - index / 12));
    scene.add(sprite);
    return sprite;
  });
  const history: THREE.Vector3[] = [];
  const hideAll = () => {
    body.visible = false;
    flare.visible = false;
    for (const sprite of trail) sprite.visible = false;
  };
  hideAll();

  // Laser bolts: a pool of core + sheath pairs sharing one box, and a muzzle flash.
  const boltGeometry = new THREE.BoxGeometry(1, 1, 1);
  const coreMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1, 0.86, 0.82),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sheathMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1, 0.12, 0.08),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const bolts = Array.from({ length: BOLT_POOL }, () => {
    const group = new THREE.Group();
    const core = new THREE.Mesh(boltGeometry, coreMaterial);
    core.scale.set(BOLT_CORE, BOLT_CORE, 1);
    const sheath = new THREE.Mesh(boltGeometry, sheathMaterial);
    sheath.scale.set(BOLT_SHEATH, BOLT_SHEATH, 1.08);
    group.add(core, sheath);
    group.visible = false;
    scene.add(group);
    return {
      group,
      from: new THREE.Vector3(),
      direction: new THREE.Vector3(),
      side: 1,
      delay: 0,
      age: 0,
      active: false,
      launched: false,
      /** For an aimed bolt: where it lands, and seconds from the burst until it does. */
      aim: null as THREE.Vector3 | null,
      arriveAt: 0,
      speed: BOLT_SPEED,
      life: BOLT_LIFE_S,
    };
  });
  const redGlow = glowTexture(THREE, ["rgba(255, 235, 225, 1)", "rgba(255, 80, 60, 0.6)", "rgba(255, 30, 20, 0)"]);
  const muzzleFlash = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: redGlow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  muzzleFlash.visible = false;
  scene.add(muzzleFlash);
  // Where an aimed bolt lands: a red-white flash.
  const impactFlash = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: redGlow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  impactFlash.visible = false;
  scene.add(impactFlash);
  let impactLeft = 0;
  let impactSize = 1;
  let flashLeft = 0;
  /** Where the flash sits on the ship, so it rides along with the guns instead of trailing behind. */
  const flashOnShip = new THREE.Vector3();
  /** Bursts still to come this pass, as seconds after the ship came into view. */
  let bursts: number[] = [];
  let seenAt = -1;
  let muzzleSide = 1;
  const point = new THREE.Vector3();
  const spreadAxis = new THREE.Vector3();
  const boltsInFlight = () => bolts.some((bolt) => bolt.active);

  const fireBurst = () => {
    const count = Math.round(rand(BURST_BOLTS[0], BURST_BOLTS[1]));
    for (let index = 0; index < count; index += 1) {
      const bolt = bolts.find((candidate) => !candidate.active);
      if (!bolt) return;
      muzzleSide = -muzzleSide;
      bolt.side = muzzleSide;
      bolt.delay = index * BOLT_STAGGER_S;
      bolt.age = 0;
      bolt.active = true;
      bolt.launched = false;
      bolt.aim = null;
      bolt.speed = BOLT_SPEED;
      bolt.life = BOLT_LIFE_S;
      bolt.group.visible = false;
    }
  };

  /** A point on screen (-1..1), out at this distance from the camera. */
  const onScreenAt = (target: { x: number; y: number }, distance: number) =>
    new THREE.Vector3(target.x, target.y, 0.5).unproject(camera).normalize().multiplyScalar(distance);

  /*
   * A bolt leaves from the guns under the middle of the belly, just outside
   * the hull, alternating a little either side of center. Where and which way
   * are taken from the ship at the moment the bolt leaves, not when the burst
   * began: over a burst's stagger the ship flies on two or three of its own
   * lengths, and bolts placed at the start used to leave from far behind it.
   */
  const launchBolt = (bolt: (typeof bolts)[number], current: Pass | null) => {
    if (current) {
      // The gun this bolt leaves from, on the ship, then in the world.
      flashOnShip.set(bolt.side * halfWidth * 0.12, bellyY - BELLY_CLEARANCE, 0);
      bolt.from.copy(flashOnShip).applyQuaternion(body.quaternion).add(current.position);
    } else {
      // Out of sight, just below and beside the viewer.
      bolt.from.set(bolt.side * 6, -7, 4);
    }
    if (bolt.aim) {
      // Straight at the mark, fast enough to land on time.
      const distance = bolt.from.distanceTo(bolt.aim);
      bolt.direction.copy(bolt.aim).sub(bolt.from).normalize();
      bolt.life = Math.max(0.08, bolt.arriveAt - bolt.delay);
      bolt.speed = distance / bolt.life;
    } else {
      bolt.direction.copy(current ? current.heading : worldUp);
      spreadAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      bolt.direction.applyAxisAngle(spreadAxis, rand(0, BOLT_SPREAD)).normalize();
    }
    bolt.launched = true;
    // Leaving the guns now: a brief flash there.
    muzzleFlash.position.copy(bolt.from);
    flashLeft = MUZZLE_FLASH_S;
  };

  const updateBolts = (dt: number) => {
    for (const bolt of bolts) {
      if (!bolt.active) continue;
      bolt.age += dt;
      const flight = bolt.age - bolt.delay;
      if (flight < 0) continue;
      if (!bolt.launched) {
        // The pass ended before this one's turn: it never fires (aimed bolts still do).
        if (!pass && !bolt.aim) {
          bolt.active = false;
          continue;
        }
        launchBolt(bolt, pass && aimedFromShip ? pass : bolt.aim ? null : pass);
      }
      if (flight > bolt.life) {
        bolt.active = false;
        bolt.group.visible = false;
        if (bolt.aim) {
          impactFlash.position.copy(bolt.aim);
          impactSize = Math.max(2, bolt.aim.length() * 0.06);
          impactLeft = IMPACT_S;
        }
        continue;
      }
      // The tail stays at the muzzle until the bolt is full length, then it flies on.
      const travelled = flight * bolt.speed;
      const length = Math.min(BOLT_LENGTH, travelled);
      point.copy(bolt.from).addScaledVector(bolt.direction, travelled - length / 2);
      bolt.group.position.copy(point);
      point.add(bolt.direction);
      bolt.group.lookAt(point);
      bolt.group.scale.set(1, 1, Math.max(0.05, length));
      bolt.group.visible = true;
    }
    impactLeft = Math.max(0, impactLeft - dt);
    impactFlash.visible = impactLeft > 0;
    if (impactFlash.visible) impactFlash.scale.setScalar(impactSize * (0.5 + impactLeft / IMPACT_S));
    flashLeft = Math.max(0, flashLeft - dt);
    muzzleFlash.visible = flashLeft > 0;
    if (muzzleFlash.visible) {
      muzzleFlash.scale.setScalar(2.2 * (0.6 + flashLeft / MUZZLE_FLASH_S));
      if (pass) muzzleFlash.position.copy(flashOnShip).applyQuaternion(body.quaternion).add(pass.position);
    }
  };

  let hullBox: THREE.Box3 | null = null;
  const corner = new THREE.Vector3();
  let pass: Pass | null = null;
  /** Whether aimed bolts leave from the ship (it is in view) or from off screen. */
  let aimedFromShip = false;
  let inFront = false;
  let elapsed = 0;
  let seen = false;
  let bank = 0;
  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const rear = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const toAim = new THREE.Vector3();
  const turnAxis = new THREE.Vector3();
  /** The come-back, once started: where it is steering for, how fast it turns, and whether it has broken away yet. */
  let steer: { aim: THREE.Vector3; rate: number; broke: boolean } | null = null;
  let cameBack = false;
  /** The share of cruise speed it flies at now (eased; below 1 only through the turn back). */
  let speedShare = 1;

  /**
   * A point near the camera, a little off center, so it comes in at an angle
   * rather than dead on; less far to the side on a narrow screen.
   */
  const inboundAim = () => {
    const across = 12 * Math.min(1, camera.aspect);
    return new THREE.Vector3(rand(-across, across), rand(-4, 6), 0);
  };
  /** Where it heads to break away: well off one side, or just past the viewer. */
  const breakAim = (kind: Break) => {
    switch (kind) {
      case "left":
        return new THREE.Vector3(-45, rand(-4, 4), 15);
      case "right":
        return new THREE.Vector3(45, rand(-4, 4), 15);
      case "up":
        return new THREE.Vector3(rand(-6, 6), 35, 15);
      case "down":
        return new THREE.Vector3(rand(-6, 6), -30, 15);
      default:
        // Roars past just beside and above the viewer.
        return new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * rand(3, 5), rand(1.5, 3), 60);
    }
  };

  /** Turns the heading toward the aim at no more than `rate`; returns the turn's yaw rate, for banking. */
  const steerToward = (current: Pass, aim: THREE.Vector3, rate: number, dt: number) => {
    toAim.copy(aim).sub(current.position).normalize();
    const angle = current.heading.angleTo(toAim);
    if (angle < 1e-4 || dt <= 0) return 0;
    turnAxis.crossVectors(current.heading, toAim);
    // Dead astern there's no shortest way round: turn flat.
    if (turnAxis.lengthSq() < 1e-8) turnAxis.copy(worldUp);
    turnAxis.normalize();
    const step = Math.min(angle, rate * dt);
    current.heading.applyAxisAngle(turnAxis, step).normalize();
    return (turnAxis.dot(worldUp) * step) / dt;
  };

  return {
    get flying() {
      return pass !== null;
    },
    get onScreen() {
      if (!pass || !ready || pass.position.z >= 0) return null;
      if (!hullBox) {
        // The hull's box in the body's own frame, measured once with the body at rest.
        const position = body.position.clone();
        const quaternion = body.quaternion.clone();
        body.position.set(0, 0, 0);
        body.quaternion.identity();
        body.updateMatrixWorld(true);
        hullBox = new THREE.Box3();
        for (const child of body.children) hullBox.expandByObject(child);
        body.position.copy(position);
        body.quaternion.copy(quaternion);
        body.updateMatrixWorld(true);
      }
      body.updateMatrixWorld(true);
      const corners: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < 8; i += 1) {
        corner
          .set(i & 1 ? hullBox.max.x : hullBox.min.x, i & 2 ? hullBox.max.y : hullBox.min.y, i & 4 ? hullBox.max.z : hullBox.min.z)
          .applyMatrix4(body.matrixWorld);
        // Corners behind the viewer don't project; the rest still mark where it is.
        if (corner.z >= -camera.near) continue;
        corner.project(camera);
        corners.push({ x: corner.x, y: corner.y });
      }
      if (corners.length < 3) return null;
      // The engines, and a point well behind them: the line the exhaust leaves along.
      const at = pass.position;
      const exhaust = (back: number) => {
        corner.set(0, 0, rearZ - back).applyQuaternion(body.quaternion).add(at);
        if (corner.z >= -camera.near) return null;
        corner.project(camera);
        return { x: corner.x, y: corner.y };
      };
      const engine = exhaust(0);
      const tail = exhaust(SHIP_SIZE);
      projected.copy(pass.position).project(camera);
      return { x: projected.x, y: projected.y, corners, engine, tail };
    },
    get inFront() {
      return inFront;
    },
    get debug() {
      return pass ? { position: pass.position.clone(), comingBack: steer !== null, brokeAway: steer?.broke ?? false } : null;
    },
    preload() {
      if (loading || ready) return;
      loading = true;
      loadShipModel(THREE)
        .then((loaded) => {
          body.add(loaded.ship);
          engines = loaded.engines;
          rearZ = loaded.rearZ;
          bellyY = loaded.bellyY;
          halfWidth = loaded.halfWidth;
          ready = true;
        })
        .catch(useBuiltShip);
    },
    attack(target) {
      if (!ready) return false;
      // From behind the viewer's right shoulder (the page's text and previews
      // sit on the left), toward a point above and right of the mark, so it
      // crosses the view at an angle rather than covering it.
      const side = -1;
      const position = new THREE.Vector3(9, 4, 16);
      const aim = onScreenAt(target, 140).add(new THREE.Vector3(26, 14, 0));
      pass = {
        position,
        heading: aim.sub(position).normalize(),
        speed: 54,
        // Then banks away to the right, clear of the page.
        yawRate: turn(side * 0.5, 2.6, 5.5),
        pitchRate: turn(0.05, 2.6, 4.5),
      };
      inFront = true;
      bursts = [];
      seenAt = -1;
      elapsed = 0;
      seen = false;
      bank = 0;
      steer = null;
      // No coming back: it has done its job.
      cameBack = true;
      speedShare = 1;
      history.length = 0;
      body.visible = true;
      flare.visible = true;
      return true;
    },
    fireAt(target, arriveIn, count) {
      // From the guns if the ship is in view, else from off screen.
      projected.copy(pass?.position ?? point.set(0, 0, 1)).project(camera);
      aimedFromShip = Boolean(pass) && projected.z < 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && (pass?.position.z ?? 1) < 0;
      const depth = Math.max(70, (pass?.position.length() ?? 0) + 40);
      const mark = onScreenAt(target, depth);
      for (let index = 0; index < count; index += 1) {
        const bolt = bolts.find((candidate) => !candidate.active);
        if (!bolt) return;
        muzzleSide = -muzzleSide;
        bolt.side = muzzleSide;
        bolt.delay = index * BOLT_STAGGER_S;
        bolt.age = 0;
        bolt.active = true;
        bolt.launched = false;
        // Later bolts land a touch around the first.
        bolt.aim = mark.clone().add(new THREE.Vector3(rand(-1, 1), rand(-1, 1), 0).multiplyScalar(index ? depth * 0.012 : 0));
        bolt.arriveAt = arriveIn + bolt.delay * 0.5;
        bolt.group.visible = false;
      }
    },
    launch(options) {
      if (pass || !ready) return;
      pass = makePass(THREE, options?.kind ?? PASSES[Math.floor(Math.random() * PASSES.length)]);
      inFront = pass.position.length() < FRONT_ENTER;
      bursts = [];
      if (options?.lasers ?? Math.random() < LASER_CHANCE) {
        bursts.push(rand(FIRST_BURST_DELAY_S[0], FIRST_BURST_DELAY_S[1]));
        if (Math.random() < SECOND_BURST_CHANCE) bursts.push(bursts[0] + rand(SECOND_BURST_GAP_S[0], SECOND_BURST_GAP_S[1]));
      }
      seenAt = -1;
      elapsed = 0;
      seen = false;
      bank = 0;
      steer = null;
      cameBack = false;
      speedShare = 1;
      history.length = 0;
      body.visible = true;
      flare.visible = true;
    },
    update(dt: number) {
      if (!pass) {
        // Bolts fly on after the ship has gone.
        updateBolts(dt);
        return;
      }
      elapsed += dt;
      // Turn and pitch at the pass's rates (or steer, coming back), then fly
      // on at cruise speed.
      let yawRate: number;
      let speedTarget = 1;
      if (steer) {
        // Once past the point it broke away for, it flies straight on (steering
        // further would only circle it back).
        const passedAim = steer.broke && pass.heading.dot(toAim.copy(steer.aim).sub(pass.position)) <= 0;
        yawRate = passedAim ? 0 : steerToward(pass, steer.aim, steer.rate, dt);
        // Slowed through the turn back, until it points in (within about 20 degrees).
        const pointsIn = pass.heading.dot(toAim.copy(steer.aim).sub(pass.position).normalize()) > 0.94;
        if (!steer.broke && !pointsIn) speedTarget = TURN_SPEED_SHARE;
      } else {
        yawRate = pass.yawRate(elapsed);
        pass.heading.applyAxisAngle(worldUp, yawRate * dt);
        right.crossVectors(pass.heading, worldUp).normalize();
        pass.heading.applyAxisAngle(right, pass.pitchRate(elapsed) * dt).normalize();
      }
      speedShare += (speedTarget - speedShare) * (1 - Math.exp(-4 * dt));
      const speed = pass.speed * speedShare;
      pass.position.addScaledVector(pass.heading, speed * dt);

      const range = pass.position.length();
      // The view's narrower half-width per unit of distance. On a tall phone
      // screen the view is narrow, so the turn waits until it is farther out,
      // where the same turn takes up less of the screen.
      const halfViewPerUnit = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect);
      const turnRadius = (pass.speed * TURN_SPEED_SHARE) / COME_BACK_RATE[1];
      const comeBackAt = THREE.MathUtils.clamp(
        turnRadius / (COME_BACK_RADIUS_SHARE * halfViewPerUnit),
        COME_BACK_AT,
        COME_BACK_AT_MAX,
      );
      if (!steer && !cameBack && seen && range > comeBackAt) {
        // Far out, heading away, and still well inside the view: come back.
        projected.copy(pass.position).project(camera);
        const headingAway = pass.heading.dot(toAim.copy(pass.position).normalize()) > 0.5;
        const central = Math.abs(projected.x) < COME_BACK_CENTRAL && Math.abs(projected.y) < COME_BACK_CENTRAL;
        if (headingAway && central) {
          // Tight enough that the turn's width stays a fraction of the view there.
          const halfView = halfViewPerUnit * range;
          const rate = THREE.MathUtils.clamp(
            (pass.speed * TURN_SPEED_SHARE) / (COME_BACK_RADIUS_SHARE * halfView),
            COME_BACK_RATE[0],
            COME_BACK_RATE[1],
          );
          steer = { aim: inboundAim(), rate, broke: false };
          cameBack = true;
        }
      } else if (steer && !steer.broke && range < BREAK_AT) {
        steer = { aim: breakAim(BREAKS[Math.floor(Math.random() * BREAKS.length)]), rate: BREAK_RATE, broke: true };
      }

      // Nose along the heading, banked into the turn (right wing down for a
      // right turn), eased so the roll never snaps.
      const targetBank = THREE.MathUtils.clamp(Math.atan((-yawRate * speed) / BANK_G), -MAX_BANK, MAX_BANK);
      bank += (targetBank - bank) * (1 - Math.exp(-3 * dt));
      body.position.copy(pass.position);
      ahead.copy(pass.position).add(pass.heading);
      body.lookAt(ahead);
      body.rotateZ(bank);
      // After the ship is placed, so a bolt leaving now starts from where it is now.
      updateBolts(dt);

      // Done once it has been on screen and every part of it (hull, engine
      // glow, trail) has left, or once it has dwindled to a dot. Never while
      // a wing or the trail is still in sight.
      projected.copy(pass.position).project(camera);
      const inView = projected.z < 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && pass.position.z < 0;
      if (inView && !seen) seenAt = elapsed;
      if (inView) seen = true;
      const anyShowing =
        showsOnScreen(pass.position, SHIP_SIZE / 2 + FLARE_SIZE / 2) ||
        history.some((point) => showsOnScreen(point, TRAIL_SIZE / 2));
      const apparentPx = (SHIP_SIZE * pxPerUnit) / Math.max(1, pass.position.length());
      const isDot = seen && apparentPx < DOT_PX;
      if ((seen && !anyShowing) || isDot || elapsed > PASS_MAX_SECONDS) {
        pass = null;
        bursts = [];
        // Back under the text for the bolts still in the air and the next pass.
        inFront = false;
        hideAll();
        return;
      }
      const distance = pass.position.length();
      if (inFront ? distance > FRONT_LEAVE : distance < FRONT_ENTER) inFront = !inFront;
      // Fire only while the ship is on screen, so the shots are seen leaving it.
      if (inView && bursts.length > 0 && elapsed - seenAt >= bursts[0]) {
        bursts.shift();
        fireBurst();
      }

      // Engines: the grille brightens and flickers, a flare and trail behind.
      const pulse = 0.85 + Math.random() * 0.3;
      for (const engine of engines) engine.material.emissiveIntensity = engine.base * (1.2 + 0.6 * pulse);
      builtEngine?.color.setHSL(0.54, 0.9, 0.72 + 0.1 * pulse);
      rear.set(0, 0, rearZ).applyQuaternion(body.quaternion).add(pass.position);
      flare.position.copy(rear);
      flare.scale.setScalar(3.2 * pulse);
      history.unshift(rear.clone());
      if (history.length > trail.length * 2) history.length = trail.length * 2;
      trail.forEach((sprite, index) => {
        const at = history[index * 2];
        sprite.visible = Boolean(at);
        if (at) sprite.position.copy(at);
      });
    },
    render() {
      if (!pass && !boltsInFlight() && flashLeft <= 0 && impactLeft <= 0) {
        // Leave nothing behind after a pass; then stay idle.
        if (drawn) {
          renderer.clear();
          drawn = false;
        }
        return;
      }
      renderer.render(scene, camera);
      drawn = true;
    },
    resize(width: number, height: number) {
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      updateScreen(width, height);
    },
    dispose() {
      scene.traverse((object) => {
        const mesh = object as { geometry?: { dispose(): void }; material?: { dispose(): void } | Array<{ dispose(): void }> };
        mesh.geometry?.dispose?.();
        if (Array.isArray(mesh.material)) mesh.material.forEach((material) => material.dispose());
        else mesh.material?.dispose?.();
      });
      glow.dispose();
      redGlow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
