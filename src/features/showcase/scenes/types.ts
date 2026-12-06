import type * as THREE from "three";
import type { TechStackTreeNode } from "@hd/content-schema/tech-stack-tree";
import type { PortfolioCore, PortfolioEntry } from "@hd/content-schema";
import type { ShowcaseProject } from "../lib/useShowcaseProjects";

export type ThreeModule = typeof import("three");

/** Pointer position relative to the viewport centre, each axis in -0.5..0.5. */
export interface ScenePointer {
  x: number;
  y: number;
}

/** A job as the scenes need it (from the published resume). */
export interface SceneJob {
  slug: string;
  company: string;
  /** Short name, as the universe labels the job's moon. */
  navLabel?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  droneIntroText?: string;
  positions: Array<{ title: string; startDate?: string; endDate?: string }>;
  memories: Array<{ type: string; text: string }>;
  tech: string[];
}

/** The published portfolio as stored: cores, their entries, and where images live. */
export interface ScenePortfolio {
  cores: PortfolioCore[];
  entries: PortfolioEntry[];
  media: Record<string, { url: string }>;
}

export const EMPTY_PORTFOLIO: ScenePortfolio = { cores: [], entries: [], media: {} };

export interface SceneData {
  /** Name and title from the published profile. */
  profile: { name: string; title: string };
  projects: ShowcaseProject[];
  techStack: TechStackTreeNode[];
  portfolio: ScenePortfolio;
  jobs: SceneJob[];
  /** The film's timeline (places and skill spans), for its home-page preview. */
  skills: {
    places: SkillsPlace[];
    spans: SkillsSpan[];
    /** Which line each skill prints on, and which lines roll up into one tower. */
    lineOf: ReadonlyMap<string, string>;
    lineNames: ReadonlyMap<string, string>;
    rolled: ReadonlySet<string>;
  };
}

export interface SkillsPlace {
  slug: string;
  name: string;
  from: number;
  to: number;
}

export interface SkillsSpan {
  skill: string;
  skillName: string;
  place: string;
  from: number;
  to: number;
}

/** What the host shares with scenes. */
export interface SceneContext {
  renderer: THREE.WebGLRenderer;
  /**
   * The freighter that flies over every scene (lib/flyby), for a scene that
   * wants it to strike something. Points are on screen, -1..1. Absent when
   * the fly-by couldn't start.
   */
  flyby?: {
    attack(target: { x: number; y: number }): boolean;
    fireAt(target: { x: number; y: number }, arriveIn: number, bolts: number): void;
  };
}

/**
 * One fragment of the cinematic universe shown behind the portfolio. Scenes
 * own their THREE.Scene and camera; the host owns the renderer, loop and
 * transitions, and renders only the active scene.
 */
export interface ShowcaseScene {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** 0..1 loading progress; 1 means it can be shown. */
  progress(): number;
  /**
   * Advance by dt seconds. `visible` is false while the scene preloads out of
   * sight, when it should only do the work loading needs.
   */
  update(dt: number, pointer: ScenePointer, visible: boolean): void;
  resize(width: number, height: number): void;
  /** Technologies of the project open on the page (scenes may light them). */
  setHighlights?(technologies: string[]): void;
  /** Project open on the page (scenes may bring it into view). */
  setFocusProject?(projectId: string | null): void;
  /**
   * A click on the scene (not a drag), at a point on screen (-1..1), seen
   * through `camera` as it was drawn (with the visitor's zoom and drag). A
   * scene that reacts returns the project the clicked thing belongs to, if any.
   */
  click?(point: { x: number; y: number }, camera: THREE.PerspectiveCamera): { projectId: string | null } | null;
  /**
   * The quick peek has started (true) or ended (false). A scene whose opening
   * is slow can show its most engaging part instead while the peek is on.
   */
  setPeek?(on: boolean): void;
  /**
   * The scene has just come on screen (the tour or a pick switched to it, or
   * the page came back from a pause). Scenes otherwise carry on from where
   * they stopped; one with a sequence to play from the top restarts it here.
   */
  onShow?(): void;
  /**
   * How long the slow tour shows this scene, in ms, for a scene whose own
   * sequence has a natural end (it moves on as the sequence ends, rather than
   * restarting it). Without it the tour's usual interval applies.
   */
  readonly tourMs?: number;
  /**
   * Draws the frame, for a scene that needs more than one plain render (post
   * effects). The host has already applied the visitor's zoom and look-around
   * to the camera. Without it the host renders the scene directly.
   */
  render?(renderer: THREE.WebGLRenderer): void;
  dispose(): void;
}

/** Where on the site a preview can be seen in full. */
export interface SceneDestination {
  /** Route the link opens. */
  to: string;
  /** The link's words, e.g. "Go to the Universe and visit Skills". */
  text: string;
}

export interface SceneDefinition {
  id: string;
  /** Name in the switcher, e.g. "Career gallery". */
  label: string;
  /** The place on the site this preview comes from. */
  destination(data: SceneData): SceneDestination;
  create(three: ThreeModule, data: SceneData, context: SceneContext): Promise<ShowcaseScene>;
}
