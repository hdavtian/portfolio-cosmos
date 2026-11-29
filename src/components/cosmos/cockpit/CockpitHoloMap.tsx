import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  CHART_MAX_H,
  CHART_MAX_W,
  FIT_VIEW,
  HoloChart3D,
  registerHoloDisplay,
  type ChartView,
} from "./holoChart3D";

/**
 * HD-16: the navicomputer's holographic chart, in 3D. A disc of light with the
 * system standing on it: the sun at the centre, planets, moons (wearing their
 * company surfaces) and the other destinations on pillars of light at their
 * real bearings (distances log-compressed so the whole system fits), the
 * ship among them and a dashed course to where it's headed.
 *
 * Drag to turn and tilt it. The wheel (or + and -) zooms toward the pointer
 * (over a body, onto that body); fit shows the whole system again. Idle and
 * zoomed out, it turns slowly. Hover lights a body; clicking it picks it as
 * the destination (the console engages it).
 *
 * The scene is drawn by the universe's own renderer (holoChart3D.ts): no
 * second WebGL context. Names and target brackets are drawn over it here.
 */

export interface HoloBody {
  id: string;
  label: string;
  kind: "sun" | "planet" | "moon" | "anchor" | "ship" | "destroyer";
  /** World position. */
  x: number;
  y: number;
  z: number;
  /** For a moon, the planet it circles: it's drawn around that planet, enlarged. */
  parentId?: string;
  /** Where clicking it flies, if anywhere. */
  targetId?: string;
  targetType?: "section" | "moon";
  /** A moon's surface, worn on the chart too. */
  texture?: THREE.Texture;
  /** The ship's heading in the x/z plane (radians). */
  heading?: number;
  /**
   * A vessel's own model (the Falcon, the Star Destroyer): the chart shows a
   * small copy of it, turned as the real one is.
   */
  model?: THREE.Object3D;
}

interface Props {
  getBodies: () => HoloBody[];
  /** Where the ship is headed (or is). */
  currentTarget: string | null;
  /** Picked on the chart, waiting for Engage. */
  pickedTarget: string | null;
  onPick: (targetId: string, targetType: "section" | "moon") => void;
}

const FRAME_MS = 33;
const AUTO_TURN = 0.05; // radians per second
const PICK_PX = 18;
// True to scale, the moons sit close around their planet: zoom in far.
const MIN_DISTANCE = 0.3;
const MAX_DISTANCE = 34;
const MIN_ELEVATION = 0.12;
const MAX_ELEVATION = 1.4;
// Zoomed in closer than this, moons get their names and the chart holds still.
const CLOSE = 6;

const CockpitHoloMap: React.FC<Props> = ({
  getBodies,
  currentTarget,
  pickedTarget,
  onPick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Kept in refs so the drawing reads the latest without restarting.
  const latest = useRef({ getBodies, currentTarget, pickedTarget, onPick });
  useEffect(() => {
    latest.current = { getBodies, currentTarget, pickedTarget, onPick };
  });
  const view = useRef<ChartView>({
    azimuth: 0.6,
    elevation: FIT_VIEW.elevation,
    distance: FIT_VIEW.distance,
    target: new THREE.Vector3(),
  });
  const pointer = useRef({
    dragging: false,
    over: false,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    hover: null as string | null,
  });
  const picks = useRef<
    Array<{ x: number; y: number; id: string; body: HoloBody }>
  >([]);
  const chartRef = useRef<HoloChart3D | null>(null);
  // A glide of the view onto a located vessel, and a note when there's none to find.
  const glide = useRef<{
    from: THREE.Vector3;
    to: THREE.Vector3;
    start: number;
  } | null>(null);
  const note = useRef<{ text: string; until: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const chart = new HoloChart3D();
    chartRef.current = chart;
    let lastDraw = 0;
    let lastTime = performance.now();

    const unregister = registerHoloDisplay({
      draw(renderer, now) {
        if (now - lastDraw < FRAME_MS) return;
        const cssW = canvas.clientWidth;
        const cssH = canvas.clientHeight;
        if (cssW < 4 || cssH < 4) return;
        lastDraw = now;
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;
        const v = view.current;
        const p = pointer.current;
        // Gliding onto a located vessel (eased, 700ms).
        const g = glide.current;
        if (g) {
          const t = Math.min(1, (now - g.start) / 700);
          v.target.lerpVectors(g.from, g.to, t * t * (3 - 2 * t));
          if (t >= 1) glide.current = null;
        }
        if (!p.dragging && !p.over && v.distance > CLOSE)
          v.azimuth += AUTO_TURN * dt;

        // Render at the screen's size, capped to the corner it borrows.
        const fit = Math.min(1, CHART_MAX_W / cssW, CHART_MAX_H / cssH);
        const w = Math.max(1, Math.floor(cssW * fit));
        const h = Math.max(1, Math.floor(cssH * fit));
        const {
          getBodies: bodiesNow,
          currentTarget: target,
          pickedTarget: picked,
        } = latest.current;
        const bodies = bodiesNow();
        chart.sync(bodies, target, now, picked);
        chart.setView(v, w / h);
        const source = chart.renderCorner(renderer, w, h);
        if (canvas.width !== source.sw || canvas.height !== source.sh) {
          canvas.width = source.sw;
          canvas.height = source.sh;
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(
          renderer.domElement,
          source.sx,
          source.sy,
          source.sw,
          source.sh,
          0,
          0,
          source.sw,
          source.sh,
        );

        // Names and brackets over the scene, in CSS pixels.
        const k = source.sw / cssW;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        const targetId = target?.toLowerCase() ?? null;
        const pickedId = picked?.toLowerCase() ?? null;
        const pulse = 0.55 + 0.45 * Math.sin(now / 220);
        const close = v.distance < CLOSE;
        picks.current = [];
        // Bearings on the rim.
        ctx.font = "600 10px Rajdhani, 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(130, 225, 255, 0.55)";
        for (const mark of chart.bearingLabels(cssW, cssH))
          ctx.fillText(`${mark.text}°`, mark.x, mark.y + 4);
        // A note from the locate buttons, when there was nothing to find.
        if (note.current && now < note.current.until) {
          ctx.font = "700 12px Rajdhani, 'Segoe UI', sans-serif";
          ctx.fillStyle = "rgba(255, 140, 120, 0.95)";
          ctx.fillText(note.current.text, cssW / 2, 22);
        }
        // The picked destination's distance, over its path.
        const shipBody = bodies.find((b) => b.kind === "ship");
        const pickedBody = pickedId
          ? bodies.find((b) => b.targetId?.toLowerCase() === pickedId)
          : undefined;
        const pathAt = chart.pathLabelPoint(cssW, cssH);
        if (shipBody && pickedBody && pathAt) {
          const d = Math.hypot(
            pickedBody.x - shipBody.x,
            pickedBody.y - shipBody.y,
            pickedBody.z - shipBody.z,
          );
          ctx.font = "700 12px Rajdhani, 'Segoe UI', sans-serif";
          ctx.fillStyle = "rgba(255, 210, 120, 0.95)";
          ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
          ctx.shadowBlur = 4;
          ctx.fillText(
            `${Math.round(d).toLocaleString("en-US")}u`,
            pathAt.x,
            pathAt.y - 8,
          );
          ctx.shadowBlur = 0;
        }
        ctx.font = "600 11px Rajdhani, 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        // Where every body is on screen this frame (for the Falcon's label).
        const seenAt = new Map(
          bodies.map((b) => [b.id, chart.project(b.id, cssW, cssH)]),
        );
        for (const body of bodies) {
          const at = chart.project(body.id, cssW, cssH);
          if (!at) continue;
          const isTarget =
            !!body.targetId && body.targetId.toLowerCase() === targetId;
          const isPicked =
            !!body.targetId && body.targetId.toLowerCase() === pickedId;
          const isHover = p.hover === body.id;
          const lit = isHover || isTarget || isPicked;
          const color =
            body.kind === "ship"
              ? "255, 214, 120"
              : body.kind === "destroyer"
                ? "255, 130, 115"
                : body.kind === "sun"
                  ? "255, 190, 90"
                  : isPicked
                    ? "255, 200, 90"
                    : isTarget
                      ? "120, 255, 190"
                      : "130, 225, 255";
          if (isTarget || isPicked) {
            // Brackets around the body as seen, however near it is.
            const seen = at.y - at.labelY;
            const s =
              Math.max(body.kind === "moon" ? 9 : 12, seen + 5) +
              (isPicked ? pulse * 3 : 0);
            ctx.strokeStyle = `rgba(${color}, ${isPicked ? pulse : 0.95})`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (const [dx, dy] of [
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ] as const) {
              ctx.moveTo(at.x + dx * s, at.y + dy * s - dy * 4);
              ctx.lineTo(at.x + dx * s, at.y + dy * s);
              ctx.lineTo(at.x + dx * s - dx * 4, at.y + dy * s);
            }
            ctx.stroke();
          } else if (isHover) {
            ctx.strokeStyle = `rgba(${color}, 0.9)`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(
              at.x,
              at.y,
              Math.max(body.kind === "moon" ? 8 : 11, at.y - at.labelY + 4),
              0,
              Math.PI * 2,
            );
            ctx.stroke();
          }
          if (body.kind !== "moon" || lit || close) {
            ctx.fillStyle = `rgba(${color}, ${lit ? 1 : 0.75})`;
            ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
            ctx.shadowBlur = 4;
            ctx.fillText(
              body.kind === "ship"
                ? "FALCON"
                : body.kind === "destroyer"
                  ? "STAR DESTROYER"
                  : body.label.toUpperCase(),
              at.x,
              // In orbit the Falcon sits on its moon: its name goes below, so both read.
              body.kind === "ship" &&
                bodies.some((other) => {
                  const there =
                    other.id !== body.id ? seenAt.get(other.id) : null;
                  return (
                    !!there && Math.hypot(there.x - at.x, there.y - at.y) < 16
                  );
                })
                ? at.y + (at.y - at.labelY) + 14
                : at.labelY - 6,
            );
            ctx.shadowBlur = 0;
          }
          if (body.targetId)
            picks.current.push({ x: at.x, y: at.y, id: body.id, body });
        }
      },
    });

    return () => {
      unregister();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  const nearestPick = (x: number, y: number) => {
    let best: { d: number; pick: (typeof picks.current)[number] } | null = null;
    for (const pick of picks.current) {
      const d = Math.hypot(pick.x - x, pick.y - y);
      if (d <= PICK_PX && (!best || d < best.d)) best = { d, pick };
    }
    return best?.pick ?? null;
  };

  /** Zoom by `factor`, moving toward the chart point under (x, y) (or the body there). */
  const zoomAt = (x: number, y: number, factor: number) => {
    const canvas = canvasRef.current;
    const chart = chartRef.current;
    if (!canvas || !chart) return;
    const v = view.current;
    const next = THREE.MathUtils.clamp(
      v.distance * factor,
      MIN_DISTANCE,
      MAX_DISTANCE,
    );
    const over = nearestPick(x, y);
    const toward = over
      ? chart.bodyOf(over.id)
      : chart.planePoint(x, y, canvas.clientWidth, canvas.clientHeight);
    if (toward && next < v.distance)
      v.target.lerp(toward, 1 - next / v.distance);
    if (next >= MAX_DISTANCE * 0.8 && next > v.distance)
      v.target.multiplyScalar(0.7);
    v.distance = next;
  };
  const zoomRef = useRef(zoomAt);
  useEffect(() => {
    zoomRef.current = zoomAt;
  });

  // The wheel zooms (a native listener: React's is passive and can't stop
  // the page from scrolling).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomRef.current(
        event.clientX - rect.left,
        event.clientY - rect.top,
        Math.exp(event.deltaY * 0.0015),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  /** The universe's locate effect, on the chart: a beacon on the vessel and the view glides to it. */
  const locate = (id: string, color: number, name: string) => {
    const chart = chartRef.current;
    if (!chart) return;
    if (!chart.locate(id, color)) {
      note.current = {
        text: `${name.toUpperCase()} NOT IN THE SYSTEM`,
        until: performance.now() + 2200,
      };
      return;
    }
    const at = chart.bodyOf(id);
    if (at) {
      glide.current = {
        from: view.current.target.clone(),
        to: at,
        start: performance.now(),
      };
      // Close enough to see it, never pulled back out.
      view.current.distance = Math.min(view.current.distance, 8);
    }
    pointer.current.over = true;
  };

  const zoomButton = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (factor === 0) {
      const v = view.current;
      v.distance = FIT_VIEW.distance;
      v.elevation = FIT_VIEW.elevation;
      v.target.set(0, 0, 0);
      return;
    }
    zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, factor);
  };

  const local = (event: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  return (
    <div className="cockpit-holomap-wrap">
      <canvas
        ref={canvasRef}
        className="cockpit-holomap"
        onPointerDown={(event) => {
          const p = pointer.current;
          p.dragging = true;
          p.downX = p.lastX = event.clientX;
          p.downY = p.lastY = event.clientY;
          (event.target as HTMLCanvasElement).setPointerCapture(
            event.pointerId,
          );
        }}
        onPointerMove={(event) => {
          const p = pointer.current;
          // Moving over the chart holds it still (not every input sends an
          // "enter" first).
          p.over = true;
          if (p.dragging) {
            const v = view.current;
            v.azimuth -= (event.clientX - p.lastX) * 0.008;
            v.elevation = THREE.MathUtils.clamp(
              v.elevation + (event.clientY - p.lastY) * 0.006,
              MIN_ELEVATION,
              MAX_ELEVATION,
            );
            p.lastX = event.clientX;
            p.lastY = event.clientY;
          } else {
            const { x, y } = local(event);
            p.hover = nearestPick(x, y)?.id ?? null;
            (event.target as HTMLCanvasElement).style.cursor = p.hover
              ? "pointer"
              : "grab";
          }
        }}
        onPointerUp={(event) => {
          const p = pointer.current;
          // A drag turns the chart; only a press that stayed put picks a body.
          const moved =
            Math.hypot(event.clientX - p.downX, event.clientY - p.downY) > 4;
          p.dragging = false;
          if (moved) return;
          const { x, y } = local(event);
          const body = nearestPick(x, y)?.body;
          if (body?.targetId && body.targetType)
            latest.current.onPick(body.targetId, body.targetType);
        }}
        onPointerEnter={() => {
          pointer.current.over = true;
        }}
        onPointerLeave={() => {
          pointer.current.over = false;
          pointer.current.hover = null;
        }}
      />
      <div className="cockpit-holomap__locate">
        <button
          type="button"
          className="is-falcon"
          title="Locate the Falcon"
          aria-label="Locate the Falcon"
          onClick={() => locate("ship", 0x4499ff, "Falcon")}
        >
          ⌖ Falcon
        </button>
        <button
          type="button"
          className="is-destroyer"
          title="Locate the Star Destroyer"
          aria-label="Locate the Star Destroyer"
          onClick={() => locate("star-destroyer", 0xff4422, "Star Destroyer")}
        >
          ⌖ Destroyer
        </button>
      </div>
      <div className="cockpit-holomap__zoom">
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomButton(1 / 1.5)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomButton(1.5)}
        >
          &minus;
        </button>
        <button
          type="button"
          aria-label="Show the whole system"
          title="Show the whole system"
          onClick={() => zoomButton(0)}
        >
          &#x2922;
        </button>
      </div>
    </div>
  );
};

export default CockpitHoloMap;
