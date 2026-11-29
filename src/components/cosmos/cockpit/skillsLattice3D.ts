import * as THREE from "three";
import type { TechStackTreeNode } from "@hd/content-schema/tech-stack-tree";

/**
 * HD-16: the skills lattice for the ship's computer, one job at a time. The
 * whole tech stack laid out as the universe's Skills Lattice lays it out
 * (top-level skills on a sphere, each one's children orbiting it, deeper
 * levels fanning outward), with this job's skills lit, the branches they hang
 * from traced back to their top-level skill, and everything else dim.
 *
 * A small scene of its own, drawn by the universe's renderer through
 * holoChart3D's corner (no second WebGL context). Names are drawn over it by
 * the component, from project().
 */

const RING_RADIUS = 58;
const CORE_RADIUS = 3.2;
const NODE_RADIUS = 1.25;

/** How a node shows: this job's skill (a moon label or not), on its path, or not involved. */
export type NodeState = "featured" | "used" | "path" | "dim";

export interface LatticeNode {
  slug: string;
  name: string;
  depth: number;
  /** Names from the top-level skill down to this one. */
  path: string[];
  parent: LatticeNode | null;
  position: THREE.Vector3;
  radius: number;
  mesh: THREE.Mesh;
  halo: THREE.Sprite;
  state: NodeState;
}

const COLORS: Record<NodeState, { color: number; opacity: number; halo: number }> = {
  featured: { color: 0xe9fbff, opacity: 1, halo: 0.55 },
  used: { color: 0x8fdcff, opacity: 0.95, halo: 0.35 },
  path: { color: 0x4f8fc4, opacity: 0.75, halo: 0.12 },
  dim: { color: 0x2a4766, opacity: 0.32, halo: 0 },
};

const seeded = (text: string, salt: number) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const makeHaloTexture = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,0.9)");
  gradient.addColorStop(0.35, "rgba(180,220,255,0.42)");
  gradient.addColorStop(1, "rgba(120,180,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

export interface LatticeView {
  target: THREE.Vector3;
  azimuth: number;
  elevation: number;
  distance: number;
}

export class SkillsLattice3D {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.5, 4000);
  readonly nodes: LatticeNode[] = [];
  private readonly bySlug = new Map<string, LatticeNode>();
  private readonly segments: Array<{ from: LatticeNode; to: LatticeNode; ring: boolean }> = [];
  private readonly lines: THREE.LineSegments;
  private readonly lineColors: Float32Array;
  private readonly haloTexture = makeHaloTexture();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** The lit part's middle and size, to frame it. */
  readonly focus = { center: new THREE.Vector3(), radius: 60 };

  constructor(tree: TechStackTreeNode[]) {
    const coreGeometry = new THREE.IcosahedronGeometry(CORE_RADIUS, 1);
    this.geometries.push(coreGeometry);
    const nodeGeometries = new Map<number, THREE.BufferGeometry>();
    const geometryFor = (depth: number) => {
      if (depth === 1) return coreGeometry;
      let geometry = nodeGeometries.get(depth);
      if (!geometry) {
        geometry = new THREE.OctahedronGeometry(NODE_RADIUS * Math.pow(0.78, depth - 2), 0);
        nodeGeometries.set(depth, geometry);
        this.geometries.push(geometry);
      }
      return geometry;
    };

    const addNode = (source: TechStackTreeNode, position: THREE.Vector3, depth: number, parent: LatticeNode | null) => {
      const mesh = new THREE.Mesh(geometryFor(depth), this.material("dim"));
      mesh.position.copy(position);
      this.scene.add(mesh);
      const halo = new THREE.Sprite(this.haloMaterial("dim"));
      halo.position.copy(position);
      const radius = depth === 1 ? CORE_RADIUS : NODE_RADIUS * Math.pow(0.78, depth - 2);
      halo.scale.setScalar(radius * 5);
      halo.visible = false;
      this.scene.add(halo);
      const node: LatticeNode = {
        slug: source.slug,
        name: source.name,
        depth,
        path: [...(parent?.path ?? []), source.name],
        parent,
        position: position.clone(),
        radius,
        mesh,
        halo,
        state: "dim",
      };
      this.nodes.push(node);
      this.bySlug.set(source.slug, node);
      return node;
    };

    // Top-level skills on a sphere (a Fibonacci spiral, as the universe's
    // lattice does), spaced so their branches don't collide.
    const count = Math.max(1, tree.length);
    const largestBranch = Math.max(1, ...tree.map((root) => root.children.length));
    const branchReach = 11 + Math.min(7, largestBranch * 0.7);
    const coreSpacing = branchReach * 2 + 14;
    const sphereRadius = Math.max(RING_RADIUS, Math.sqrt((count * coreSpacing * coreSpacing) / (4 * Math.PI)));
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    const placeChildren = (
      parent: TechStackTreeNode,
      parentNode: LatticeNode,
      grandparent: THREE.Vector3 | null,
      depth: number,
      seed: number,
    ) => {
      const children = parent.children;
      if (children.length === 0) return;
      const orbit =
        depth === 2
          ? 11 + Math.min(7, children.length * 0.7)
          : Math.max(3.2, 6.2 - (depth - 3) * 1.2) + Math.min(3, children.length * 0.35);
      const parentPosition = parentNode.position;
      const outward = grandparent
        ? parentPosition.clone().sub(grandparent).normalize()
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
        const node = addNode(child, position, depth, parentNode);
        this.segments.push({ from: parentNode, to: node, ring: false });
        placeChildren(child, node, parentPosition, depth + 1, seed + index + 1);
      });
    };

    const cores = tree.map((root, index) => {
      const y = 1 - ((index + 0.5) / count) * 2;
      const ringR = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * index + (seeded(root.name, 1) - 0.5) * 0.6;
      const radius = sphereRadius * (0.88 + seeded(root.name, 2) * 0.24);
      const position = new THREE.Vector3(Math.cos(theta) * ringR * radius, y * radius * 0.85, Math.sin(theta) * ringR * radius);
      return addNode(root, position, 1, null);
    });
    cores.forEach((core, index) => {
      if (cores.length > 1) this.segments.push({ from: core, to: cores[(index + 1) % cores.length], ring: true });
    });
    tree.forEach((root, index) => placeChildren(root, cores[index], null, 2, index));

    // Every link in one draw, coloured per end.
    const points = new Float32Array(this.segments.length * 6);
    this.segments.forEach((segment, i) => {
      points.set([...segment.from.position.toArray(), ...segment.to.position.toArray()], i * 6);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
    this.lineColors = new Float32Array(this.segments.length * 6);
    geometry.setAttribute("color", new THREE.BufferAttribute(this.lineColors, 3));
    this.geometries.push(geometry);
    const lineMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.materials.set("lines", lineMaterial);
    this.lines = new THREE.LineSegments(geometry, lineMaterial);
    this.scene.add(this.lines);
    this.setSkills([], []);
  }

  private material(state: NodeState) {
    const key = `node-${state}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color: COLORS[state].color,
        transparent: true,
        opacity: COLORS[state].opacity,
        depthWrite: false,
      });
      this.materials.set(key, material);
    }
    return material;
  }

  private haloMaterial(state: NodeState): THREE.SpriteMaterial {
    const key = `halo-${state}`;
    let material = this.materials.get(key) as THREE.SpriteMaterial | undefined;
    if (!material) {
      material = new THREE.SpriteMaterial({
        map: this.haloTexture,
        color: COLORS[state].color,
        transparent: true,
        opacity: COLORS[state].halo,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.materials.set(key, material);
    }
    return material;
  }

  node(slug: string) {
    return this.bySlug.get(slug) ?? null;
  }

  /** Light this job's skills (and the paths up to their top-level skill). */
  setSkills(used: string[], featured: string[]) {
    const featuredSet = new Set(featured);
    const usedSet = new Set(used);
    const onPath = new Set<string>();
    for (const node of this.nodes) {
      if (!usedSet.has(node.slug)) continue;
      for (let up = node.parent; up; up = up.parent) onPath.add(up.slug);
    }
    const lit: THREE.Vector3[] = [];
    for (const node of this.nodes) {
      node.state = featuredSet.has(node.slug)
        ? "featured"
        : usedSet.has(node.slug)
          ? "used"
          : onPath.has(node.slug)
            ? "path"
            : "dim";
      node.mesh.material = this.material(node.state);
      node.halo.material = this.haloMaterial(node.state);
      node.halo.visible = node.state !== "dim";
      if (node.state === "featured" || node.state === "used") lit.push(node.position);
    }
    // Links: bright where both ends are lit, a trace on the path, faint elsewhere.
    const weight: Record<NodeState, number> = { featured: 1, used: 0.85, path: 0.5, dim: 0.12 };
    const tint = new THREE.Color();
    this.segments.forEach((segment, i) => {
      [segment.from, segment.to].forEach((_end, e) => {
        const w = segment.ring ? 0.1 : Math.min(weight[segment.from.state], weight[segment.to.state]);
        tint.setHex(w > 0.4 ? 0x7fd6ff : 0x2c5a85).multiplyScalar(w);
        this.lineColors.set([tint.r, tint.g, tint.b], i * 6 + e * 3);
      });
    });
    (this.lines.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;

    // What to frame: the lit skills, or the whole lattice when none are.
    const points = lit.length > 0 ? lit : this.nodes.map((node) => node.position);
    this.focus.center.set(0, 0, 0);
    points.forEach((p) => this.focus.center.add(p));
    this.focus.center.divideScalar(Math.max(1, points.length));
    // Framed on most of them: one far-off skill shouldn't shrink the rest.
    const distances = points.map((p) => p.distanceTo(this.focus.center)).sort((a, b) => a - b);
    this.focus.radius = Math.max(14, distances[Math.floor((distances.length - 1) * 0.9)] ?? 14);
  }

  /** A gentle breath on the lit skills, and the one picked or pointed at larger. */
  animate(time: number, emphasized: string | null) {
    for (const node of this.nodes) {
      const lit = node.state === "featured" || node.state === "used";
      const pulse = lit ? 1 + Math.sin(time * 1.6 + seeded(node.slug, 3) * 6.28) * 0.08 : 1;
      const scale = node.slug === emphasized ? 1.9 : pulse;
      node.mesh.scale.setScalar(scale);
      node.halo.scale.setScalar(node.radius * 5 * scale);
    }
  }

  /** The distance that frames the lit skills at this aspect. */
  fitDistance(aspect: number) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const half = Math.min(fov / 2, Math.atan(Math.tan(fov / 2) * aspect));
    return (this.focus.radius * 1.02) / Math.sin(half);
  }

  setView(view: LatticeView, aspect: number) {
    const { target, azimuth, elevation, distance } = view;
    this.camera.position.set(
      target.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(elevation) * Math.cos(azimuth),
    );
    this.camera.lookAt(target);
    this.camera.aspect = aspect;
    this.camera.near = Math.max(0.5, distance * 0.01);
    this.camera.far = distance + 600;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private readonly projected = new THREE.Vector3();
  /** A node on screen (CSS pixels in a w×h box), with how far it is; null if behind. */
  project(node: LatticeNode, w: number, h: number) {
    const p = this.projected.copy(node.position).project(this.camera);
    if (p.z > 1) return null;
    const depth = this.camera.position.distanceTo(node.position);
    const pixelsPerUnit = h / 2 / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * depth);
    return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, depth, size: node.radius * pixelsPerUnit };
  }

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
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
    this.haloTexture.dispose();
  }
}
