import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { mediaUrl } from "../../../lib/api/release";
import { useReleaseQuery } from "../../../lib/query/contentQueries";
import { useBackdropTint } from "../lib/backdropTint";
import { cleanCommentHtml } from "../lib/commentHtml";
import "../../../styles/showcase-credits.css";

/** Roll speed, in pixels a second: slow enough to read as it passes. */
const ROLL_PX_PER_S = 42;
/** A pause on arrival, so the heading is read before anything moves. */
const ROLL_DELAY_MS = 1800;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The page scrolls itself, slowly, like a film's closing credits, until the
 * visitor does anything at all: a wheel, a touch, a key or a click hands the
 * page back for good. Off for reduced motion.
 */
function useRollingCredits(ready: boolean) {
  const [rolling, setRolling] = useState(false);
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!ready || prefersReducedMotion()) return;
    let frame = 0;
    let last = 0;
    // Fractions of a pixel are kept here; scrollTo rounds them away.
    let position = window.scrollY;
    const step = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      position += ROLL_PX_PER_S * dt;
      window.scrollTo({ top: position });
      const bottom = document.documentElement.scrollHeight - window.innerHeight;
      if (position >= bottom) {
        stop();
        return;
      }
      frame = requestAnimationFrame(step);
    };
    const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const stop = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      setRolling(false);
      events.forEach((name) => window.removeEventListener(name, stop));
    };
    stopRef.current = stop;
    events.forEach((name) => window.addEventListener(name, stop, { passive: true }));
    const timer = window.setTimeout(() => {
      if (document.documentElement.scrollHeight <= window.innerHeight + 4) return stop();
      position = window.scrollY;
      setRolling(true);
      frame = requestAnimationFrame(step);
    }, ROLL_DELAY_MS);
    return stop;
  }, [ready]);

  return { rolling, stop: () => stopRef.current() };
}

/** The Credits page (HD-24): every category, and its credits, in the order set in the admin. */
export function ShowcaseCreditsPage() {
  const { data, isPending, isError } = useReleaseQuery();
  const { setTint } = useBackdropTint();
  const navigate = useNavigate();

  useEffect(() => {
    setTint(null);
    window.scrollTo({ top: 0 });
  }, [setTint]);

  // Escape leaves, like the resume and project pages.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      navigate("/");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  // A release published before credits existed has neither list.
  const categories = data?.collections.creditCategories ?? [];
  const credits = data?.collections.credits ?? [];
  const sections = categories
    .map((category) => ({ category, items: credits.filter((credit) => credit.categorySlug === category.slug) }))
    .filter((section) => section.items.length > 0);

  const { rolling } = useRollingCredits(sections.length > 0);

  if (isPending || isError) {
    return (
      <div className="showcase-credits">
        <p className="showcase-label">{isPending ? "Loading credits…" : "The credits could not be loaded. Refresh to try again."}</p>
      </div>
    );
  }

  return (
    <div className={`showcase-credits${rolling ? " is-rolling" : ""}`}>
      <header className="showcase-credits__head">
        <h1 className="showcase-credits__title">Credits</h1>
        <p className="showcase-label">With thanks to the people whose work this site is built on.</p>
      </header>

      {sections.length === 0 ? <p className="showcase-label">No credits yet.</p> : null}

      {sections.map(({ category, items }) => (
        <section key={category.slug} className="showcase-credits__section" aria-labelledby={`credits-${category.slug}`}>
          <h2 id={`credits-${category.slug}`} className="showcase-credits__category">
            {category.name}
          </h2>
          <ul className="showcase-credits__list">
            {items.map((credit) => {
              const image = credit.mediaId ? mediaUrl(data, credit.mediaId) : "";
              const alt = credit.mediaId ? (data.media[credit.mediaId]?.altText ?? "") : "";
              const description = cleanCommentHtml(credit.description);
              return (
                <li key={credit.slug} className="showcase-credits__item">
                  {image ? <img className="showcase-credits__image" src={image} alt={alt} loading="lazy" /> : null}
                  <h3 className="showcase-credits__name">{credit.title}</h3>
                  {description ? (
                    <div className="showcase-credits__description" dangerouslySetInnerHTML={{ __html: description }} />
                  ) : null}
                  {credit.url ? (
                    <a className="showcase-credits__link" href={credit.url} target="_blank" rel="noopener noreferrer">
                      {credit.linkLabel || credit.url}
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {sections.length > 0 ? <p className="showcase-credits__end showcase-label">Thank you.</p> : null}
    </div>
  );
}
