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
/** The height axis runs this far above and below the plane (chart units). */
const AXIS_HALF = 6;
/** The dot lattice: this many steps out from its centre, this many layers up and down. */
const GRID_N = 9;
const GRID_LAYERS = 3;
/** How long each vessel's model is drawn on the chart (chart units). */
const VESSEL_LENGTH = { ship: 0.5, destroyer: 1.3 };
const CYAN = 0x6edcff;
/** Each kind's size on the chart (radius, chart units), for placing its name above it. */
const RADIUS: Record<HoloBody["kind"], number> = {
  sun: 0.62,
  planet: 0.34,
  anchor: 0.26,
  moon: 0.16,
  ship: 0.2,
  destroyer: 0.45,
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
    const color = new THREE.Color(CYAN);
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
              color: body.kind === "destroyer" ? 0xff8273 : 0xffd678,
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
  sync(bodies: HoloBody[], currentTarget: string | null, now: number) {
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
      if (b.kind === "ship" || b.kind === "destroyer") {
        this.syncVessel(node, b);
      } else if (b.kind !== "anchor") node.body.rotation.y = now * 0.0003;
      else node.body.rotation.y = now * 0.0008;
    }
    for (const [id, node] of this.nodes) {
      if (seen.has(id)) continue;
      this.scene.remove(node.group);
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
        VESSEL_LENGTH[b.kind as "ship" | "destroyer"] / longest,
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
