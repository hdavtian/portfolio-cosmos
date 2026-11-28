import React, { useEffect, useRef } from "react";

/**
 * HD-16: the navicomputer's holographic chart. A tilted disc of light with the
 * system standing on it: the sun at the centre, planets, moons and the other
 * destinations on pillars of light at their real bearings (distances
 * log-compressed so the whole system fits), the ship among them. It turns
 * slowly; drag to turn it yourself. The wheel (or + and -) zooms in at the
 * pointer, and zoomed in, dragging moves the chart instead. Hover lights a
 * body; clicking it picks it as the destination (the console engages it).
 *
 * Drawn on a 2D canvas with its own projection rather than a second WebGL
 * renderer: the universe already holds one, and on a busy GPU a second
 * context is what gets dropped.
 */

export interface HoloBody {
  id: string;
  label: string;
  kind: "sun" | "planet" | "moon" | "anchor" | "ship";
  /** World position. */
  x: number;
  y: number;
  z: number;
  /** For a moon, the planet it circles: it's drawn around that planet, enlarged. */
  parentId?: string;
  /** Where clicking it flies, if anywhere. */
  targetId?: string;
  targetType?: "section" | "moon";
}

interface Props {
  getBodies: () => HoloBody[];
  /** Where the ship is headed (or is). */
  currentTarget: string | null;
  /** Picked on the chart, waiting for Engage. */
  pickedTarget: string | null;
  onPick: (targetId: string, targetType: "section" | "moon") => void;
}

const TILT = 0.5; // how far the disc leans toward the viewer (radians from edge-on)
const AUTO_TURN = 0.06; // radians per second
const FRAME_MS = 33;
const HEIGHT: Record<HoloBody["kind"], number> = {
  sun: 26,
  planet: 20,
  anchor: 16,
  moon: 10,
  ship: 8,
};
const DOT: Record<HoloBody["kind"], number> = {
  sun: 7,
  planet: 5,
  anchor: 4,
  moon: 3,
  ship: 3.5,
};
const PICK_PX = 18;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
// Zoomed in past this, dragging moves the chart rather than turning it.
const PAN_FROM = 1.05;
// Moons get their names once zoomed in this far.
const MOON_NAMES_FROM = 2.2;

const CockpitHoloMap: React.FC<Props> = ({
  getBodies,
  currentTarget,
  pickedTarget,
  onPick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Kept in refs so the drawing loop reads the latest without restarting.
  const latest = useRef({ getBodies, currentTarget, pickedTarget, onPick });
  useEffect(() => {
    latest.current = { getBodies, currentTarget, pickedTarget, onPick };
  });
  // `over`: the pointer is on the chart, which then holds still so what's
  // under it can be clicked.
  const view = useRef({
    azimuth: 0.6,
    dragging: false,
    over: false,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    hover: null as string | null,
    // Zoom and pan: screen = centre + (chart - centre) * zoom + pan.
    zoom: 1,
    panX: 0,
    panY: 0,
  });

  /** Zoom by `factor`, keeping the chart point under (x, y) where it is. */
  const zoomAt = (x: number, y: number, factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const v = view.current;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
    const cx = canvas.clientWidth / 2;
    const cy = canvas.clientHeight * 0.58;
    if (next <= MIN_ZOOM) {
      v.zoom = MIN_ZOOM;
      v.panX = 0;
      v.panY = 0;
      return;
    }
    v.panX = x - cx - ((x - cx - v.panX) * next) / v.zoom;
    v.panY = y - cy - ((y - cy - v.panY) * next) / v.zoom;
    v.zoom = next;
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
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      // Over a body, zoom on the foot of its pillar: the dot stays under the
      // pointer (it floats a fixed height above the chart, which a zoom
      // about the pointer itself would carry away).
      let over: (typeof picks.current)[number] | undefined;
      let nearest = PICK_PX;
      for (const pick of picks.current) {
        const d = Math.hypot(pick.x - x, pick.y - y);
        if (d <= nearest) {
          nearest = d;
          over = pick;
        }
      }
      zoomRef.current(
        over?.groundX ?? x,
        over?.groundY ?? y,
        Math.exp(-event.deltaY * 0.0015),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);
  const picks = useRef<
    Array<{
      x: number;
      y: number;
      groundX: number;
      groundY: number;
      body: HoloBody;
    }>
  >([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let frame = 0;
    let lastDraw = 0;
    let lastTime = performance.now();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const v = view.current;
      if (!v.dragging && !v.over && v.zoom < PAN_FROM)
        v.azimuth += AUTO_TURN * dt;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h * 0.58;
      const k = v.zoom;
      const zx = (x: number) => cx + (x - cx) * k + v.panX;
      const zy = (y: number) => cy + (y - cy) * k + v.panY;
      // Room at the sides for the outermost names.
      const radius = Math.min(w * 0.4, (h * 0.5) / Math.sin(TILT));
      const squash = Math.sin(TILT);
      const cos = Math.cos(v.azimuth);
      const sin = Math.sin(v.azimuth);

      const bodies = latest.current.getBodies();
      // The scale comes from the planets and destinations only: their
      // distances from the sun don't change, so the chart holds still when
      // zoomed in (the ship and the orbiting moons would make it swim).
      const far = Math.max(
        1,
        ...bodies
          .filter((b) => b.kind === "planet" || b.kind === "anchor")
          .map((b) => Math.hypot(b.x, b.z)),
      );
      // Log-compressed distance from the sun, so moons near their planet and
      // destinations far out all fit on the disc.
      const scale = far / 40;
      const toDisc = (b: HoloBody) => {
        const d = Math.hypot(b.x, b.z);
        const r =
          d < 1e-6
            ? 0
            : (Math.log10(1 + d / scale) / Math.log10(1 + far / scale)) *
              radius;
        const ux = d < 1e-6 ? 0 : b.x / d;
        const uz = d < 1e-6 ? 0 : b.z / d;
        const px = (ux * cos - uz * sin) * r;
        const pz = (ux * sin + uz * cos) * r;
        return { px, pz };
      };
      // Moons sit close to their planet; at the chart's scale they'd clump
      // into one dot. Each is drawn around its planet instead, at its real
      // bearing, its distance enlarged so they ring the planet.
      const byId = new Map(bodies.map((b) => [b.id, b]));
      const moonReach = new Map<string, number>();
      for (const b of bodies) {
        const parent = b.parentId ? byId.get(b.parentId) : undefined;
        if (!parent) continue;
        const d = Math.hypot(b.x - parent.x, b.z - parent.z);
        moonReach.set(parent.id, Math.max(moonReach.get(parent.id) ?? 0, d));
      }
      const place = (b: HoloBody) => {
        const parent = b.parentId ? byId.get(b.parentId) : undefined;
        let { px, pz } = toDisc(parent ?? b);
        if (parent) {
          const dx = b.x - parent.x;
          const dz = b.z - parent.z;
          const local =
            (Math.hypot(dx, dz) /
              Math.max(1e-6, moonReach.get(parent.id) ?? 1)) *
            radius *
            0.16;
          const a = Math.atan2(dz, dx);
          const ux = Math.cos(a);
          const uz = Math.sin(a);
          px += (ux * cos - uz * sin) * local;
          pz += (ux * sin + uz * cos) * local;
        }
        return { sx: zx(cx + px), sy: zy(cy + pz * squash), depth: pz };
      };

      // The disc: rings and spokes of light.
      ctx.lineWidth = 1;
      for (let i = 1; i <= 4; i += 1) {
        ctx.strokeStyle = `rgba(110, 220, 255, ${0.08 + i * 0.03})`;
        ctx.beginPath();
        ctx.ellipse(
          zx(cx),
          zy(cy),
          ((radius * i) / 4) * k,
          ((radius * i) / 4) * squash * k,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(110, 220, 255, 0.07)";
      for (let i = 0; i < 12; i += 1) {
        const a = v.azimuth + (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(zx(cx), zy(cy));
        ctx.lineTo(
          zx(cx + Math.cos(a) * radius),
          zy(cy + Math.sin(a) * radius * squash),
        );
        ctx.stroke();
      }

      // Bodies, back to front, standing on pillars of light.
      const placed = bodies
        .map((body) => ({ body, ...place(body) }))
        .sort((a, b) => a.depth - b.depth);
      const target = latest.current.currentTarget?.toLowerCase() ?? null;
      const picked = latest.current.pickedTarget?.toLowerCase() ?? null;
      const pulse = 0.55 + 0.45 * Math.sin(now / 220);
      picks.current = [];
      ctx.font = "600 11px Rajdhani, 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      for (const { body, sx, sy } of placed) {
        const top = sy - HEIGHT[body.kind];
        const isTarget =
          !!body.targetId && body.targetId.toLowerCase() === target;
        const isPicked =
          !!body.targetId && body.targetId.toLowerCase() === picked;
        const isHover = v.hover === body.id;
        const lit = isHover || isTarget || isPicked;
        const color =
          body.kind === "ship"
            ? "255, 214, 120"
            : body.kind === "sun"
              ? "255, 190, 90"
              : isPicked
                ? "255, 200, 90"
                : isTarget
                  ? "120, 255, 190"
                  : "130, 225, 255";
        // Shadow on the disc, the pillar, the body.
        ctx.fillStyle = `rgba(${color}, 0.25)`;
        ctx.beginPath();
        ctx.ellipse(
          sx,
          sy,
          DOT[body.kind] * 1.4,
          DOT[body.kind] * 1.4 * squash,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.strokeStyle = `rgba(${color}, 0.35)`;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx, top);
        ctx.stroke();
        ctx.shadowColor = `rgba(${color}, 0.9)`;
        ctx.shadowBlur = lit ? 14 : 8;
        ctx.fillStyle = `rgba(${color}, ${lit ? 1 : 0.85})`;
        ctx.beginPath();
        if (body.kind === "ship") {
          ctx.moveTo(sx, top - 5);
          ctx.lineTo(sx + 4, top + 3);
          ctx.lineTo(sx - 4, top + 3);
          ctx.closePath();
        } else {
          ctx.arc(
            sx,
            top,
            DOT[body.kind] * (isHover ? 1.35 : 1),
            0,
            Math.PI * 2,
          );
        }
        ctx.fill();
        ctx.shadowBlur = 0;
        if (isTarget || isPicked) {
          // Target brackets; a picked destination's pulse until it's engaged.
          const s = DOT[body.kind] + 6 + (isPicked ? pulse * 3 : 0);
          ctx.strokeStyle = `rgba(${color}, ${isPicked ? pulse : 0.95})`;
          ctx.beginPath();
          for (const [dx, dy] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ] as const) {
            ctx.moveTo(sx + dx * s, top + dy * s - dy * 4);
            ctx.lineTo(sx + dx * s, top + dy * s);
            ctx.lineTo(sx + dx * s - dx * 4, top + dy * s);
          }
          ctx.stroke();
        }
        // Names: always for planets and destinations, moons when hovered or targeted.
        if (body.kind !== "moon" || lit || k >= MOON_NAMES_FROM) {
          ctx.fillStyle = `rgba(${color}, ${lit ? 1 : 0.7})`;
          ctx.fillText(
            body.kind === "ship" ? "FALCON" : body.label.toUpperCase(),
            sx,
            top - DOT[body.kind] - 6,
          );
        }
        if (body.targetId)
          picks.current.push({ x: sx, y: top, groundX: sx, groundY: sy, body });
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const pickAt = (event: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    let best: { d: number; body: HoloBody } | null = null;
    for (const pick of picks.current) {
      const d = Math.hypot(pick.x - x, pick.y - y);
      if (d <= PICK_PX && (!best || d < best.d)) best = { d, body: pick.body };
    }
    return best?.body ?? null;
  };

  const zoomButton = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    zoomAt(canvas.clientWidth / 2, canvas.clientHeight * 0.58, factor);
  };

  return (
    <div className="cockpit-holomap-wrap">
      <canvas
        ref={canvasRef}
        className="cockpit-holomap"
        onPointerDown={(event) => {
          view.current.dragging = true;
          view.current.downX = event.clientX;
          view.current.downY = event.clientY;
          view.current.lastX = event.clientX;
          view.current.lastY = event.clientY;
          (event.target as HTMLCanvasElement).setPointerCapture(
            event.pointerId,
          );
        }}
        onPointerMove={(event) => {
          const v = view.current;
          // Moving over the chart holds it still too (not every input sends an
          // "enter" first).
          v.over = true;
          if (v.dragging) {
            if (v.zoom >= PAN_FROM) {
              v.panX += event.clientX - v.lastX;
              v.panY += event.clientY - v.lastY;
            } else {
              v.azimuth += (event.clientX - v.lastX) * 0.01;
            }
            v.lastX = event.clientX;
            v.lastY = event.clientY;
          } else {
            v.hover = pickAt(event)?.id ?? null;
            (event.target as HTMLCanvasElement).style.cursor = v.hover
              ? "pointer"
              : "grab";
          }
        }}
        onPointerUp={(event) => {
          const v = view.current;
          // A drag turns the chart; only a press that stayed put picks a body.
          const moved =
            Math.hypot(event.clientX - v.downX, event.clientY - v.downY) > 4;
          v.dragging = false;
          if (moved) return;
          const body = pickAt(event);
          if (body?.targetId && body.targetType)
            latest.current.onPick(body.targetId, body.targetType);
        }}
        onPointerEnter={() => {
          view.current.over = true;
        }}
        onPointerLeave={() => {
          view.current.over = false;
          view.current.hover = null;
        }}
      />
      <div className="cockpit-holomap__zoom">
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomButton(1.5)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomButton(1 / 1.5)}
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
