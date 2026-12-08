import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OverlayContent, JobTechEntry } from "../../CosmicContentOverlay";
import MoonOrbitHtmlNarrative from "../MoonOrbitHtmlNarrative";
import MoonOrbitHtmlTechChips from "../MoonOrbitHtmlTechChips";
import MoonOrbitHtmlPortfolio from "../MoonOrbitHtmlPortfolio";
import TVStaticOverlay from "../TVStaticOverlay";
import MatrixEffect from "../MatrixEffect";
import CockpitHud from "./CockpitHud";
import CockpitNavConsole, { type NavConsoleProps, type NavPick } from "./CockpitNavConsole";
import MonitorSurface, { type Point } from "./MonitorSurface";
import CockpitScanner from "./CockpitScanner";
import CockpitViewer, { type ViewerProps } from "./CockpitViewer";
import CockpitSkillsLattice from "./CockpitSkillsLattice";
import CockpitLog, { type CockpitTool } from "./CockpitLog";
import { useCockpitLog, type ShipLogLike } from "./useCockpitLog";
import CockpitShortcuts, { type CockpitShortcut, type ShortcutState, type ShortcutTarget } from "./CockpitShortcuts";
import { cockpitRoute, isZoomStep } from "./cockpitRoute";
import type { TechStackTreeNode } from "@hd/content-schema/tech-stack-tree";
import type { JobSkill } from "../spaceContent";
import { setMainViewMode } from "./holoChart3D";
import { usePilotMotion } from "./usePilotMotion";
import { getWindshieldScene, windshieldMove } from "./windshieldView";
import type * as THREE from "three";
import type { HoloBody } from "./CockpitHoloMap";
import "../MoonOrbitHtmlLayout.scss";
import "./CockpitView.scss";

/**
 * HD-16: a job's details, seen from inside the Falcon. One panorama of the
 * cockpit (windshield in the middle, its glass see-through so the moon in
 * orbit shows behind it, instrument walls either side) sits over the live
 * scene, and a "camera" moves over it: zoomed in on the windshield to begin
 * with, panning out a little to either wall, and zooming into the left
 * wall's monitor, where the details panels run as programs. Hotspots light
 * and name themselves; the painting drifts against the mouse, and a side you
 * can turn toward lights up as the mouse nears it, like the poetry site's
 * morning room.
 */

export type CockpitStage = "approach" | "inside" | "leaving";
// The two monitors: the Falcon schematic on the left wall (the ship's
// computer) and the big one on the right wall (the navicomputer).
type View = "front" | "left" | "right" | "monitor" | "navmonitor" | "scanner" | "console";
type CloseUp = "monitor" | "navmonitor" | "scanner" | "console";
const isCloseUp = (view: View): view is CloseUp =>
  view === "monitor" || view === "navmonitor" || view === "scanner" || view === "console";
type Program = "portfolio" | "narrative" | "tech";
// The screen's glitches between programs: the details view's own effects.
type Glitch = "static" | "bars" | "rgb" | "matrix";

const PANORAMA = "/textures/cockpit/falcon-plate.webp";

// The console and the seats stand in front of the walls, as their own
// layers (panorama pixels), so they can move against them with what the pilot
// feels of the ship's motion (usePilotMotion). The walls and windshield don't
// move.
type Depth = "console" | "chairs";
const LAYERS: Array<{ depth: Depth; src: string; rect: Rect; alt: string }> = [
  { depth: "console", src: "/textures/cockpit/falcon-console.webp", rect: { x: 856, y: 408, w: 458, h: 242 }, alt: "" },
  { depth: "chairs", src: "/textures/cockpit/falcon-chairs.webp", rect: { x: 702, y: 431, w: 771, h: 289 }, alt: "" },
];
// Where everything recedes toward: the middle of the windshield.
const VANISH = { x: 1086, y: 300 };

// The panorama's own size; everything on it is placed in these pixels.
const PANO_W = 2172;
const PANO_H = 724;

/** A rectangle on the panorama, in its pixels. */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// The monitor on the left wall with the Falcon schematic: the programs run
// on its screen.
const MONITOR: Rect = { x: 228, y: 266, w: 201, h: 141 };
// The glass, as measured corner by corner below (its bounding box).
const MONITOR_SCREEN: Rect = { x: 238, y: 275, w: 189, h: 131 };
// The big monitor on the right wall: the navicomputer runs on its screen.
const NAV_MONITOR: Rect = { x: 1640, y: 240, w: 400, h: 215 };
const NAV_MONITOR_SCREEN: Rect = { x: 1653, y: 258, w: 369, h: 188 };
// The small radar screen beside the Falcon monitor: the viewer runs on it.
const SCANNER_MONITOR: Rect = { x: 462, y: 266, w: 136, h: 140 };
const SCANNER_SCREEN: Rect = { x: 474, y: 277, w: 112, h: 117 };
// The screen in the console between the seats: the ship's log runs on it.
// Its glass, corner by corner (panorama pixels), measured on the console layer.
const CONSOLE_MONITOR: Rect = { x: 985, y: 405, w: 205, h: 95 };
const CONSOLE_CORNERS: [Point, Point, Point, Point] = [[1014, 420], [1162, 420], [1173, 490], [999, 490]];
const CONSOLE_SCREEN: Rect = { x: 999, y: 420, w: 174, h: 70 };
const CLOSE_UPS: Record<CloseUp, Rect> = {
  monitor: MONITOR,
  navmonitor: NAV_MONITOR,
  scanner: SCANNER_MONITOR,
  console: CONSOLE_MONITOR,
};

// The monitors' glass, corner by corner (top-left, top-right, bottom-right,
// bottom-left, panorama pixels), and the size their live content is laid out
// at before it's mapped onto the glass. Seen from across the cockpit, each
// shows its live content at the screen's true perspective. The program and
// navicomputer screens are laid out at the size their zoomed-in version will
// have in this window (see below), so the hand-over at the end of a zoom is
// the same layout, only sharper.
const SURFACE_CORNERS: Record<"program" | "scanner" | "nav", [Point, Point, Point, Point]> = {
  program: [[239, 275], [427, 275], [427, 406], [238, 406]],
  scanner: [[475, 277], [585, 277], [586, 394], [474, 394]],
  nav: [[1655, 260], [2020, 258], [2022, 445], [1653, 446]],
};
const SCANNER_LAYOUT = { width: 340, height: 362 };
// The windshield's clear glass (panorama pixels), where the universe shows.
const GLASS: Rect = { x: 698, y: 57, w: 773, h: 343 };

// The windshield view is framed by what it shows: exactly the arch, so the
// instrument walls stay out of sight and turning to them is a surprise, down
// to the console under the glass and the tops of the chairs. On a wide window
// a sliver of the arch's top goes instead of the chairs.
const FRONT: { x0: number; x1: number; top: number; bottom: number } = { x0: 650, x1: 1520, top: 36, bottom: 470 };
// The walls: the point of the panorama at the middle of the window, and how
// much of the panorama's width shows. The monitor view instead fills 90% of
// the window with it.
const VIEWS: Record<"left" | "right", { cx: number; cy: number; share: number }> = {
  left: { cx: 0.165, cy: 0.46, share: 0.6 },
  right: { cx: 0.835, cy: 0.46, share: 0.6 },
};
const MONITOR_FILL = 0.9;
// Room for the drift, so the painting's edges never show.
const DRIFT_ROOM = 24;

// Hotspots, in panorama pixels, and the view each belongs to.
const SPOTS: Array<{ id: string; view: View; rect: Rect; label: string; hint: string }> = [
  // The viewport's glass: from anywhere it's in sight, straight back to looking out
  // (first, so the screens' hotspots sit over it).
  { id: "viewport", view: "front", rect: GLASS, label: "Viewport", hint: "Look ahead" },
  { id: "console", view: "front", rect: { x: 985, y: 408, w: 205, h: 92 }, label: "Ship's log", hint: "Flight log and tools" },
  { id: "monitor", view: "left", rect: { x: 214, y: 252, w: 238, h: 165 }, label: "Ship's computer", hint: "Projects, roles and tech" },
  { id: "scanner", view: "left", rect: { x: 458, y: 252, w: 144, h: 165 }, label: "Viewer", hint: "Look at the ship, moons, the Destroyer" },
  { id: "navmonitor", view: "right", rect: NAV_MONITOR, label: "Navicomputer", hint: "Chart and plot a course" },
];

// A screen can be clicked from any view where enough of it is in sight (not
// only from its own wall), and the click goes straight to it.
const SPOT_MIN_VISIBLE = 0.12;

/** A hotspot trimmed to the window, so its label stays in sight when the screen is at the edge. */
const clipToWindow = (box: { left: number; top: number; width: number; height: number }, w: number, h: number) => {
  const left = Math.max(box.left, 0);
  const top = Math.max(box.top, 0);
  return {
    left,
    top,
    width: Math.max(0, Math.min(box.left + box.width, w) - left),
    height: Math.max(0, Math.min(box.top + box.height, h) - top),
  };
};

// The travel display projected on the windshield: across the lower middle
// panes, below the arc of the round centre window and above the dashboard,
// on clear glass (panorama pixels).
const HUD_ON_GLASS: Rect = { x: 880, y: 292, w: 412, h: 96 };

// Indicator lights that pulse on the panorama (fractions of its size).
// On the console (its layer's pixels).
const CONSOLE_LIGHTS = [
  { x: 100, y: 41, color: "#33ff88", delay: 0.5 },
  { x: 360, y: 37, color: "#33ff88", delay: 1.6 },
];
const LIGHTS = [
  { x: 0.054, y: 0.19, color: "#ff5533", delay: 0 },
  { x: 0.205, y: 0.6, color: "#5aa0ff", delay: 1.1 },
  { x: 0.946, y: 0.397, color: "#ff4433", delay: 0.8 },
  { x: 0.772, y: 0.667, color: "#5aa0ff", delay: 2.1 },
  { x: 0.7, y: 0.31, color: "#ffaa33", delay: 1.3 },
];

const PROGRAM_TITLES: Record<Program, string> = {
  portfolio: "PORTFOLIO FEED",
  narrative: "MISSION BRIEF",
  tech: "TECH REGISTRY",
};

// Switching programs plays a short, random glitch: sometimes none at all,
// otherwise one to three bursts of different effects with gaps between, the
// new program cutting in partway through one of them.
const GLITCH_NONE_CHANCE = 0.17;
const GLITCH_KINDS: Glitch[] = ["static", "static", "bars", "rgb", "rgb", "matrix"];
// Kept short: on a busy page (the universe renders behind the cockpit) the
// timers run late, and bursts measured up to ~100 ms longer than set.
const GLITCH_MAX_MS = 520;
const between = (min: number, max: number) => min + Math.random() * (max - min);

// How close to a side (share of the window's width) lights its turn control.
const EDGE_ZONE = 0.14;
const PAN_MS = 1250;
const ZOOM_MS = 1100;
// HD-27: how long the cockpit looks out of the windshield, opened for a
// moon's details, before turning to the ship's computer.
const DETAILS_TURN_DELAY_MS = 1400;
// Arriving at a job moon in the cockpit: longer, to take in the arrival.
const ARRIVAL_TURN_DELAY_MS = 2600;
// HD-27: how long the navicomputer's screen stays up after a course is
// engaged, before the view steps back to the right wall.
const ENGAGE_STEP_BACK_MS = 600;
// How long past a move's set time the painting may still be moving before
// the move counts as over anyway.
const SETTLE_BACKSTOP_MS = 700;
// HD-19: a shortcut's walk pauses this long at each stop on the way.
const WALK_PAUSE_MS = 400;
const SKIP_TRANSITIONS_KEY = "cockpit.skipTransitions";
const NAV_OPENED_KEY = "cockpit.navOpened";
const readFlag = (store: Storage, key: string) => {
  try {
    return store.getItem(key) === "1";
  } catch {
    return false;
  }
};
const writeFlag = (store: Storage, key: string, on: boolean) => {
  try {
    store.setItem(key, on ? "1" : "0");
  } catch {
    // Storage off (private mode): remembered for this visit only.
  }
};

/** The panorama's scale and offset for a view, in a window this size. */
function placement(view: View, vw: number, vh: number) {
  if (isCloseUp(view)) {
    const monitor = CLOSE_UPS[view];
    const k = MONITOR_FILL * Math.min(vw / monitor.w, vh / monitor.h);
    const cx = monitor.x + monitor.w / 2;
    const cy = monitor.y + monitor.h / 2;
    return { k, tx: vw / 2 - cx * k, ty: vh / 2 - cy * k };
  }
  if (view === "front") {
    // Wide enough for the arch alone, with room to drift; tall enough to
    // cover the window whatever its shape.
    const k = Math.max((vw + DRIFT_ROOM * 2) / (FRONT.x1 - FRONT.x0), (vh + DRIFT_ROOM * 2) / PANO_H);
    const visible = vh / k;
    const middle = (FRONT.top + FRONT.bottom) / 2;
    const cy = visible >= FRONT.bottom - FRONT.top ? middle : FRONT.bottom - visible / 2;
    const ty = Math.min(-DRIFT_ROOM, Math.max(vh - PANO_H * k + DRIFT_ROOM, vh / 2 - cy * k));
    return { k, tx: vw / 2 - ((FRONT.x0 + FRONT.x1) / 2) * k, ty };
  }
  const { cx, cy, share } = VIEWS[view];
  // Close enough to show `share` of the width, and always tall enough to
  // cover the window, with room to drift.
  const k = Math.max(vw / (share * PANO_W), (vh + DRIFT_ROOM * 2) / PANO_H);
  const clamp = (value: number, size: number, frame: number) =>
    Math.min(-DRIFT_ROOM, Math.max(frame - size + DRIFT_ROOM, value));
  return {
    k,
    tx: clamp(vw / 2 - cx * PANO_W * k, PANO_W * k, vw),
    ty: clamp(vh / 2 - cy * PANO_H * k, PANO_H * k, vh),
  };
}

const onScreen = (rect: Rect, at: { k: number; tx: number; ty: number }) => ({
  left: at.tx + rect.x * at.k,
  top: at.ty + rect.y * at.k,
  width: rect.w * at.k,
  height: rect.h * at.k,
});

interface Props {
  /** The moon's details for the ship's computer; null away from a moon. */
  content: OverlayContent | null;
  /**
   * HD-27: opened from a moon's "more info" button: after a moment looking out
   * of the windshield, the view turns to the left wall, where the ship's
   * computer has the moon's details.
   */
  openedForDetails?: boolean;
  /**
   * HD-28: holding at the Event Horizon. "pull": the black hole is drawing the
   * ship in (a slow red warning glow); "burn": the engines fight it (the glow
   * flares).
   */
  gravityWell?: "pull" | "burn" | null;
  stage: CockpitStage;
  /** The universe's log; its flight events go in the ship's log. */
  shipLogs?: ShipLogLike[];
  /** What the pilot can do from the ship's log (Tools). */
  cockpitTools?: CockpitTool[];
  /**
   * Mjolnir, loose in the universe: what it's doing (for the log), and when
   * it last threw lightning past the Falcon (the screens take static).
   */
  mjolnir?: { describe: () => string; strikeAt: number };
  /** The tech stack, for the tech screen's skills lattice. */
  techStack?: TechStackTreeNode[];
  /** The Falcon, whose motion the pilot feels (the console and seats move with it). */
  getShip?: () => THREE.Object3D | null;
  /** After leaving: the curtain lifts on the orbit view, then this unmounts. */
  gone?: boolean;
  onLeave: () => void;
  /** The universe's navigation, shown at the windshield so you can fly from here. */
  navigation?: React.ReactNode;
  /** The navicomputer on the right wall: destinations, the holographic chart, targeting. */
  navConsole?: NavConsoleProps;
  /** What's around the ship, for the proximity scanner. */
  getHoloBodies?: () => HoloBody[];
  /** The ship's heading in the x/z plane, so the scanner shows its nose up. */
  getShipHeading?: () => number;
  /** The viewer on the radar screen: a camera pointed with buttons. */
  viewer?: ViewerProps;
  /**
   * HD-27: what's out there through the windshield, at a point in the window
   * (its name, or null), and sending the ship to it, as a click on it outside.
   */
  glass?: { destinationAt: (x: number, y: number) => string | null; goTo: (x: number, y: number) => void };
}

const CockpitView: React.FC<Props> = ({
  content,
  openedForDetails = false,
  gravityWell = null,
  stage,
  gone = false,
  onLeave,
  navigation,
  navConsole,
  getHoloBodies,
  getShipHeading,
  viewer,
  glass,
  getShip,
  techStack,
  shipLogs,
  cockpitTools = [],
  mjolnir,
}) => {
  const [view, setView] = useState<View>("front");
  const layerRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [moving, setMoving] = useState(false);
  // How long the current camera move takes, so the transform eases over it.
  const [moveMs, setMoveMs] = useState(PAN_MS);
  const [screenOn, setScreenOn] = useState(false);
  const [near, setNear] = useState<"left" | "right" | null>(null);
  // A side pressed from the keyboard, lit for a moment before we move.
  const [pressed, setPressed] = useState<"left" | "right" | null>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [program, setProgram] = useState<Program | null>(null);
  // The navicomputer's destination picked on its chart, waiting for Engage;
  // shared by its wall screen and its close-up.
  const [navPick, setNavPick] = useState<NavPick | null>(null);
  // The program last run, which the monitor keeps showing from across the cockpit.
  const [lastProgram, setLastProgram] = useState<Program | null>(null);
  const [glitch, setGlitch] = useState<Glitch | null>(null);
  // The gallery's maximize button: the screen fills the window.
  const [maximized, setMaximized] = useState(false);
  const glitchTimers = useRef<number[]>([]);
  // HD-27: the destination under the mouse, out through the windshield.
  const [glassHover, setGlassHover] = useState<{ label: string; x: number; y: number } | null>(null);
  const [hoveredTech, setHoveredTech] = useState<number | null>(null);
  const [lockedTech, setLockedTech] = useState<number | null>(null);
  // The tech screen: the 3D skills lattice, or the list (also with reduced motion).
  const [techView, setTechView] = useState<"lattice" | "list">(() =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "list" : "lattice",
  );
  const [latticeLock, setLatticeLock] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panoRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      glitchTimers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );
  useLayoutEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const title = content?.title ?? "In flight";
  const techEntries: JobTechEntry[] = content?.jobTech ?? [];
  const jobSkills: JobSkill[] = content?.jobSkills ?? [];
  const showLattice = techView === "lattice" && !!techStack?.length && jobSkills.length > 0;
  // A skill locked on the lattice lights its words in the brief (its own
  // highlight words, or its name when it has none).
  const lockedSkill = jobSkills.find((skill) => skill.slug === latticeLock) ?? null;
  const skillTerms = (skill: JobSkill) => (skill.highlightMatches.length > 0 ? skill.highlightMatches : [skill.label]);
  const briefText = (content?.sections ?? []).map((section) => `${section.title ?? ""} ${section.content ?? ""}`).join(" ").toLowerCase();
  const inBrief = (skill: JobSkill) => skillTerms(skill).some((term) => briefText.includes(term.toLowerCase()));
  const hasPortfolio =
    !!content?.moonPortfolio &&
    content.moonPortfolio.tabs.length > 0 &&
    content.moonPortfolio.tabs.some((t) => t.cards.length > 0);
  const programs = useMemo<Program[]>(
    () => (!content ? [] : hasPortfolio ? ["narrative", "portfolio", "tech"] : ["narrative", "tech"]),
    [content, hasPortfolio],
  );
  // A moon's details that arrived while flying: the ship's computer calls for
  // attention until its screen has been opened on them ("See details").
  const [seenTitle, setSeenTitle] = useState<string | null>(null);
  const incoming = !!content && content.title !== seenTitle;

  /**
   * Loads a program on the screen through a random glitch: never the same
   * twice, sometimes none. A new switch cancels one still playing.
   */
  const run = useCallback((next: Program) => {
    setLastProgram(next);
    glitchTimers.current.forEach((t) => window.clearTimeout(t));
    glitchTimers.current = [];
    const at = (ms: number, fn: () => void) => glitchTimers.current.push(window.setTimeout(fn, ms));
    if (Math.random() < GLITCH_NONE_CHANCE) {
      setGlitch(null);
      setProgram(next);
      return;
    }
    const bursts = 1 + Math.floor(Math.random() * 3);
    const swapIn = Math.floor(Math.random() * bursts);
    let t = 0;
    let swapped = false;
    for (let i = 0; i < bursts && t < GLITCH_MAX_MS; i += 1) {
      const kind = GLITCH_KINDS[Math.floor(Math.random() * GLITCH_KINDS.length)];
      const length = kind === "matrix" ? between(160, 320) : between(40, 150);
      const start = t;
      at(start, () => setGlitch(kind));
      if (i === swapIn) {
        swapped = true;
        at(start + length * between(0.3, 0.7), () => setProgram(next));
      }
      t += length;
      at(t, () => setGlitch(null));
      t += between(30, 110);
    }
    // If the time ran out before the swap's turn, cut in at the end.
    if (!swapped) at(t, () => setProgram(next));
  }, []);

  /** Moves the camera over the panorama, then settles. */
  // HD-19: a move is over when the painting has stopped (its transform's
  // transition ends), not when a timer says so: on a busy page the transition
  // starts late, and a screen's live layer cut in ~350 ms before the painting
  // was in place. The timer stays as a backstop (no transition to end when the
  // painting has nowhere to go).
  const go = useCallback(
    (next: View, ms: number, then?: () => void) => {
      setMoving(true);
      setMoveMs(ms);
      setNear(null);
      setView(next);
      const pano = panoRef.current;
      let settled = false;
      const onEnd = (event: TransitionEvent) => {
        if (event.target === pano && event.propertyName === "transform") settle();
      };
      const settle = () => {
        if (settled) return;
        settled = true;
        pano?.removeEventListener("transitionend", onEnd);
        setMoving(false);
        then?.();
      };
      pano?.addEventListener("transitionend", onEnd);
      later(ms + SETTLE_BACKSTOP_MS, settle);
    },
    [later],
  );

  /** Zoom into the Falcon monitor, then switch its screen on with a program. */
  /** Arrived at the Falcon monitor: its screen comes on. */
  const screenOnAtMonitor = useCallback(() => {
    setScreenOn(true);
    if (content) setSeenTitle(content.title);
    // The wall screen was already showing a program: carry on with it,
    // straight away (no glitch, which would leave the screen empty and
    // the painting showing through for a moment).
    const carry = lastProgram ?? programs[0];
    if (carry) {
      setLastProgram(carry);
      setProgram(carry);
    }
  }, [content, lastProgram, programs]);
  // For a shortcut's walk, which arrives seconds after it set off.
  const screenOnAtMonitorRef = useRef(screenOnAtMonitor);
  useEffect(() => {
    screenOnAtMonitorRef.current = screenOnAtMonitor;
  });
  const openComputer = useCallback(() => {
    if (moving || view === "monitor") return;
    go("monitor", view === "left" || view === "scanner" ? ZOOM_MS : PAN_MS, screenOnAtMonitor);
  }, [go, moving, screenOnAtMonitor, view]);

  /**
   * Straight to another screen, from wherever we are: one glide, no backing
   * out first. Leaving the ship's computer switches its screen off.
   */
  const goStraightTo = useCallback(
    (target: CloseUp, home: View) => {
      if (moving || view === target) return;
      if (view === "monitor") {
        setMaximized(false);
        setScreenOn(false);
        setProgram(null);
      }
      // From its own wall (or the screen beside it) it's a zoom; from farther, a pan.
      const near = view === home || (home === "left" && (view === "monitor" || view === "scanner"));
      go(target, near ? ZOOM_MS : PAN_MS);
    },
    [go, moving, view],
  );

  /** Back to looking out of the viewport, from wherever we are. */
  const goToViewport = useCallback(() => {
    if (moving || view === "front") return;
    if (view === "monitor") {
      setMaximized(false);
      setScreenOn(false);
      setProgram(null);
    }
    go("front", view === "console" ? ZOOM_MS : PAN_MS);
  }, [go, moving, view]);

  /** Zoom into the right wall's big monitor, where the navicomputer runs. */
  const openNavComputer = useCallback(() => {
    if (navConsole) goStraightTo("navmonitor", "right");
  }, [goStraightTo, navConsole]);

  /** Zoom into the radar screen beside the Falcon monitor, where the viewer runs. */
  const openViewer = useCallback(() => {
    if (viewer) goStraightTo("scanner", "left");
  }, [goStraightTo, viewer]);

  /** Zoom into the screen in the console, where the ship's log runs. */
  const openLog = useCallback(() => goStraightTo("console", "front"), [goStraightTo]);

  /** Out of the ship's log, back to the windshield. */
  const leaveLog = useCallback(() => {
    if (moving || view !== "console") return;
    go("front", ZOOM_MS);
  }, [go, moving, view]);

  /** Out of the viewer, back to the left wall. */
  const leaveViewer = useCallback(() => {
    if (moving || view !== "scanner") return;
    go("left", ZOOM_MS);
  }, [go, moving, view]);

  /** Out of the navicomputer, back to the right wall. */
  const leaveNavComputer = useCallback(() => {
    if (moving || view !== "navmonitor") return;
    go("right", ZOOM_MS);
  }, [go, moving, view]);

  // The view and whether it's moving, for timers that fire later.
  const viewRef = useRef(view);
  const movingRef = useRef(moving);
  useEffect(() => {
    viewRef.current = view;
    movingRef.current = moving;
  });
  // HD-27: a course engaged on the navicomputer: the view steps back from
  // its screen to the right wall, so the trip is seen through the windshield
  // with the navicomputer still in view. (A beat first, for the engage to
  // register on the screen; not if the pilot has moved on, or the cockpit
  // is stepping aside for the destination.)
  const engageCourse = useCallback(
    (targetId: string, targetType: "section" | "moon") => {
      navConsole?.onNavigate(targetId, targetType);
      later(ENGAGE_STEP_BACK_MS, () => {
        if (viewRef.current === "navmonitor" && !movingRef.current) go("right", ZOOM_MS);
      });
    },
    [navConsole, later, go],
  );

  /** Out of the monitor, back to the left wall. */
  const leaveComputer = useCallback(() => {
    if (moving || view !== "monitor") return;
    setMaximized(false);
    setScreenOn(false);
    setProgram(null);
    go("left", ZOOM_MS);
  }, [go, moving, view]);

  // Where each side of the window takes us from here, and its name. From the
  // monitor, both sides back out to the wall it's on. The way back to the
  // windshield shows just its arrow (`quiet`): you can see where it goes.
  const turns: Partial<Record<"left" | "right", { to: View; label: string; quiet?: boolean }>> =
    view === "front"
      ? {
          // HD-19: a fixed name, like "Systems"; news is the shortcuts' job.
          left: { to: "left", label: "Ship's computer" },
          right: { to: "right", label: "Systems" },
        }
      : view === "left"
        ? { right: { to: "front", label: "Viewport", quiet: true } }
        : view === "right"
          ? { left: { to: "front", label: "Viewport", quiet: true } }
          : // Close up on a screen (the walls' and the ship's log): the sides
            // are free (on the left, the screen beside shows there, clickable);
            // the way back is the bottom edge.
            {};
  const back = isCloseUp(view) ? { label: "Back" } : null;
  const goBack = () => {
    if (moving) return;
    if (view === "monitor") leaveComputer();
    else if (view === "scanner") leaveViewer();
    else if (view === "navmonitor") leaveNavComputer();
    else if (view === "console") leaveLog();
  };
  const turn = (side: "left" | "right") => {
    const target = turns[side];
    if (!target || moving) return;
    if (view === "monitor") leaveComputer();
    else if (view === "navmonitor") leaveNavComputer();
    else if (view === "scanner") leaveViewer();
    else if (view === "console") leaveLog();
    else go(target.to, PAN_MS);
  };
  /** From the keyboard: light the side's zone for a moment, then go. */
  const pressSide = (side: "left" | "right") => {
    if (!turns[side] || moving || pressed) return;
    setPressed(side);
    later(240, () => {
      setPressed(null);
      turn(side);
    });
  };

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
      if (stage !== "inside" || moving) return;
      if (maximized) {
        if (event.key === "Escape") setMaximized(false);
        return;
      }
      if (event.key === "Escape") {
        if (view === "monitor") leaveComputer();
        else if (view === "navmonitor") leaveNavComputer();
        else if (view === "scanner") leaveViewer();
        else if (view === "console") leaveLog();
        else if (view !== "front") go("front", PAN_MS);
        else onLeave();
      } else if (event.key === "ArrowDown" && back) {
        goBack();
      } else if (event.key === "ArrowLeft") {
        pressSide("left");
      } else if (event.key === "ArrowRight") {
        pressSide("right");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const at = placement(view, size.w, size.h);
  // The ship's log, kept for the whole visit.
  const {
    entries: logEntries,
    contacts,
    add: addLogEntry,
  } = useCockpitLog({
    shipLogs,
    patrol: navConsole?.destroyerPatrol,
    getBodies: getHoloBodies,
    mjolnir,
  });

  // HD-19: the shortcuts. Each screen's button is lit while there's something
  // new there, muted once it's been seen, and "here" while you're at it.
  const lastLogId = logEntries.length ? logEntries[logEntries.length - 1].id : 0;
  const [seenLogId, setSeenLogId] = useState(0);
  const [seenContacts, setSeenContacts] = useState("");
  const [navOpened, setNavOpened] = useState(() => readFlag(sessionStorage, NAV_OPENED_KEY));
  useEffect(() => {
    if (moving) return;
    if (view === "console") setSeenLogId(lastLogId);
    if (view === "scanner") setSeenContacts(contacts);
    if (view === "navmonitor" && !navOpened) {
      setNavOpened(true);
      writeFlag(sessionStorage, NAV_OPENED_KEY, true);
    }
  }, [contacts, lastLogId, moving, navOpened, view]);
  // A contact that's gone and comes back is news again.
  useEffect(() => {
    if (!contacts) setSeenContacts("");
  }, [contacts]);
  const [skipTransitions, setSkipTransitions] = useState(() => readFlag(localStorage, SKIP_TRANSITIONS_KEY));
  const changeSkipTransitions = (skip: boolean) => {
    setSkipTransitions(skip);
    writeFlag(localStorage, SKIP_TRANSITIONS_KEY, skip);
  };
  const reducedMotion = useMemo(() => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, []);
  // The screen a shortcut's walk is heading for, while it plays.
  const [going, setGoing] = useState<ShortcutTarget | null>(null);
  const walkId = useRef(0);
  // HD-27: a moon's details reaching the cockpit turn the view to the left
  // wall, where the ship's computer glows with them, after a moment looking
  // out of the windshield: opened by the moon's "more info" button, or
  // arriving at a job moon while inside. (The cockpit opened at a moon by
  // its own button keeps facing forward.) Once per moon; only from the
  // windshield or a wall, never out of a screen the pilot chose.
  const turnedForTitle = useRef<string | null>(null);
  const insideSinceTitle = useRef<string | null | undefined>(undefined);
  const moonTitle = content?.title ?? null;
  useEffect(() => {
    if (stage !== "inside" || gone) return;
    // The details there were when the cockpit came in.
    if (insideSinceTitle.current === undefined) insideSinceTitle.current = moonTitle;
    if (!moonTitle || turnedForTitle.current === moonTitle) return;
    const arrived = moonTitle !== insideSinceTitle.current;
    if (!arrived && !openedForDetails) return;
    turnedForTitle.current = moonTitle;
    later(arrived ? ARRIVAL_TURN_DELAY_MS : DETAILS_TURN_DELAY_MS, () => {
      const at = viewRef.current;
      if ((at === "front" || at === "right") && !movingRef.current) go("left", PAN_MS);
    });
  }, [moonTitle, openedForDetails, stage, gone, later, go]);
  /**
   * A shortcut: walks there the way a pilot would (back out, turn, zoom in),
   * a short pause at each stop; or, with "Skip transitions" (or reduced
   * motion), one glide straight there. Anything the pilot does on the way
   * takes over from wherever the walk has got to.
   */
  const pickShortcut = (target: ShortcutTarget) => {
    if (moving || view === target) return;
    walkId.current += 1;
    if (skipTransitions || reducedMotion) {
      setGoing(null);
      if (target === "front") goToViewport();
      else if (target === "monitor") openComputer();
      else if (target === "navmonitor") openNavComputer();
      else if (target === "scanner") openViewer();
      else openLog();
      return;
    }
    const id = walkId.current;
    const stops = cockpitRoute(view, target);
    setGoing(target);
    const step = (i: number, from: View) => {
      if (walkId.current !== id) return;
      if (viewRef.current !== from) {
        setGoing(null);
        return;
      }
      const next = stops[i];
      if (from === "monitor") {
        setMaximized(false);
        setScreenOn(false);
        setProgram(null);
      }
      go(next, isZoomStep(from, next) ? ZOOM_MS : PAN_MS, () => {
        if (next === "monitor") screenOnAtMonitorRef.current();
        if (walkId.current !== id) return;
        if (i + 1 < stops.length) later(WALK_PAUSE_MS, () => step(i + 1, next));
        else setGoing(null);
      });
    };
    step(0, view);
  };
  const contactNames = contacts
    .split(",")
    .filter(Boolean)
    .map((kind) => (kind === "destroyer" ? "Star Destroyer" : "Mjolnir"))
    .join(" and ");
  const newLogCount = logEntries.filter((entry) => entry.id > seenLogId).length;
  const navLit = !navOpened || (!!navConsole && !navConsole.currentTarget && !navConsole.isNavigating);
  const shortcutState = (id: ShortcutTarget, lit: boolean): ShortcutState =>
    view === id ? "here" : lit ? "lit" : "muted";
  // In the order they sit in the cockpit, left to right: the left wall's two
  // screens, the viewport with the ship's log in the console below it, then
  // the right wall's navicomputer. (The row's grid places the log under the
  // viewport; this order is also the keyboard's.)
  const shortcuts: CockpitShortcut[] = [
    {
      id: "monitor",
      label: "Ship's computer",
      hint: incoming ? `New: ${content?.title}` : "Projects, roles and tech",
      state: shortcutState("monitor", incoming),
    },
    ...(viewer
      ? [
          {
            id: "scanner" as const,
            label: "Viewer",
            hint: contactNames && contacts !== seenContacts ? `In sight: ${contactNames}` : "Look at the ship, moons, the Destroyer",
            state: shortcutState("scanner", !!contacts && contacts !== seenContacts),
          },
        ]
      : []),
    // The view out of the window: never news, just the way back to it.
    { id: "front", label: "Viewport", hint: "Look out of the window", state: shortcutState("front", false) },
    {
      id: "console",
      label: "Ship's log",
      hint: newLogCount > 0 ? `${newLogCount} new ${newLogCount === 1 ? "entry" : "entries"}` : "Flight log and tools",
      state: shortcutState("console", newLogCount > 0),
    },
    ...(navConsole
      ? [
          {
            id: "navmonitor" as const,
            label: "Navicomputer",
            hint: navLit && navOpened ? "No course set: chart one" : "Chart and plot a course",
            state: shortcutState("navmonitor", navLit),
          },
        ]
      : []),
  ];
  // Lightning past the Falcon: static across the screens for a moment, and logged.
  const strikeAt = mjolnir?.strikeAt ?? 0;
  const [interference, setInterference] = useState(false);
  // Only strikes while the cockpit is open (not one from before it opened).
  const strikeSeen = useRef(strikeAt);
  useEffect(() => {
    if (!strikeAt || strikeAt === strikeSeen.current) return;
    strikeSeen.current = strikeAt;
    addLogEntry("Lightning strike close by · shields holding", "contact");
    setInterference(true);
    const timer = window.setTimeout(() => setInterference(false), 1600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strikeAt]);
  // The pilot feels the ship move: the console and seats show it.
  usePilotMotion(getShip, layerRefs, stage === "inside" && !gone);
  // Zoomed into a monitor, the universe behind shows only through whatever
  // windshield glass is in the window (allowing for the drift): none, and it
  // isn't drawn; a sliver at the edge, and it's drawn at a quarter rate.
  const glassOnScreen = onScreen(GLASS, at);
  const glassLeft = Math.max(glassOnScreen.left, -DRIFT_ROOM);
  const glassRight = Math.min(glassOnScreen.left + glassOnScreen.width, size.w + DRIFT_ROOM);
  const glassTop = Math.max(glassOnScreen.top, -DRIFT_ROOM);
  const glassBottom = Math.min(glassOnScreen.top + glassOnScreen.height, size.h + DRIFT_ROOM);
  const glassShown = Math.max(0, glassRight - glassLeft) * Math.max(0, glassBottom - glassTop);
  const settledCloseUp = stage === "inside" && !gone && !moving && isCloseUp(view);
  const mainMode = !settledCloseUp
    ? "shown"
    : glassShown === 0
      ? "hidden"
      : glassShown < size.w * size.h * 0.06
        ? "glimpsed"
        : "shown";
  useEffect(() => {
    setMainViewMode(mainMode);
  }, [mainMode]);
  useEffect(() => () => setMainViewMode("shown"), []);
  // HD-27: the universe behind moves and scales with the windshield, with
  // the painting's own transition, set in the same frame (see
  // windshieldView.ts). The mouse drift is left out: the space outside the
  // glass stays put. Leaving, it goes back to filling the window.
  const front = placement("front", size.w, size.h);
  // Back to the front view it animates back to no move, with the painting;
  // only leaving the cockpit drops it at once.
  const leavingCockpit = stage === "leaving" || gone;
  const sceneMove = leavingCockpit ? null : windshieldMove(front, at);
  const sceneTransform = leavingCockpit
    ? ""
    : sceneMove
      ? `translate(${sceneMove.offsetX}px, ${sceneMove.offsetY}px) scale(${sceneMove.scale})`
      : "translate(0px, 0px) scale(1)";
  useLayoutEffect(() => {
    const scene = getWindshieldScene();
    if (!scene) return;
    scene.style.transformOrigin = "0 0";
    scene.style.transitionProperty = "transform";
    // The painting's own easing (CockpitView.scss), so the two move as one.
    const pano = panoRef.current;
    scene.style.transitionTimingFunction = pano ? getComputedStyle(pano).transitionTimingFunction : "ease";
    scene.style.transitionDuration = sceneTransform ? `${moveMs}ms` : "0ms";
    scene.style.transform = sceneTransform;
  }, [sceneTransform, moveMs]);
  useLayoutEffect(
    () => () => {
      const scene = getWindshieldScene();
      if (!scene) return;
      scene.style.transition = "";
      scene.style.transform = "";
      scene.style.transformOrigin = "";
    },
    [],
  );
  // A wall's live screens run while it's in view or being zoomed into or out
  // of; once a zoom lands, the full-size screen takes over.
  const showLeftScreens =
    view === "left" || (view === "monitor" && (moving || !screenOn)) || (view === "scanner" && moving);
  // Each wall screen's layout size: its zoomed-in size in this window.
  const zoomedSize = (screen: Rect, monitorView: CloseUp) => {
    const zoomed = placement(monitorView, size.w, size.h);
    return { width: Math.round(screen.w * zoomed.k), height: Math.round(screen.h * zoomed.k) };
  };
  const programLayout = zoomedSize(MONITOR_SCREEN, "monitor");
  const navLayout = zoomedSize(NAV_MONITOR_SCREEN, "navmonitor");
  const logLayout = zoomedSize(CONSOLE_SCREEN, "console");
  // HD-19: not while zooming in (the painted screen carries the zoom; the
  // navicomputer fades in once it has landed).
  const showNavScreen = view === "right";
  const shownProgram: Program | null = content ? (program ?? lastProgram ?? programs[0] ?? null) : null;
  /** A program as seen from across the cockpit: the real thing, for looking at only. */
  const programBody = (which: Program | null) => {
    if (!content) {
      return <p className="cockpit-screen__empty">No transmissions. Fly to a job&apos;s moon to read its records here.</p>;
    }
    if (which === "portfolio" && content.moonPortfolio) {
      return <MoonOrbitHtmlPortfolio portfolio={content.moonPortfolio} isExpanded={false} onToggleExpand={() => undefined} />;
    }
    if (which === "narrative") {
      return (
        <MoonOrbitHtmlNarrative
          title={title}
          subtitle={content.subtitle}
          sections={content.sections ?? []}
          lockedHighlightTerms={[]}
          previewHighlightTerms={[]}
        />
      );
    }
    if (which === "tech" && showLattice && techStack) {
      return <CockpitSkillsLattice techStack={techStack} skills={jobSkills} interactive={false} />;
    }
    if (which === "tech") {
      return (
        <MoonOrbitHtmlTechChips
          techEntries={techEntries}
          hoveredIndex={null}
          lockedIndex={null}
          onHover={() => undefined}
          onSelect={() => undefined}
        />
      );
    }
    return null;
  };
  const lockedTerms = lockedSkill
    ? skillTerms(lockedSkill)
    : lockedTech !== null && techEntries[lockedTech]
      ? techEntries[lockedTech].highlightMatches
      : [];
  const previewTerms = hoveredTech !== null && techEntries[hoveredTech] ? techEntries[hoveredTech].highlightMatches : [];

  // Rendered into the page body, outside the universe's own controls (which
  // hide while the cockpit is open).
  return createPortal(
    <div
      ref={rootRef}
      className={`cockpit cockpit--${stage} cockpit--at-${view}${gone ? " cockpit--gone" : ""}${moving ? " cockpit--moving" : ""}${navigation && view === "front" ? " cockpit--with-nav" : ""}${maximized ? " cockpit--maximized" : ""}${interference ? " cockpit--interference" : ""}${gravityWell ? ` cockpit--gravity-${gravityWell}` : ""}`}
      role="dialog"
      aria-label={`${title} — cockpit`}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setNear(null)}
    >
      <div className="cockpit-drift">
        <div
          ref={panoRef}
          className="cockpit-pano"
          style={{
            width: PANO_W,
            height: PANO_H,
            transform: `translate(${at.tx}px, ${at.ty}px) scale(${at.k})`,
            transitionDuration: `${moveMs}ms`,
          }}
        >
          <img src={PANORAMA} alt="The Falcon's cockpit: the viewport, with instrument walls either side" draggable={false} />
          {LIGHTS.map((light, i) => (
            <i
              key={i}
              className="cockpit-light"
              style={{ left: `${light.x * 100}%`, top: `${light.y * 100}%`, color: light.color, animationDelay: `${light.delay}s` }}
            />
          ))}
          {/* The console and the seats, in front of the walls. */}
          {LAYERS.map((layer, index) => (
            <div
              key={layer.depth}
              ref={(element) => {
                layerRefs.current[index] = element;
              }}
              className={`cockpit-layer cockpit-layer--${layer.depth}`}
              style={{
                left: layer.rect.x,
                top: layer.rect.y,
                width: layer.rect.w,
                height: layer.rect.h,
                transformOrigin: `${VANISH.x - layer.rect.x}px ${VANISH.y - layer.rect.y}px`,
              }}
            >
              {/* The console's backlight: a slow green swell behind it, every few seconds. */}
              {layer.depth === "console" && <span className="cockpit-backlight" aria-hidden="true" />}
              <img src={layer.src} alt={layer.alt} draggable={false} />
              {/* The ship's log, on the console's own screen (it moves with the console). */}
              {layer.depth === "console" && (
                <MonitorSurface
                  corners={
                    CONSOLE_CORNERS.map(([x, y]) => [x - layer.rect.x, y - layer.rect.y]) as [Point, Point, Point, Point]
                  }
                  {...logLayout}
                  interactive={view === "console" && !moving}
                >
                  <CockpitLog entries={logEntries} tools={cockpitTools} active={view === "console" && !moving} />
                </MonitorSurface>
              )}
              {layer.depth === "console" &&
                CONSOLE_LIGHTS.map((light, i) => (
                  <i
                    key={i}
                    className="cockpit-light"
                    style={{ left: light.x, top: light.y, color: light.color, animationDelay: `${light.delay}s` }}
                  />
                ))}
            </div>
          ))}
          {/* Live screens on the painted monitors, seen from across the cockpit. */}
          {showLeftScreens && (
            <>
              <MonitorSurface corners={SURFACE_CORNERS.program} {...programLayout}>
                <div className="cockpit-screen cockpit-screen--running cockpit-surface__screen">
                  <div className="cockpit-screen__tabs">
                    {programs.map((key) => (
                      <span key={key} className={`cockpit-surface__tab${shownProgram === key ? " is-active" : ""}`}>
                        {PROGRAM_TITLES[key]}
                      </span>
                    ))}
                    <span className="cockpit-screen__company">{title}</span>
                  </div>
                  <div className="cockpit-screen__body">{programBody(shownProgram)}</div>
                </div>
              </MonitorSurface>
              {getHoloBodies && (
                <MonitorSurface corners={SURFACE_CORNERS.scanner} {...SCANNER_LAYOUT}>
                  <CockpitScanner getBodies={getHoloBodies} getHeading={getShipHeading} />
                </MonitorSurface>
              )}
            </>
          )}
          {/* HD-27: the ship's computer glows while it has details not yet opened. */}
          {incoming && view !== "monitor" && stage === "inside" && !gone && (
            <span
              className="cockpit-calling"
              aria-hidden="true"
              style={{ left: MONITOR.x, top: MONITOR.y, width: MONITOR.w, height: MONITOR.h }}
            />
          )}
          {showNavScreen && navConsole && (
            <MonitorSurface corners={SURFACE_CORNERS.nav} {...navLayout}>
              <CockpitNavConsole
                {...navConsole}
                picked={navPick}
                onPick={setNavPick}
                style={{ left: 0, top: 0, width: "100%", height: "100%" }}
              />
            </MonitorSurface>
          )}
        </div>

        {/* HD-27: the windshield, looking out: a destination seen through it
            is clicked as it would be outside. Under the hotspots and the HUD. */}
        {glass && view === "front" && stage === "inside" && !moving && !maximized && !gone && (
          <div
            className={`cockpit-glass${glassHover ? " is-over" : ""}`}
            style={clipToWindow(onScreen(GLASS, at), size.w, size.h)}
            onPointerMove={(event) => {
              const label = glass.destinationAt(event.clientX, event.clientY);
              // The name sits by the mouse, placed within the glass (the
              // painting's drift moves the glass and its label together).
              const box = event.currentTarget.getBoundingClientRect();
              setGlassHover(
                label ? { label, x: event.clientX - box.left, y: event.clientY - box.top } : null,
              );
            }}
            onPointerLeave={() => setGlassHover(null)}
            onClick={(event) => {
              glass.goTo(event.clientX, event.clientY);
              setGlassHover(null);
            }}
          >
            {glassHover && (
              <span className="cockpit-glass__label" style={{ left: glassHover.x, top: glassHover.y }} aria-hidden="true">
                {glassHover.label}
              </span>
            )}
          </div>
        )}

        {/* Hotspots, placed in window pixels so their labels keep their size. */}
        {!moving &&
          SPOTS.filter((spot) => {
            if (spot.id === view || (spot.id === "scanner" && !viewer) || (spot.id === "navmonitor" && !navConsole))
              return false;
            // Looking out already: the glass is the universe, not a button.
            if (spot.id === "viewport" && view === "front") return false;
            if (spot.view === view) return true;
            // Elsewhere: only while enough of it is in sight (and nothing fills the window).
            if (maximized) return false;
            const box = onScreen(spot.rect, at);
            const seenW = Math.min(box.left + box.width, size.w) - Math.max(box.left, 0);
            const seenH = Math.min(box.top + box.height, size.h) - Math.max(box.top, 0);
            return seenW > 0 && seenH > 0 && (seenW * seenH) / (box.width * box.height) >= SPOT_MIN_VISIBLE;
          }).map((spot) => (
            <button
              key={spot.id}
              type="button"
              className="cockpit-spot"
              style={clipToWindow(onScreen(spot.rect, at), size.w, size.h)}
              onClick={
                spot.id === "viewport"
                  ? goToViewport
                  : spot.id === "navmonitor"
                    ? openNavComputer
                    : spot.id === "scanner"
                      ? openViewer
                      : spot.id === "console"
                        ? openLog
                        : openComputer
              }
            >
              <span className="cockpit-spot__label">
                <b>{spot.label}</b>
                <i>{spot.hint}</i>
              </span>
            </button>
          ))}

        {/* Travel messages and readouts on the glass, at the windshield. */}
        {/* Mounted for the whole visit so it misses nothing; seen only at the windshield. */}
        <CockpitHud style={onScreen(HUD_ON_GLASS, at)} hidden={view !== "front" || moving || stage !== "inside"} />

        {/* The viewer, live over the zoomed radar screen. */}
        {view === "scanner" && !moving && viewer && <CockpitViewer {...viewer} style={onScreen(SCANNER_SCREEN, at)} />}

        {/* The navicomputer, live over the right wall's zoomed monitor. */}
        {view === "navmonitor" && !moving && navConsole && (
          <CockpitNavConsole
            {...navConsole}
            onNavigate={engageCourse}
            active
            picked={navPick}
            onPick={setNavPick}
            style={onScreen(NAV_MONITOR_SCREEN, at)}
          />
        )}

        {/* The monitor's screen, live HTML over the zoomed painting so it stays sharp. */}
        {view === "monitor" && screenOn && (
          <div
            className={`cockpit-screen${screenOn ? " cockpit-screen--on" : ""}${program ? " cockpit-screen--running" : ""}`}
            style={
              maximized
                ? { left: 12, top: 12, width: "calc(100% - 24px)", height: "calc(100% - 24px)" }
                : onScreen(MONITOR_SCREEN, at)
            }
          >
            <nav className="cockpit-screen__tabs" aria-label="Programs">
              {programs.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={program === key ? "is-active" : ""}
                  onClick={() => {
                    if (key !== "portfolio") setMaximized(false);
                    run(key);
                  }}
                >
                  {PROGRAM_TITLES[key]}
                </button>
              ))}
              <span className="cockpit-screen__company">{title}</span>
            </nav>
            <div className={`cockpit-screen__body${glitch === "rgb" ? " cockpit-screen__body--rgb" : ""}`}>
              {!content && (
                <p className="cockpit-screen__empty">No transmissions. Fly to a job&apos;s moon to read its records here.</p>
              )}
              {program === "portfolio" && content?.moonPortfolio && (
                <MoonOrbitHtmlPortfolio
                  portfolio={content.moonPortfolio}
                  isExpanded={maximized}
                  onToggleExpand={() => setMaximized((current) => !current)}
                />
              )}
              {program === "narrative" && (
                <MoonOrbitHtmlNarrative
                  title={title}
                  subtitle={content?.subtitle}
                  sections={content?.sections ?? []}
                  lockedHighlightTerms={lockedTerms}
                  previewHighlightTerms={previewTerms}
                />
              )}
              {program === "tech" && showLattice && techStack && (
                <CockpitSkillsLattice
                  techStack={techStack}
                  skills={jobSkills}
                  interactive
                  locked={latticeLock}
                  onSelect={(skill) => {
                    setLatticeLock(skill?.slug ?? null);
                    setLockedTech(null);
                  }}
                  onShowInBrief={() => run("narrative")}
                  inBrief={inBrief}
                  onShowList={() => setTechView("list")}
                />
              )}
              {program === "tech" && !showLattice && (
                <div className="cockpit-tech-list">
                  <MoonOrbitHtmlTechChips
                    techEntries={techEntries}
                    hoveredIndex={hoveredTech}
                    lockedIndex={lockedTech}
                    onHover={setHoveredTech}
                    onSelect={(index) => {
                      setLockedTech((prev) => (prev === index ? null : index));
                      setLatticeLock(null);
                    }}
                  />
                  {!!techStack?.length && jobSkills.length > 0 && (
                    <button type="button" className="cockpit-tech-list__toggle" onClick={() => setTechView("lattice")}>
                      3D view
                    </button>
                  )}
                </div>
              )}
            </div>
            <MatrixEffect visible={glitch === "matrix"} color="#2a9968" className="cockpit-screen__matrix" />
            <TVStaticOverlay
              active={glitch === "static" || glitch === "bars"}
              mode={glitch === "bars" ? "bars" : "static"}
              className="cockpit-screen__static"
              intensity={1}
              tint="rgba(60, 200, 255, 0.1)"
            />
          </div>
        )}
      </div>

      <div className="cockpit-vignette" aria-hidden="true" />
      {/* HD-28: the black hole's warning glow (and the burn's flare). */}
      <div className="cockpit-gravity" aria-hidden="true" />

      {/* Each side of the window is a clickable strip where there's somewhere to
          go, lit as the mouse nears it, its arrow pointing the way. */}
      {(["left", "right"] as const).map((side) =>
        turns[side] ? (
          <button
            key={side}
            type="button"
            className={`cockpit-turn cockpit-turn--${side}${near === side || pressed === side ? " is-near" : ""}`}
            aria-label={turns[side]!.label}
            title={turns[side]!.label}
            onClick={() => turn(side)}
          >
            <span className="cockpit-turn__sign">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={side === "left" ? "M15 4l-8 8 8 8" : "M9 4l8 8-8 8"} />
              </svg>
              {!turns[side]!.quiet && <span>{turns[side]!.label}</span>}
            </span>
          </button>
        ) : null,
      )}

      {/* Close up on any screen: the bottom edge is the way back, its arrow pointing down. */}
      {back && !maximized && (
        <button type="button" className="cockpit-back" aria-label={back.label} title={back.label} onClick={goBack}>
          <span className="cockpit-back__sign">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9l8 8 8-8" />
            </svg>
            <span>{back.label}</span>
          </span>
        </button>
      )}

      {/* HD-19: shortcuts to the viewport and each screen, lower right. */}
      <CockpitShortcuts
        shortcuts={shortcuts}
        going={going}
        onPick={pickShortcut}
        skipTransitions={skipTransitions}
        onSkipTransitions={changeSkipTransitions}
        hidden={stage !== "inside" || gone || maximized}
      />

      {navigation && view === "front" && !moving && stage === "inside" && (
        <div className="cockpit-navigation">{navigation}</div>
      )}

      {/* HD-18: "Leave cockpit" is the universe's cockpit button (top right,
          where "Enter cockpit" is), so it never moves. */}
      <div className="cockpit-bar">
        <span className="cockpit-bar__company">{title}</span>
      </div>

      <div className="cockpit-curtain" aria-hidden="true" />
    </div>,
    document.body,
  );
};

export default CockpitView;
