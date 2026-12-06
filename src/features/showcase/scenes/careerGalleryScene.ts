import type { SceneContext, SceneData, ScenePointer, ShowcaseScene, ThreeModule } from "./types";

/** Tiles showing a screenshot before the scene counts as ready. */
const READY_FACES = 70;
/** Show whatever has loaded by then rather than keep visitors waiting. */
const READY_TIMEOUT_SECONDS = 14;
/** Called in this long before the shot lands, the freighter is in view to fire it. */
const ATTACK_LEAD_SECONDS = 2.1;
/** How fast the view turns to an opened project's tile, and how squarely it must face it before the tile launches. */
const TURN_RATE = 2.4;
const FACING = 0.995;
/** Give up waiting on a tile (a screenshot that won't load) after this long. */
const SEEK_TIMEOUT_SECONDS = 6;

/**
 * The cinematic site's Career Gallery seen from inside. The CareerGallery class
 * is imported from the Three.js app; this scene supplies the camera and
 * portfolio images.
 *
 * Opening a project on the homepage does what clicking a tile does in the
 * universe: the view turns to a tile showing that project (putting its
 * screenshot on the tile ahead if none shows it), the screenshot lifts out
 * toward the viewer and drifts away, and the freighter that flies over the
 * homepage comes in over the viewer's shoulder and shoots it to glass. The
 * tile stays blank until the preview closes.
 */
export async function createCareerGalleryScene(
  THREE: ThreeModule,
  data: SceneData,
  context: SceneContext,
): Promise<ShowcaseScene> {
  const [{ CareerGallery, FLASH_DRIFT_SECONDS, LASER_TRAVEL_SECONDS }] = await Promise.all([
    import("../../../components/cosmos/careerGallery/CareerGallery"),
  ]);

  const items = data.projects.flatMap((project) =>
    project.detailMedia
      .filter((media) => media.image)
      .map((media) => ({
        url: media.image as string,
        title: project.title,
        subtitle: [project.category, project.year].filter(Boolean).join(" · "),
        year: project.year,
      })),
  );

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 1, 4000);
  const gallery = new CareerGallery({ items });
  gallery.setInteriorMode(true);
  scene.add(gallery.root);

  // The shot that breaks the drifting screenshot comes from the freighter.
  const onScreen = new THREE.Vector3();
  gallery.setShatterAttack((target, arriveIn, bolts) => {
    onScreen.copy(target).project(camera);
    context.flyby?.fireAt({ x: onScreen.x, y: onScreen.y }, arriveIn, bolts ?? 3);
  });

  const targetFaces = Math.min(READY_FACES, items.length);
  const look = new THREE.Vector3();
  const toFace = new THREE.Vector3();
  let yaw = 0;
  let pitch = 0;
  let elapsed = 0;
  let loadingDone = targetFaces === 0;

  /** Which project each screenshot belongs to, for a clicked tile. */
  const projectOfUrl = new Map<string, string>();
  for (const project of data.projects) {
    for (const media of project.detailMedia) if (media.image) projectOfUrl.set(media.image, project.id);
  }
  const raycaster = new THREE.Raycaster();

  /** An opened project (or a clicked tile), from finding its tile to the shot. */
  let strike: {
    projectId: string | null;
    urls: Set<string>;
    face: number | null;
    stage: "seek" | "launched" | "called" | "done";
    since: number;
  } | null = null;
  let anyRetired = false;

  const begin = (projectId: string) => {
    // Opened because its tile was clicked: that tile is already on its way.
    if (strike && strike.projectId === projectId && strike.stage !== "done") return;
    const project = data.projects.find((entry) => entry.id === projectId);
    const urls = new Set(project?.detailMedia.map((media) => media.image).filter((url): url is string => Boolean(url)) ?? []);
    if (urls.size === 0) {
      strike = null;
      return;
    }
    strike = { projectId, urls, face: null, stage: "seek", since: elapsed };
    strike.face = gallery.findFaceShowing(urls, camera);
    if (strike.face === null) {
      const pick = [...urls][Math.floor(Math.random() * urls.size)];
      strike.face = gallery.showOnFace(pick, camera);
    }
  };

  const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

  return {
    scene,
    camera,
    progress() {
      if (loadingDone) return 1;
      const faces = gallery.getStats().facesWithImage;
      const value = Math.min(1, faces / Math.max(1, targetFaces));
      if (value >= 1 || elapsed > READY_TIMEOUT_SECONDS) loadingDone = true;
      return loadingDone ? 1 : value;
    },
    update(dt: number, pointer: ScenePointer) {
      elapsed += dt;
      const aiming = strike !== null && strike.face !== null && strike.stage !== "done";
      if (aiming && strike && strike.face !== null) {
        // Turn to the tile (the pointer doesn't lean the view meanwhile).
        gallery.getFaceWorldCentroid(strike.face, toFace).sub(camera.position).normalize();
        const wantYaw = Math.atan2(toFace.x, -toFace.z);
        const wantPitch = Math.asin(THREE.MathUtils.clamp(toFace.y, -1, 1));
        const ease = 1 - Math.exp(-TURN_RATE * dt);
        yaw += wrap(wantYaw - yaw) * ease;
        pitch += (wantPitch - pitch) * ease;
        look.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
        const facing = look.dot(toFace) > FACING;

        if (strike.stage === "seek") {
          const url = gallery.getFaceUrl(strike.face);
          if (facing && url && strike.urls.has(url)) {
            if (gallery.flashFace(strike.face)) {
              strike.stage = "launched";
              anyRetired = true;
            }
          } else if (elapsed - strike.since > SEEK_TIMEOUT_SECONDS) {
            strike.stage = "done";
          }
        } else if (strike.stage === "launched") {
          // Call the freighter in so it is in view when the shot is due.
          const flight = gallery.getFlight(strike.face);
          const due = FLASH_DRIFT_SECONDS - LASER_TRAVEL_SECONDS - ATTACK_LEAD_SECONDS;
          if (flight?.phase === "drift" && flight.time >= due) {
            gallery.getFaceWorldCentroid(strike.face, onScreen).lerp(camera.position, 0.55).project(camera);
            context.flyby?.attack({ x: onScreen.x, y: onScreen.y });
            strike.stage = "called";
          } else if (!flight) {
            strike.stage = "done";
          }
        } else if (strike.stage === "called" && !gallery.getFlight(strike.face)) {
          // Shattered and gone: back to looking around while the preview is open.
          strike.stage = "done";
        }
      } else {
        // A slow look around from the centre, nudged by the pointer.
        yaw += dt * 0.035;
        const targetPitch = Math.sin(elapsed * 0.07) * 0.18 - pointer.y * 0.25;
        pitch += (targetPitch - pitch) * (1 - Math.exp(-2 * dt));
        const lookYaw = yaw + pointer.x * 0.35;
        look.set(Math.sin(lookYaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(lookYaw) * Math.cos(pitch));
      }
      camera.position.set(0, 0, 0);
      camera.lookAt(look);
      // Also while preloading: the gallery loads its screenshots from update().
      gallery.update(dt, camera);
    },
    resize(width: number, height: number) {
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    click(point, shownCamera) {
      // The tile under the pointer, launched where it is; the freighter follows.
      raycaster.setFromCamera(new THREE.Vector2(point.x, point.y), shownCamera);
      const face = gallery.pickFace(raycaster);
      if (face === null) return null;
      const url = gallery.getFaceUrl(face);
      if (!url || !gallery.flashFace(face)) return null;
      anyRetired = true;
      const projectId = projectOfUrl.get(url) ?? null;
      strike = { projectId, urls: new Set([url]), face, stage: "launched", since: elapsed };
      return { projectId };
    },
    setFocusProject(projectId: string | null) {
      if (projectId) {
        begin(projectId);
        return;
      }
      // Closed: the shattered tiles take screenshots again.
      strike = null;
      if (anyRetired) {
        gallery.restoreRetiredFaces();
        anyRetired = false;
      }
    },
    dispose() {
      gallery.setShatterAttack(null);
      gallery.dispose();
    },
  };
}
