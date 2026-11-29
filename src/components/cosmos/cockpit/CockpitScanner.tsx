import React, { useEffect, useRef } from "react";
import type { HoloBody } from "./CockpitHoloMap";

/**
 * HD-16: the proximity scanner on the small radar screen beside the Falcon
 * monitor. The ship at the centre, nose up; what's around it as blips at
 * their real bearings (distance log-compressed), each lighting as the sweep
 * passes and fading after, as radar does. A 2D canvas: nothing 3D.
 */

interface Props {
  getBodies: () => HoloBody[];
  /** The ship's heading in the world's x/z plane (radians), so its nose points up. */
  getHeading?: () => number;
}

const SWEEP = 1.4; // radians per second
const FRAME_MS = 40;
/** The Destroyer this close (world units) is a contact: red, named, the screen pulsing. */
const CONTACT_RANGE = 400;

const CockpitScanner: React.FC<Props> = ({ getBodies, getHeading }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ getBodies, getHeading });
  useEffect(() => {
    latest.current = { getBodies, getHeading };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    let lastDraw = 0;
    const started = performance.now();
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#02140a";
      ctx.fillRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h * 0.56;
      const radius = Math.min(w, h) * 0.44;
      const sweep = (((now - started) / 1000) * SWEEP) % (Math.PI * 2);

      // Rings and cross.
      ctx.strokeStyle = "rgba(80, 255, 140, 0.28)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i += 1) {
        ctx.beginPath();
        ctx.arc(cx, cy, (radius * i) / 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy);
      ctx.lineTo(cx + radius, cy);
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.stroke();

      // The sweep and its fading wake.
      const wake = ctx.createConicGradient ? ctx.createConicGradient(sweep - Math.PI / 2 - 1.2, cx, cy) : null;
      if (wake) {
        wake.addColorStop(0, "rgba(80, 255, 140, 0)");
        wake.addColorStop(1.2 / (Math.PI * 2), "rgba(80, 255, 140, 0.35)");
        wake.addColorStop(1.2 / (Math.PI * 2) + 0.001, "rgba(80, 255, 140, 0)");
        ctx.fillStyle = wake;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Blips around the ship.
      const bodies = latest.current.getBodies();
      const ship = bodies.find((body) => body.kind === "ship");
      const destroyer = bodies.find((body) => body.kind === "destroyer");
      const contact =
        ship && destroyer ? Math.hypot(destroyer.x - ship.x, destroyer.y - ship.y, destroyer.z - ship.z) : Infinity;
      const alert = contact < CONTACT_RANGE;
      if (ship) {
        const heading = latest.current.getHeading?.() ?? 0;
        const others = bodies.filter((body) => body.kind !== "ship");
        const far = Math.max(1, ...others.map((b) => Math.hypot(b.x - ship.x, b.z - ship.z)));
        const scale = far / 30;
        ctx.font = "600 10px Rajdhani, sans-serif";
        ctx.textAlign = "center";
        for (const body of others) {
          const dx = body.x - ship.x;
          const dz = body.z - ship.z;
          const d = Math.hypot(dx, dz);
          const r = (Math.log10(1 + d / scale) / Math.log10(1 + far / scale)) * radius;
          // Bearing relative to the nose; the nose points up the screen.
          const bearing = Math.atan2(dx, -dz) - heading;
          const bx = cx + Math.sin(bearing) * r;
          const by = cy - Math.cos(bearing) * r;
          // Brightest just after the sweep passes, fading round the circle.
          const screenAngle = (Math.atan2(by - cy, bx - cx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
          const since = (sweep - screenAngle + Math.PI * 2) % (Math.PI * 2);
          const glow = 0.25 + 0.75 * Math.max(0, 1 - since / (Math.PI * 1.4));
          const hostile = alert && body.kind === "destroyer";
          ctx.fillStyle = hostile ? `rgba(255, 90, 70, ${0.55 + 0.45 * glow})` : `rgba(120, 255, 170, ${glow})`;
          ctx.shadowColor = hostile ? "rgba(255, 70, 50, 0.95)" : "rgba(80, 255, 140, 0.9)";
          ctx.shadowBlur = 6 * glow;
          ctx.beginPath();
          ctx.arc(bx, by, body.kind === "moon" ? 2 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          if (body.kind !== "moon" && glow > 0.6) ctx.fillText(body.label.toUpperCase(), bx, by - 7);
        }
      }
      // The ship at the centre, nose up.
      ctx.fillStyle = "rgba(255, 220, 130, 0.95)";
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6);
      ctx.lineTo(cx + 4.5, cy + 4);
      ctx.lineTo(cx - 4.5, cy + 4);
      ctx.closePath();
      ctx.fill();
      // Title.
      ctx.fillStyle = "rgba(120, 255, 170, 0.75)";
      ctx.font = "700 11px Rajdhani, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("PROXIMITY", 10, 16);

      // A contact: the Destroyer close by. Named, its range, the edge pulsing.
      if (alert) {
        const pulse = 0.5 + 0.5 * Math.sin(((now - started) / 1000) * Math.PI * 2 * 0.8);
        ctx.strokeStyle = `rgba(255, 80, 60, ${0.35 + 0.5 * pulse})`;
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
        ctx.fillStyle = `rgba(255, 120, 100, ${0.75 + 0.25 * pulse})`;
        ctx.font = "700 12px Rajdhani, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("CONTACT · STAR DESTROYER", w / 2, h - 30);
        ctx.font = "600 11px Rajdhani, sans-serif";
        ctx.fillText(`${Math.round(contact).toLocaleString("en-US")}u`, w / 2, h - 15);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return <canvas ref={canvasRef} className="cockpit-scanner" />;
};

export default CockpitScanner;
