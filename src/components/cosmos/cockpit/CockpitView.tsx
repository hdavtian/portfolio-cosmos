import React, { useCallback, useEffect, useRef, useState } from "react";
import type { OverlayContent, JobTechEntry } from "../../CosmicContentOverlay";
import MoonOrbitHtmlNarrative from "../MoonOrbitHtmlNarrative";
import MoonOrbitHtmlTechChips from "../MoonOrbitHtmlTechChips";
import MoonOrbitHtmlPortfolio from "../MoonOrbitHtmlPortfolio";
import TVStaticOverlay from "../TVStaticOverlay";
import "../MoonOrbitHtmlLayout.scss";
import "./CockpitView.scss";

/**
 * HD-16: a job's details, seen from inside the Falcon. Painted shots stack
 * over the live scene: the front view (its windshield is see-through, so the
 * moon in orbit shows through it) and the side view are two places to look,
 * turned between like the walls of the poetry site's morning room; the side
 * view's monitor zooms into the console close-up, whose screen runs the
 * details panels as programs. Hotspots light and name themselves; the
 * painting drifts against the mouse, and a side you can turn toward lights
 * up as the mouse nears it.
 */

export type CockpitStage = "approach" | "inside" | "leaving";
type Shot = "front" | "side" | "console";
type Program = "portfolio" | "narrative" | "tech";

const IMAGES: Record<Shot, string> = {
  front: "/textures/cockpit/mellenium-falcon-interior-frontview.webp",
  side: "/textures/cockpit/falcon-side-view.webp",
  console: "/textures/cockpit/falcon-console.webp",
};

const PROGRAM_TITLES: Record<Program, string> = {
  portfolio: "PORTFOLIO FEED",
  narrative: "MISSION BRIEF",
  tech: "TECH REGISTRY",
};

// Hotspots on the front view, percent of the painting.
const FRONT_SPOTS: Array<{ program: Program; x: number; y: number; w: number; h: number; label: string; hint: string }> = [
  { program: "narrative", x: 0.5, y: 30, w: 22, h: 42, label: "Mission brief", hint: "Roles and what I did" },
  { program: "portfolio", x: 39, y: 47, w: 23, h: 11.5, label: "Portfolio feed", hint: "Projects and screenshots" },
  { program: "tech", x: 77.5, y: 30, w: 22, h: 42, label: "Tech registry", hint: "What I worked with" },
];

// The side view zooms into its monitor, which the console close-up then fills
// (percent of the side painting); the monitors are one hotspot.
const SIDE_ZOOM_ORIGIN = "25% 37.5%";
const SIDE_COMPUTER = { x: 16, y: 26, w: 32, h: 24 };

// Indicator lights that pulse on the paintings (percent of each painting).
const FRONT_LIGHTS = [
  { x: 5.5, y: 34.8, color: "#ff4433", delay: 0 },
  { x: 46.6, y: 49.2, color: "#ff5544", delay: 1.3 },
  { x: 57.2, y: 52.6, color: "#33ff88", delay: 0.6 },
  { x: 93.2, y: 59.6, color: "#33ff88", delay: 2.1 },
  { x: 86.4, y: 31.2, color: "#ffaa33", delay: 1.7 },
];
const CONSOLE_LIGHTS = [52.4, 54.4, 56.5, 58.6].map((x, i) => ({ x, y: 89.4, color: "#ffb347", delay: i * 0.35 }));

// The console's screen, and its buttons, as percent of the close-up painting.
const SCREEN = { x: 16.6, y: 12, w: 68.4, h: 57.4 };
const CONSOLE_BUTTONS: Array<{ program: Program; x: number; w: number }> = [
  { program: "portfolio", x: 15.3, w: 3.9 },
  { program: "narrative", x: 19.4, w: 3.9 },
  { program: "tech", x: 23.4, w: 3.6 },
];

// How close to a side (share of the window's width) lights its turn control.
const EDGE_ZONE = 0.14;
const TURN_MS = 1250;
const ZOOM_MS = 950;

interface Props {
  content: OverlayContent;
  stage: CockpitStage;
  /** After leaving: the curtain lifts on the orbit view, then this unmounts. */
  gone?: boolean;
  onLeave: () => void;
}

const CockpitView: React.FC<Props> = ({ content, stage, gone = false, onLeave }) => {
  // Where we're looking: the two resting views, or zoomed into the console.
  const [view, setView] = useState<Shot>("front");
  // Each painting's place: shown or not, and slid aside while turning.
  const [shown, setShown] = useState<Record<Shot, boolean>>({ front: true, side: false, console: false });
  const [pose, setPose] = useState<{ front: "center" | "right"; side: "center" | "left" }>({
    front: "center",
    side: "left",
  });
  const [sideZoomed, setSideZoomed] = useState(false);
  const [moving, setMoving] = useState(false);
  const [near, setNear] = useState<"left" | "right" | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [staticOn, setStaticOn] = useState(false);
  const [hoveredTech, setHoveredTech] = useState<number | null>(null);
  const [lockedTech, setLockedTech] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const techEntries: JobTechEntry[] = content.jobTech ?? [];
  const hasPortfolio =
    !!content.moonPortfolio &&
    content.moonPortfolio.tabs.length > 0 &&
    content.moonPortfolio.tabs.some((t) => t.cards.length > 0);
  const programs: Program[] = hasPortfolio ? ["portfolio", "narrative", "tech"] : ["narrative", "tech"];

  /** Loads a program on the screen behind a burst of static. */
  const run = useCallback(
    (next: Program) => {
      setStaticOn(true);
      later(260, () => setProgram(next));
      later(700, () => setStaticOn(false));
    },
    [later],
  );

  /** Turn from the windshield to the side wall: one painting slides away as the other slides in. */
  const turnToSide = useCallback(() => {
    setMoving(true);
    setShown((v) => ({ ...v, front: false, side: true }));
    setPose({ front: "right", side: "center" });
    later(TURN_MS, () => {
      setView("side");
      setMoving(false);
    });
  }, [later]);

  const turnToFront = useCallback(() => {
    if (moving || view !== "side") return;
    setMoving(true);
    setShown((v) => ({ ...v, front: true, side: false }));
    setPose({ front: "center", side: "left" });
    later(TURN_MS, () => {
      setView("front");
      setMoving(false);
    });
  }, [later, moving, view]);

  /** From the side wall, zoom into the monitor until the console fills the view. */
  const zoomToConsole = useCallback(
    (next: Program | null) => {
      setMoving(true);
      setSideZoomed(true);
      later(ZOOM_MS * 0.4, () => setShown((v) => ({ ...v, console: true })));
      later(ZOOM_MS, () => {
        setShown((v) => ({ ...v, side: false }));
        setView("console");
        setMoving(false);
        if (next) run(next);
      });
    },
    [later, run],
  );

  /** A station or the computer: go to the console from wherever we are. */
  const openProgram = useCallback(
    (next: Program | null) => {
      if (moving) return;
      if (view === "console") {
        if (next) run(next);
        return;
      }
      if (view === "side") {
        zoomToConsole(next);
        return;
      }
      turnToSide();
      later(TURN_MS, () => zoomToConsole(next));
    },
    [later, moving, run, turnToSide, view, zoomToConsole],
  );

  /** Back out of the console to the side wall. */
  const backToSide = useCallback(() => {
    if (moving || view !== "console") return;
    setMoving(true);
    setProgram(null);
    setShown((v) => ({ ...v, side: true }));
    later(30, () => setShown((v) => ({ ...v, console: false })));
    later(60, () => setSideZoomed(false));
    later(ZOOM_MS, () => {
      setView("side");
      setMoving(false);
    });
  }, [later, moving, view]);

  // A side we can turn toward from here.
  const turnable = { left: view === "front", right: view === "side" };

  // The painting drifts against the mouse (CSS variables, so drifting doesn't
  // re-render); a side we can turn toward lights up as the mouse nears it.
  const onPointerMove = useCallback((event: React.PointerEvent) => {
    const root = rootRef.current;
    if (!root) return;
    const x = event.clientX / window.innerWidth;
    const y = event.clientY / window.innerHeight;
    root.style.setProperty("--mx", (x * 2 - 1).toFixed(3));
    root.style.setProperty("--my", (y * 2 - 1).toFixed(3));
    const side = x < EDGE_ZONE ? "left" : x > 1 - EDGE_ZONE ? "right" : null;
    setNear((current) => (current === side ? current : side));
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (stage !== "inside") return;
      if (event.key === "Escape") {
        if (view === "console") backToSide();
        else if (view === "side") turnToFront();
        else onLeave();
      } else if (event.key === "ArrowLeft" && view === "front" && !moving) turnToSide();
      else if (event.key === "ArrowRight" && view === "side") turnToFront();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [backToSide, moving, onLeave, stage, turnToFront, turnToSide, view]);

  const lockedTerms = lockedTech !== null && techEntries[lockedTech] ? techEntries[lockedTech].highlightMatches : [];
  const previewTerms = hoveredTech !== null && techEntries[hoveredTech] ? techEntries[hoveredTech].highlightMatches : [];

  const shotClass = (shot: Shot) => {
    let name = `cockpit-shot cockpit-shot--${shot}${shown[shot] ? " is-visible" : ""}`;
    if (shot === "front") name += ` is-${pose.front}`;
    if (shot === "side") name += ` is-${pose.side}${sideZoomed ? " is-zoomed" : ""}`;
    return name;
  };

  return (
    <div
      ref={rootRef}
      className={`cockpit cockpit--${stage}${gone ? " cockpit--gone" : ""}${moving ? " cockpit--moving" : ""}`}
      role="dialog"
      aria-label={`${content.title} — cockpit`}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setNear(null)}
    >
      <div className="cockpit-stage">
        <div className="cockpit-drift">
          <div className={shotClass("front")}>
            <img src={IMAGES.front} alt="The Falcon's cockpit, the moon through the windshield" draggable={false} />
            {FRONT_LIGHTS.map((light, i) => (
              <i
                key={i}
                className="cockpit-light"
                style={{ left: `${light.x}%`, top: `${light.y}%`, color: light.color, animationDelay: `${light.delay}s` }}
              />
            ))}
            {FRONT_SPOTS.filter((spot) => programs.includes(spot.program)).map((spot) => (
              <button
                key={spot.program}
                type="button"
                className="cockpit-spot"
                style={{ left: `${spot.x}%`, top: `${spot.y}%`, width: `${spot.w}%`, height: `${spot.h}%` }}
                onClick={() => openProgram(spot.program)}
              >
                <span className="cockpit-spot__label">
                  <b>{spot.label}</b>
                  <i>{spot.hint}</i>
                </span>
              </button>
            ))}
          </div>

          <div className={shotClass("side")} style={{ transformOrigin: SIDE_ZOOM_ORIGIN }}>
            <img src={IMAGES.side} alt="The cockpit's side wall and the ship's computer" draggable={false} />
            <button
              type="button"
              className="cockpit-spot"
              style={{
                left: `${SIDE_COMPUTER.x}%`,
                top: `${SIDE_COMPUTER.y}%`,
                width: `${SIDE_COMPUTER.w}%`,
                height: `${SIDE_COMPUTER.h}%`,
              }}
              onClick={() => openProgram(null)}
            >
              <span className="cockpit-spot__label">
                <b>Ship&apos;s computer</b>
                <i>Projects, roles and tech</i>
              </span>
            </button>
          </div>

          <div className={shotClass("console")}>
            <img src={IMAGES.console} alt="The ship's computer" draggable={false} />
            {CONSOLE_LIGHTS.map((light, i) => (
              <i
                key={i}
                className="cockpit-light cockpit-light--small"
                style={{ left: `${light.x}%`, top: `${light.y}%`, color: light.color, animationDelay: `${light.delay}s` }}
              />
            ))}
            <div
              className={`cockpit-screen${program ? " cockpit-screen--running" : ""}`}
              style={{ left: `${SCREEN.x}%`, top: `${SCREEN.y}%`, width: `${SCREEN.w}%`, height: `${SCREEN.h}%` }}
            >
              <nav className="cockpit-screen__tabs" aria-label="Programs">
                {programs.map((key) => (
                  <button key={key} type="button" className={program === key ? "is-active" : ""} onClick={() => run(key)}>
                    {PROGRAM_TITLES[key]}
                  </button>
                ))}
                <span className="cockpit-screen__company">{content.title}</span>
              </nav>
              <div className="cockpit-screen__body">
                {program === "portfolio" && content.moonPortfolio && (
                  <MoonOrbitHtmlPortfolio portfolio={content.moonPortfolio} isExpanded={false} onToggleExpand={() => undefined} />
                )}
                {program === "narrative" && (
                  <MoonOrbitHtmlNarrative
                    title={content.title}
                    subtitle={content.subtitle}
                    sections={content.sections}
                    lockedHighlightTerms={lockedTerms}
                    previewHighlightTerms={previewTerms}
                  />
                )}
                {program === "tech" && (
                  <MoonOrbitHtmlTechChips
                    techEntries={techEntries}
                    hoveredIndex={hoveredTech}
                    lockedIndex={lockedTech}
                    onHover={setHoveredTech}
                    onSelect={(index) => setLockedTech((prev) => (prev === index ? null : index))}
                  />
                )}
                {!program && <p className="cockpit-screen__prompt">SELECT A PROGRAM</p>}
              </div>
              <TVStaticOverlay active={staticOn} className="cockpit-screen__static" intensity={1} tint="rgba(60, 200, 255, 0.1)" />
            </div>
            {CONSOLE_BUTTONS.filter((button) => programs.includes(button.program)).map((button) => (
              <button
                key={button.program}
                type="button"
                className={`cockpit-key${program === button.program ? " is-active" : ""}`}
                style={{ left: `${button.x}%`, top: "88%", width: `${button.w}%`, height: "6%" }}
                aria-label={PROGRAM_TITLES[button.program]}
                title={PROGRAM_TITLES[button.program]}
                onClick={() => run(button.program)}
              />
            ))}
            <button
              type="button"
              className="cockpit-key cockpit-key--red"
              style={{ left: "83.4%", top: "87%", width: "6.9%", height: "7.6%" }}
              aria-label="Back to the side wall"
              title="Back"
              onClick={backToSide}
            />
          </div>
        </div>
      </div>

      <div className="cockpit-vignette" aria-hidden="true" />

      {/* Turn controls at the sides, lit as the mouse nears a side we can turn toward. */}
      {turnable.left && (
        <button
          type="button"
          className={`cockpit-turn cockpit-turn--left${near === "left" ? " is-near" : ""}`}
          onClick={() => !moving && turnToSide()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 4l-8 8 8 8" />
          </svg>
          <span>Ship&apos;s computer</span>
        </button>
      )}
      {turnable.right && (
        <button
          type="button"
          className={`cockpit-turn cockpit-turn--right${near === "right" ? " is-near" : ""}`}
          onClick={turnToFront}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 4l8 8-8 8" />
          </svg>
          <span>Windshield</span>
        </button>
      )}

      <div className="cockpit-bar">
        {view === "console" && (
          <button type="button" className="cockpit-button" onClick={backToSide}>
            ◂ Back
          </button>
        )}
        <button type="button" className="cockpit-button cockpit-button--leave" onClick={onLeave}>
          Leave cockpit
        </button>
        <span className="cockpit-bar__company">{content.title}</span>
      </div>

      <div className="cockpit-curtain" aria-hidden="true" />
    </div>
  );
};

export default CockpitView;
