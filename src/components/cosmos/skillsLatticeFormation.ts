import * as THREE from "three";

/**
 * The Skills lattice builds itself on arrival (HD-20): sparks fly in and form
 * each core in turn, its name appearing as it forms, then each core's children
 * form the same way. A link (and the packets on it) shows once the node that
 * completes it has formed.
 *
 * Times are offsets from the moment the build starts (the camera crossing
 * into the shell). Cores start in a staggered wave rather than strictly one
 * after another, which would take 17 x 0.7s.
 */
export const LATTICE_FORM = {
  coreStaggerMs: 170,
  coreDurationMs: 620,
  /** Gap between the last core finishing and the first children starting. */
  childPhaseGapMs: 150,
  /** Each core's children start this long after the previous core's. */
  childClusterStaggerMs: 110,
  childStaggerMs: 28,
  childDurationMs: 460,
  /** The ring's closing link, drawn once every core has formed. */
  ringCloseMs: 700,
  coreSparks: 12,
  childSparks: 3,
  coreSparkRadius: 24,
  childSparkRadius: 8,
} as const;

export type LatticeFormationSlot = { formAtMs: number; formForMs: number };

/**
 * Formation times for every node. `branchSizes[k]` is the number of nodes
 * beneath core k, in the order they were placed (depth first), which is also
 * the order their links were written, so a link group can be drawn as a prefix.
 */
export function latticeFormationSchedule(branchSizes: number[]): {
  cores: LatticeFormationSlot[];
  /** Ring link i (core i to core i+1) draws itself while core i+1 forms; the last closes the ring. */
  ring: LatticeFormationSlot[];
  children: LatticeFormationSlot[][];
  endMs: number;
} {
  const f = LATTICE_FORM;
  const cores = branchSizes.map((_, k) => ({
    formAtMs: k * f.coreStaggerMs,
    formForMs: f.coreDurationMs,
  }));
  const coresDoneMs =
    branchSizes.length > 0
      ? (branchSizes.length - 1) * f.coreStaggerMs + f.coreDurationMs
      : 0;
  const n = branchSizes.length;
  const ring = cores.map((_, i) =>
    i < n - 1
      ? {
          formAtMs: cores[i + 1].formAtMs + f.coreDurationMs * 0.2,
          formForMs: f.coreDurationMs * 0.8,
        }
      : { formAtMs: coresDoneMs, formForMs: f.ringCloseMs },
  );
  const childStart = coresDoneMs + f.childPhaseGapMs;
  let endMs = n > 0 ? coresDoneMs + f.ringCloseMs : 0;
  const children = branchSizes.map((size, k) =>
    Array.from({ length: size }, (_, j) => {
      const slot = {
        formAtMs: childStart + k * f.childClusterStaggerMs + j * f.childStaggerMs,
        formForMs: f.childDurationMs,
      };
      endMs = Math.max(endMs, slot.formAtMs + slot.formForMs);
      return slot;
    }),
  );
  return { cores, ring, children, endMs };
}

/** 0 before a node starts forming, 1 once it has formed. */
export const formationProgress = (
  slot: LatticeFormationSlot,
  elapsedMs: number,
): number =>
  THREE.MathUtils.clamp((elapsedMs - slot.formAtMs) / Math.max(1, slot.formForMs), 0, 1);

/** How much of the node itself shows: it materializes as its sparks arrive. */
export const formationBody = (f: number): number =>
  THREE.MathUtils.smoothstep(f, 0.5, 1);

/** A core's name appears as the core forms. */
export const CORE_LABEL_AT = 0.75;

/**
 * Draws a set of line segments partway: segment k runs from its start toward
 * its end by `progressOf(k)` (eased). `full` holds the finished positions.
 */
export function growLineSegments(
  geometry: THREE.BufferGeometry,
  full: Float32Array,
  progressOf: (segment: number) => number,
): void {
  const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
  const out = attr.array as Float32Array;
  const segments = full.length / 6;
  for (let k = 0; k < segments; k += 1) {
    const p = progressOf(k);
    const e = p * p * (3 - 2 * p);
    const o = k * 6;
    for (let c = 0; c < 3; c += 1) {
      out[o + c] = full[o + c];
      out[o + 3 + c] = full[o + c] + (full[o + 3 + c] - full[o + c]) * e;
    }
  }
  attr.needsUpdate = true;
}

export type LatticeSparks = {
  points: THREE.Points;
  /** Index into the lattice's node list for each spark. */
  nodeIndex: Uint16Array;
  /** Where each spark starts, relative to its node. */
  offsets: Float32Array;
  /** Fraction of the node's formation before this spark sets off. */
  delays: Float32Array;
};

/** Builds the spark cloud; `sparksFor(i)` gives node i's count and radius. */
export function createLatticeSparks(
  nodeCount: number,
  sparksFor: (index: number) => { count: number; radius: number },
  layer: number,
): LatticeSparks | null {
  const counts = Array.from({ length: nodeCount }, (_, i) => sparksFor(i));
  const total = counts.reduce((sum, c) => sum + c.count, 0);
  if (total === 0) return null;
  const nodeIndex = new Uint16Array(total);
  const offsets = new Float32Array(total * 3);
  const delays = new Float32Array(total);
  const dir = new THREE.Vector3();
  let s = 0;
  counts.forEach(({ count, radius }, i) => {
    for (let k = 0; k < count; k += 1) {
      dir.randomDirection().multiplyScalar(radius * (0.6 + Math.random() * 0.4));
      nodeIndex[s] = i;
      offsets[s * 3] = dir.x;
      offsets[s * 3 + 1] = dir.y;
      offsets[s * 3 + 2] = dir.z;
      delays[s] = Math.random() * 0.15;
      s += 1;
    }
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  geom.setAttribute("color", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  const points = new THREE.Points(
    geom,
    new THREE.PointsMaterial({
      size: 0.9,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      vertexColors: true,
    }),
  );
  points.layers.set(layer);
  points.renderOrder = 9;
  points.frustumCulled = false;
  points.visible = false;
  return { points, nodeIndex, offsets, delays };
}

const sparkColor = new THREE.Color(0xe8f6ff);
const sparkPos = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);

/**
 * Moves every spark for this frame. `progressOf(i)` is node i's formation
 * progress and `positionOf(i)` its position in the lattice's local space.
 * Sparks spiral in, sit in the node as it appears, then fade; additive
 * blending makes a black spark invisible.
 */
export function updateLatticeSparks(
  sparks: LatticeSparks,
  progressOf: (index: number) => number,
  positionOf: (index: number) => THREE.Vector3,
): void {
  const pos = sparks.points.geometry.getAttribute("position") as THREE.BufferAttribute;
  const col = sparks.points.geometry.getAttribute("color") as THREE.BufferAttribute;
  for (let s = 0; s < sparks.nodeIndex.length; s += 1) {
    const i = sparks.nodeIndex[s];
    const f = progressOf(i);
    const d = sparks.delays[s];
    const u = THREE.MathUtils.clamp((f - d) / 0.65, 0, 1);
    const shrink = 1 - u * u * (3 - 2 * u);
    sparkPos
      .set(sparks.offsets[s * 3], sparks.offsets[s * 3 + 1], sparks.offsets[s * 3 + 2])
      .applyAxisAngle(yAxis, shrink * 1.5)
      .multiplyScalar(shrink)
      .add(positionOf(i));
    pos.setXYZ(s, sparkPos.x, sparkPos.y, sparkPos.z);
    const appear = f <= d ? 0 : Math.min(1, (f - d) / 0.12);
    const fade = 1 - THREE.MathUtils.clamp((f - 0.8) / 0.2, 0, 1);
    const b = appear * fade;
    col.setXYZ(s, sparkColor.r * b, sparkColor.g * b, sparkColor.b * b);
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
}
