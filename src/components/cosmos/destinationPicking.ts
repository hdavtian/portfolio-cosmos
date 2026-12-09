import * as THREE from "three";
import type { SpaceResume } from "./spaceContent";

/**
 * HD-27: a place the ship can be sent, as the left nav names it. Every way of
 * choosing one (left nav, navicomputer, mini map, a click on the object out in
 * the universe or through the cockpit glass) ends in the same handler with
 * one of these, so each destination behaves the same however it was chosen.
 */
export interface Destination {
  targetId: string;
  targetType: "section" | "moon";
  label: string;
}

/** Something in the scene that is a destination, beyond the planets and moons. */
export interface DestinationObject {
  object: THREE.Object3D;
  destination: Destination;
}

const SECTION_PLANETS: Record<string, string> = {
  Experience: "experience",
  Skills: "skills",
  Portfolio: "portfolio",
};

/** The destination a clickable planet, beacon or moon stands for, if any. */
export const destinationOfBody = (object: THREE.Object3D, resumeData: SpaceResume): Destination | null => {
  const data = object.userData as { sectionIndex?: unknown; planetName?: unknown; moonId?: unknown };
  if (data.sectionIndex === undefined) return null;
  const planetName = typeof data.planetName === "string" ? data.planetName : "";
  const section = SECTION_PLANETS[planetName];
  if (section) return { targetId: section, targetType: "section", label: planetName };
  // A job moon carries its job's slug (two jobs can share a company name).
  const moonId = String(data.moonId ?? "");
  const job = moonId ? resumeData.experience.find((entry) => `moon-${entry.slug}` === moonId) : undefined;
  return job ? { targetId: job.slug, targetType: "moon", label: job.company } : null;
};

export interface DestinationHit {
  destination: Destination;
  object: THREE.Object3D;
  distance: number;
}

/**
 * The nearest destination along the ray: the clickable planets, beacons and
 * moons (tested on their own meshes), and the extra objects (tested with
 * their children, as the Career Gallery's shell is).
 */
export const pickDestination = (
  raycaster: THREE.Raycaster,
  bodies: THREE.Object3D[],
  extras: DestinationObject[],
  resumeData: SpaceResume,
): DestinationHit | null => {
  let best: DestinationHit | null = null;
  for (const hit of raycaster.intersectObjects(bodies, false)) {
    const destination = destinationOfBody(hit.object, resumeData);
    if (!destination) continue;
    best = { destination, object: hit.object, distance: hit.distance };
    break;
  }
  for (const extra of extras) {
    if (!extra.object.visible) continue;
    const hit = raycaster.intersectObject(extra.object, true)[0];
    if (hit && (!best || hit.distance < best.distance)) {
      best = { destination: extra.destination, object: extra.object, distance: hit.distance };
    }
  }
  return best;
};

/**
 * Keeps a far-off destination easy to hit: the mesh picks as a sphere of at
 * least `minPixels` radius on screen (and never smaller than `baseRadius` in
 * the world). Up close the base radius is larger and nothing changes; from
 * across the universe the target stays about a fingertip wide, covering its
 * label, instead of shrinking to a few pixels.
 */
export const keepPickableFromAfar = (mesh: THREE.Mesh, baseRadius: number, minPixels: number) => {
  const center = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  const point = new THREE.Vector3();
  mesh.raycast = (raycaster, intersects) => {
    mesh.getWorldPosition(center);
    let radius = baseRadius;
    const camera = raycaster.camera as THREE.PerspectiveCamera | undefined;
    if (camera?.isPerspectiveCamera && typeof window !== "undefined" && window.innerHeight > 0) {
      const distance = raycaster.ray.origin.distanceTo(center);
      const worldPerPixel =
        (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * distance) / (camera.zoom * window.innerHeight);
      radius = Math.max(baseRadius, worldPerPixel * minPixels);
    }
    sphere.set(center, radius);
    if (!raycaster.ray.intersectSphere(sphere, point)) return;
    const distance = raycaster.ray.origin.distanceTo(point);
    if (distance < raycaster.near || distance > raycaster.far) return;
    intersects.push({ distance, point: point.clone(), object: mesh });
  };
};
