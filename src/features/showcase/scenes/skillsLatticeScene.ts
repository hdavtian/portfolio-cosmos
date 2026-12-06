import type * as THREE from "three";
import type { TechStackTreeNode } from "@hd/content-schema/tech-stack-tree";
import type { SceneContext, SceneData, ScenePointer, ShowcaseScene, ThreeModule } from "./types";

// A preview of the cinematic Skills Lattice, rebuilt as its own module from the
// lattice code in ResumeSpace3D.tsx (which stays untouched): cores on a ring,
// their children orbiting them, deeper levels fanning outward, and data
// particles flowing along every link. Driven by the published tech stack.
//
// HD-10: the camera travels. Every ten seconds it flies to another top-level
// skill (each once before any repeats) and holds there, with that skill's whole
// branch in focus - the skill, every node under it, their names and links -
// and the rest of the lattice soft, wherever it sits in depth. The focus is
// the universe's own LatticeFocusPass, by membership rather than distance:
// each node, name and link has an invisible white twin that only the focus
// mask sees, and only the focused branch's twins are switched on.

const RING_RADIUS = 58;
const CORE_RADIUS = 3.2;
const NODE_RADIUS = 1.25;
const SHELL_RADIUS = 396;
/** Seconds held at a skill, then spent flying to the next: 10s a stop (faster was disorienting). */
const HOLD_SECONDS = 7.5;
const FLY_SECONDS = 2.5;
/** How much of the screen the branch in focus fills (its sphere's share of the narrower field). */
const FRAME_FILL = 1.3;
/** The focus mask is drawn at this fraction of the frame, which feathers its edge. */
const FOCUS_MASK_SCALE = 0.5;
/**
 * An opened project: the tour stops, the camera frames every skill the
 * project used, wherever in the lattice they sit, and a gold thread runs
 * through them, since they rarely share a parent. Closing it resumes the tour.
 */
const PROJECT_FILL = 0.82;
const PROJECT = -2;
const THREAD_COLOR = 0xffcc2e;
const THREAD_RADIUS = 0.3;
/** Seconds before the thread starts drawing (the camera is on its way), and how long it takes. */
const THREAD_DELAY = 0.9;
const THREAD_DRAW = 1.6;
const THREAD_SPARKS = 28;
/** With a project open, the picture moves right by this share of the screen, clear of the preview on the left (wide screens). */
const PROJECT_SHIFT = 0.2;
interface LatticeNode {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  halo: THREE.Sprite;
  label: THREE.Sprite | null;
  /** The label's own size and height, before an opened project enlarges it. */
  labelScale: THREE.Vector3;
  labelY: number;
  key: string;
  depth: number;
  phase: number;
  baseScale: number;
  /** Keys of this node and its ancestors, for lighting a whole path. */
  pathKeys: string[];
  /** The top-level skill this node belongs to (its index in the stack). */
  coreIndex: number;
  /** White stand-ins drawn only into the focus mask, on while the branch is in focus. */
  maskTwins: THREE.Object3D[];
}

interface FlowParticle {
  segment: number;
  offset: number;
  speed: number;
}

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9#+]/g, "");

const makeHaloTexture = (THREE: ThreeModule) => {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,0.9)");
  gradient.addColorStop(0.35, "rgba(180,220,255,0.42)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

/**
 * A name over a node. Headings read bright and cool; a child reads smaller and
 * a shade warmer, so the two levels tell apart at a glance.
 */
const makeLabel = (THREE: ThreeModule, text: string, size: number, isCore = true) => {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `${isCore ? 600 : 500} 44px "JetBrains Mono", Menlo, monospace`;
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(text.toUpperCase()).width) + 24;
  canvas.width = width;
  canvas.height = 64;
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.fillStyle = isCore ? "rgba(223, 246, 255, 1)" : "rgba(196, 214, 232, 1)";
  ctx.shadowColor = isCore ? "rgba(110, 215, 255, 0.9)" : "rgba(120, 170, 220, 0.7)";
  ctx.shadowBlur = isCore ? 12 : 8;
  ctx.fillText(text.toUpperCase(), 12, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0 }),
  );
  sprite.scale.set((width / 64) * size, size, 1);
  return sprite;
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export async function createSkillsLatticeScene(
  THREE: ThreeModule,
  data: SceneData,
  context: SceneContext,
): Promise<ShowcaseScene> {
  // Post-processing loads with this scene, not with the page (three.js is lazy).
  const [{ EffectComposer }, { RenderPass }, { OutputPass }, { LatticeFocusPass, FOCUS_LAYER }] = await Promise.all([
    import("three/examples/jsm/postprocessing/EffectComposer.js"),
    import("three/examples/jsm/postprocessing/RenderPass.js"),
    import("three/examples/jsm/postprocessing/OutputPass.js"),
    import("../../../components/cosmos/latticeFocusPass"),
  ]);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.5, 3000);
  const root = new THREE.Group();
  scene.add(root);

  const haloTexture = makeHaloTexture(THREE);
  const nodes: LatticeNode[] = [];
  // `core` is the branch a link belongs to; -1 for the links between skills.
  const segments: Array<{ from: THREE.Vector3; to: THREE.Vector3; core: number }> = [];
  const disposables: Array<{ dispose: () => void }> = [haloTexture];

  // Faint stained-glass wire shell and stars, standing in for the envelope.
  const shellGeometry = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(SHELL_RADIUS * 0.55, 1));
  const shellColors = new Float32Array(shellGeometry.getAttribute("position").count * 3);
  const palette = [0x2f6fff, 0x27dcff, 0x6f47ff, 0xdb43ff, 0x28e0b7, 0xffb13a].map((hex) => new THREE.Color(hex));
  for (let i = 0; i < shellColors.length / 3; i += 2) {
    const color = palette[Math.floor(i / 8) % palette.length];
    for (let v = 0; v < 2; v += 1) shellColors.set([color.r, color.g, color.b], (i + v) * 3);
  }
  shellGeometry.setAttribute("color", new THREE.BufferAttribute(shellColors, 3));
  const shell = new THREE.LineSegments(
    shellGeometry,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  root.add(shell);
  disposables.push(shellGeometry, shell.material);

  const starPositions = new Float32Array(1400 * 3);
  for (let i = 0; i < 1400; i += 1) {
    const direction = new THREE.Vector3().randomDirection().multiplyScalar(700 + Math.random() * 600);
    starPositions.set([direction.x, direction.y, direction.z], i * 3);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
  const stars = new THREE.Points(
    starGeometry,
    new THREE.PointsMaterial({ color: 0xbfd9ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.55 }),
  );
  scene.add(stars);
  disposables.push(starGeometry, stars.material);

  // What the focus mask draws for a branch in focus: plain white.
  const maskWhite = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const maskLineWhite = new THREE.LineBasicMaterial({ color: 0xffffff });
  disposables.push(maskWhite, maskLineWhite);
  const maskOnly = <T extends THREE.Object3D>(object: T) => {
    object.layers.set(FOCUS_LAYER);
    object.visible = false;
    return object;
  };

  const coreGeometry = new THREE.IcosahedronGeometry(CORE_RADIUS, 1);
  const coreEdges = new THREE.EdgesGeometry(coreGeometry);
  disposables.push(coreGeometry, coreEdges);

  const addNode = (
    name: string,
    position: THREE.Vector3,
    depth: number,
    phase: number,
    pathKeys: string[],
  ): LatticeNode => {
    const isCore = depth === 1;
    const radius = isCore ? CORE_RADIUS : NODE_RADIUS * Math.pow(0.78, depth - 2);
    const geometry = isCore ? coreGeometry : new THREE.OctahedronGeometry(radius, 0);
    const material = new THREE.MeshBasicMaterial({
      color: isCore ? 0x8fd3ff : 0xdaf1ff,
      transparent: true,
      opacity: isCore ? 0.92 : 0.85,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    const edges = new THREE.LineSegments(
      isCore ? coreEdges : new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: 0xf4fbff, transparent: true, opacity: 0.8, depthWrite: false }),
    );
    edges.scale.setScalar(1.015);
    mesh.add(edges);
    mesh.position.copy(position);
    root.add(mesh);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTexture,
        color: isCore ? 0x8fd3ff : 0xdaf1ff,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    halo.position.copy(position);
    halo.scale.setScalar(radius * 4.6);
    root.add(halo);

    const label = makeLabel(THREE, name, isCore ? 3.4 : 1.6, isCore);
    label.position.set(position.x, position.y + radius + (isCore ? 3.4 : 1.8), position.z);
    root.add(label);

    // Mask twins: the node's shape, and its name's letters. Children of what
    // they stand in for, so they follow its pulse and position.
    const meshTwin = maskOnly(new THREE.Mesh(geometry, maskWhite));
    mesh.add(meshTwin);
    const labelTwinMaterial = new THREE.SpriteMaterial({
      map: label.material.map,
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.2,
      depthWrite: false,
    });
    const labelTwin = maskOnly(new THREE.Sprite(labelTwinMaterial));
    label.add(labelTwin);

    if (!isCore) disposables.push(geometry, edges.geometry);
    disposables.push(material, edges.material, halo.material, label.material, label.material.map!, labelTwinMaterial);

    const node: LatticeNode = {
      mesh,
      halo,
      label,
      labelScale: label.scale.clone(),
      labelY: label.position.y,
      key: normalize(name),
      depth,
      phase,
      baseScale: 1,
      pathKeys: [...pathKeys, normalize(name)],
      coreIndex: currentCore,
      maskTwins: [meshTwin, labelTwin],
    };
    nodes.push(node);
    // What the camera frames for this branch: the node and the name above it.
    branchPoints[currentCore]?.push(position.clone(), label.position.clone());
    return node;
  };

  const roots = data.techStack;
  let currentCore = 0;
  const branchPoints: THREE.Vector3[][] = roots.map(() => []);
  // Cores on a sphere, not a ring (the same layout as the universe's lattice):
  // a Fibonacci spiral spreads them evenly, the radius grows with the count
  // so neighbours stay a branch-width apart, and a jitter seeded from the
  // name loosens the pattern while keeping the layout the same every visit.
  const seeded = (text: string, salt: number) => {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return ((h >>> 0) % 10000) / 10000;
  };
  const largestBranch = Math.max(1, ...roots.map((root) => root.children.length));
  const branchReach = 11 + Math.min(7, largestBranch * 0.7);
  const coreSpacing = branchReach * 2 + 14;
  const count = Math.max(1, roots.length);
  const sphereRadius = Math.max(RING_RADIUS, Math.sqrt((count * coreSpacing * coreSpacing) / (4 * Math.PI)));
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const corePositions = roots.map((root, index) => {
    const y = 1 - ((index + 0.5) / count) * 2;
    const ringR = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * index + (seeded(root.name, 1) - 0.5) * 0.6;
    const radius = sphereRadius * (0.88 + seeded(root.name, 2) * 0.24);
    return new THREE.Vector3(Math.cos(theta) * ringR * radius, y * radius * 0.85, Math.sin(theta) * ringR * radius);
  });

  // Ring links between neighbouring cores.
  corePositions.forEach((position, index) => {
    if (corePositions.length < 2) return;
    segments.push({ from: position.clone(), to: corePositions[(index + 1) % corePositions.length].clone(), core: -1 });
  });

  // Children orbit their parent; deeper rings tilt away from the grandparent.
  const placeChildren = (
    parent: TechStackTreeNode,
    parentPosition: THREE.Vector3,
    grandparentPosition: THREE.Vector3 | null,
    depth: number,
    pathKeys: string[],
    seed: number,
  ) => {
    const children = parent.children;
    if (children.length === 0) return;
    const orbit =
      depth === 2
        ? 11 + Math.min(7, children.length * 0.7)
        : Math.max(3.2, 6.2 - (depth - 3) * 1.2) + Math.min(3, children.length * 0.35);
    // A core's ring faces away from the lattice's centre, fanning into empty
    // space; deeper rings face away from the grandparent.
    const outward = grandparentPosition
      ? parentPosition.clone().sub(grandparentPosition).normalize()
      : parentPosition.clone().normalize();
    const axisA = new THREE.Vector3();
    const axisB = new THREE.Vector3();
    let center = parentPosition.clone();
    if (depth === 2 && outward.lengthSq() < 1e-6) {
      axisA.set(1, 0, 0);
      axisB.set(0, 0, 1);
    } else {
      const helper = Math.abs(outward.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      axisA.crossVectors(outward, helper).normalize();
      axisB.crossVectors(outward, axisA).normalize();
      center = parentPosition.clone().addScaledVector(outward, orbit * 0.55);
    }
    children.forEach((child, index) => {
      const angle = (index / Math.max(1, children.length)) * Math.PI * 2 + seed * 0.35;
      const position = center
        .clone()
        .addScaledVector(axisA, Math.cos(angle) * orbit)
        .addScaledVector(axisB, Math.sin(angle) * orbit)
        .addScaledVector(outward, depth === 2 ? Math.sin(angle * 1.4) * 2.2 : 0);
      addNode(child.name, position, depth, seed * 2.13 + index * 0.77 + depth * 0.31, pathKeys);
      segments.push({ from: parentPosition.clone(), to: position.clone(), core: currentCore });
      placeChildren(child, position, parentPosition, depth + 1, [...pathKeys, normalize(child.name)], seed + index + 1);
    });
  };

  roots.forEach((core, index) => {
    currentCore = index;
    addNode(core.name, corePositions[index], 1, index * 1.73, []);
    placeChildren(core, corePositions[index], null, 2, [normalize(core.name)], index);
  });

  const linePoints = new Float32Array(segments.length * 6);
  segments.forEach((segment, index) => {
    linePoints.set([segment.from.x, segment.from.y, segment.from.z, segment.to.x, segment.to.y, segment.to.z], index * 6);
  });
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute("position", new THREE.BufferAttribute(linePoints, 3));
  const lines = new THREE.LineSegments(
    lineGeometry,
    new THREE.LineBasicMaterial({ color: 0x9ad9ff, transparent: true, opacity: 0.36, depthWrite: false }),
  );
  root.add(lines);
  disposables.push(lineGeometry, lines.material);

  // Data packets flowing along the links.
  const flowCount = Math.min(360, segments.length * 3);
  const flowPositions = new Float32Array(flowCount * 3);
  const flowGeometry = new THREE.BufferGeometry();
  flowGeometry.setAttribute("position", new THREE.BufferAttribute(flowPositions, 3));
  const flow = new THREE.Points(
    flowGeometry,
    new THREE.PointsMaterial({
      color: 0xe8f6ff,
      size: 0.72,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  flow.frustumCulled = false;
  root.add(flow);
  disposables.push(flowGeometry, flow.material);
  const particles: FlowParticle[] = Array.from({ length: flowCount }, () => ({
    segment: Math.floor(Math.random() * Math.max(1, segments.length)),
    offset: Math.random(),
    speed: 0.08 + Math.random() * 0.26,
  }));

  let lit = new Set<string>();
  let litPaths = new Set<string>();
  let time = 0;
  let azimuth = 0.6;
  let elevation = 0.42;
  const scratch = new THREE.Vector3();
  const litColor = new THREE.Color(0xfff1c2);
  const coreColor = new THREE.Color(0x8fd3ff);
  const nodeColor = new THREE.Color(0xdaf1ff);

  // --- Travel between the top-level skills -------------------------------
  // One sphere per branch: what the camera frames and what stays in focus.
  const stops = branchPoints.map((points, index) => {
    const sphere = new THREE.Sphere().setFromPoints(points.length ? points : [corePositions[index]]);
    sphere.radius = Math.max(sphere.radius, CORE_RADIUS * 3) + 2.5;
    return sphere;
  });
  const traveling = stops.length > 0;

  // Each skill once, in a random order, before any repeats; never the same twice running.
  let bag: number[] = [];
  let stopIndex = -1;
  const nextStop = () => {
    if (bag.length === 0) {
      bag = stops.map((_, index) => index).filter((index) => stops.length < 2 || index !== stopIndex);
      for (let i = bag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop() ?? 0;
  };

  const up = new THREE.Vector3(0, 1, 0);
  /** Where the camera sits for a stop: outside the branch, three-quarters on, far enough to frame it. */
  const viewFor = (sphere: THREE.Sphere, fill = FRAME_FILL) => {
    const outward = sphere.center.lengthSq() > 1e-6 ? sphere.center.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const direction = outward.applyAxisAngle(up, 0.45);
    direction.y += 0.28;
    direction.normalize();
    const halfVertical = THREE.MathUtils.degToRad(camera.fov) / 2;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * camera.aspect);
    const distance = sphere.radius / (Math.sin(Math.min(halfVertical, halfHorizontal)) * fill);
    return sphere.center.clone().addScaledVector(direction, distance);
  };

  const from = { position: new THREE.Vector3(), target: new THREE.Vector3(), radius: 1 };
  const to = { position: new THREE.Vector3(), target: new THREE.Vector3(), radius: 1 };
  const view = { position: new THREE.Vector3(), target: new THREE.Vector3(), radius: 1 };
  let legTime = 0;
  let flying = false;
  // What is being framed, and how full: a skill's branch, or an opened project.
  let framed: { sphere: THREE.Sphere; fill: number } | null = null;
  const flyTo = (sphere: THREE.Sphere, fill: number, first: boolean) => {
    framed = { sphere, fill };
    from.position.copy(first ? viewFor(sphere, fill) : view.position);
    from.target.copy(first ? sphere.center : view.target);
    from.radius = first ? sphere.radius : view.radius;
    to.position.copy(viewFor(sphere, fill));
    to.target.copy(sphere.center);
    to.radius = sphere.radius;
    legTime = 0;
    flying = !first;
  };
  const beginLeg = (first: boolean) => {
    stopIndex = nextStop();
    flyTo(stops[stopIndex], FRAME_FILL, first);
  };
  if (traveling) beginLeg(true);

  // The path swings round the lattice rather than through it: the direction
  // turns on a sphere about the centre while the distance eases between the
  // two, bowing outward mid-flight.
  const fromDirection = new THREE.Vector3();
  const toDirection = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const partial = new THREE.Quaternion();
  const flightPosition = (t: number, out: THREE.Vector3) => {
    const fromLength = from.position.length();
    const toLength = to.position.length();
    fromDirection.copy(from.position).divideScalar(Math.max(1e-6, fromLength));
    toDirection.copy(to.position).divideScalar(Math.max(1e-6, toLength));
    turn.setFromUnitVectors(fromDirection, toDirection);
    partial.identity().slerp(turn, t);
    const bow = Math.sin(Math.PI * t) * sphereRadius * 0.35;
    return out
      .copy(fromDirection)
      .applyQuaternion(partial)
      .multiplyScalar(THREE.MathUtils.lerp(fromLength, toLength, t) + bow);
  };

  // The focus mask: a sphere drawn only into the focus pass (the main render,
  // on layer 0, never sees it).
  // Each branch's links, as one white twin for the mask.
  const linkTwins = roots.map((_, coreIndex) => {
    const own = segments.filter((segment) => segment.core === coreIndex);
    const points = new Float32Array(own.length * 6);
    own.forEach((segment, index) => {
      points.set([segment.from.x, segment.from.y, segment.from.z, segment.to.x, segment.to.y, segment.to.z], index * 6);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
    disposables.push(geometry);
    const twin = maskOnly(new THREE.LineSegments(geometry, maskLineWhite));
    root.add(twin);
    return twin;
  });
  // Switches the mask twins over to the branch now in focus (-1: none;
  // PROJECT: the opened project's skills and its thread).
  let maskedCore = -1;
  const maskBranch = (coreIndex: number) => {
    if (coreIndex === maskedCore) return;
    maskedCore = coreIndex;
    if (thread) thread.twin.visible = coreIndex === PROJECT;
    nodes.forEach((node) => {
      const on = coreIndex === PROJECT ? (project?.keys.has(node.key) ?? false) : node.coreIndex === coreIndex;
      node.maskTwins.forEach((twin) => {
        twin.visible = on;
      });
    });
    linkTwins.forEach((twin, index) => {
      twin.visible = index === coreIndex;
    });
  };

  // --- An opened project ---------------------------------------------------
  let project: { keys: Set<string>; sphere: THREE.Sphere } | null = null;
  let projectKey = "";
  let projectDim = 0;
  type Thread = {
    path: THREE.CurvePath<THREE.Vector3>;
    mesh: THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial>;
    twin: THREE.Mesh;
    sparks: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
    total: number;
    age: number;
    leaving: boolean;
  };
  let thread: Thread | null = null;
  const leaving: Thread[] = [];

  const disposeThread = (old: Thread) => {
    root.remove(old.mesh, old.twin, old.sparks);
    old.mesh.geometry.dispose();
    old.mesh.material.dispose();
    old.sparks.geometry.dispose();
    old.sparks.material.dispose();
  };

  /** A thread through the points, nearest first, each hop arcing outward round the lattice rather than through it. */
  const buildThread = (points: THREE.Vector3[]): Thread | null => {
    if (points.length < 2) return null;
    const centroid = points.reduce((sum, point) => sum.add(point), new THREE.Vector3()).divideScalar(points.length);
    const remaining = [...points];
    remaining.sort((a, b) => b.distanceToSquared(centroid) - a.distanceToSquared(centroid));
    const ordered = [remaining.shift()!];
    while (remaining.length) {
      const last = ordered[ordered.length - 1];
      let best = 0;
      remaining.forEach((point, index) => {
        if (point.distanceToSquared(last) < remaining[best].distanceToSquared(last)) best = index;
      });
      ordered.push(remaining.splice(best, 1)[0]);
    }
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < ordered.length - 1; i += 1) {
      const a = ordered[i];
      const b = ordered[i + 1];
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const outward = mid.lengthSq() > 1e-6 ? mid.clone().normalize() : up.clone();
      path.add(new THREE.QuadraticBezierCurve3(a, mid.addScaledVector(outward, a.distanceTo(b) * 0.28), b));
    }
    const geometry = new THREE.TubeGeometry(path, Math.max(48, (ordered.length - 1) * 36), THREAD_RADIUS, 6, false);
    const material = new THREE.MeshBasicMaterial({
      color: THREAD_COLOR,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geometry, material);
    const twin = maskOnly(new THREE.Mesh(geometry, maskWhite));
    const total = geometry.index?.count ?? 0;
    geometry.setDrawRange(0, 0);
    const sparkGeometry = new THREE.BufferGeometry();
    sparkGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(THREAD_SPARKS * 3), 3));
    const sparks = new THREE.Points(
      sparkGeometry,
      new THREE.PointsMaterial({
        color: 0xfff1c2,
        size: 1.3,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sparks.frustumCulled = false;
    root.add(mesh, twin, sparks);
    return { path, mesh, twin, sparks, total, age: 0, leaving: false };
  };

  const updateThread = (item: Thread, dt: number) => {
    item.age += dt;
    const drawn = THREE.MathUtils.clamp((item.age - THREAD_DELAY) / THREAD_DRAW, 0, 1);
    if (!item.leaving) {
      // Draw in whole rings of the tube (6 sides, 2 triangles each).
      item.mesh.geometry.setDrawRange(0, Math.floor((item.total * easeInOut(drawn)) / 36) * 36);
      item.sparks.material.opacity = drawn >= 1 ? Math.min(0.9, item.sparks.material.opacity + dt * 2) : 0;
    } else {
      item.mesh.material.opacity = Math.max(0, item.mesh.material.opacity - dt * 2.4);
      item.sparks.material.opacity = Math.max(0, item.sparks.material.opacity - dt * 2.4);
    }
    // Sparks run along the thread, like the packets on the lattice's links.
    if (item.sparks.material.opacity > 0) {
      const positions = item.sparks.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < THREAD_SPARKS; i += 1) {
        item.path.getPointAt((time * 0.09 + i / THREAD_SPARKS) % 1, scratch);
        positions.setXYZ(i, scratch.x, scratch.y, scratch.z);
      }
      positions.needsUpdate = true;
    }
  };

  const { renderer } = context;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const drawingSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const focusPass = new LatticeFocusPass(scene, camera, drawingSize.x, drawingSize.y, FOCUS_MASK_SCALE, true);
  composer.addPass(focusPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);
  disposables.push(focusPass, outputPass, composer);
  let focusStrength = 0;
  const lean = new THREE.Vector3();

  return {
    scene,
    camera,
    progress: () => 1,
    update(dt: number, pointer: ScenePointer, visible: boolean) {
      if (!visible) return;
      time += dt;

      let focusedCore = -1;
      if (traveling) {
        legTime += dt;
        if (flying) {
          const t = Math.min(1, legTime / FLY_SECONDS);
          const eased = easeInOut(t);
          flightPosition(eased, view.position);
          view.target.lerpVectors(from.target, to.target, eased);
          view.radius = THREE.MathUtils.lerp(from.radius, to.radius, eased);
          // Focus lets go on the way and takes hold again on arrival.
          const want = 1 - Math.sin(Math.PI * t) * 0.85;
          focusStrength += (want - focusStrength) * (1 - Math.exp(-10 * dt));
          focusedCore = t < 0.5 ? -1 : project ? PROJECT : stopIndex;
          if (t >= 1) {
            flying = false;
            legTime = 0;
          }
        } else {
          view.position.copy(to.position);
          view.target.copy(to.target);
          view.radius = to.radius;
          focusStrength += (1 - focusStrength) * (1 - Math.exp(-4 * dt));
          focusedCore = project ? PROJECT : stopIndex;
          // An opened project holds the camera until it is closed.
          if (!project && legTime >= HOLD_SECONDS) beginLeg(false);
        }

        // A slow sway round the skill, and the pointer leans the view.
        lean.copy(view.position).sub(view.target);
        lean.applyAxisAngle(up, Math.sin(time * 0.25) * 0.12 + pointer.x * 0.7);
        lean.y -= pointer.y * view.radius * 1.2;
        camera.position.copy(view.target).add(lean);
        // The skill sits in the middle of the screen.
        camera.lookAt(view.target);
        maskBranch(focusedCore);
        focusPass.strength = focusStrength;
      } else {
        // Nothing to travel to: the slow orbit round the whole lattice.
        azimuth += dt * 0.06;
        const targetElevation = 0.42 - pointer.y * 0.5;
        elevation += (targetElevation - elevation) * (1 - Math.exp(-2 * dt));
        const angle = azimuth + pointer.x * 0.9;
        const distance = sphereRadius * 1.85 + Math.sin(time * 0.08) * 10;
        camera.position.set(
          Math.cos(angle) * Math.cos(elevation) * distance,
          Math.sin(elevation) * distance,
          Math.sin(angle) * Math.cos(elevation) * distance,
        );
        camera.lookAt(0, 0, 0);
        focusPass.strength = 0;
      }
      shell.rotation.y += dt * 0.01;

      // The rest of the lattice steps back while a project's thread is up.
      projectDim += ((project ? 1 : 0) - projectDim) * (1 - Math.exp(-3 * dt));
      // Film offset is in the film's millimeters; 35mm across is the whole width.
      const shift = camera.aspect > 1.2 ? -PROJECT_SHIFT * camera.getFilmWidth() * projectDim : 0;
      if (Math.abs(shift - camera.filmOffset) > 1e-4) {
        camera.filmOffset = shift;
        camera.updateProjectionMatrix();
      }
      // The project's skill names grow with the camera's distance, so they read from the wide view.
      const labelGrow = THREE.MathUtils.clamp(camera.position.distanceTo(view.target) / 42, 1, 6);
      lines.material.opacity = 0.36 * (1 - 0.6 * projectDim);
      flow.material.opacity = 0.85 * (1 - 0.6 * projectDim);
      if (thread) updateThread(thread, dt);
      for (let i = leaving.length - 1; i >= 0; i -= 1) {
        updateThread(leaving[i], dt);
        if (leaving[i].mesh.material.opacity <= 0) disposeThread(leaving.splice(i, 1)[0]);
      }

      const highlighting = lit.size > 0;
      nodes.forEach((node) => {
        const isLit = lit.has(node.key);
        const onPath = litPaths.has(node.key);
        const inFocus = node.coreIndex === focusedCore;
        const pulse = 1 + Math.sin(time * 1.7 + node.phase) * 0.08;
        const boost = isLit ? 1.6 : onPath ? 1.15 : 1;
        node.mesh.scale.setScalar(node.baseScale * pulse * boost);
        const material = node.mesh.material;
        material.color.copy(isLit ? litColor : node.depth === 1 ? coreColor : nodeColor);
        material.opacity = highlighting && !isLit && !onPath ? 0.28 : node.depth === 1 ? 0.92 : 0.85;
        node.halo.material.opacity = isLit ? 0.85 : highlighting && !onPath ? 0.08 : 0.28;
        node.halo.material.color.copy(isLit ? litColor : node.depth === 1 ? coreColor : nodeColor);
        node.halo.scale.setScalar((node.depth === 1 ? CORE_RADIUS : NODE_RADIUS) * (isLit ? 7 : 4.6));
        if (node.label) {
          const grow = isLit ? 1 + (labelGrow - 1) * projectDim : 1;
          node.label.scale.copy(node.labelScale).multiplyScalar(grow);
          node.label.position.y = node.labelY + (node.labelScale.y * (grow - 1)) / 2;
          // Children keep a quiet label of their own, so the tree can be read
          // without hovering; it steps back while a project is highlighted.
          // The branch in focus reads clearly.
          const resting = node.depth === 1 ? (highlighting ? 0.35 : 0.75) : highlighting ? 0.12 : 0.42;
          const focused = node.depth === 1 ? 1 : highlighting ? 0.45 : 0.85;
          const target = isLit ? 1 : inFocus ? focused : resting;
          node.label.material.opacity += (target - node.label.material.opacity) * (1 - Math.exp(-6 * dt));
        }
      });

      const positions = flowGeometry.getAttribute("position") as THREE.BufferAttribute;
      particles.forEach((particle, index) => {
        const segment = segments[particle.segment % segments.length];
        if (!segment) return;
        const progress = (time * particle.speed + particle.offset) % 1;
        scratch.lerpVectors(segment.from, segment.to, progress);
        positions.setXYZ(index, scratch.x, scratch.y, scratch.z);
      });
      positions.needsUpdate = true;
    },
    render() {
      composer.render();
    },
    resize(width: number, height: number) {
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
      // The framing depends on the aspect: re-frame the stop being held.
      if (traveling && !flying && framed) to.position.copy(viewFor(framed.sphere, framed.fill));
    },
    setHighlights(technologies: string[]) {
      lit = new Set(technologies.map(normalize));
      litPaths = new Set(nodes.filter((node) => lit.has(node.key)).flatMap((node) => node.pathKeys));

      // The skills this project used, once each, wherever they sit.
      const seen = new Set<string>();
      const matched = nodes.filter((node) => lit.has(node.key) && !seen.has(node.key) && seen.add(node.key));
      const key = [...seen].sort().join("|");
      if (import.meta.env.DEV && technologies.length) {
        const missing = technologies.filter((tech) => !seen.has(normalize(tech)));
        console.debug("[lattice] project skills", `${seen.size}/${technologies.length} found`, missing.length ? `not in the lattice: ${missing.join(", ")}` : "");
      }
      if (key === projectKey) return;
      projectKey = key;
      if (thread) {
        thread.leaving = true;
        thread.twin.visible = false;
        leaving.push(thread);
        thread = null;
      }
      maskedCore = Number.NaN; // re-mask on the next frame
      if (matched.length === 0) {
        if (project) {
          project = null;
          if (traveling) beginLeg(false);
        }
        return;
      }
      const points = matched.flatMap((node) => [node.mesh.position.clone(), ...(node.label ? [node.label.position.clone()] : [])]);
      const sphere = new THREE.Sphere().setFromPoints(points);
      sphere.radius = Math.max(sphere.radius, CORE_RADIUS * 3) + 4;
      project = { keys: seen, sphere };
      thread = buildThread(matched.map((node) => node.mesh.position.clone()));
      if (traveling) flyTo(sphere, PROJECT_FILL, view.position.lengthSq() === 0);
    },
    dispose() {
      if (thread) disposeThread(thread);
      leaving.forEach(disposeThread);
      disposables.forEach((item) => item.dispose());
    },
  };
}
