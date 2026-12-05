import { Link } from "react-router-dom";
import { CINEMATIC_PATH } from "../../../app/cinematic/keepAlive";
import { FILM_PATH } from "../../../app/film/FilmHost";
import { trackEvent } from "../../../lib/analytics";
import { prefetchCinematic } from "../lib/cinematicPrefetch";

/**
 * HD-25: the two experiences beyond the project list, side by side above it,
 * where visitors look first. Text is fixed here for now; the stills are in
 * public/images/features.
 */
const FEATURES = [
  {
    id: "universe",
    to: CINEMATIC_PATH,
    image: "/images/features/universe.jpg",
    eyebrow: "Interactive 3D · Sound",
    title: "The Universe",
    note: "My career as a 3D universe: planets, moons and a ship. Takes a few seconds to load.",
    cta: "Enter the universe",
    prefetch: prefetchCinematic,
  },
  {
    id: "tech-progression",
    to: FILM_PATH,
    image: "/images/features/tech-progression.jpg",
    eyebrow: "Short film",
    title: "Tech Progression",
    note: "Inspired by the Game of Thrones opening: each place I worked, built from the skills learned there.",
    cta: "Watch the film",
    prefetch: undefined,
  },
] as const;

export function FeatureCards() {
  return (
    <ul className="showcase-features" aria-label="Featured">
      {FEATURES.map((feature) => (
        <li key={feature.id}>
          <Link
            to={feature.to}
            className="showcase-feature"
            onMouseEnter={feature.prefetch}
            onFocus={feature.prefetch}
            onClick={() => trackEvent("feature_card_click", { feature: feature.id })}
          >
            <img className="showcase-feature__image" src={feature.image} alt="" loading="eager" />
            <span className="showcase-feature__text">
              <span className="showcase-feature__eyebrow">{feature.eyebrow}</span>
              <span className="showcase-feature__title">{feature.title}</span>
              <span className="showcase-feature__note">{feature.note}</span>
              <span className="showcase-feature__cta">
                {feature.cta}
                <span aria-hidden="true"> →</span>
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
