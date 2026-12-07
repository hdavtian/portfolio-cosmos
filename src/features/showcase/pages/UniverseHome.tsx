import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CINEMATIC_PATH } from "../../../app/cinematic/keepAlive";
import { trackEvent } from "../../../lib/analytics";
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
import { prefetchCinematic } from "../lib/cinematicPrefetch";
import "../../../styles/showcase-home-alt.css";

const UNIVERSE_STILLS = stills("universe");
/** Each still holds a little longer here than on the card: it runs on its own. */
const LOOP_HOLD_MS = HOLD_MS * 2.4;
/** The universe's code starts loading this long after the page settles. */
const PREFETCH_AFTER_MS = 1500;

/** Plays the universe stills on a loop, cutting through static, while mounted. */
function useStillLoop(canvasRef: React.RefObject<HTMLCanvasElement | null>) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || reducedMotion()) return;
    let cancelled = false;
    let frame = 0;
    const size = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
    };
    size();
    window.addEventListener("resize", size);
    const noise = makeNoise();

    void Promise.all(UNIVERSE_STILLS.map(loadImage)).then((loaded) => {
      if (cancelled) return;
      const images = loaded.filter((image): image is HTMLImageElement => image !== null);
      if (images.length < 2) return;
      canvas.classList.add("is-playing");
      const start = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        // A frame's timestamp can fall just before `start`.
        const t = Math.max(0, now - start);
        const index = Math.floor(t / LOOP_HOLD_MS);
        const into = t - index * LOOP_HOLD_MS;
        const current = images[index % images.length];
        const previous = images[(index - 1 + images.length) % images.length];
        // Each still pushes in slowly while it holds.
        const scale = 1 + ZOOM * (into / LOOP_HOLD_MS);
        if (index > 0 && into < GLITCH_MS) {
          drawGlitch(context, previous, current, into / GLITCH_MS, scale, noise);
        } else {
          drawCover(context, current, scale);
        }
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", size);
    };
  }, [canvasRef]);
}

/**
 * HD-26: the alternate homepage. It leads with the universe, playing its
 * stills large, with one clear way in; a quieter link below goes to the
 * project list for visitors who can't or won't run 3D.
 */
export function UniverseHome({ onBrowse }: { onBrowse: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useStillLoop(canvasRef);

  // The way in is the point of this page, so its code is fetched ahead.
  useEffect(() => {
    const timer = window.setTimeout(prefetchCinematic, PREFETCH_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const enter = (from: "picture" | "button") => trackEvent("showcase_home_alt_click", { target: "universe", from });

  return (
    <section className="home-alt" aria-labelledby="home-alt-title">
      <Link to={CINEMATIC_PATH} className="home-alt__media" onClick={() => enter("picture")} tabIndex={-1} aria-hidden="true">
        <img className="home-alt__still" src={UNIVERSE_STILLS[0]} alt="" />
        <canvas ref={canvasRef} className="home-alt__canvas" />
      </Link>
      <div className="home-alt__text">
        <h1 id="home-alt-title" className="home-alt__title">
          My career as a 3D universe
        </h1>
        <p className="home-alt__note">
          Fly a ship between planets and moons: every job, project and skill, in one place to explore. It takes a few
          seconds to load.
        </p>
        <div className="home-alt__actions">
          <Link to={CINEMATIC_PATH} className="home-alt__enter" onClick={() => enter("button")}>
            Enter the universe
          </Link>
          <button
            type="button"
            className="home-alt__browse"
            onClick={() => {
              trackEvent("showcase_home_alt_click", { target: "portfolio" });
              onBrowse();
            }}
          >
            or browse the portfolio <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}
