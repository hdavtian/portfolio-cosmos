import React, { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { CHART_MAX_H, CHART_MAX_W, registerHoloDisplay } from "./holoChart3D";

/**
 * HD-16: the viewer, on the small screen beside the Falcon monitor. From
 * across the cockpit that screen is the proximity radar; zoomed into, it
 * becomes a long-range camera you point with buttons: the Falcon itself, the
 * Star Destroyer, the moon you're orbiting, the sun, any planet or moon.
 * Drag turns around the subject, the wheel zooms; left alone it turns slowly.
 *
 * Unlike the navicomputer chart this draws the universe itself a second time,
 * so it is careful: it draws only while zoomed into (this component is
 * mounted only then), at most 640×480 at 30 fps, without the bloom passes,
 * and through the universe's own renderer (holoChart3D's corner, copied on
 * the GPU; no second WebGL context and no pixel read-back).
 */

export interface ViewerSubject {
  id: string;
  label: string;
  kind: "self" | "destroyer" | "mjolnir" | "here" | "sun" | "planet" | "moon" | "anchor";
  getObject: () => THREE.Object3D | null;
  /** Its size, where measuring the object would mislead (a glow around it, a moving part). */
  radius?: number;
  /** Something to do to it from here (Mjolnir: try to lift it); returns what happened. */
  action?: { label: string; run: () => string };
  /** False while it can't be seen (the Destroyer parked off the map). */
  available?: () => boolean;
  /** Shown when unavailable. */
  unavailableNote?: string;
}

export interface ViewerProps {
  getScene: () => THREE.Scene | null;
  getMainCamera: () => THREE.PerspectiveCamera | null;
  /** The Falcon: hidden from the pilot's seat, shown to the viewer's camera. */
  getShip: () => THREE.Object3D | null;
  getSubjects: () => ViewerSubject[];
}

const MAX_W = Math.min(640, CHART_MAX_W);
const MAX_H = Math.min(480, CHART_MAX_H);
// 30 fps, with slack so it keeps every other frame of a 60 Hz loop.
const FRAME_MS = 30;
const AUTO_TURN = 0.12; // radians per second, when left alone
const IDLE_MS = 6000; // left alone this long, it starts turning again
const MIN_ZOOM = 1.25; // camera distance in subject radii
const MAX_ZOOM = 14;
const MIN_ELEVATION = -1.35;
const MAX_ELEVATION = 1.35;

const DEFAULT_ZOOM: Record<ViewerSubject["kind"], number> = {
  self: 1.9,
  destroyer: 1.9,
  mjolnir: 2.4,
  anchor: 2.2,
  here: 2.8,
  sun: 3.6,
  planet: 3,
  moon: 3,
};

const PRIMARY: Array<ViewerSubject["kind"]> = ["self", "destroyer", "mjolnir", "here", "sun"];

/** A subject's size, measured once (models don't change size). */
const radiusCache = new WeakMap<THREE.Object3D, number>();
const box = new THREE.Box3();
const sphere = new THREE.Sphere();
function radiusOf(object: THREE.Object3D) {
  const cached = radiusCache.get(object);
  if (cached) return cached;
  // A planet, moon or the sun: its own sphere (the sun's halo sprites are
  // children, and much larger than the sun).
  const mesh = object as THREE.Mesh;
  if (mesh.isMesh && mesh.geometry) {
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const scale = mesh.getWorldScale(new THREE.Vector3());
    const radius = (mesh.geometry.boundingSphere?.radius ?? 10) * Math.max(scale.x, scale.y, scale.z);
    radiusCache.set(object, Math.max(0.5, radius));
    return Math.max(0.5, radius);
  }
  const wasVisible = object.visible;
  object.visible = true;
  box.setFromObject(object);
  object.visible = wasVisible;
  const radius = box.isEmpty() ? 10 : Math.max(0.5, box.getBoundingSphere(sphere).radius);
  radiusCache.set(object, radius);
  return radius;
}

const CockpitViewer: React.FC<ViewerProps & { style?: React.CSSProperties }> = ({
  getScene,
  getMainCamera,
  getShip,
  getSubjects,
  style,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [subjects, setSubjects] = useState<ViewerSubject[]>(() => getSubjects());
  const [subjectId, setSubjectId] = useState<string>(
    () => (subjects.find((s) => s.kind === "here") ?? subjects.find((s) => s.kind === "self") ?? subjects[0])?.id ?? "",
  );
  const [othersOpen, setOthersOpen] = useState(false);
  const [readout, setReadout] = useState<{ distance: number | null; unavailable: string | null }>({
    distance: null,
    unavailable: null,
  });
  const [blink, setBlink] = useState(0);
  // What the subject's action did, shown for a moment.
  const [actionNote, setActionNote] = useState<string | null>(null);
  useEffect(() => {
    if (!actionNote) return;
    const timer = window.setTimeout(() => setActionNote(null), 2600);
    return () => window.clearTimeout(timer);
  }, [actionNote]);

  const latest = useRef({ getScene, getMainCamera, getShip, subjects, subjectId });
  useEffect(() => {
    latest.current = { getScene, getMainCamera, getShip, subjects, subjectId };
  });
  // The orbit around the subject.
  const view = useRef({ azimuth: 0.7, elevation: 0.22, zoom: 2.6 });
  const touchedAt = useRef(-Infinity);
  const clock = useRef(0);

  // The list can grow while we look (the Destroyer arrives, a moon is reached).
  useEffect(() => {
    const timer = window.setInterval(() => setSubjects(getSubjects()), 2000);
    return () => window.clearInterval(timer);
  }, [getSubjects]);

  const pick = useCallback((id: string) => {
    const subject = latest.current.subjects.find((s) => s.id === id);
    view.current = {
      azimuth: view.current.azimuth,
      elevation: 0.22,
      zoom: subject ? DEFAULT_ZOOM[subject.kind] : 3,
    };
    setSubjectId(id);
    setOthersOpen(false);
    setActionNote(null);
    setBlink((n) => n + 1);
  }, []);

  // Drawing, through the universe's renderer.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 1e7);
    const fill = new THREE.AmbientLight(0xffffff, 0.35);
    const target = new THREE.Vector3();
    const ship = new THREE.Vector3();
    let lastDraw = 0;
    let lastTime = performance.now();
    let lastReadout = 0;
    let shownUnavailable: string | null = null;

    const unregister = registerHoloDisplay({
      draw(renderer, now) {
        if (now - lastDraw < FRAME_MS) return;
        const cssW = canvas.clientWidth;
        const cssH = canvas.clientHeight;
        if (cssW < 4 || cssH < 4) return;
        lastDraw = now;
        clock.current = now;
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;

        const { getScene: sceneNow, getMainCamera: mainNow, getShip: shipNow, subjects: list, subjectId: id } =
          latest.current;
        const scene = sceneNow();
        const subject = list.find((s) => s.id === id);
        const object = subject?.getObject() ?? null;
        const unavailable =
          !scene || !subject || !object || (subject.available && !subject.available())
            ? (subject?.unavailableNote ?? "NO SIGNAL")
            : null;
        const falcon = shipNow();

        if (now - lastReadout > 250 || unavailable !== shownUnavailable) {
          lastReadout = now;
          shownUnavailable = unavailable;
          let distance: number | null = null;
          if (!unavailable && object && falcon && subject?.kind !== "self") {
            object.getWorldPosition(target);
            falcon.getWorldPosition(ship);
            distance = target.distanceTo(ship);
          }
          setReadout((r) => (r.distance === distance && r.unavailable === unavailable ? r : { distance, unavailable }));
        }
        if (unavailable || !scene || !object) {
          ctx.fillStyle = "#020b13";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          return;
        }

        // Left alone, it turns slowly.
        if (now - touchedAt.current > IDLE_MS) view.current.azimuth += AUTO_TURN * dt;

        const fit = Math.min(1, MAX_W / cssW, MAX_H / cssH);
        const w = Math.max(1, Math.floor(cssW * fit));
        const h = Math.max(1, Math.floor(cssH * fit));
        const radius = subject?.radius ?? radiusOf(object);
        const v = view.current;
        const distance = radius * v.zoom;
        object.getWorldPosition(target);
        camera.position.set(
          target.x + distance * Math.cos(v.elevation) * Math.sin(v.azimuth),
          target.y + distance * Math.sin(v.elevation),
          target.z + distance * Math.cos(v.elevation) * Math.cos(v.azimuth),
        );
        camera.lookAt(target);
        camera.aspect = w / h;
        const main = mainNow();
        camera.near = Math.max(0.05, distance * 0.002);
        camera.far = Math.max(main?.far ?? 1e7, distance * 4);
        if (main) camera.layers.mask = main.layers.mask;
        camera.updateProjectionMatrix();

        // The Falcon shows to this camera even though the pilot can't see it.
        const shipWasVisible = falcon?.visible ?? true;
        if (falcon) falcon.visible = true;
        scene.add(fill);
        renderer.setViewport(0, 0, w, h);
        renderer.setScissor(0, 0, w, h);
        renderer.setScissorTest(true);
        renderer.setClearColor(0x000000, 1);
        renderer.clear();
        renderer.render(scene, camera);
        scene.remove(fill);
        if (falcon) falcon.visible = shipWasVisible;

        const ratio = renderer.getPixelRatio();
        const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
        const sw = Math.round(w * ratio);
        const sh = Math.round(h * ratio);
        if (canvas.width !== sw || canvas.height !== sh) {
          canvas.width = sw;
          canvas.height = sh;
        }
        ctx.drawImage(renderer.domElement, 0, buffer.y - sh, sw, sh, 0, 0, sw, sh);
      },
    });
    return () => {
      unregister();
      fill.dispose();
    };
  }, []);

  // Drag turns around the subject; the wheel zooms.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let drag: { x: number; y: number; id: number } | null = null;
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
      canvas.setPointerCapture(event.pointerId);
      touchedAt.current = clock.current || performance.now();
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const v = view.current;
      v.azimuth -= (event.clientX - drag.x) * 0.008;
      v.elevation = THREE.MathUtils.clamp(v.elevation + (event.clientY - drag.y) * 0.006, MIN_ELEVATION, MAX_ELEVATION);
      drag.x = event.clientX;
      drag.y = event.clientY;
      touchedAt.current = clock.current;
    };
    const up = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.id) drag = null;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const v = view.current;
      v.zoom = THREE.MathUtils.clamp(v.zoom * Math.exp(event.deltaY * 0.0012), MIN_ZOOM, MAX_ZOOM);
      touchedAt.current = clock.current;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
    };
  }, []);

  const zoomBy = (factor: number) => {
    const v = view.current;
    v.zoom = THREE.MathUtils.clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    touchedAt.current = clock.current;
  };

  const subject = subjects.find((s) => s.id === subjectId);
  const primary = PRIMARY.map((kind) => subjects.find((s) => s.kind === kind)).filter(
    (s): s is ViewerSubject => !!s,
  );
  const others = subjects.filter((s) => !PRIMARY.includes(s.kind));
  const otherActive = others.some((s) => s.id === subjectId);

  return (
    <div className="cockpit-viewer" style={style}>
      <div className="cockpit-viewer__head">
        <span className="cockpit-viewer__title">VIEWER</span>
        <b>{subject?.label.toUpperCase() ?? "—"}</b>
        <span className="cockpit-viewer__range">
          {readout.unavailable
            ? ""
            : readout.distance !== null
              ? `${Math.round(readout.distance).toLocaleString("en-US")}u from the Falcon`
              : "LIVE"}
        </span>
      </div>
      <div className="cockpit-viewer__screen">
        <canvas ref={canvasRef} className="cockpit-viewer__feed" />
        <div key={blink} className="cockpit-viewer__blink" aria-hidden="true" />
        {readout.unavailable && <div className="cockpit-viewer__nosignal">{readout.unavailable}</div>}
        {subject?.action && !readout.unavailable && (
          <div className="cockpit-viewer__action">
            <button type="button" onClick={() => setActionNote(subject.action!.run())}>
              {subject.action.label}
            </button>
            {actionNote && <span>{actionNote}</span>}
          </div>
        )}
        <div className="cockpit-viewer__zoom">
          <button type="button" title="Closer" onClick={() => zoomBy(0.8)}>
            +
          </button>
          <button type="button" title="Farther" onClick={() => zoomBy(1.25)}>
            −
          </button>
        </div>
        {othersOpen && (
          <div className="cockpit-viewer__others" role="menu">
            {others.map((s) => (
              <button
                key={s.id}
                type="button"
                role="menuitem"
                className={s.id === subjectId ? "is-active" : ""}
                onClick={() => pick(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="cockpit-viewer__buttons">
        {primary.map((s) => (
          <button
            key={s.id}
            type="button"
            className={s.id === subjectId ? "is-active" : ""}
            onClick={() => pick(s.id)}
          >
            {s.label}
          </button>
        ))}
        {others.length > 0 && (
          <button
            type="button"
            className={otherActive || othersOpen ? "is-active" : ""}
            aria-expanded={othersOpen}
            onClick={() => setOthersOpen((open) => !open)}
          >
            {otherActive ? subject?.label : "Places"} ▾
          </button>
        )}
      </div>
    </div>
  );
};

export default CockpitViewer;
