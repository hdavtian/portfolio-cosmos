import * as THREE from "three";

/**
 * HD-18: ships and things in the universe that answer a click: the Falcon
 * (into the cockpit) and Mjolnir ("You are not yet worthy"). The pointer is
 * tested against each one's box first (in its own space, so it turns with
 * it), then against its meshes, so hovering costs little.
 */

export interface VesselTarget {
  id: string;
  /** The model; null or hidden when it can't be clicked now. */
  object: THREE.Object3D | null;
  /** CSS cursor while the pointer is over it. */
  cursor: () => string;
  onClick: () => void;
}

export interface VesselHit {
  target: VesselTarget;
  distance: number;
}

const _inverse = new THREE.Matrix4();
const _localRay = new THREE.Ray();
const _boxPoint = new THREE.Vector3();
const _meshToRoot = new THREE.Matrix4();
const _rootInverse = new THREE.Matrix4();
const _corner = new THREE.Box3();

/** Its meshes' bounds in its own space, worked out once. */
const localBox = (object: THREE.Object3D): THREE.Box3 | null => {
  const cached = object.userData.__pickBox as THREE.Box3 | undefined;
  if (cached) return cached;
  object.updateWorldMatrix(true, true);
  _rootInverse.copy(object.matrixWorld).invert();
  const box = new THREE.Box3();
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    if (!bounds || bounds.isEmpty()) return;
    _meshToRoot.multiplyMatrices(_rootInverse, mesh.matrixWorld);
    box.union(_corner.copy(bounds).applyMatrix4(_meshToRoot));
  });
  if (box.isEmpty()) return null;
  object.userData.__pickBox = box;
  return box;
};

const isShown = (object: THREE.Object3D): boolean => {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
};

/** The nearest target under the ray, if any. */
export const pickVessel = (raycaster: THREE.Raycaster, targets: VesselTarget[]): VesselHit | null => {
  let best: VesselHit | null = null;
  for (const target of targets) {
    const object = target.object;
    if (!object || !isShown(object)) continue;
    const box = localBox(object);
    if (!box) continue;
    _inverse.copy(object.matrixWorld).invert();
    _localRay.copy(raycaster.ray).applyMatrix4(_inverse);
    if (!_localRay.intersectBox(box, _boxPoint)) continue;
    // Then the hull itself: only visible meshes (not glow sprites or helpers).
    const hit = raycaster
      .intersectObject(object, true)
      .find((h) => (h.object as THREE.Mesh).isMesh && isShown(h.object));
    if (!hit) continue;
    if (!best || hit.distance < best.distance) best = { target, distance: hit.distance };
  }
  return best;
};

/** A small red ✕ (the "not worthy" cursor), hotspot at its center. */
export const RED_X_CURSOR = (() => {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 20 20'>" +
    "<circle cx='10' cy='10' r='8.5' fill='rgba(20,4,4,0.55)' stroke='#ff4d4d' stroke-width='1.5'/>" +
    "<path d='M6.5 6.5l7 7M13.5 6.5l-7 7' stroke='#ff4d4d' stroke-width='2.2' stroke-linecap='round'/>" +
    "</svg>";
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 10 10, not-allowed`;
})();
