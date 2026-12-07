/**
 * Stills played through bursts of static: the feature cards (HD-25) and the
 * alternate homepage (HD-26) both draw with these.
 */
/** The stills /images/features/<name>-1.webp to -<count>.webp, in order. */
export const stills = (name: string, count = 5) =>
  Array.from({ length: count }, (_, i) => `/images/features/${name}-${i + 1}.webp`);

/** How long each still holds and the static burst at each cut, in ms. */
export const HOLD_MS = 560;
export const GLITCH_MS = 170;
/** The push-in over the whole run: 1 to 1 + ZOOM. */
export const ZOOM = 0.1;

export const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });

/** A small tile of noise, drawn stretched and shifted for the static. */
export const makeNoise = () => {
  const tile = document.createElement("canvas");
  tile.width = 160;
  tile.height = 90;
  const context = tile.getContext("2d");
  if (!context) return tile;
  const data = context.createImageData(tile.width, tile.height);
  for (let i = 0; i < data.data.length; i += 4) {
    const v = Math.random() * 255;
    data.data[i] = v;
    data.data[i + 1] = v;
    data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  context.putImageData(data, 0, 0);
  return tile;
};

/** Draw an image to cover the canvas, scaled about its center. */
export const drawCover = (context: CanvasRenderingContext2D, image: HTMLImageElement, scale: number, dx = 0) => {
  const { width, height } = context.canvas;
  const fit = Math.max(width / image.width, height / image.height) * scale;
  const w = image.width * fit;
  const h = image.height * fit;
  context.drawImage(image, (width - w) / 2 + dx, (height - h) / 2, w, h);
};

/** A cut through static: the new still in torn, sideways-shifted bands, split color and noise over it. */
export const drawGlitch = (
  context: CanvasRenderingContext2D,
  from: HTMLImageElement,
  to: HTMLImageElement,
  progress: number,
  scale: number,
  noise: HTMLCanvasElement,
) => {
  const { width, height } = context.canvas;
  const bands = 14;
  const bandHeight = height / bands;
  context.fillStyle = "#000";
  context.fillRect(0, 0, width, height);
  for (let b = 0; b < bands; b += 1) {
    const source = Math.random() < progress ? to : from;
    const shift = (Math.random() - 0.5) * width * 0.12 * (1 - Math.abs(progress - 0.5));
    context.save();
    context.beginPath();
    context.rect(0, b * bandHeight, width, bandHeight + 1);
    context.clip();
    drawCover(context, source, scale, shift);
    context.restore();
  }
  // Ghosts of the new still, offset either way, for a split-signal look.
  context.save();
  context.globalCompositeOperation = "screen";
  context.globalAlpha = 0.3;
  drawCover(context, to, scale, width * 0.014);
  drawCover(context, to, scale, -width * 0.01);
  context.restore();
  context.save();
  context.globalAlpha = 0.45 * (1 - Math.abs(progress - 0.5) * 1.2);
  context.globalCompositeOperation = "overlay";
  context.drawImage(noise, Math.random() * -40, Math.random() * -20, width + 40, height + 20);
  context.restore();
  // A bright tear or two.
  context.fillStyle = "rgba(255, 255, 255, 0.18)";
  for (let i = 0; i < 2; i += 1) context.fillRect(0, Math.random() * height, width, 1 + Math.random() * 3);
};

/** A small canvas reused by every pixelated frame. */
let pixelCanvas: HTMLCanvasElement | null = null;

/**
 * A cut through pixels: the old still coarsens into blocks, swaps for the new
 * one at the blockiest point, and sharpens back. `progress` runs 0 to 1.
 */
export const drawPixelate = (
  context: CanvasRenderingContext2D,
  from: HTMLImageElement,
  to: HTMLImageElement,
  progress: number,
  scale: number,
  /** The old still's zoom where its hold ended, so the cut doesn't jump. */
  fromScale = scale,
) => {
  const { width, height } = context.canvas;
  const [image, imageScale] = progress < 0.5 ? [from, fromScale] : [to, scale];
  // 0 at either end, 1 in the middle, eased so the blocks hold a moment at their coarsest.
  const coarse = Math.sin(Math.PI * progress) ** 0.7;
  const block = Math.max(1, Math.round(1 + coarse * Math.max(width, height) * 0.045));
  if (block <= 1) {
    drawCover(context, image, imageScale);
    return;
  }
  pixelCanvas ??= document.createElement("canvas");
  pixelCanvas.width = Math.max(1, Math.ceil(width / block));
  pixelCanvas.height = Math.max(1, Math.ceil(height / block));
  const small = pixelCanvas.getContext("2d");
  if (!small) return;
  // The still drawn tiny (cover-fit to the small canvas, so framed the same),
  // then blown back up without smoothing: hard-edged blocks.
  small.imageSmoothingEnabled = true;
  drawCover(small, image, imageScale);
  context.imageSmoothingEnabled = false;
  context.drawImage(pixelCanvas, 0, 0, pixelCanvas.width * block, pixelCanvas.height * block);
  context.imageSmoothingEnabled = true;
};
