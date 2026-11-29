import React, { useEffect, useRef, useState } from "react";

/**
 * HD-16: the navicomputer chart's navigation panel. Jog bars move the view
 * along the world's X, Y (height) and Z axes: drag the handle away from the
 * middle and the view keeps moving that way, faster the farther it's dragged,
 * and the handle springs back on release. Turn buttons orbit and tilt (a click
 * nudges 15 degrees, holding turns smoothly). Named views as in Rhino: Top,
 * Front, Right, Persp, and the whole system. The axes' colors match the gizmo
 * drawn on the chart. How it all works sits behind a "?", closed by default.
 */

export type JogAxis = "x" | "y" | "z";
export type NamedView = "top" | "front" | "right" | "persp";

interface Props {
  /** A jog bar's deflection, -1..1 (0 when released). */
  onJog: (axis: JogAxis, value: number) => void;
  /** A click on a turn button: nudge by these angles (radians). */
  onNudge: (azimuth: number, elevation: number) => void;
  /** Holding a turn button: turn at these rates (radians per second); 0, 0 to stop. */
  onTurnHold: (azimuth: number, elevation: number) => void;
  /** Turn so 000 degrees faces away from you. */
  onFaceNorth: () => void;
  onView: (view: NamedView) => void;
  onFit: () => void;
}

const AXES: Array<{ axis: JogAxis; label: string; hint: string }> = [
  { axis: "x", label: "X", hint: "Move along X (270° to 090°)" },
  { axis: "y", label: "Y", hint: "Move along Y (height)" },
  { axis: "z", label: "Z", hint: "Move along Z (180° to 000°)" },
];

const NUDGE = Math.PI / 12; // 15 degrees
const HOLD_RATE = Math.PI / 3; // 60 degrees a second
const HOLD_AFTER_MS = 320;

const JogBar: React.FC<{
  axis: JogAxis;
  label: string;
  hint: string;
  onJog: Props["onJog"];
}> = ({ axis, label, hint, onJog }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(0);
  const set = (next: number) => {
    setValue(next);
    onJog(axis, next);
  };
  const fromPointer = (event: React.PointerEvent) => {
    const rect = trackRef.current!.getBoundingClientRect();
    const half = rect.width / 2;
    return Math.max(
      -1,
      Math.min(1, (event.clientX - (rect.left + half)) / half),
    );
  };
  return (
    <div className={`cockpit-chartnav__jog is-${axis}`} title={hint}>
      <span className="cockpit-chartnav__axis">{label}</span>
      <div
        ref={trackRef}
        className="cockpit-chartnav__track"
        role="slider"
        aria-label={hint}
        aria-valuemin={-1}
        aria-valuemax={1}
        aria-valuenow={Math.round(value * 100) / 100}
        tabIndex={0}
        onPointerDown={(event) => {
          event.stopPropagation();
          (event.currentTarget as HTMLDivElement).setPointerCapture(
            event.pointerId,
          );
          set(fromPointer(event));
        }}
        onPointerMove={(event) => {
          if (
            (event.currentTarget as HTMLDivElement).hasPointerCapture(
              event.pointerId,
            )
          )
            set(fromPointer(event));
        }}
        onPointerUp={() => set(0)}
        onPointerCancel={() => set(0)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            set(event.key === "ArrowLeft" ? -0.5 : 0.5);
          }
        }}
        onKeyUp={() => set(0)}
      >
        <span className="cockpit-chartnav__center" aria-hidden="true" />
        <span
          className={`cockpit-chartnav__handle${value !== 0 ? " is-active" : ""}`}
          style={{ left: `${50 + value * 50}%` }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
};

const CockpitChartControls: React.FC<Props> = ({
  onJog,
  onNudge,
  onTurnHold,
  onFaceNorth,
  onView,
  onFit,
}) => {
  const [help, setHelp] = useState(false);
  const holdTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (holdTimer.current) window.clearTimeout(holdTimer.current);
    },
    [],
  );

  /** A turn button: a click nudges, holding turns smoothly. */
  const turnButton = (
    label: string,
    hint: string,
    azimuth: number,
    elevation: number,
    className: string,
  ) => (
    <button
      type="button"
      className={`cockpit-chartnav__turn ${className}`}
      title={hint}
      aria-label={hint}
      onPointerDown={(event) => {
        event.stopPropagation();
        onNudge(azimuth * NUDGE, elevation * NUDGE);
        holdTimer.current = window.setTimeout(
          () => onTurnHold(azimuth * HOLD_RATE, elevation * HOLD_RATE),
          HOLD_AFTER_MS,
        );
      }}
      onPointerUp={() => {
        if (holdTimer.current) window.clearTimeout(holdTimer.current);
        onTurnHold(0, 0);
      }}
      onPointerLeave={() => {
        if (holdTimer.current) window.clearTimeout(holdTimer.current);
        onTurnHold(0, 0);
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      className="cockpit-chartnav"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="cockpit-chartnav__head">
        <span>MOVE</span>
        <span>TURN</span>
        <button
          type="button"
          className={`cockpit-chartnav__help-toggle${help ? " is-open" : ""}`}
          aria-expanded={help}
          aria-label={
            help
              ? "Hide how to move around the chart"
              : "Show how to move around the chart"
          }
          title={help ? "Hide help" : "How to move around the chart"}
          onClick={() => setHelp((open) => !open)}
        >
          ?
        </button>
      </div>
      <div className="cockpit-chartnav__body">
        <div className="cockpit-chartnav__jogs">
          {AXES.map((a) => (
            <JogBar key={a.axis} {...a} onJog={onJog} />
          ))}
        </div>
        <div className="cockpit-chartnav__pad">
          {turnButton("▲", "Tilt up", 0, 1, "is-up")}
          {turnButton("◀", "Turn left", 1, 0, "is-left")}
          <button
            type="button"
            className="cockpit-chartnav__turn is-north"
            title="Face 000°"
            aria-label="Turn so 000 degrees faces away from you"
            onClick={onFaceNorth}
          >
            ⟲
          </button>
          {turnButton("▶", "Turn right", -1, 0, "is-right")}
          {turnButton("▼", "Tilt down", 0, -1, "is-down")}
        </div>
      </div>
      <div className="cockpit-chartnav__views">
        {(["top", "front", "right", "persp"] as const).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onView(name)}
            title={`${name[0].toUpperCase()}${name.slice(1)} view`}
          >
            {name === "persp"
              ? "Persp"
              : `${name[0].toUpperCase()}${name.slice(1)}`}
          </button>
        ))}
        <button
          type="button"
          className="is-reset"
          onClick={onFit}
          title="Reset: back to the whole system"
        >
          Reset
        </button>
      </div>
      {help && (
        <div className="cockpit-chartnav__help" role="note">
          <p>
            <b>Mouse</b>
          </p>
          <ul>
            <li>
              <b>Wheel</b>: zoom toward the pointer (over a body, onto it)
            </li>
            <li>
              <b>Drag</b> (left or right button): turn and tilt
            </li>
            <li>
              <b>Middle-drag</b> or <b>Shift + drag</b>: slide the view
            </li>
            <li>
              <b>Click a body</b>: set it as the destination, then Engage
            </li>
          </ul>
          <p>
            <b>Panel</b>
          </p>
          <ul>
            <li>
              <b>X / Y / Z bars</b>: drag the handle away from the middle to
              keep moving that way; the farther, the faster. Colors match the
              axes in the corner gizmo; Y is height.
            </li>
            <li>
              <b>Arrows</b>: a click turns 15°, holding turns smoothly; <b>⟲</b>{" "}
              faces 000°.
            </li>
            <li>
              <b>Top / Front / Right / Persp</b>: standard views; <b>Reset</b>{" "}
              goes back to the whole system.
            </li>
          </ul>
        </div>
      )}
    </div>
  );
};

export default CockpitChartControls;
