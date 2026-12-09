import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { skillsDataFromRelease } from "../lab/skillsData";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { CINEMATIC_PATH, canKeepAlive } from "../../app/cinematic/keepAlive";
import { FILM_PATH, FilmHost } from "../../app/film/FilmHost";
import { isCinematicStill, subscribeCinematicLaunch } from "../../app/cinematic/launchStore";
import { AtmosphereBackdrop } from "./components/AtmosphereBackdrop";
import { SceneStage } from "./components/SceneStage";
import { AwwwardsBadge } from "./components/AwwwardsBadge";
import { trackEvent } from "../../lib/analytics";
import { importCinematic, prefetchCinematic } from "./lib/cinematicPrefetch";
import { useReleaseQuery, useTechStackQuery } from "../../lib/query/contentQueries";
import type { SceneJob } from "./scenes/types";
import { BackdropTintContext } from "./lib/backdropTint";
import { selectHasCredits } from "./lib/credits";
import { useShowcaseProjects } from "./lib/useShowcaseProjects";
import { SourceMarkedName } from "../../components/ui/SourceMarkedName";
import { BestOnDesktopTag, BigScreenNote } from "../../components/ui/BigScreenNote";
import { startShipImageFx } from "./lib/shipImageFx";
import "../../styles/ship-image-fx.css";

const DEFAULT_TINT = "#6f7787";

/**
 * A pill's classes. NavLink only adds `active` for itself when className is a
 * string, so passing a function here means spelling it out.
 */
const pillWith = (isActive: boolean, busy: boolean) =>
  `showcase-pill${isActive ? " active" : ""}${busy ? " is-busy" : ""}`;

// The cinematic fragment is for large screens with a mouse, where it adds
// something; phones and reduced-motion visitors keep the light terrain.
const canShowCinematicScene = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(min-width: 900px) and (pointer: fine)").matches &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The nav owns the state only the nav cares about -- which pill the pointer is
 * on, and which one is waiting for its page. Held a level up, in the layout,
 * every hover re-rendered the layout's children: the scene stage, and the whole
 * of the progression film. Hovering a link re-rendered a 3D page, which is why
 * the canvas blinked black and everything went slow under the pointer.
 */
// Home, Universe and Tech Progression (HD-23). Résumé and Contact are in the
// footer, with everything else.
function ShowcaseNav() {
  const { pathname } = useLocation();
  const [pending, setPending] = useState<string | null>(null);

  // An ordinary route is there as soon as the address is; the universe waits on
  // its chunk and clears itself when that import resolves (see its pill below).
  // Noticed during render, the way the hosts do it, so the spinner goes on the
  // same frame the page arrives rather than one after.
  if (pending && pending !== CINEMATIC_PATH && pathname === pending) setPending(null);

  const pillClass =
    (path: string) =>
    ({ isActive }: { isActive: boolean }) =>
      pillWith(isActive, path === pending);

  return (
    <>
      {/* HD-25: plain links. The hover panel that described each one is gone;
          the feature cards on the home page do that now. */}
      <nav className="showcase-pills" aria-label="Site">
        {/* `end`: Home is current only on the index, not on every route under it. */}
        <NavLink to="/" end className={pillClass("/")} aria-busy={pending === "/"} onClick={() => {
            trackEvent("showcase_nav_click", { target: "home" });
            setPending("/");
          }}>
          Home
        </NavLink>
        {/* An ordinary link: the address changes on the click, and the loader
            shows under this nav until the visitor enters. It used to hold the
            navigation back until a 4.4MB chunk had mounted and painted its
            gate, which left the address stale for as long as that took -- and
            fired the deferred navigation even if the visitor had since gone
            somewhere else. */}
        <NavLink
          to={CINEMATIC_PATH}
          className={pillClass(CINEMATIC_PATH)} aria-busy={pending === CINEMATIC_PATH}
          onMouseEnter={prefetchCinematic}
          onFocus={prefetchCinematic}
          onClick={() => {
            trackEvent("showcase_nav_click", { target: "universe" });
            // Already cached if it was prefetched on hover, so this resolves
            // exactly when the chunk is ready to render.
            setPending(CINEMATIC_PATH);
            void importCinematic().finally(() => setPending(null));
          }}
        >
          Universe
          <BestOnDesktopTag compact />
        </NavLink>
        <NavLink
          to={FILM_PATH}
          className={pillClass(FILM_PATH)}
          aria-busy={pending === FILM_PATH}
          onClick={() => {
            trackEvent("showcase_nav_click", { target: "tech-progression" });
            setPending(FILM_PATH);
          }}
        >
          Tech Progression
          <BestOnDesktopTag compact />
        </NavLink>
        {/* HD-23: Résumé and Contact live in the footer only, with the rest of
            the links. */}
      </nav>
    </>
  );
}

/**
 * The footer (HD-23): who and where, then every page, in the nav's order and
 * then the rest. At the end of the page, not fixed: every page here scrolls,
 * the home page included. Not shown over the universe or the film.
 */
function ShowcaseFooter() {
  const year = new Date().getFullYear();
  // Credits shows only once the published content has some (HD-24).
  const hasCredits = useReleaseQuery(selectHasCredits).data === true;
  return (
    // One listener for every link in the footer: which address, from which
    // page. Capture, so it runs before the link navigates and changes "from".
    <footer
      className="showcase-footer"
      onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link) trackEvent("showcase_footer_click", { target: link.getAttribute("href"), from: window.location.pathname });
      }}
    >
      <p className="showcase-footer__line">
        <Link to="/">harmadavtian.com</Link>
        <span aria-hidden="true">|</span>
        <span>{year}</span>
      </p>
      <nav className="showcase-footer__links" aria-label="Footer">
        {/* NavLink marks the page you are on (aria-current), styled in showcase.css. */}
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to={CINEMATIC_PATH} onMouseEnter={prefetchCinematic} onFocus={prefetchCinematic}>
          Universe
        </NavLink>
        <NavLink to={FILM_PATH}>Tech Progression</NavLink>
        <NavLink to="/resume" end>
          Résumé
        </NavLink>
        <NavLink to="/contact">Contact</NavLink>
        {hasCredits ? <NavLink to="/credits">Credits</NavLink> : null}
      </nav>
    </footer>
  );
}

/** "Glendale, CA 91208" -> "Glendale, CA": the header shows the city, not the postal code. */
const withoutPostalCode = (place: string) => place.replace(/\s*\d{5}(?:-\d{4})?\s*$/, "");

/**
 * Name and place, top left on the pills' line, on every page that has the
 * footer. The name goes home. It is the page's h1 on the home page only;
 * every other page has a heading of its own.
 */
function ShowcaseMasthead({
  name,
  place,
  isHome,
  pinned,
}: {
  name: string;
  place?: string;
  isHome: boolean;
  /** Stays on screen as the page scrolls, beside a left column that does too (wide screens). */
  pinned: boolean;
}) {
  const Name = isHome ? "h1" : "p";
  return (
    <header className={`showcase-masthead${pinned ? " is-pinned" : ""}`}>
      <Name className="showcase-masthead__name">
        {/* The label keeps the name whole for screen readers; the colored
            initials split it into spans. */}
        <Link
          to="/"
          aria-label={`${name}, home`}
          onClick={() => trackEvent("showcase_masthead_home_click", { from: window.location.pathname })}
        >
          <SourceMarkedName name={name} />
        </Link>
      </Name>
      {place ? <p className="showcase-masthead__place">{withoutPostalCode(place)}</p> : null}
    </header>
  );
}

/** Shell of the redesigned portfolio: atmosphere, pills, and the page. */
export function ShowcaseLayout() {
  const [tint, setTintState] = useState(DEFAULT_TINT);
  const setTint = useCallback((color: string | null) => setTintState(color ?? DEFAULT_TINT), []);
  const { projects } = useShowcaseProjects();
  const techStack = useTechStackQuery().data?.payload;
  const release = useReleaseQuery().data;
  const portfolio = useMemo(
    () =>
      release && {
        cores: release.collections.portfolioCores,
        entries: release.collections.portfolioEntries,
        media: release.media,
      },
    [release],
  );
  // A job's labels and fly-by come from its skill uses, each a link into the
  // master list drawn by the record's name, and each shown only where its
  // surfaces say (Admin -> Experience -> Skills used). The fly-by pool is the
  // prose memories plus the uses ticked for it, drawn in the use's style. A
  // release from before the master list has no uses and shows its typed labels.
  const jobs = useMemo<SceneJob[]>(() => {
    const nameBySlug = new Map((release?.collections.technologies ?? []).map((record) => [record.slug, record.name]));
    const asMemoryType = (style?: string) => (style === "code" ? "code" : style === "handwritten" ? "memory" : "tech");
    return (release?.collections.experiences ?? []).map((entry) => {
      const uses = (entry.skillsUsed ?? [])
        .map((use) => ({ ...use, name: nameBySlug.get(use.technologySlug) }))
        .filter((use): use is typeof use & { name: string } => Boolean(use.name));
      const labels = uses.filter((use) => use.surfaces.includes("moonLabel")).map((use) => use.name);
      const flyBy = uses
        .filter((use) => use.surfaces.includes("flyBy"))
        .map((use) => ({ type: asMemoryType(use.style), text: use.name }));
      const prose = entry.jobMemories.map((memory) => ({ type: asMemoryType(memory.style), text: memory.text }));
      return {
        slug: entry.slug,
        company: entry.company,
        navLabel: entry.navLabel,
        location: entry.location,
        startDate: entry.startDate,
        endDate: entry.endDate,
        droneIntroText: entry.droneIntroText,
        positions: entry.positions,
        memories: [...prose, ...flyBy],
        tech: labels,
      };
    });
  }, [release]);
  // The film's timeline, for its preview on the home page.
  const skills = useMemo(() => {
    if (!release) return { places: [], spans: [], lineOf: new Map(), lineNames: new Map(), rolled: new Set<string>() };
    const { places, spans, lineOf, lineNames, rolled } = skillsDataFromRelease(release);
    return { places, spans, lineOf, lineNames, rolled };
  }, [release]);
  const { pathname } = useLocation();
  // Only the index lets the scene take the wheel; project pages scroll.
  const onIndex = pathname === "/";
  // While the cinematic experience is open the scenes pause underneath it where
  // both can stay alive; elsewhere they unload and rebuild on return. A visit
  // that starts on the experience doesn't start them at all.
  const onCinematic = pathname === CINEMATIC_PATH;
  // The skills film covers the page the same way; the previews pause under it.
  const onFilm = pathname === FILM_PATH;
  // While the experience's last frame is the backdrop, the previews wait.
  const cinematicStill = useSyncExternalStore(subscribeCinematicLaunch, isCinematicStill, isCinematicStill);
  const [keepScenes] = useState(canKeepAlive);
  const [scenesStarted, setScenesStarted] = useState(false);
  if (!onCinematic && !onFilm && !scenesStarted) setScenesStarted(true);
  const runScenes = scenesStarted && (!(onCinematic || onFilm) || keepScenes);
  const [focusProjectId, setFocusProject] = useState<string | null>(null);
  const [sceneEnabled] = useState(canShowCinematicScene);
  const [sceneShowing, setSceneShowing] = useState(false);
  const [highlights, setHighlightsState] = useState<string[]>([]);
  const setHighlights = useCallback((technologies: string[]) => setHighlightsState(technologies), []);
  const context = useMemo(
    () => ({ setTint, setHighlights, setFocusProject, sceneShowing }),
    [setTint, setHighlights, sceneShowing],
  );
  // The fly-by ship disturbs the images (and feature card text) it passes.
  const shipFx = sceneEnabled && runScenes;
  useEffect(() => (shipFx ? startShipImageFx() : undefined), [shipFx]);

  return (
    <BackdropTintContext.Provider value={context}>
      <div className="showcase">
        <AtmosphereBackdrop tint={tint} paused={sceneShowing || onCinematic || onFilm || cinematicStill} />
        {sceneEnabled && runScenes ? (
          <SceneStage
            projects={projects}
            techStack={techStack}
            highlights={highlights}
            portfolio={portfolio}
            profile={release?.profile}
            jobs={jobs}
            skills={skills}
            interactive={onIndex && !cinematicStill}
            paused={onCinematic || onFilm || cinematicStill}
            showPanel={!pathname.startsWith("/portfolio/") && !onFilm}
            focusProjectId={focusProjectId}
            onShowing={setSceneShowing}
          />
        ) : null}
        <ShowcaseNav />
        {onCinematic || onFilm ? null : (
          <ShowcaseMasthead
            name={release?.profile.name ?? "Harma Davtian"}
            place={release?.profile.location}
            isHome={pathname === "/"}
            pinned={pathname === "/resume" || pathname === "/credits" || pathname.startsWith("/credits/")}
          />
        )}
        <main id="showcase-main" className="showcase__main">
          <Outlet />
        </main>
        {onCinematic || onFilm ? null : <ShowcaseFooter />}
        <AwwwardsBadge />
        <FilmHost />
        {/* On a phone: the universe and the film are best on a computer (keyed, so each has its own). */}
        {onCinematic ? <BigScreenNote key="universe" experience="universe" /> : null}
        {onFilm ? <BigScreenNote key="film" experience="film" /> : null}
      </div>
    </BackdropTintContext.Provider>
  );
}
