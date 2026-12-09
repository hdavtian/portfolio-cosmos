import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CINEMATIC_PATH } from "../../../app/cinematic/keepAlive";
import { FILM_PATH } from "../../../app/film/FilmHost";
import { trackEvent } from "../../../lib/analytics";
import { prefetchCinematic } from "../lib/cinematicPrefetch";
import { BestOnDesktopTag } from "../../../components/ui/BigScreenNote";
import {
  drawCover,
  drawGlitch,
  GLITCH_MS,
  HOLD_MS,
  loadImage,
  makeNoise,
  reducedMotion,
  stills,
  ZOOM,
} from "../lib/stillSequence";

/**
 * HD-25: the two experiences beyond the project list, side by side above it,
 * where visitors look first. At rest each shows its first still. Held under
 * the pointer (or focused), it runs through its stills with a burst of
 * static at every cut while slowly pushing in, then fades to black and offers
 * the way in. Text is fixed here for now; the stills are Harma's captures in
 * public/images/features.
 */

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

/** The fade to black at the end of a card's run, in ms. */
const FADE_MS = 450;

const canHover = () => typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;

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
        <span className="showcase-feature__title">
          {feature.title}
          <BestOnDesktopTag />
        </span>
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
