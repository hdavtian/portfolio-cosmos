import * as THREE from "three";

/**
 * A job moon's own surface (HD-15): the company's screens laid out as a belt
 * of "city" round the equator, the poles in its color, and the stock planet
 * map kept only as relief. Until the visitor first flies to it the moon shows
 * its plain planet. On that approach the ship brakes to a drift with the whole
 * moon in view, a scan line runs from pole to pole revealing the company
 * underneath, then the ship picks up speed into orbit. The moon stays
 * revealed afterwards, so later visits fly straight in.
 */

const WIDTH = 2048;
const HEIGHT = 1024;
// The belt spans about ±32° of latitude, where the sphere stretches a flat
// image least, so screens stay readable.
const BELT_TOP = Math.round(HEIGHT * 0.32);
const BELT_BOTTOM = Math.round(HEIGHT * 0.68);
const BELT_HEIGHT = BELT_BOTTOM - BELT_TOP;
const STREET = 6;
const MAX_IMAGES = 8;
// The reveal on approach, in ms from the moment the moon reaches
// BRAKE_AT_VIEW_SHARE of the view's height: brake to a drift, scan while
// drifting, then pick up speed again, each eased like the About ride's
// slow-downs rather than a hard stop.
const BRAKE_AT_VIEW_SHARE = 0.16;
const BRAKE_MS = 1200;
const DRIFT_SPEED = 0.05;
const SCAN_FROM_MS = 800;
const SCAN_MS = 3500;
const RESUME_FROM_MS = SCAN_FROM_MS + SCAN_MS + 300;
const RESUME_MS = 1200;
// HD-18: the brake waits until the ship has cruised this long toward the moon
// (so a short hop still reads as travel, then the crawl), and until the moon
// is within this angle of the middle of the view.
const MIN_CRUISE_MS = 1000;
const FACING_WITHIN_DEG = 15;
// A scan that runs without the approach (arriving some other way).
const QUICK_SCAN_MS = 3000;
// How much the screens are dimmed, and how strongly the planet's relief is
// printed into them, so pages read as terrain rather than paper.
const BELT_DIM = 0.18;
const BELT_RELIEF = 0.38;

export interface MoonSurfaceSource {
  company: string;
  /** Screens to lay round the belt, best first. Empty draws a made-up homepage. */
  images: string[];
  /** Hex color for the poles, the streets and the scan line. */
  color: string;
  /** The stock planet map, used only for relief. */
  terrainUrl: string;
}

export interface MoonSurfaceOptions {
  /** The visitor's own view (the target preview inset's camera doesn't count). */
  isMainCamera(camera: THREE.Camera): boolean;
  /** Whether the ship is flying to this moon; moons passed on the way don't reveal. */
  isTarget(): boolean;
  /** HD-18: whether the trip is past its turn and targeting (cruising or arriving). */
  isUnderWay?(): boolean;
  /** Scales the autopilot's speed, 0..1, for the brake and the pick-up. */
  setApproachSpeed?(scale: number): void;
  maxAnisotropy?: number;
}

export interface MoonSurfaceController {
  /** Runs the scan from pole to pole, without braking (no-op once started). */
  reveal(): void;
  readonly revealed: boolean;
  /** HD-28: the skin shown at once, and the scan runs over it again (no-op mid-scan). */
  replay(): void;
  /** HD-28: the skin shown at once, no scan. */
  show(): void;
  /** The composed surface, for other views of the moon (the navicomputer's 3D chart). */
  readonly texture: THREE.Texture;
  dispose(): void;
}

const loadImage = (url: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });

const shade = (hex: string, amount: number, toward = "#07090d") => {
  const a = new THREE.Color(hex);
  return `#${a.lerp(new THREE.Color(toward), amount).getHexString()}`;
};

/** A homepage-like screen for a company with no screenshots of its own. */
const drawMadeUpScreen = (ctx: CanvasRenderingContext2D, x: number, width: number, source: MoonSurfaceSource) => {
  const y = BELT_TOP;
  const h = BELT_HEIGHT;
  ctx.fillStyle = "#eef1f5";
  ctx.fillRect(x, y, width, h);
  // Header bar with the name and a few nav items.
  ctx.fillStyle = source.color;
  ctx.fillRect(x, y, width, h * 0.16);
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(h * 0.085)}px Rajdhani, "Segoe UI", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(source.company.toUpperCase(), x + h * 0.06, y + h * 0.08);
  for (let i = 0; i < 4; i += 1) {
    ctx.fillRect(x + width - h * (0.2 + i * 0.22), y + h * 0.07, h * 0.15, h * 0.025);
  }
  // Hero: the name large, a line of copy and a button.
  ctx.fillStyle = shade(source.color, 0.55, "#ffffff");
  ctx.fillRect(x, y + h * 0.16, width, h * 0.42);
  ctx.fillStyle = shade(source.color, 0.55);
  ctx.font = `800 ${Math.round(h * 0.15)}px Rajdhani, "Segoe UI", sans-serif`;
  ctx.fillText(source.company, x + h * 0.08, y + h * 0.33, width - h * 0.16);
  ctx.fillStyle = "rgba(20,24,32,0.35)";
  ctx.fillRect(x + h * 0.08, y + h * 0.44, width * 0.42, h * 0.03);
  ctx.fillStyle = source.color;
  ctx.fillRect(x + h * 0.08, y + h * 0.5, h * 0.32, h * 0.05);
  // Three cards.
  const cardWidth = (width - h * 0.32) / 3;
  for (let i = 0; i < 3; i += 1) {
    const cx = x + h * 0.08 + i * (cardWidth + h * 0.08);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cx, y + h * 0.64, cardWidth, h * 0.3);
    ctx.fillStyle = shade(source.color, 0.3, "#ffffff");
    ctx.fillRect(cx, y + h * 0.64, cardWidth, h * 0.12);
    ctx.fillStyle = "rgba(20,24,32,0.25)";
    ctx.fillRect(cx + h * 0.03, y + h * 0.81, cardWidth * 0.7, h * 0.022);
    ctx.fillRect(cx + h * 0.03, y + h * 0.86, cardWidth * 0.5, h * 0.022);
  }
};

/** Draws the surface: poles, belt of screens, streets, then relief over all. */
export async function composeMoonSurface(source: MoonSurfaceSource): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;

  const [terrain, ...loaded] = await Promise.all([
    loadImage(source.terrainUrl),
    ...source.images.slice(0, MAX_IMAGES).map(loadImage),
  ]);
  const screens = loaded.filter((image): image is HTMLImageElement => image !== null && image.width > 0);

  // Poles in the company's color, darkening toward the belt.
  const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, shade(source.color, 0.25));
  sky.addColorStop(0.28, shade(source.color, 0.72));
  sky.addColorStop(0.72, shade(source.color, 0.72));
  sky.addColorStop(1, shade(source.color, 0.25));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Latitude and longitude lines: a mapped world, not a wild one.
  ctx.strokeStyle = `${shade(source.color, 0.1, "#ffffff")}33`;
  ctx.lineWidth = 2;
  for (let lat = 1; lat < 12; lat += 1) {
    const y = (lat / 12) * HEIGHT;
    if (y > BELT_TOP - 20 && y < BELT_BOTTOM + 20) continue;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WIDTH, y);
    ctx.stroke();
  }
  for (let lng = 0; lng < 24; lng += 1) {
    const x = (lng / 24) * WIDTH;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, BELT_TOP - 24);
    ctx.moveTo(x, BELT_BOTTOM + 24);
    ctx.lineTo(x, HEIGHT);
    ctx.stroke();
  }

  // The belt: screens side by side, cropped to at most twice as wide as tall,
  // repeated to go round, then stretched a little so the seam meets exactly.
  ctx.fillStyle = source.color;
  ctx.fillRect(0, BELT_TOP - STREET, WIDTH, BELT_HEIGHT + STREET * 2);
  if (screens.length > 0) {
    const tiles: Array<{ image: HTMLImageElement; width: number }> = [];
    let total = 0;
    for (let i = 0; total < WIDTH * 0.9 || tiles.length < 2; i += 1) {
      const image = screens[i % screens.length];
      const width = Math.min(BELT_HEIGHT * 2, (BELT_HEIGHT * image.width) / image.height);
      tiles.push({ image, width });
      total += width + STREET;
    }
    const stretch = WIDTH / total;
    let x = 0;
    for (const { image, width } of tiles) {
      const drawWidth = width * stretch;
      // Crop from the top of the screen (the header and hero), full width
      // of the crop box.
      const sourceWidth = Math.min(image.width, (image.height * width) / BELT_HEIGHT);
      const sourceHeight = (sourceWidth * BELT_HEIGHT) / width;
      ctx.drawImage(image, (image.width - sourceWidth) / 2, 0, sourceWidth, Math.min(image.height, sourceHeight), x, BELT_TOP, drawWidth, BELT_HEIGHT);
      x += drawWidth + STREET * stretch;
    }
  } else {
    const screenWidth = WIDTH / 2 - STREET;
    drawMadeUpScreen(ctx, 0, screenWidth, source);
    drawMadeUpScreen(ctx, WIDTH / 2, screenWidth, source);
  }

  // Dim the belt and print the planet's relief into it.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, BELT_TOP - STREET, WIDTH, BELT_HEIGHT + STREET * 2);
  ctx.clip();
  ctx.fillStyle = `rgba(7, 9, 13, ${BELT_DIM})`;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (terrain) {
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = BELT_RELIEF;
    ctx.drawImage(terrain, 0, 0, WIDTH, HEIGHT);
  }
  ctx.restore();

  // Shorelines: the belt fades into the polar color instead of a hard edge.
  for (const [from, to] of [
    [BELT_TOP - 40, BELT_TOP + 26],
    [BELT_BOTTOM + 40, BELT_BOTTOM - 26],
  ] as const) {
    const edge = ctx.createLinearGradient(0, from, 0, to);
    edge.addColorStop(0, `${shade(source.color, 0.72)}ff`);
    edge.addColorStop(1, `${shade(source.color, 0.72)}00`);
    ctx.fillStyle = edge;
    ctx.fillRect(0, Math.min(from, to), WIDTH, Math.abs(to - from));
  }

  // Relief from the stock planet: soft light keeps the colors, adds terrain.
  if (terrain) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(terrain, 0, 0, WIDTH, HEIGHT);
    ctx.restore();
  }
  return canvas;
}

/**
 * Gives the moon's material the composed surface, hidden until reveal():
 * a scan line in the company color sweeps from the north pole down.
 */
export function attachMoonSurface(
  mesh: THREE.Mesh,
  canvas: HTMLCanvasElement,
  color: string,
  options: MoonSurfaceOptions,
): MoonSurfaceController {
  const material = mesh.material as THREE.MeshStandardMaterial;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = options.maxAnisotropy ?? 8;
  const uniforms = {
    uSkin: { value: texture },
    uReveal: { value: 0 },
    // 1 keeps the skin on everywhere, so a replayed scan only sweeps its glow.
    uKeep: { value: 0 },
    uScanColor: { value: new THREE.Color(color).multiplyScalar(1.7) },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uSkin;
        uniform float uReveal;
        uniform float uKeep;
        uniform vec3 uScanColor;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        // Scan from the north pole (uv.y = 1) to the south, overshooting a
        // little each end so it starts and finishes off the sphere.
        float scanAt = 1.06 - uReveal * 1.12;
        float scanOffset = vMapUv.y - scanAt;
        float scanShown = max(uKeep, smoothstep(-0.003, 0.003, scanOffset));
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uSkin, vMapUv).rgb, scanShown);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float scanLive = step(0.0001, uReveal) * step(uReveal, 0.9999);
        // A bright core, a softer halo, and a fading wash over what was just revealed.
        totalEmissiveRadiance += uScanColor * scanLive * (
          1.3 * exp(-pow(scanOffset / 0.009, 2.0)) +
          0.4 * exp(-pow(scanOffset / 0.035, 2.0)) +
          0.18 * exp(-scanOffset / 0.08) * step(0.0, scanOffset)
        );`,
      );
  };
  material.customProgramCacheKey = () => "hd15-moon-surface";
  material.needsUpdate = true;

  const ease = (t: number) => {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
  };
  const setSpeed = (scale: number) => options.setApproachSpeed?.(scale);

  let frame = 0;
  // Set at once: the moon can be drawn twice in a frame, before the first
  // animation step has run.
  let started = false;

  /** The scan alone, or (with braking) the whole approach sequence. */
  const run = (braking: boolean) => {
    if (started) return;
    started = true;
    const startedAt = performance.now();
    let speedHeld = braking;
    const step = () => {
      const ms = performance.now() - startedAt;
      // Retargeting mid-way hands the speed straight back.
      if (speedHeld && !options.isTarget()) {
        speedHeld = false;
        setSpeed(1);
      }
      if (speedHeld) {
        if (ms < RESUME_FROM_MS) setSpeed(1 + (DRIFT_SPEED - 1) * ease(ms / BRAKE_MS));
        else {
          const back = ease((ms - RESUME_FROM_MS) / RESUME_MS);
          setSpeed(DRIFT_SPEED + (1 - DRIFT_SPEED) * back);
          if (back >= 1) speedHeld = false;
        }
      }
      uniforms.uReveal.value = braking
        ? Math.min(1, Math.max(0, (ms - SCAN_FROM_MS) / SCAN_MS))
        : Math.min(1, ms / QUICK_SCAN_MS);
      if (speedHeld || uniforms.uReveal.value < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const controller: MoonSurfaceController = {
    texture,
    get revealed() {
      return uniforms.uReveal.value >= 1;
    },
    reveal() {
      run(false);
    },
    show() {
      uniforms.uKeep.value = 1;
      uniforms.uReveal.value = 1;
      started = true;
    },
    replay() {
      if (uniforms.uReveal.value > 0 && uniforms.uReveal.value < 1) return;
      uniforms.uKeep.value = 1;
      uniforms.uReveal.value = 0;
      started = false;
      run(false);
    },
    dispose() {
      cancelAnimationFrame(frame);
      mesh.onBeforeRender = previousOnBeforeRender;
      texture.dispose();
    },
  };

  // Start the approach sequence once the moon, seen by the visitor's view
  // while flying to it, is tall enough on screen; and (HD-18) only once the
  // ship is under way toward it, has cruised a moment, and the moon is ahead.
  // Without those, a neighboring moon (already "tall enough" when the course
  // is set) started its scan while the ship was still turning, off screen.
  const previousOnBeforeRender = mesh.onBeforeRender;
  const center = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const toMoon = new THREE.Vector3();
  const viewAhead = new THREE.Vector3();
  const facingCos = Math.cos(THREE.MathUtils.degToRad(FACING_WITHIN_DEG));
  let underWaySince: number | null = null;
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, mat, group) {
    previousOnBeforeRender.call(this, renderer, scene, camera, geometry, mat, group);
    if (started || !(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    if (!options.isMainCamera(camera) || !options.isTarget()) {
      if (options.isMainCamera(camera)) underWaySince = null;
      return;
    }
    // Under way: past the turn and the targeting, cruising (or arriving).
    const now = performance.now();
    if (options.isUnderWay && !options.isUnderWay()) {
      underWaySince = null;
      return;
    }
    underWaySince ??= now;
    if (now - underWaySince < MIN_CRUISE_MS) return;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    mesh.getWorldPosition(center);
    // Ahead: near the middle of the view, not at its edge.
    camera.getWorldDirection(viewAhead);
    toMoon.subVectors(center, camera.position).normalize();
    if (toMoon.dot(viewAhead) < facingCos) return;
    mesh.getWorldScale(scale);
    const radius = (geometry.boundingSphere?.radius ?? 1) * scale.x;
    const distance = Math.max(radius * 1.001, center.distanceTo(camera.position));
    const angular = 2 * Math.asin(radius / distance);
    const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov);
    if (angular >= fov * BRAKE_AT_VIEW_SHARE) run(true);
  };
  return controller;
}
