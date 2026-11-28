import * as THREE from "three";

/**
 * A job moon's own surface (HD-15): the company's screens laid out as a belt
 * of "city" round the equator, the poles in its color, and the stock planet
 * map kept only as relief. Until the visitor arrives the moon shows its plain
 * planet; arriving runs a scan line from pole to pole that reveals the
 * company underneath, and the moon stays revealed afterwards.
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
const REVEAL_MS = 3000;
// The scan starts as the moon grows to this share of the view's height on
// approach. The last stretch is quick (a tenth of the view to half of it in
// about a second), so it starts early enough to play across the whole moon.
const REVEAL_AT_VIEW_SHARE = 0.12;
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

export interface MoonSurfaceController {
  /** Runs the scan from pole to pole (no-op once revealed). */
  reveal(): void;
  readonly revealed: boolean;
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
  /**
   * Whether this camera may start the scan: the visitor's own view while
   * flying to this moon. Moons passed on the way, and the target preview
   * inset's camera, don't scan.
   */
  canScan: (camera: THREE.Camera) => boolean,
  maxAnisotropy = 8,
): MoonSurfaceController {
  const material = mesh.material as THREE.MeshStandardMaterial;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  const uniforms = {
    uSkin: { value: texture },
    uReveal: { value: 0 },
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
        uniform vec3 uScanColor;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        // Scan from the north pole (uv.y = 1) to the south, overshooting a
        // little each end so it starts and finishes off the sphere.
        float scanAt = 1.06 - uReveal * 1.12;
        float scanOffset = vMapUv.y - scanAt;
        float scanShown = smoothstep(-0.003, 0.003, scanOffset);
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

  let frame = 0;
  // Set at once: the moon can be drawn twice in a frame, before the first
  // animation step has moved uReveal off zero.
  let started = false;
  const controller: MoonSurfaceController = {
    get revealed() {
      return uniforms.uReveal.value >= 1;
    },
    reveal() {
      if (started) return;
      started = true;
      const startedAt = performance.now();
      const step = () => {
        const t = Math.min(1, (performance.now() - startedAt) / REVEAL_MS);
        // A steady sweep: easing in spent the first second over the pole,
        // out of sight.
        uniforms.uReveal.value = t;
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    },
    dispose() {
      cancelAnimationFrame(frame);
      mesh.onBeforeRender = previousOnBeforeRender;
      texture.dispose();
    },
  };

  // Start the scan on approach: once the moon, seen by the camera drawing
  // it, is tall enough on screen. Runs only while the moon is in view.
  const previousOnBeforeRender = mesh.onBeforeRender;
  const center = new THREE.Vector3();
  const scale = new THREE.Vector3();
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, mat, group) {
    previousOnBeforeRender.call(this, renderer, scene, camera, geometry, mat, group);
    if (started || !(camera as THREE.PerspectiveCamera).isPerspectiveCamera || !canScan(camera)) return;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    mesh.getWorldPosition(center);
    mesh.getWorldScale(scale);
    const radius = (geometry.boundingSphere?.radius ?? 1) * scale.x;
    const distance = Math.max(radius * 1.001, center.distanceTo(camera.position));
    const angular = 2 * Math.asin(radius / distance);
    const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov);
    if (angular >= fov * REVEAL_AT_VIEW_SHARE) controller.reveal();
  };
  return controller;
}
