import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CINEMATIC_PATH } from "../../../app/cinematic/keepAlive";
import { trackEvent } from "../../../lib/analytics";
import {
  drawCover,
  drawGlitch,
  drawPixelate,
  GLITCH_MS,
  loadImage,
  makeNoise,
  reducedMotion,
  stills,
  ZOOM,
} from "../lib/stillSequence";
import { prefetchCinematic } from "../lib/cinematicPrefetch";
import { BestOnDesktopTag } from "../../../components/ui/BigScreenNote";
import "../../../styles/showcase-home-alt.css";

/** Harma's captures of the universe, public/images/features/universe-1 to 18. */
const UNIVERSE_STILLS = stills("universe", 18);
/** Each still is on screen for 3 s, its cut in included, pushing in slowly throughout. */
const LOOP_HOLD_MS = 3000;
const CUT_MS = GLITCH_MS * 3;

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
    // Each cut goes through static or pixels, picked at random as it comes.
    const cutKind = () => (Math.random() < 0.5 ? "pixels" : "static");

    // The stills arrive in order as they load; the loop starts with the first
    // two and takes in the rest as they come, so it doesn't wait on all of them.
    const images: HTMLImageElement[] = [];
    let current = 0;
    let previous: number | null = null;
    let cut = cutKind();
    let holdStart = 0;
    const step = (now: number) => {
      if (cancelled) return;
      // A frame's timestamp can fall just before the hold started.
      let into = Math.max(0, now - holdStart);
      if (into >= LOOP_HOLD_MS) {
        previous = current;
        current = (current + 1) % images.length;
        cut = cutKind();
        holdStart = now;
        into = 0;
      }
      // Each still pushes in slowly while it holds.
      const scale = 1 + ZOOM * (into / LOOP_HOLD_MS);
      if (previous !== null && into < CUT_MS) {
        const from = images[previous];
        const to = images[current];
        if (cut === "pixels") drawPixelate(context, from, to, into / CUT_MS, scale, 1 + ZOOM);
        else drawGlitch(context, from, to, into / CUT_MS, scale, noise);
      } else {
        drawCover(context, images[current], scale);
      }
      frame = requestAnimationFrame(step);
    };
    const loads = UNIVERSE_STILLS.map(loadImage);
    void (async () => {
      for (const load of loads) {
        const image = await load;
        if (cancelled) return;
        if (!image) continue;
        images.push(image);
        if (images.length === 2) {
          canvas.classList.add("is-playing");
          holdStart = performance.now();
          frame = requestAnimationFrame(step);
        }
      }
    })();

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
            {/* Phones are kept out of this homepage's test today; if that changes, they're told here too. */}
            <BestOnDesktopTag />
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
