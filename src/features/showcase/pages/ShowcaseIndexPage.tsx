import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { HoloImage } from "../components/HoloImage";
import { FeatureCards } from "../components/FeatureCards";
import { readKnockMode, saveKnockMode, useListPhysics, type KnockMode } from "../lib/listPhysics";
import { KnockModePicker } from "../components/KnockModePicker";
import { OPEN_PROJECT_EVENT } from "../lib/backgroundEvents";
import "../../../styles/showcase-list-fx.css";
import { TechConstellation } from "../components/TechConstellation";
import { useBackdropTint } from "../lib/backdropTint";
import {
  clearIndexReturnState,
  readIndexReturnState,
  saveIndexReturnState,
} from "../lib/indexReturnState";
import { useRestState } from "../lib/useRestState";
import { readVisitedProjects } from "../lib/visitedProjects";
import { trackEvent } from "../../../lib/analytics";
import {
  useShowcaseProjects,
  type ShowcaseProject,
} from "../lib/useShowcaseProjects";

// Matches the collapse animation in showcase.css.
const CLOSE_MS = 240;
/** Still this long and the list steps back into a watermark over the scene. */
type SortKey = "newest" | "oldest" | "az" | "za";
const DEFAULT_SORT: SortKey = "newest";
// Two switches, each a pair: one side of each is lit. Choosing a side of one
// switch is the sort; the other switch goes dark.
const SORT_SWITCHES: Array<{
  label: string;
  sides: Array<{ key: SortKey; label: string; title: string }>;
}> = [
  {
    label: "Date",
    sides: [
      { key: "newest", label: "Newest", title: "Most recent first" },
      { key: "oldest", label: "Oldest", title: "Earliest first" },
    ],
  },
  {
    label: "Name",
    sides: [
      { key: "az", label: "A→Z", title: "By name, A to Z" },
      { key: "za", label: "Z→A", title: "By name, Z to A" },
    ],
  },
];
const isSortKey = (value: string | null): value is SortKey =>
  value === "newest" || value === "oldest" || value === "az" || value === "za";
// A missing year sorts after every real one, in both date orders.
const yearOf = (project: ShowcaseProject, missing: number) =>
  project.year === null ? missing : project.year;
const SORTERS: Record<
  SortKey,
  (a: ShowcaseProject, b: ShowcaseProject) => number
> = {
  newest: (a, b) => yearOf(b, -Infinity) - yearOf(a, -Infinity),
  oldest: (a, b) => yearOf(a, Infinity) - yearOf(b, Infinity),
  az: (a, b) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
  za: (a, b) =>
    b.title.localeCompare(a.title, undefined, { sensitivity: "base" }),
};

const REST_AFTER_MS = 9000;
const EXCERPT_LENGTH = 320;

const excerpt = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= EXCERPT_LENGTH) return clean;
  const cut = clean.slice(0, EXCERPT_LENGTH);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
};

/**
 * The work index. Hovering a name gives a holographic teaser; clicking opens an
 * inline preview (step one) with a More button to the project page (step two).
 * Filters and the open preview live in the URL, so views can be shared and Back
 * works.
 */
export function ShowcaseIndexPage() {
  const { projects, cores, topTech, isLoading, isError } =
    useShowcaseProjects();
  const { setTint, setHighlights, setFocusProject, sceneShowing } =
    useBackdropTint();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // Returning from a project page with the same view: restore it instantly.
  const [returning] = useState(() => {
    const saved = readIndexReturnState();
    return saved && saved.search === window.location.search ? saved : null;
  });
  // The preview restored on return shows already open; cleared by the next open/close.
  const [restoredOpenId, setRestoredOpenId] = useState(() =>
    returning ? new URLSearchParams(returning.search).get("open") : null,
  );
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());

  const coreFilter = searchParams.get("core");
  const techFilter = searchParams.get("tech");
  const openId = searchParams.get("open");
  const sort: SortKey = isSortKey(searchParams.get("sort"))
    ? (searchParams.get("sort") as SortKey)
    : DEFAULT_SORT;
  // The core and tech chips are a nice-to-have, so they stay folded behind a
  // small Filters button. A shared link that already filters opens them, so the
  // shorter list is explained on arrival.
  const [filtersOpen, setFiltersOpen] = useState(() => Boolean(coreFilter || techFilter));
  const activeFilters = [coreFilter, techFilter].filter(Boolean).length;

  // Filtered, then ordered. The sort is stable, so projects that tie (the
  // same year, or no year at all) keep the admin's order among themselves;
  // a project with no year goes last whichever way the dates run.
  const visible = useMemo(() => {
    const kept = projects.filter(
      (project) =>
        (!coreFilter || project.category === coreFilter) &&
        (!techFilter || project.technologies.includes(techFilter)),
    );
    return [...kept].sort(SORTERS[sort]);
  }, [projects, coreFilter, techFilter, sort]);

  const hovered = visible.find((project) => project.id === hoverId) ?? null;
  const restState = useRestState(REST_AFTER_MS);
  // Read when the list mounts, i.e. on coming back from a project page.
  const [visitedIds] = useState(readVisitedProjects);

  // While resting, every other sweep fills each name with its own project's
  // screenshot, swapped in while the names are at their faintest. A project
  // without one borrows another's, picked by its place in the list so
  // neighbors don't match.
  const [showTitleImages, setShowTitleImages] = useState(false);
  const watermarkImages = useMemo(
    () =>
      visible
        .map((project) => project.image)
        .filter((image): image is string => Boolean(image)),
    [visible],
  );
  const titleImageFor = (image: string | undefined | null, index: number) =>
    image ||
    (watermarkImages.length
      ? watermarkImages[index % watermarkImages.length]
      : null);
  const listRef = useRef<HTMLUListElement>(null);
  // Neighbors move aside on hover; the preview trails the mouse.
  // What the fly-by ship knocks about (letters or whole titles); a dev
  // dropdown switches it while the two are compared.
  const [knockMode, setKnockMode] = useState<KnockMode>(readKnockMode);
  useListPhysics(listRef, knockMode);
  useEffect(() => {
    const list = listRef.current;
    if (restState !== "resting" || !list || watermarkImages.length === 0)
      return;
    let cycle = 0;
    let cancelled = false;
    const onIteration = (event: AnimationEvent) => {
      if (
        event.animationName !== "showcase-watermark-sweep" &&
        event.animationName !== "showcase-watermark-image"
      )
        return;
      // One sweep per cycle reaches every title; react to the first title only.
      if (event.target !== list.querySelector(".showcase-list__title")) return;
      cycle += 1;
      if (cycle % 2 === 0) {
        setShowTitleImages(false);
        return;
      }
      // Every name's image ready first (most are cached from the hover
      // previews), so they fade in together; a slow one is not waited for long.
      const loads = [...new Set(watermarkImages)].map(
        (src) =>
          new Promise<void>((resolve) => {
            const loader = new Image();
            loader.onload = () => resolve();
            loader.onerror = () => resolve();
            loader.src = src;
          }),
      );
      const timeout = new Promise<void>((resolve) =>
        window.setTimeout(resolve, 4_000),
      );
      void Promise.race([Promise.all(loads), timeout]).then(() => {
        if (!cancelled) setShowTitleImages(true);
      });
    };
    list.addEventListener("animationiteration", onIteration);
    return () => {
      cancelled = true;
      list.removeEventListener("animationiteration", onIteration);
    };
  }, [restState, watermarkImages]);
  const titleImagesOn = restState === "resting" && showTitleImages;
  const opened = visible.find((project) => project.id === openId) ?? null;
  const filterCore = cores.find((core) => core.name === coreFilter);

  useEffect(() => {
    setTint(
      hovered?.coreColor ?? opened?.coreColor ?? filterCore?.color ?? null,
    );
  }, [hovered, opened, filterCore, setTint]);

  // The open project's technologies light up in the 3D Skills Lattice.
  const openedTech = opened?.technologies;
  useEffect(() => {
    setHighlights(openedTech ?? []);
  }, [openedTech, setHighlights]);
  useEffect(() => () => setHighlights([]), [setHighlights]);
  const openedId = opened?.id ?? null;
  useEffect(() => {
    setFocusProject(openedId);
  }, [openedId, setFocusProject]);
  useEffect(() => () => setFocusProject(null), [setFocusProject]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Put the page back where it was once the list has rendered.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!returning || restored.current || projects.length === 0) return;
    restored.current = true;
    window.scrollTo({
      top: returning.scrollY,
      behavior: "instant" as ScrollBehavior,
    });
    clearIndexReturnState();
  }, [returning, projects.length]);

  // Size the open project to its title's longest line. A wrapped title's box
  // spans the whole column, so measure the rendered lines instead.
  useLayoutEffect(() => {
    const id = openId ?? closingId;
    const item = id ? itemRefs.current.get(id) : undefined;
    const title = item?.querySelector<HTMLElement>(".showcase-list__title");
    if (!item || !title) return;
    const measure = () => {
      // Measure the title as it wraps across the full column, not the card.
      item.style.removeProperty("--title-width");
      item.style.width = "100%";
      const range = document.createRange();
      range.selectNodeContents(title);
      let widest = 0;
      for (const rect of range.getClientRects())
        widest = Math.max(
          widest,
          rect.right - title.getBoundingClientRect().left,
        );
      // Plus the italic overhang padding and a pixel of slack so it never rewraps.
      const overhang = parseFloat(getComputedStyle(title).paddingRight) || 0;
      if (widest > 0)
        item.style.setProperty(
          "--title-width",
          `${Math.ceil(widest + overhang) + 2}px`,
        );
      item.style.removeProperty("width");
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      item.style.removeProperty("--title-width");
    };
  }, [openId, closingId, visible]);

  // Bring a newly opened preview fully into view once it has expanded (not the
  // one restored on return, which is already where the visitor left it).
  useEffect(() => {
    if (!openId || openId === restoredOpenId) return;
    const timer = window.setTimeout(() => {
      itemRefs.current.get(openId)?.scrollIntoView({
        block: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    }, 420);
    return () => window.clearTimeout(timer);
  }, [openId, restoredOpenId]);

  const updateParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(changes).forEach(([key, value]) =>
      value === null ? next.delete(key) : next.set(key, value),
    );
    setSearchParams(next, { replace: true });
  };

  // One chip per row is lit at a time: clicking the lit one clears it. The
  // `action` says which way it went, so checked and unchecked stay separable.
  const toggleFilter = (key: "core" | "tech", value: string) => {
    const wasOn = searchParams.get(key) === value;
    trackEvent("showcase_filter_chip_toggle", {
      chip_type: key,
      value,
      action: wasOn ? "uncheck" : "check",
      source: "home",
    });
    updateParams({ [key]: wasOn ? null : value });
  };

  const beginClosing = (id: string) => {
    window.clearTimeout(closeTimer.current);
    setClosingId(id);
    closeTimer.current = window.setTimeout(() => setClosingId(null), CLOSE_MS);
  };

  const openPreview = (
    event: MouseEvent<HTMLAnchorElement>,
    project: ShowcaseProject,
  ) => {
    // Modified clicks keep their browser meaning (new tab, new window).
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    setRestoredOpenId(null);
    if (openId === project.id) {
      trackPreviewToggle(project, "close", "title");
      beginClosing(project.id);
      updateParams({ open: null });
      return;
    }
    if (openId) beginClosing(openId);
    trackPreviewToggle(project, "open", "title");
    updateParams({ open: project.id });
  };

  // Opening the preview is the first step of the two-step walk into a project,
  // so it is worth counting separately from the project page itself.
  const trackPreviewToggle = (
    project: ShowcaseProject,
    action: "open" | "close",
    via: "title" | "close_button" | "background",
  ) =>
    trackEvent("showcase_project_preview_toggle", {
      portfolio_id: project.id,
      title: project.title,
      category: project.category,
      action,
      via,
    });

  // A Career Gallery tile clicked in the background opens its project here,
  // if the project is in the list as filtered (the effect below scrolls to it).
  const openFromBackground = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    openFromBackground.current = (id: string) => {
      const project = visible.find((entry) => entry.id === id);
      if (!project || openId === id) return;
      setRestoredOpenId(null);
      if (openId) beginClosing(openId);
      trackPreviewToggle(project, "open", "background");
      updateParams({ open: id });
    };
  });
  useEffect(() => {
    const onOpen = (event: Event) => openFromBackground.current((event as CustomEvent<string>).detail);
    window.addEventListener(OPEN_PROJECT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PROJECT_EVENT, onOpen);
  }, []);

  const openProject = (project: ShowcaseProject) => {
    trackEvent("showcase_project_view_click", {
      portfolio_id: project.id,
      title: project.title,
      category: project.category,
      source: "preview_pane",
    });
    saveIndexReturnState({ search: location.search, scrollY: window.scrollY });
    navigate(`/portfolio/${project.id}`);
  };

  const closePreview = () => {
    if (!openId) return;
    const project = visible.find((entry) => entry.id === openId);
    if (project) trackPreviewToggle(project, "close", "close_button");
    setRestoredOpenId(null);
    beginClosing(openId);
    updateParams({ open: null });
  };

  // Escape closes the open preview.
  const closePreviewRef = useRef(closePreview);
  useLayoutEffect(() => {
    closePreviewRef.current = closePreview;
  });
  useEffect(() => {
    if (!openId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      closePreviewRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openId]);

  return (
    <div
      className={`showcase-index${hovered ? " showcase-index--has-hover" : ""}${opened ? " showcase-index--has-open" : ""} is-${restState}${titleImagesOn ? " has-watermark-image" : ""}`}
    >
      {/* Where the 3D scenes don't run (phones, reduced motion) the D3 constellation stands in. */}
      {sceneShowing ? null : (
        <TechConstellation
          highlights={opened?.technologies ?? []}
          visible={Boolean(opened)}
        />
      )}

      {/* The name and place at the top left come from ShowcaseLayout, on every page. */}

      <section className="showcase-index__work" aria-label="Projects">
        {/* HD-25: the universe and the film, where visitors look first. */}
        <FeatureCards />
        <div
          className="showcase-filters"
          role="group"
          aria-label="Filter projects"
        >
          <div className="showcase-filters__row showcase-filters__row--sort">
            <span className="showcase-label">Sort</span>
            <div className="showcase-filters__chips showcase-filters__chips--sort">
              {SORT_SWITCHES.map((group) => (
                <div
                  key={group.label}
                  className="showcase-switch"
                  role="group"
                  aria-label={`Sort by ${group.label.toLowerCase()}`}
                >
                  {group.sides.map((side) => (
                    <button
                      key={side.key}
                      type="button"
                      className="showcase-switch__side"
                      aria-pressed={sort === side.key}
                      title={side.title}
                      onClick={() => {
                        trackEvent("showcase_sort_change", {
                          value: side.key,
                          label: side.label,
                          previous: sort,
                        });
                        updateParams({
                          sort: side.key === DEFAULT_SORT ? null : side.key,
                        });
                      }}
                    >
                      {side.label}
                    </button>
                  ))}
                </div>
              ))}
              <button
                type="button"
                className="showcase-switch showcase-filter-toggle"
                aria-expanded={filtersOpen}
                aria-controls="showcase-filter-panel"
                onClick={() => {
                  trackEvent("showcase_filter_panel_toggle", {
                    action: filtersOpen ? "close" : "open",
                    active_filters: activeFilters,
                  });
                  setFiltersOpen((open) => !open);
                }}
              >
                Filters
                {activeFilters > 0 ? (
                  <span className="showcase-filter-toggle__count">{activeFilters}</span>
                ) : null}
                <span className="showcase-filter-toggle__caret" aria-hidden="true" />
              </button>
            </div>
          </div>
          {filtersOpen ? (
            <div id="showcase-filter-panel" className="showcase-filters__panel">
              <div className="showcase-filters__row">
                <span className="showcase-label">Core</span>
                <div className="showcase-filters__chips">
                  {cores.map((core) => (
                    <button
                      key={core.name}
                      type="button"
                      className="showcase-chip"
                      aria-pressed={coreFilter === core.name}
                      style={{ "--chip-color": core.color } as React.CSSProperties}
                      onClick={() => toggleFilter("core", core.name)}
                    >
                      {core.name}
                      <span className="showcase-chip__count">{core.count}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="showcase-filters__row">
                <span className="showcase-label">Tech</span>
                <div className="showcase-filters__chips">
                  {topTech.map((tech) => (
                    <button
                      key={tech}
                      type="button"
                      className="showcase-chip"
                      aria-pressed={techFilter === tech}
                      onClick={() => toggleFilter("tech", tech)}
                    >
                      {tech}
                    </button>
                  ))}
                  {coreFilter || techFilter ? (
                    <button
                      type="button"
                      className="showcase-chip showcase-chip--clear"
                      onClick={() => {
                        trackEvent("showcase_filter_clear_click", {
                          core: coreFilter,
                          tech: techFilter,
                        });
                        updateParams({ core: null, tech: null });
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {isLoading && projects.length === 0 ? (
          <p className="showcase-label">Loading work…</p>
        ) : null}
        {isError ? (
          <p className="showcase-empty">
            The work could not be loaded. Refresh to try again.
          </p>
        ) : !isLoading && visible.length === 0 ? (
          <p className="showcase-empty">Nothing matches those filters.</p>
        ) : null}

        <ul
          ref={listRef}
          className="showcase-list"
          onMouseLeave={() => setHoverId(null)}
        >
          {visible.map((project, projectIndex) => {
            const isOpen = project.id === openId;
            const isClosing = project.id === closingId && !isOpen;
            const panelId = `showcase-preview-${project.id}`;
            return (
              <li
                key={project.id}
                ref={(element) => {
                  if (element) itemRefs.current.set(project.id, element);
                  else itemRefs.current.delete(project.id);
                }}
                className={[
                  "showcase-list__item",
                  project.id === hoverId ? "is-hover" : "",
                  isOpen ? "is-open" : "",
                  isClosing ? "is-closing" : "",
                  isOpen && project.id === restoredOpenId ? "is-restored" : "",
                  visitedIds.has(project.id) ? "is-visited" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{ "--item-index": projectIndex } as React.CSSProperties}
              >
                <Link
                  to={`/portfolio/${project.id}`}
                  className="showcase-list__link"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={(event) => openPreview(event, project)}
                  onMouseEnter={() => setHoverId(project.id)}
                  onMouseLeave={() =>
                    setHoverId((current) =>
                      current === project.id ? null : current,
                    )
                  }
                  onFocus={() => setHoverId(project.id)}
                  onBlur={() => setHoverId(null)}
                >
                  <span
                    className="showcase-list__title"
                    data-text={project.title}
                    style={
                      titleImagesOn &&
                      titleImageFor(project.image, projectIndex)
                        ? ({
                            "--title-image": `url("${titleImageFor(project.image, projectIndex)}")`,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {project.title}
                  </span>
                  {project.image && !isOpen && project.id === hoverId ? (
                    <HoloImage
                      src={project.image}
                      className="showcase-list__thumb"
                    />
                  ) : null}
                  <span className="showcase-list__meta">
                    {project.category}
                    {project.isClientVariation
                      ? ` / ${project.subcategory}`
                      : ""}
                    {project.year ? ` / ${project.year}` : ""}
                  </span>
                </Link>

                {isOpen || isClosing ? (
                  <div
                    id={panelId}
                    className="showcase-preview"
                    role="region"
                    aria-label={`${project.title} preview`}
                  >
                    {isOpen ? (
                      <button
                        type="button"
                        className="showcase-preview__close"
                        onClick={closePreview}
                        aria-label={`Close ${project.title} preview`}
                        title="Close"
                      >
                        <span aria-hidden="true">✕</span>
                      </button>
                    ) : null}
                    <div className="showcase-preview__inner">
                      {project.image ? (
                        <HoloImage
                          src={project.image}
                          className="showcase-preview__image"
                        />
                      ) : null}
                      <div className="showcase-preview__body">
                        <p className="showcase-label">
                          {project.category}
                          {project.isClientVariation
                            ? ` / ${project.subcategory}`
                            : ""}
                          {project.year ? ` / ${project.year}` : ""}
                        </p>
                        {project.description ? (
                          <p className="showcase-preview__lead">
                            {excerpt(project.description)}
                          </p>
                        ) : null}
                        {project.technologies.length ? (
                          <ul className="showcase-preview__tech">
                            {project.technologies.map((tech) => (
                              <li key={tech}>{tech}</li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="showcase-preview__actions">
                          <button
                            type="button"
                            className="showcase-more"
                            onClick={() => openProject(project)}
                            tabIndex={isOpen ? 0 : -1}
                          >
                            <span className="showcase-more__label">
                              View project
                            </span>
                            <span
                              className="showcase-more__arrow"
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      <KnockModePicker
        mode={knockMode}
        onChange={(mode) => {
          saveKnockMode(mode);
          setKnockMode(mode);
        }}
      />
    </div>
  );
}
