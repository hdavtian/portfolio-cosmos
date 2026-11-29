import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { TechStackTreeNode } from "@hd/content-schema/tech-stack-tree";
import type { JobSkill } from "../spaceContent";
import { CHART_MAX_H, CHART_MAX_W, registerHoloDisplay } from "./holoChart3D";
import { SkillsLattice3D, type LatticeNode, type LatticeView } from "./skillsLattice3D";

/**
 * HD-16: the ship's computer's tech screen as a 3D skills lattice. The whole
 * tech stack, as the universe's Skills Lattice lays it out, with this job's
 * skills lit (its moon-label skills brightest), the branches they hang from
 * traced to their top-level skill, and the rest dim. Drag turns it, the wheel
 * zooms; left alone it turns slowly. Clicking a skill locks it: its words light
 * up in the Mission brief ("Show in brief" goes there).
 *
 * Drawn by the universe's renderer (holoChart3D's corner): no second WebGL
 * context. On the wall, seen from across the cockpit, it only turns.
 */

interface Props {
  techStack: TechStackTreeNode[];
  skills: JobSkill[];
  /** Zoomed in: it can be turned, zoomed and clicked. On the wall: it only turns. */
  interactive: boolean;
  /** The skill locked (its slug). */
  locked?: string | null;
  onSelect?: (skill: JobSkill | null) => void;
  onShowInBrief?: () => void;
  /** Whether the brief names this skill (so there is something to show there). */
  inBrief?: (skill: JobSkill) => boolean;
  onShowList?: () => void;
}

const AUTO_TURN = 0.08; // radians per second
const IDLE_MS = 6000;
const MIN_ELEVATION = -1.3;
const MAX_ELEVATION = 1.3;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const CockpitSkillsLattice: React.FC<Props> = ({
  techStack,
  skills,
  interactive,
  locked = null,
  onSelect,
  onShowInBrief,
  inBrief,
  onShowList,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const lattice = useMemo(() => new SkillsLattice3D(techStack), [techStack]);
  useEffect(() => () => lattice.dispose(), [lattice]);
  const bySlug = useMemo(() => new Map(skills.map((skill) => [skill.slug, skill])), [skills]);

  // This job's skills lit; the view framed on them (again for a new job).
  const view = useRef<LatticeView & { fit: boolean }>({
    target: new THREE.Vector3(),
    azimuth: 0.6,
    elevation: 0.25,
    distance: 120,
    fit: true,
  });
  useEffect(() => {
    lattice.setSkills(
      skills.map((skill) => skill.slug),
      skills.filter((skill) => skill.featured).map((skill) => skill.slug),
    );
    view.current = { ...view.current, target: lattice.focus.center.clone(), fit: true };
  }, [lattice, skills]);

  const latest = useRef({ hovered, locked, interactive });
  useEffect(() => {
    latest.current = { hovered, locked, interactive };
  });
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  });
  const touchedAt = useRef(-Infinity);
  const clock = useRef(0);
  // Where the lit skills were last drawn (CSS pixels), for pointing at them.
  const onScreen = useRef<Array<{ node: LatticeNode; x: number; y: number; size: number }>>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let lastDraw = 0;
    let lastTime = performance.now();
    const still = reducedMotion();

    return registerHoloDisplay({
      draw(renderer, now) {
        const { hovered: hover, locked: lock, interactive: live } = latest.current;
        // Zoomed in, 30 fps; on the wall, 15.
        if (now - lastDraw < (live ? 30 : 64)) return;
        const cssW = canvas.clientWidth;
        const cssH = canvas.clientHeight;
        if (cssW < 4 || cssH < 4) return;
        lastDraw = now;
        clock.current = now;
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;

        const fit = Math.min(1, CHART_MAX_W / cssW, CHART_MAX_H / cssH);
        const w = Math.max(1, Math.floor(cssW * fit));
        const h = Math.max(1, Math.floor(cssH * fit));
        const v = view.current;
        if (v.fit) {
          v.distance = lattice.fitDistance(w / h);
          v.fit = false;
        }
        if (!still && (!live || now - touchedAt.current > IDLE_MS)) v.azimuth += AUTO_TURN * dt;
        const emphasized = hover ?? lock;
        lattice.animate(now / 1000, emphasized);
        lattice.setView(v, w / h);
        const source = lattice.renderCorner(renderer, w, h);
        if (canvas.width !== source.sw || canvas.height !== source.sh) {
          canvas.width = source.sw;
          canvas.height = source.sh;
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(renderer.domElement, source.sx, source.sy, source.sw, source.sh, 0, 0, source.sw, source.sh);

        // Names over the picture, in CSS pixels; most important first, and
        // none drawn over another.
        const k = source.sw / cssW;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        const shown: Array<{ node: LatticeNode; x: number; y: number; size: number; depth: number }> = [];
        for (const node of lattice.nodes) {
          if (node.state === "dim") continue;
          if (node.state === "path" && node.depth !== 1) continue;
          const p = lattice.project(node, cssW, cssH);
          if (p) shown.push({ node, ...p });
        }
        onScreen.current = shown.filter((s) => s.node.state === "featured" || s.node.state === "used");
        const rank = (s: (typeof shown)[number]) =>
          s.node.slug === emphasized ? 0 : s.node.state === "featured" ? 1 : s.node.depth === 1 ? 2 : 3;
        shown.sort((a, b) => rank(a) - rank(b) || a.depth - b.depth);
        const taken: Array<[number, number, number, number]> = [];
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(2, 11, 19, 0.85)";
        for (const s of shown) {
          const core = s.node.state === "path";
          const strong = s.node.slug === emphasized;
          if (!live && !core && s.node.state !== "featured") continue;
          ctx.font = core
            ? "700 10px Rajdhani, sans-serif"
            : strong
              ? "700 14px Rajdhani, sans-serif"
              : s.node.state === "featured"
                ? "600 12px Rajdhani, sans-serif"
                : "500 11px Rajdhani, sans-serif";
          const text = core ? s.node.name.toUpperCase() : s.node.name;
          const tw = ctx.measureText(text).width;
          const x = s.x + Math.max(4, s.size) + 4;
          const y = s.y;
          const box: [number, number, number, number] = [x - 2, y - 8, x + tw + 2, y + 8];
          if (!strong && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
          if (x + tw > cssW - 4 || y < 8 || y > cssH - 8) continue;
          taken.push(box);
          ctx.fillStyle = core
            ? "rgba(120, 175, 220, 0.75)"
            : strong
              ? "#ffffff"
              : s.node.state === "featured"
                ? "rgba(225, 248, 255, 0.95)"
                : "rgba(150, 215, 245, 0.85)";
          // A dark outline keeps names readable over the links (a shadow blur
          // would cost far more, redrawn for every name each frame).
          ctx.strokeText(text, x, y);
          ctx.fillText(text, x, y);
        }
      },
    });
  }, [lattice]);

  // Pointing, turning, zooming, picking.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !interactive) return;
    let drag: { x: number; y: number; id: number; moved: number } | null = null;
    const nearest = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      let best: LatticeNode | null = null;
      let bestDistance = Infinity;
      for (const s of onScreen.current) {
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < Math.max(12, s.size + 6) && d < bestDistance) {
          best = s.node;
          bestDistance = d;
        }
      }
      return best;
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: 0 };
      canvas.setPointerCapture(event.pointerId);
      touchedAt.current = clock.current;
    };
    const move = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.id) {
        const v = view.current;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        v.azimuth -= dx * 0.008;
        v.elevation = THREE.MathUtils.clamp(v.elevation + dy * 0.006, MIN_ELEVATION, MAX_ELEVATION);
        drag.x = event.clientX;
        drag.y = event.clientY;
        touchedAt.current = clock.current;
        return;
      }
      const node = nearest(event);
      setHovered((current) => (current === (node?.slug ?? null) ? current : (node?.slug ?? null)));
    };
    const up = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const clicked = drag.moved < 5;
      drag = null;
      if (!clicked) return;
      const node = nearest(event);
      const skill = node ? (bySlug.get(node.slug) ?? null) : null;
      onSelectRef.current?.(skill && skill.slug !== latest.current.locked ? skill : null);
    };
    const leave = () => setHovered(null);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const v = view.current;
      const far = lattice.fitDistance(canvas.clientWidth / Math.max(1, canvas.clientHeight)) * 2.2;
      v.distance = THREE.MathUtils.clamp(v.distance * Math.exp(event.deltaY * 0.0012), 12, far);
      touchedAt.current = clock.current;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("wheel", wheel);
    };
  }, [interactive, lattice, bySlug]);
  const lockedSkill = locked ? (bySlug.get(locked) ?? null) : null;
  const lockedPath = lockedSkill ? (lattice.node(lockedSkill.slug)?.path ?? [lockedSkill.label]) : [];
  const featured = skills.filter((skill) => skill.featured).length;

  return (
    <div className={`cockpit-lattice${interactive ? " is-live" : ""}`}>
      <canvas
        ref={canvasRef}
        className={`cockpit-lattice__canvas${hovered ? " is-pointing" : ""}`}
        aria-label={`Skills lattice: ${skills.map((skill) => skill.label).join(", ")}`}
        role="img"
      />
      <div className="cockpit-lattice__head">
        <b>SKILLS LATTICE</b>
        <span>
          {skills.length} skills in this role{featured > 0 && featured < skills.length ? ` · ${featured} key` : ""}
        </span>
      </div>
      {interactive && (
        <>
          {lockedSkill && (
            <div className="cockpit-lattice__locked" aria-live="polite">
              <span className="cockpit-lattice__path">{lockedPath.slice(0, -1).join(" › ")}</span>
              <b>{lockedSkill.label}</b>
              <div className="cockpit-lattice__actions">
                {onShowInBrief && (!inBrief || inBrief(lockedSkill)) ? (
                  <button type="button" onClick={onShowInBrief}>
                    Show in brief
                  </button>
                ) : (
                  <span className="cockpit-lattice__note">Not named in the brief</span>
                )}
                <button type="button" onClick={() => onSelect?.(null)}>
                  Clear
                </button>
              </div>
            </div>
          )}
          <div className="cockpit-lattice__foot">
            <span>Drag to turn · scroll to zoom · click a skill</span>
            {onShowList && (
              <button type="button" onClick={onShowList}>
                List view
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default CockpitSkillsLattice;
