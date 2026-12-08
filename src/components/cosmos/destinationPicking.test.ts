import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { destinationOfBody, pickDestination } from "./destinationPicking";
import type { SpaceResume } from "./spaceContent";

const resume = {
  experience: [
    { slug: "boingo", company: "Boingo Wireless Inc." },
    { slug: "murad", company: "Murad Inc." },
  ],
} as unknown as SpaceResume;

const ball = (userData: Record<string, unknown>, z: number) => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.position.set(0, 0, z);
  mesh.userData = userData;
  mesh.updateMatrixWorld();
  return mesh;
};

// Looking down -z from the origin.
const ray = () => new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));

describe("destinationOfBody", () => {
  it("names the section a planet or beacon stands for", () => {
    expect(destinationOfBody(ball({ sectionIndex: 4, planetName: "Portfolio" }, -5), resume)).toEqual({
      targetId: "portfolio",
      targetType: "section",
      label: "Portfolio",
    });
    expect(destinationOfBody(ball({ sectionIndex: 2, planetName: "Skills" }, -5), resume)?.targetId).toBe("skills");
  });

  it("names a job moon by its job's slug", () => {
    expect(destinationOfBody(ball({ sectionIndex: 0, moonId: "moon-murad" }, -5), resume)).toEqual({
      targetId: "murad",
      targetType: "moon",
      label: "Murad Inc.",
    });
  });

  it("ignores bodies that aren't destinations", () => {
    expect(destinationOfBody(ball({ planetName: "Portfolio" }, -5), resume)).toBeNull();
    expect(destinationOfBody(ball({ sectionIndex: 0, moonId: "moon-unknown" }, -5), resume)).toBeNull();
  });
});

describe("pickDestination", () => {
  it("picks the nearest destination along the ray", () => {
    const near = ball({ sectionIndex: 0, moonId: "moon-boingo" }, -5);
    const far = ball({ sectionIndex: 4, planetName: "Portfolio" }, -20);
    expect(pickDestination(ray(), [far, near], [], resume)?.destination.targetId).toBe("boingo");
  });

  it("includes extra objects, nearest first, with their children", () => {
    const planet = ball({ sectionIndex: 4, planetName: "Portfolio" }, -20);
    const gallery = new THREE.Group();
    gallery.add(ball({}, -10));
    gallery.updateMatrixWorld(true);
    const extra = { object: gallery, destination: { targetId: "career-gallery", targetType: "section" as const, label: "Career Gallery" } };
    expect(pickDestination(ray(), [planet], [extra], resume)?.destination.targetId).toBe("career-gallery");
  });

  it("skips hidden extras and finds nothing off the ray", () => {
    const gallery = ball({}, -10);
    gallery.visible = false;
    const extra = { object: gallery, destination: { targetId: "career-gallery", targetType: "section" as const, label: "Career Gallery" } };
    expect(pickDestination(ray(), [], [extra], resume)).toBeNull();
  });
});
