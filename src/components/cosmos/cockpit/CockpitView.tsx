import React, { useCallback, useEffect, useRef, useState } from "react";
import type { OverlayContent, JobTechEntry } from "../../CosmicContentOverlay";
import MoonOrbitHtmlNarrative from "../MoonOrbitHtmlNarrative";
import MoonOrbitHtmlTechChips from "../MoonOrbitHtmlTechChips";
import MoonOrbitHtmlPortfolio from "../MoonOrbitHtmlPortfolio";
import TVStaticOverlay from "../TVStaticOverlay";
import "../MoonOrbitHtmlLayout.scss";
import "./CockpitView.scss";

/**
 * HD-16: a job's details, seen from inside the Falcon. Three painted shots
 * stack over the live scene: the front view (its windshield is see-through,
 * so the moon in orbit shows through it), the angled view used in passing,
 * and the console close-up whose screen runs the details panels as programs.
 * Hotspots on the paintings light and name themselves; clicking zooms in.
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

// Where each shot zooms toward as we move deeper (percent of its painting):
// the front view toward the left-hand wall, the angled view into its left
// monitor, which the console close-up then fills.
const ZOOM_ORIGIN: Record<Shot, string> = {
  front: "20% 52%",
  side: "25% 37.5%",
  console: "50% 40%",
};

// Hotspots on the front view, percent of the painting.
const FRONT_SPOTS: Array<{ program: Program; x: number; y: number; w: number; h: number; label: string; hint: string }> = [
  { program: "narrative", x: 0.5, y: 30, w: 22, h: 42, label: "Mission brief", hint: "Roles and what I did" },
  { program: "portfolio", x: 39, y: 47, w: 23, h: 11.5, label: "Portfolio feed", hint: "Projects and screenshots" },
  { program: "tech", x: 77.5, y: 30, w: 22, h: 42, label: "Tech registry", hint: "What I worked with" },
];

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

interface Props {
  content: OverlayContent;
  stage: CockpitStage;
  /** After leaving: the curtain lifts on the orbit view, then this unmounts. */
  gone?: boolean;
  onLeave: () => void;
}

const CockpitView: React.FC<Props> = ({ content, stage, gone = false, onLeave }) => {
  const [visible, setVisible] = useState<Record<Shot, boolean>>({ front: true, side: false, console: false });
  const [zoomed, setZoomed] = useState<Record<Shot, boolean>>({ front: false, side: false, console: false });
  const [atConsole, setAtConsole] = useState(false);
  const [moving, setMoving] = useState(false);
  const [program, setProgram] = useState<Program | null>(null);
  const [staticOn, setStaticOn] = useState(false);
  const [hoveredTech, setHoveredTech] = useState<number | null>(null);
  const [lockedTech, setLockedTech] = useState<number | null>(null);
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

  /** Front view → angled view → console, each zooming into the next. */
  const toConsole = useCallback(
    (next: Program) => {
      if (moving) return;
      if (atConsole) return run(next);
      setMoving(true);
      setZoomed((z) => ({ ...z, front: true }));
      later(380, () => setVisible((v) => ({ ...v, side: true })));
      later(1000, () => setZoomed((z) => ({ ...z, side: true })));
      later(1380, () => setVisible((v) => ({ ...v, console: true })));
      later(1950, () => {
        setVisible({ front: false, side: false, console: true });
        setAtConsole(true);
        setMoving(false);
        run(next);
      });
    },
    [atConsole, later, moving, run],
  );

  /** Back out to the front view the same way, in reverse. */
  const toFront = useCallback(() => {
    if (moving || !atConsole) return;
    setMoving(true);
    setAtConsole(false);
    setProgram(null);
    setVisible({ front: false, side: true, console: true });
    later(30, () => setVisible({ front: false, side: true, console: false }));
    later(420, () => setZoomed((z) => ({ ...z, side: false })));
    later(700, () => setVisible({ front: true, side: true, console: false }));
    later(800, () => setZoomed((z) => ({ ...z, front: false })));
    later(1300, () => {
      setVisible({ front: true, side: false, console: false });
      setMoving(false);
    });
  }, [atConsole, later, moving]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || stage !== "inside") return;
      if (atConsole) toFront();
      else onLeave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [atConsole, onLeave, stage, toFront]);

  const lockedTerms = lockedTech !== null && techEntries[lockedTech] ? techEntries[lockedTech].highlightMatches : [];
  const previewTerms = hoveredTech !== null && techEntries[hoveredTech] ? techEntries[hoveredTech].highlightMatches : [];

  const shotClass = (shot: Shot) =>
    `cockpit-shot cockpit-shot--${shot}${visible[shot] ? " is-visible" : ""}${zoomed[shot] ? " is-zoomed" : ""}`;

  return (
    <div className={`cockpit cockpit--${stage}${gone ? " cockpit--gone" : ""}${moving ? " cockpit--moving" : ""}`} role="dialog" aria-label={`${content.title} — cockpit`}>
      <div className="cockpit-stage">
        <div className={shotClass("front")} style={{ transformOrigin: ZOOM_ORIGIN.front }}>
          <img src={IMAGES.front} alt="The Falcon's cockpit, the moon through the windshield" draggable={false} />
          {FRONT_LIGHTS.map((light, i) => (
            <i key={i} className="cockpit-light" style={{ left: `${light.x}%`, top: `${light.y}%`, color: light.color, animationDelay: `${light.delay}s` }} />
          ))}
          {FRONT_SPOTS.filter((spot) => programs.includes(spot.program)).map((spot) => (
            <button
              key={spot.program}
              type="button"
              className="cockpit-spot"
              style={{ left: `${spot.x}%`, top: `${spot.y}%`, width: `${spot.w}%`, height: `${spot.h}%` }}
              onClick={() => toConsole(spot.program)}
            >
              <span className="cockpit-spot__label">
                <b>{spot.label}</b>
                <i>{spot.hint}</i>
              </span>
            </button>
          ))}
        </div>

        <div className={shotClass("side")} style={{ transformOrigin: ZOOM_ORIGIN.side }}>
          <img src={IMAGES.side} alt="" draggable={false} />
        </div>

        <div className={shotClass("console")} style={{ transformOrigin: ZOOM_ORIGIN.console }}>
          <img src={IMAGES.console} alt="The ship's computer" draggable={false} />
          {CONSOLE_LIGHTS.map((light, i) => (
            <i key={i} className="cockpit-light cockpit-light--small" style={{ left: `${light.x}%`, top: `${light.y}%`, color: light.color, animationDelay: `${light.delay}s` }} />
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
            aria-label="Back to the cockpit"
            title="Back to the cockpit"
            onClick={toFront}
          />
        </div>
      </div>

      <div className="cockpit-vignette" aria-hidden="true" />

      <div className="cockpit-bar">
        {atConsole && (
          <button type="button" className="cockpit-button" onClick={toFront}>
            ◂ Cockpit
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
