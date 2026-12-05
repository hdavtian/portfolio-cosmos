import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CINEMATIC_PATH } from "../../../app/cinematic/keepAlive";
import { FILM_PATH } from "../../../app/film/FilmHost";
import { trackEvent } from "../../../lib/analytics";
import { prefetchCinematic } from "../lib/cinematicPrefetch";

/**
 * HD-25: the two experiences beyond the project list, side by side above it,
 * where visitors look first. At rest each shows its first still. Held under
 * the pointer (or focused), it runs through its stills with a burst of
 * static at every cut while slowly pushing in, then fades to black and offers
 * the way in. Text is fixed here for now; the stills are Harma's captures in
 * public/images/features.
 */
const stills = (name: string) => [1, 2, 3, 4, 5].map((n) => `/images/features/${name}-${n}.webp`);

const FEATURES = [
  {
    id: "universe",
    to: CINEMATIC_PATH,
    stills: stills("universe"),
    title: "The Universe",
    note: "My career as a 3D universe: planets, moons and a ship. Takes a few seconds to load.",
    cta: "Enter the universe",
    prefetch: prefetchCinematic,
  },
  {
    id: "tech-progression",
    to: FILM_PATH,
    stills: stills("tech-progression"),
    title: "Tech Progression",
    note: "Inspired by the Game of Thrones opening: each place I worked, built from the skills learned there.",
    cta: "Watch the film",
    prefetch: undefined,
  },
] as const;

/** How long each still holds, the static burst at each cut, and the fade at the end, in ms. */
const HOLD_MS = 560;
const GLITCH_MS = 170;
const FADE_MS = 450;
/** The push-in over the whole run: 1 to 1 + ZOOM. */
const ZOOM = 0.1;

const canHover = () => typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;
const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });

/** A small tile of noise, drawn stretched and shifted for the static. */
const makeNoise = () => {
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
const drawCover = (context: CanvasRenderingContext2D, image: HTMLImageElement, scale: number, dx = 0) => {
  const { width, height } = context.canvas;
  const fit = Math.max(width / image.width, height / image.height) * scale;
  const w = image.width * fit;
  const h = image.height * fit;
  context.drawImage(image, (width - w) / 2 + dx, (height - h) / 2, w, h);
};

/** A cut through static: the new still in torn, sideways-shifted bands, split color and noise over it. */
const drawGlitch = (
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

/**
 * While `running`, plays the stills on the canvas and calls `onDone` once it
 * has faded to black. The phase itself belongs to the card's handlers.
 */
function useStillRun(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  sources: readonly string[],
  running: boolean,
  onDone: () => void,
) {
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });

  useEffect(() => {
    if (!running) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let cancelled = false;
    let frame = 0;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    const noise = makeNoise();

    void Promise.all(sources.map(loadImage)).then((loaded) => {
      if (cancelled) return;
      const images = loaded.filter((image): image is HTMLImageElement => image !== null);
      if (images.length === 0) {
        doneRef.current();
        return;
      }
      const runMs = images.length * HOLD_MS;
      const start = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        const t = now - start;
        const scale = 1 + ZOOM * Math.min(t / (runMs + FADE_MS), 1);
        if (t >= runMs + FADE_MS) {
          context.fillStyle = "#000";
          context.fillRect(0, 0, canvas.width, canvas.height);
          doneRef.current();
          return;
        }
        if (t >= runMs) {
          // Fade the last still to black.
          drawCover(context, images[images.length - 1], scale);
          context.fillStyle = `rgba(0, 0, 0, ${(t - runMs) / FADE_MS})`;
          context.fillRect(0, 0, canvas.width, canvas.height);
        } else {
          const index = Math.floor(t / HOLD_MS);
          const into = t - index * HOLD_MS;
          // The first still is already on screen; every later one arrives through static.
          if (index > 0 && into < GLITCH_MS) {
            drawGlitch(context, images[index - 1], images[index], into / GLITCH_MS, scale, noise);
          } else {
            drawCover(context, images[index], scale);
          }
        }
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [running, canvasRef, sources]);
}

type Phase = "rest" | "running" | "ready";

function FeatureCard({ feature }: { feature: (typeof FEATURES)[number] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>("rest");
  useStillRun(canvasRef, feature.stills, phase === "running", () => setPhase("ready"));

  // The rest of the stills, fetched once the page has settled, so the first
  // hover does not wait on them. Only where there is hover to show them.
  useEffect(() => {
    if (!canHover() || reducedMotion()) return;
    const timer = window.setTimeout(() => feature.stills.slice(1).forEach((src) => void loadImage(src)), 2500);
    return () => window.clearTimeout(timer);
  }, [feature.stills]);

  const start = () => {
    feature.prefetch?.();
    // Touch screens go straight through on the tap; reduced motion skips to the button.
    if (!canHover()) return;
    setPhase(reducedMotion() ? "ready" : "running");
  };
  // A preview watched, then left without a click: how far it got. Clicks
  // report their own phase; leaving after one is not sent.
  const stop = () => {
    if (phase !== "rest") trackEvent("showcase_feature_card_preview_leave", { feature: feature.id, phase });
    setPhase("rest");
  };

  return (
    <Link
      to={feature.to}
      className={`showcase-feature is-${phase}`}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      onClick={() => trackEvent("showcase_feature_card_click", { feature: feature.id, phase })}
    >
      <span className="showcase-feature__media">
        <img className="showcase-feature__image" src={feature.stills[0]} alt="" />
        <canvas ref={canvasRef} className="showcase-feature__canvas" aria-hidden="true" />
        <span className="showcase-feature__enter" aria-hidden="true">
          {feature.cta}
        </span>
      </span>
      <span className="showcase-feature__text">
        <span className="showcase-feature__title">{feature.title}</span>
        <span className="showcase-feature__note">{feature.note}</span>
        <span className="showcase-feature__cta">
          {feature.cta}
          <span aria-hidden="true"> →</span>
        </span>
      </span>
    </Link>
  );
}

export function FeatureCards() {
  return (
    <ul className="showcase-features" aria-label="Featured">
      {FEATURES.map((feature) => (
        <li key={feature.id}>
          <FeatureCard feature={feature} />
        </li>
      ))}
    </ul>
  );
}
