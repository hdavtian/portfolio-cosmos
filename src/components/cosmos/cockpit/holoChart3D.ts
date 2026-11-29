import * as THREE from "three";
import type { HoloBody } from "./CockpitHoloMap";

/**
 * HD-16: the navicomputer's chart as a real 3D scene, drawn by the universe's
 * own renderer. No second WebGL context: a browser allows only a few, and
 * the old 3D map that ran its own renderer is what used to crash the app.
 *
 * Each frame the render loop calls renderHoloDisplays() just before the main
 * render. Every chart on screen draws its scene into the bottom-left corner of
 * the universe's canvas and copies that corner into its own 2D canvas (a
 * GPU-side copy), then the corner is cleared; the universe's frame draws over
 * it straight after, so it is never seen there.
 */

// ── the registry the render loop draws ──────────────────────────────────────

export interface HoloDisplay {
  /** Draw into the shared renderer and copy out; called once per frame. */
  draw(renderer: THREE.WebGLRenderer, now: number): void;
}

const displays = new Set<HoloDisplay>();
export const registerHoloDisplay = (display: HoloDisplay) => {
  displays.add(display);
  return () => {
    displays.delete(display);
  };
};

/**
 * The universe's own view can't be seen (the cockpit is zoomed into a monitor
 * and no windshield glass is in the window): the render loop skips the main
 * render, so a display drawing the scene again (the viewer) replaces that
 * render rather than adding to it. With a sliver of glass at the window's
 * edge it's drawn at half the rate.
 */
export type MainViewMode = "shown" | "glimpsed" | "hidden";
let mainViewMode: MainViewMode = "shown";
let mainViewFrame = 0;
/**
 * "glimpsed": only a sliver of windshield in the window; the universe is drawn
 * every other frame, and the displays only on those frames too (a frame where
 * only a display drew would show the glass empty: the canvas isn't kept).
 */
export const setMainViewMode = (mode: MainViewMode) => {
  mainViewMode = mode;
};
/**
 * This frame's plan: whether the universe's own view is drawn, and whether
 * the displays may draw.
 */
export const planMainView = () => {
  if (mainViewMode === "shown") return { main: true, displays: true };
  if (mainViewMode === "hidden") return { main: false, displays: true };
  mainViewFrame = (mainViewFrame + 1) % 2;
  const on = mainViewFrame === 0;
  return { main: on, displays: on };
};

const savedViewport = new THREE.Vector4();
const savedScissor = new THREE.Vector4();
const savedClear = new THREE.Color();

/** Called by the render loop right before the universe's own render. */
export const renderHoloDisplays = (
  renderer: THREE.WebGLRenderer,
  now: number,
) => {
  if (displays.size === 0) return;
  renderer.getViewport(savedViewport);
  renderer.getScissor(savedScissor);
  const scissorTest = renderer.getScissorTest();
  renderer.getClearColor(savedClear);
  const clearAlpha = renderer.getClearAlpha();
  const autoClear = renderer.autoClear;
  const target = renderer.getRenderTarget();
  renderer.setRenderTarget(null);
  renderer.autoClear = false;
  let drewAny = false;
  for (const display of displays) {
    display.draw(renderer, now);
    drewAny = true;
  }
  // Leave the corner as the universe expects to find the canvas.
  renderer.setClearColor(savedClear, clearAlpha);
  if (drewAny) {
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, CHART_MAX_W, CHART_MAX_H);
    renderer.setViewport(0, 0, CHART_MAX_W, CHART_MAX_H);
    renderer.clear();
  }
  renderer.setViewport(savedViewport);
  renderer.setScissor(savedScissor);
  renderer.setScissorTest(scissorTest);
  renderer.autoClear = autoClear;
  renderer.setRenderTarget(target);
};

// ── the chart scene ─────────────────────────────────────────────────────────

/** Largest corner a chart renders into (CSS pixels); bigger screens are upscaled. */
export const CHART_MAX_W = 960;
export const CHART_MAX_H = 640;

/** Chart radius in chart units: the farthest planet or destination sits here. */
const R = 10;
/**
 * Positions are true to scale (one factor for everything, so the Falcon in
 * orbit sits on its moon). Markers are not: like map pins they keep their
 * size on screen, scaled with the zoom from their size at the fit view, so
 * zooming in separates what's close together.
 */
const PIN_REFERENCE_DISTANCE = 13;
/** Every marker stands the same height above its real place (at the fit view). */
const LIFT = 0.6;
/** The picked destination's path: points along its line, pulses running it, each pulse's trail. */
const PATH_POINTS = 48;
const PATH_PULSES = 3;
const PATH_TRAIL = 7;
/** One pulse's run from the Falcon to the destination (ms). */
const PATH_RUN_MS = 1800;
/** One sensor ping's run (ms). */
const PING_MS = 2200;
/** A locate beacon's run (ms), as in the universe's locateFalcon() / locateSD(). */
const BEACON_MS = 4000;
/** The height axis runs this far above and below the plane (chart units). */
const AXIS_HALF = 6;
/** The dot lattice: this many steps out from its centre, this many layers up and down. */
const GRID_N = 9;
const GRID_LAYERS = 3;
/** How long each vessel's model is drawn on the chart (chart units). */
const VESSEL_LENGTH = { ship: 0.5, destroyer: 1.3, mjolnir: 0.4 };
/** HD-16: Mjolnir's trail on the chart: this many points, one each this often (ms). */
const TRAIL_POINTS = 32;
const TRAIL_STEP_MS = 45;
const TRAIL_COLOR = new THREE.Color(0xc8b9ff);
const CYAN = 0x6edcff;
/** Each kind's size on the chart (radius, chart units), for placing its name above it. */
const RADIUS: Record<HoloBody["kind"], number> = {
  sun: 0.62,
  planet: 0.34,
  anchor: 0.26,
  moon: 0.16,
  ship: 0.2,
  destroyer: 0.45,
  mjolnir: 0.18,
};
const cameraUp = new THREE.Vector3();

export interface ChartView {
  azimuth: number;
  elevation: number;
  distance: number;
  target: THREE.Vector3;
}

export const FIT_VIEW = { elevation: 0.62, distance: 27 };

interface Node {
  group: THREE.Group;
  /** Carries the marker at its real height plus the lift. */
  stand: THREE.Group;
  /** The body's real height on the chart (chart units). */
  height: number;
  body: THREE.Object3D;
  /** A vessel's copy of its model: turned as the real one each frame. */
  vessel?: THREE.Object3D;
  /** The model it copies, so a new model (a reload) makes a new copy. */
  source?: THREE.Object3D;
  pillar: THREE.Line;
  shadow: THREE.Mesh;
  /** Where the label and brackets go: the top of the body. */
  top: THREE.Vector3;
  kind: HoloBody["kind"];
  /** Mjolnir: a fading line of where its marker has just been. */
  trail?: { line: THREE.Line; points: Float32Array; colors: Float32Array; count: number; lastAt: number };
}

const unit = new THREE.Vector3();

export class HoloChart3D {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1.5, 0.01, 400);
  /** Marker scale for the current zoom (1 at the fit view). */
  private pin = 1;
  private readonly nodes = new Map<string, Node>();
  private readonly route: THREE.Line;
  private routeEnds: [Node, Node] | null = null;
  /** The picked destination's path: a faint line and pulses of light running it, again and again. */
  private readonly path: THREE.Line;
  private readonly pathPulses: THREE.Points;
  private pathEnds: [Node, Node] | null = null;
  private now = 0;
  /** Locate beacons running: a pillar of light, rings spreading out, a throbbing core. */
  /**
   * The sensor ping: a faint glassy shell expanding from the sun, and the
   * ring where it crosses the plane, so a chart held still still reads as live.
   */
  private readonly pingShell: THREE.Mesh;
  private readonly pingRing: THREE.Mesh;
  private pingStart = -Infinity;
  private pingReach = 1;

  /** Send a ping out from the Falcon, reaching about as far as the view shows. */
  /**
   * Send a ping out from the sun, the radar's centre, reaching past what the
   * view shows (however far from the sun the view is looking).
   */
  ping(viewDistance: number, viewTarget: THREE.Vector3) {
    this.pingStart = this.now;
    this.pingReach = viewTarget.length() + viewDistance * 0.55;
  }

  private updatePing() {
    const t = (this.now - this.pingStart) / PING_MS;
    const live = t >= 0 && t < 1;
    this.pingShell.visible = live;
    this.pingRing.visible = live;
    if (!live) return;
    // From the sun, the radar's centre.
    const origin = unit.set(0, 0, 0);
    const eased = 1 - (1 - t) ** 2;
    const radius = Math.max(1e-3, eased * this.pingReach);
    const fade = (1 - t) ** 1.5;
    this.pingShell.position.copy(origin);
    this.pingShell.scale.setScalar(radius);
    (this.pingShell.material as THREE.ShaderMaterial).uniforms.uOpacity.value =
      0.18 * fade;
    this.pingRing.position.set(origin.x, 0.003, origin.z);
    // Where the shell meets the plane.
    const across = Math.sqrt(
      Math.max(0, radius * radius - origin.y * origin.y),
    );
    this.pingRing.visible = across > 1e-3;
    this.pingRing.scale.setScalar(Math.max(1e-3, across));
    (this.pingRing.material as THREE.MeshBasicMaterial).opacity = 0.14 * fade;
  }

  private beacons: Array<{
    id: string;
    start: number;
    group: THREE.Group;
    pillar: THREE.Mesh;
    rings: THREE.Mesh[];
    core: THREE.Mesh;
    materials: THREE.MeshBasicMaterial[];
  }> = [];
  private readonly beaconGeometry = {
    pillar: new THREE.CylinderGeometry(0.02, 0.02, 6, 8, 1, true),
    ring: new THREE.RingGeometry(0.3, 0.315, 64).rotateX(-Math.PI / 2),
    core: new THREE.SphereGeometry(0.12, 16, 12),
  };

  /**
   * The universe's locate beacon, small, on the chart: a pillar of light
   * through the body, three rings spreading out one after another and a
   * throbbing core, fading over four seconds while it follows the body.
   * Returns false when the body isn't on the chart.
   */
  locate(id: string, color: THREE.ColorRepresentation): boolean {
    if (!this.nodes.has(id)) return false;
    this.beacons = this.beacons.filter((beacon) => {
      if (beacon.id !== id) return true;
      this.dropBeacon(beacon);
      return false;
    });
    const make = (opacity: number) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    const materials: THREE.MeshBasicMaterial[] = [];
    const group = new THREE.Group();
    const pillarMaterial = make(0.6);
    materials.push(pillarMaterial);
    const pillar = new THREE.Mesh(this.beaconGeometry.pillar, pillarMaterial);
    const rings = [0, 1, 2].map(() => {
      const material = make(0.8);
      materials.push(material);
      const ring = new THREE.Mesh(this.beaconGeometry.ring, material);
      group.add(ring);
      return ring;
    });
    const coreMaterial = make(0.9);
    materials.push(coreMaterial);
    const core = new THREE.Mesh(this.beaconGeometry.core, coreMaterial);
    group.add(pillar, core);
    this.scene.add(group);
    this.beacons.push({
      id,
      start: this.now,
      group,
      pillar,
      rings,
      core,
      materials,
    });
    return true;
  }

  private dropBeacon(beacon: (typeof this.beacons)[number]) {
    this.scene.remove(beacon.group);
    beacon.materials.forEach((material) => material.dispose());
  }

  private updateBeacons(k: number) {
    this.beacons = this.beacons.filter((beacon) => {
      const elapsed = this.now - beacon.start;
      const t = elapsed / BEACON_MS;
      const node = this.nodes.get(beacon.id);
      if (t >= 1 || !node) {
        this.dropBeacon(beacon);
        return false;
      }
      // Follows the body; sized like the markers, so it reads at any zoom.
      beacon.group.position.copy(node.top);
      beacon.group.scale.setScalar(k);
      (beacon.pillar.material as THREE.MeshBasicMaterial).opacity =
        0.6 * (1 - t * t);
      beacon.pillar.scale.y = 1 + t * 0.5;
      beacon.rings.forEach((ring, i) => {
        const delay = i * 400;
        const rt = Math.max(0, (elapsed - delay) / (BEACON_MS - delay));
        ring.scale.setScalar(1 + rt * 12);
        (ring.material as THREE.MeshBasicMaterial).opacity =
          rt > 0 ? 0.8 * Math.max(0, 1 - rt * rt) : 0;
      });
      beacon.core.scale.setScalar(
        1 + Math.sin(t * Math.PI * 6) * 0.4 * (1 - t),
      );
      (beacon.core.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
      return true;
    });
  }
  private readonly pathCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  );
  private readonly geometries = {
    sun: new THREE.SphereGeometry(0.5, 32, 16),
    sunGlow: new THREE.SphereGeometry(0.95, 24, 12),
    planet: new THREE.SphereGeometry(0.34, 32, 16),
    moon: new THREE.SphereGeometry(0.16, 24, 12),
    anchor: new THREE.OctahedronGeometry(0.26),
    // Tip along +z, so a yaw turns it to the ship's heading.
    ship: new THREE.ConeGeometry(0.12, 0.34, 4).rotateX(Math.PI / 2),
    shadow: new THREE.CircleGeometry(0.22, 24),
  };
  private readonly materials: THREE.Material[] = [];

  constructor() {
    // The disc: faint glass, rings and spokes of light.
    const glass = new THREE.Mesh(
      new THREE.CircleGeometry(R * 1.04, 96),
      this.material(
        new THREE.MeshBasicMaterial({
          color: CYAN,
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    );
    glass.rotation.x = -Math.PI / 2;
    this.scene.add(glass);
    for (let i = 1; i <= 4; i += 1) {
      const points: THREE.Vector3[] = [];
      for (let a = 0; a <= 96; a += 1) {
        const t = (a / 96) * Math.PI * 2;
        points.push(
          new THREE.Vector3(
            (Math.cos(t) * (R * i)) / 4,
            0,
            (Math.sin(t) * (R * i)) / 4,
          ),
        );
      }
      this.scene.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points),
          this.material(
            new THREE.LineBasicMaterial({
              color: CYAN,
              transparent: true,
              opacity: 0.1 + i * 0.05,
            }),
          ),
        ),
      );
    }
    const spokes: THREE.Vector3[] = [];
    for (let i = 0; i < 12; i += 1) {
      const t = (i / 12) * Math.PI * 2;
      spokes.push(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.cos(t) * R, 0, Math.sin(t) * R),
      );
    }
    this.scene.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(spokes),
        this.material(
          new THREE.LineBasicMaterial({
            color: CYAN,
            transparent: true,
            opacity: 0.08,
          }),
        ),
      ),
    );

    // Light from the sun, and enough fill to read the night sides.
    const sunLight = new THREE.PointLight(0xfff0d0, 3, 0, 0);
    sunLight.position.set(0, LIFT, 0);
    this.scene.add(sunLight, new THREE.AmbientLight(0xdfefff, 1.3));

    // The course: ship to destination.
    this.route = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]),
      this.material(
        new THREE.LineDashedMaterial({
          color: 0x78ffbe,
          dashSize: 0.3,
          gapSize: 0.2,
          transparent: true,
          opacity: 0.9,
        }),
      ),
    );
    this.route.visible = false;
    this.scene.add(this.route);

    this.path = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(new Float32Array(PATH_POINTS * 3), 3),
      ),
      this.material(
        new THREE.LineBasicMaterial({
          color: 0xffc85a,
          transparent: true,
          opacity: 0.4,
        }),
      ),
    );
    this.path.frustumCulled = false;
    this.path.visible = false;
    const pulseCount = PATH_PULSES * PATH_TRAIL;
    this.pathPulses = new THREE.Points(
      new THREE.BufferGeometry()
        .setAttribute(
          "position",
          new THREE.Float32BufferAttribute(new Float32Array(pulseCount * 3), 3),
        )
        .setAttribute(
          "color",
          new THREE.Float32BufferAttribute(new Float32Array(pulseCount * 3), 3),
        ),
      this.material(
        new THREE.PointsMaterial({
          size: 6,
          sizeAttenuation: false,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    this.pathPulses.frustumCulled = false;
    this.pathPulses.visible = false;
    this.scene.add(this.path, this.pathPulses);

    // The sensor ping: a shell brightest at its edge (seen side-on), drawn
    // over everything, faintly.
    this.pingShell = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      this.material(
        new THREE.ShaderMaterial({
          uniforms: {
            uOpacity: { value: 0 },
            uColor: { value: new THREE.Color(CYAN) },
          },
          vertexShader: `
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vNormal = normalize(normalMatrix * normal);
              vView = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: `
            uniform float uOpacity;
            uniform vec3 uColor;
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
              gl_FragColor = vec4(uColor, pow(rim, 3.0) * uOpacity);
            }`,
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      ),
    );
    this.pingShell.visible = false;
    this.pingShell.frustumCulled = false;
    this.pingRing = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, 128).rotateX(-Math.PI / 2),
      this.material(
        new THREE.MeshBasicMaterial({
          color: CYAN,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      ),
    );
    this.pingRing.visible = false;
    this.pingRing.frustumCulled = false;
    this.scene.add(this.pingShell, this.pingRing);

    this.buildMarks();
  }

  // ── reference marks: a dot lattice, the height axis, rim bearings ────────

  /** The dot lattice around where the view looks, its spacing chosen for the zoom. */
  private grid: THREE.Points | null = null;
  private gridKey = "";

  private buildMarks() {
    // The height axis through the sun, a tick every chart unit.
    const axis: THREE.Vector3[] = [
      new THREE.Vector3(0, -AXIS_HALF, 0),
      new THREE.Vector3(0, AXIS_HALF, 0),
    ];
    for (let y = -AXIS_HALF; y <= AXIS_HALF; y += 1) {
      if (y === 0) continue;
      const t = y % 5 === 0 ? 0.32 : 0.16;
      axis.push(new THREE.Vector3(-t, y, 0), new THREE.Vector3(t, y, 0));
      axis.push(new THREE.Vector3(0, y, -t), new THREE.Vector3(0, y, t));
    }
    this.scene.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(axis),
        this.material(
          new THREE.LineBasicMaterial({
            color: CYAN,
            transparent: true,
            opacity: 0.35,
          }),
        ),
      ),
    );
    // Bearing ticks around the rim: every 15 degrees, longer every 90.
    const rim: THREE.Vector3[] = [];
    for (let d = 0; d < 360; d += 15) {
      const a = THREE.MathUtils.degToRad(d);
      const long = d % 90 === 0;
      const inner = R * (long ? 0.95 : 0.98);
      const outer = R * (long ? 1.07 : 1.04);
      rim.push(
        new THREE.Vector3(Math.sin(a) * inner, 0, -Math.cos(a) * inner),
        new THREE.Vector3(Math.sin(a) * outer, 0, -Math.cos(a) * outer),
      );
    }
    this.scene.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(rim),
        this.material(
          new THREE.LineBasicMaterial({
            color: CYAN,
            transparent: true,
            opacity: 0.6,
          }),
        ),
      ),
    );
  }

  /**
   * A lattice of faint dots around the view's target, in layers above and
   * below the plane, so depth reads when the chart turns. Like a CAD grid, its
   * spacing follows the zoom (1, 2, 5 x 10^n) and it fades toward its edges.
   */
  private updateGrid(target: THREE.Vector3, distance: number) {
    const raw = distance / 7;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step =
      [1, 2, 5, 10].map((m) => m * power).find((v) => v >= raw) ?? raw;
    const cx = Math.round(target.x / step);
    const cy = Math.round(target.y / step);
    const cz = Math.round(target.z / step);
    const key = `${step}:${cx}:${cy}:${cz}`;
    if (key === this.gridKey) return;
    this.gridKey = key;
    const positions: number[] = [];
    const colors: number[] = [];
    // Gray, so the lattice reads as background behind the cyan chart.
    const color = new THREE.Color(0xa4adb8);
    for (let i = -GRID_N; i <= GRID_N; i += 1) {
      for (let k = -GRID_N; k <= GRID_N; k += 1) {
        for (let j = -GRID_LAYERS; j <= GRID_LAYERS; j += 1) {
          const fall = 1 - Math.hypot(i, k, j * 2) / (GRID_N + 1);
          if (fall <= 0) continue;
          positions.push((cx + i) * step, (cy + j) * step, (cz + k) * step);
          const b = fall * fall * (j === -cy ? 0.75 : 0.45);
          colors.push(color.r * b, color.g * b, color.b * b);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    if (!this.grid) {
      this.grid = new THREE.Points(
        geometry,
        this.material(
          new THREE.PointsMaterial({
            size: 2,
            sizeAttenuation: false,
            vertexColors: true,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      );
      this.scene.add(this.grid);
    } else {
      this.grid.geometry.dispose();
      this.grid.geometry = geometry;
    }
  }

  /** The rim bearings' label points (0, 90, 180, 270 degrees), for the overlay. */
  bearingLabels(
    width: number,
    height: number,
  ): Array<{ text: string; x: number; y: number }> {
    const out: Array<{ text: string; x: number; y: number }> = [];
    for (const d of [0, 90, 180, 270]) {
      const a = THREE.MathUtils.degToRad(d);
      unit
        .set(Math.sin(a) * R * 1.13, 0, -Math.cos(a) * R * 1.13)
        .project(this.camera);
      if (unit.z > 1) continue;
      out.push({
        text: `${String(d).padStart(3, "0")}`,
        x: (unit.x * 0.5 + 0.5) * width,
        y: (-unit.y * 0.5 + 0.5) * height,
      });
    }
    return out;
  }

  private material<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private makeNode(body: HoloBody): Node {
    const group = new THREE.Group();
    let mesh: THREE.Mesh;
    switch (body.kind) {
      case "sun": {
        mesh = new THREE.Mesh(
          this.geometries.sun,
          this.material(new THREE.MeshBasicMaterial({ color: 0xffc46a })),
        );
        const glow = new THREE.Mesh(
          this.geometries.sunGlow,
          this.material(
            new THREE.MeshBasicMaterial({
              color: 0xff9a3c,
              transparent: true,
              opacity: 0.22,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            }),
          ),
        );
        mesh.add(glow);
        break;
      }
      case "planet":
        mesh = new THREE.Mesh(
          this.geometries.planet,
          this.material(
            new THREE.MeshStandardMaterial({
              color: 0x8fd6ff,
              emissive: 0x0b3a52,
              roughness: 0.6,
            }),
          ),
        );
        break;
      case "moon":
        mesh = new THREE.Mesh(
          this.geometries.moon,
          this.material(
            new THREE.MeshStandardMaterial({
              color: body.texture ? 0xffffff : 0xbfe6ff,
              map: body.texture ?? null,
              emissive: 0x0a2a3a,
              roughness: 0.75,
            }),
          ),
        );
        break;
      case "anchor":
        mesh = new THREE.Mesh(
          this.geometries.anchor,
          this.material(
            new THREE.MeshBasicMaterial({
              color: CYAN,
              wireframe: true,
              transparent: true,
              opacity: 0.9,
            }),
          ),
        );
        break;
      case "ship":
      case "destroyer":
      default:
        // Until the model is there, a small marker.
        mesh = new THREE.Mesh(
          this.geometries.ship,
          this.material(
            new THREE.MeshBasicMaterial({
              color: body.kind === "destroyer" ? 0xff8273 : body.kind === "mjolnir" ? 0xc8b9ff : 0xffd678,
            }),
          ),
        );
        break;
    }
    const stand = new THREE.Group();
    stand.add(mesh);
    group.add(stand);
    const color =
      body.kind === "ship"
        ? 0xffd678
        : body.kind === "destroyer"
          ? 0xff8273
          : body.kind === "mjolnir"
            ? 0xc8b9ff
            : body.kind === "sun"
            ? 0xffb050
            : CYAN;
    // A unit pillar, stretched to the marker's height each frame.
    const pillar = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 1, 0),
      ]),
      this.material(
        new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: 0.45,
        }),
      ),
    );
    const shadow = new THREE.Mesh(
      this.geometries.shadow,
      this.material(
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        }),
      ),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.002;
    group.add(pillar, shadow);
    this.scene.add(group);
    return {
      group,
      stand,
      height: 0,
      body: mesh,
      pillar,
      shadow,
      top: new THREE.Vector3(),
      kind: body.kind,
    };
  }

  /** Bring the chart up to date with the system (read live each frame). */
  sync(
    bodies: HoloBody[],
    currentTarget: string | null,
    now: number,
    picked: string | null = null,
  ) {
    this.now = now;
    // One factor for everything, from the planets and destinations (whose
    // distances from the sun don't change, so a zoomed-in chart holds still).
    const far = Math.max(
      1,
      ...bodies
        .filter((b) => b.kind === "planet" || b.kind === "anchor")
        .map((b) => Math.hypot(b.x, b.z)),
    );
    const scale = R / far;

    const seen = new Set<string>();
    for (const b of bodies) {
      seen.add(b.id);
      let node = this.nodes.get(b.id);
      if (!node) {
        node = this.makeNode(b);
        this.nodes.set(b.id, node);
      }
      const x = b.x * scale;
      const z = b.z * scale;
      node.height = b.y * scale;
      node.group.position.set(x, 0, z);
      // A moon's surface is composed after the moon exists: wear it once it's there.
      if (b.kind === "moon") {
        const material = (node.body as THREE.Mesh)
          .material as THREE.MeshStandardMaterial;
        const texture = b.texture ?? null;
        if (material.map !== texture) {
          material.map = texture;
          material.color.set(texture ? 0xffffff : 0xbfe6ff);
          material.needsUpdate = true;
        }
      }
      if (b.kind === "ship" || b.kind === "destroyer" || b.kind === "mjolnir") {
        this.syncVessel(node, b);
        if (b.kind === "mjolnir") this.syncTrail(node, now);
      } else if (b.kind !== "anchor") node.body.rotation.y = now * 0.0003;
      else node.body.rotation.y = now * 0.0008;
    }
    for (const [id, node] of this.nodes) {
      if (seen.has(id)) continue;
      this.scene.remove(node.group);
      if (node.trail) {
        this.scene.remove(node.trail.line);
        node.trail.line.geometry.dispose();
      }
      this.nodes.delete(id);
    }

    // The course line, while one is laid in.
    const ship = bodies.find((b) => b.kind === "ship");
    const target = currentTarget
      ? bodies.find(
          (b) => b.targetId?.toLowerCase() === currentTarget.toLowerCase(),
        )
      : undefined;
    const shipNode = ship ? this.nodes.get(ship.id) : undefined;
    const targetNode = target ? this.nodes.get(target.id) : undefined;
    this.route.visible = !!(
      shipNode &&
      targetNode &&
      ship &&
      target &&
      target.id !== ship.id
    );
    this.routeEnds =
      this.route.visible && shipNode && targetNode
        ? [shipNode, targetNode]
        : null;

    // The picked destination's path, from the Falcon (not once it's the
    // course laid in: the course line shows that).
    const pickedBody = picked
      ? bodies.find((b) => b.targetId?.toLowerCase() === picked.toLowerCase())
      : undefined;
    const pickedNode = pickedBody ? this.nodes.get(pickedBody.id) : undefined;
    const isCourse =
      !!pickedBody &&
      !!target &&
      pickedBody.id === target.id &&
      this.route.visible;
    this.pathEnds =
      shipNode && pickedNode && pickedNode !== shipNode && !isCourse
        ? [shipNode, pickedNode]
        : null;
    this.path.visible = this.pathEnds !== null;
    this.pathPulses.visible = this.pathEnds !== null;
  }

  /**
   * The straight line from the Falcon to the picked destination: the way
   * the autopilot flies it (it turns to face the target, then goes).
   */
  private shapePath() {
    if (!this.pathEnds) return;
    const [from, to] = this.pathEnds;
    const start = this.pathCurve.v0.copy(from.top);
    const end = this.pathCurve.v2.copy(to.top);
    // The control point at the middle: the curve is the straight line.
    this.pathCurve.v1.copy(start).add(end).multiplyScalar(0.5);
    const line = this.path.geometry.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    const at = new THREE.Vector3();
    for (let i = 0; i < PATH_POINTS; i += 1) {
      this.pathCurve.getPoint(i / (PATH_POINTS - 1), at);
      line.setXYZ(i, at.x, at.y, at.z);
    }
    line.needsUpdate = true;
    // Pulses run the line from the Falcon, again and again, each with a trail,
    // fading in as they leave and out as they arrive.
    const positions = this.pathPulses.geometry.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    const colors = this.pathPulses.geometry.getAttribute(
      "color",
    ) as THREE.BufferAttribute;
    const phase = (this.now % PATH_RUN_MS) / PATH_RUN_MS;
    for (let p = 0; p < PATH_PULSES; p += 1) {
      const head = (phase + p / PATH_PULSES) % 1;
      for (let j = 0; j < PATH_TRAIL; j += 1) {
        const index = p * PATH_TRAIL + j;
        const t = head - j * 0.018;
        if (t < 0) {
          colors.setXYZ(index, 0, 0, 0);
          continue;
        }
        this.pathCurve.getPoint(t, at);
        positions.setXYZ(index, at.x, at.y, at.z);
        const b =
          (1 - j / PATH_TRAIL) * Math.sin(Math.PI * Math.min(1, t)) ** 0.6;
        colors.setXYZ(index, 1 * b, 0.78 * b, 0.35 * b);
      }
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  }

  /** Where the picked destination's distance goes: the middle of its line, on screen. */
  pathLabelPoint(
    width: number,
    height: number,
  ): { x: number; y: number } | null {
    if (!this.pathEnds) return null;
    this.pathCurve.getPoint(0.5, unit);
    unit.project(this.camera);
    if (unit.z > 1) return null;
    return {
      x: (unit.x * 0.5 + 0.5) * width,
      y: (-unit.y * 0.5 + 0.5) * height,
    };
  }

  /**
   * A vessel wears a small copy of its own model (sharing its geometry and
   * materials, so it costs next to nothing), turned exactly as the real one:
   * the chart keeps the world's bearings, so the copy heads, pitches and
   * banks as the vessel does.
   */
  private syncVessel(node: Node, b: HoloBody) {
    const model = b.model;
    if (model && node.source !== model) {
      if (node.vessel) node.group.remove(node.vessel);
      const copy = model.clone(true);
      // The cockpit hides the real Falcon; its copy is always shown. Lights
      // and helpers riding on the model stay with the original.
      copy.visible = true;
      const strays: THREE.Object3D[] = [];
      copy.traverse((object) => {
        object.visible = object.visible || object === copy;
        if (
          (object as THREE.Light).isLight ||
          (object as THREE.Sprite).isSprite ||
          (object as THREE.Points).isPoints
        ) {
          strays.push(object);
        }
      });
      strays.forEach((object) => object.parent?.remove(object));
      copy.userData.borrowed = true;
      copy.position.set(0, 0, 0);
      copy.quaternion.identity();
      copy.scale.setScalar(1);
      copy.updateMatrixWorld(true);
      const size = new THREE.Box3()
        .setFromObject(copy)
        .getSize(new THREE.Vector3());
      const longest = Math.max(size.x, size.y, size.z, 1e-6);
      copy.scale.setScalar(
        VESSEL_LENGTH[b.kind as keyof typeof VESSEL_LENGTH] / longest,
      );
      // Centred on its own middle, so it turns in place on its pillar.
      copy.updateMatrixWorld(true);
      const centre = new THREE.Box3()
        .setFromObject(copy)
        .getCenter(new THREE.Vector3());
      const pivot = new THREE.Group();
      pivot.userData.borrowed = true;
      copy.position.sub(centre);
      pivot.add(copy);
      node.stand.add(pivot);
      node.vessel = pivot;
      node.source = model;
      node.body.visible = false;
    }
    if (node.vessel && model) model.getWorldQuaternion(node.vessel.quaternion);
  }

  /**
   * Mjolnir's trail: where its marker was, a point every TRAIL_STEP_MS,
   * fading to nothing (additive, so dark is clear). One thin line.
   */
  private syncTrail(node: Node, now: number) {
    if (!node.trail) {
      const points = new Float32Array(TRAIL_POINTS * 3);
      const colors = new Float32Array(TRAIL_POINTS * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      const line = new THREE.Line(
        geometry,
        this.material(
          new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        ),
      );
      line.frustumCulled = false;
      for (let i = 0; i < TRAIL_POINTS; i++) {
        const fade = (1 - i / (TRAIL_POINTS - 1)) ** 1.5;
        colors.set([TRAIL_COLOR.r * fade, TRAIL_COLOR.g * fade, TRAIL_COLOR.b * fade], i * 3);
      }
      this.scene.add(line);
      node.trail = { line, points, colors, count: 0, lastAt: -Infinity };
    }
    const trail = node.trail;
    // The marker as drawn: on its stand, lifted with the zoom.
    const x = node.group.position.x;
    const y = node.height + LIFT * this.pin;
    const z = node.group.position.z;
    if (now - trail.lastAt >= TRAIL_STEP_MS) {
      trail.lastAt = now;
      trail.points.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
      trail.count = Math.min(TRAIL_POINTS, trail.count + 1);
    }
    // The newest point rides with the marker between steps.
    trail.points[0] = x;
    trail.points[1] = y;
    trail.points[2] = z;
    for (let i = trail.count; i < TRAIL_POINTS; i++) trail.points.set([x, y, z], i * 3);
    (trail.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  setView(view: ChartView, aspect: number) {
    const { azimuth, elevation, distance, target } = view;
    this.camera.aspect = aspect;
    this.camera.position.set(
      target.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(elevation) * Math.cos(azimuth),
    );
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.layoutPins(distance);
    this.updateGrid(target, distance);
  }

  /** Markers keep their size on screen: scale them, their lift and their pillars with the zoom. */
  private layoutPins(distance: number) {
    // Zooming in, markers first grow (to twice their size at the fit view),
    // then hold their size on screen.
    const k = Math.min(1, distance / PIN_REFERENCE_DISTANCE);
    this.pin = k;
    for (const node of this.nodes.values()) {
      const lift = LIFT * k;
      const y = node.height + lift;
      node.stand.position.y = y;
      node.stand.scale.setScalar(k);
      node.pillar.scale.set(1, Math.max(1e-4, y), 1);
      node.shadow.scale.setScalar((RADIUS[node.kind] / 0.22) * 0.7 * k);
      node.top.set(node.group.position.x, y, node.group.position.z);
    }
    this.shapePath();
    this.updateBeacons(k);
    this.updatePing();
    // The course line follows the markers it joins.
    if (this.route.visible && this.routeEnds) {
      const [from, to] = this.routeEnds;
      const position = this.route.geometry.getAttribute(
        "position",
      ) as THREE.BufferAttribute;
      position.setXYZ(0, from.top.x, from.top.y, from.top.z);
      position.setXYZ(1, to.top.x, to.top.y, to.top.z);
      position.needsUpdate = true;
      this.route.geometry.computeBoundingSphere();
      this.route.computeLineDistances();
      (this.route.material as THREE.LineDashedMaterial).dashSize = 0.3 * k;
      (this.route.material as THREE.LineDashedMaterial).gapSize = 0.2 * k;
    }
  }

  /** A body's label point in chart-canvas pixels (null when behind the camera). */
  project(
    id: string,
    width: number,
    height: number,
  ): {
    x: number;
    y: number;
    labelY: number;
    ground: { x: number; y: number };
  } | null {
    const node = this.nodes.get(id);
    if (!node) return null;
    unit.copy(node.top).project(this.camera);
    if (unit.z > 1) return null;
    const x = (unit.x * 0.5 + 0.5) * width;
    const y = (-unit.y * 0.5 + 0.5) * height;
    // The top of the body as seen, however near: its name sits just above.
    cameraUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    unit
      .copy(node.top)
      .addScaledVector(cameraUp, RADIUS[node.kind] * this.pin)
      .project(this.camera);
    const labelY = (-unit.y * 0.5 + 0.5) * height;
    unit.set(node.top.x, 0, node.top.z).project(this.camera);
    return {
      x,
      y,
      labelY,
      ground: {
        x: (unit.x * 0.5 + 0.5) * width,
        y: (-unit.y * 0.5 + 0.5) * height,
      },
    };
  }

  /** Where a pointer ray meets the chart's plane, for zooming toward it. */
  planePoint(
    px: number,
    py: number,
    width: number,
    height: number,
  ): THREE.Vector3 | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2((px / width) * 2 - 1, -(py / height) * 2 + 1),
      this.camera,
    );
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      hit,
    )
      ? hit
      : null;
  }

  /** A body's real position on the chart, for zooming onto it. */
  bodyOf(id: string): THREE.Vector3 | null {
    // Its real place, not the marker's lifted top (the lift changes with the zoom).
    const node = this.nodes.get(id);
    return node
      ? new THREE.Vector3(
          node.group.position.x,
          node.height,
          node.group.position.z,
        )
      : null;
  }

  /**
   * Render into the bottom-left corner of the shared renderer's canvas and
   * return that corner's rectangle in drawing-buffer pixels.
   */
  renderCorner(renderer: THREE.WebGLRenderer, width: number, height: number) {
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(true);
    renderer.setClearColor(0x020b13, 1);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    const ratio = renderer.getPixelRatio();
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    return { sx: 0, sy: buffer.y - h, sw: w, sh: h };
  }

  dispose() {
    this.beacons.forEach((beacon) => this.dropBeacon(beacon));
    this.beacons = [];
    Object.values(this.beaconGeometry).forEach((geometry) =>
      geometry.dispose(),
    );
    // Geometry and materials are the chart's own; textures belong to the
    // moons, and the vessels' copies share the real models' geometry.
    const borrowed = new Set<THREE.Object3D>();
    this.scene.traverse((object) => {
      if (object.userData.borrowed)
        object.traverse((inner) => borrowed.add(inner));
    });
    this.scene.traverse((object) => {
      const withGeometry = object as THREE.Mesh;
      if (withGeometry.geometry && !borrowed.has(object))
        withGeometry.geometry.dispose();
    });
    this.nodes.clear();
    this.materials.forEach((m) => m.dispose());
  }
}
