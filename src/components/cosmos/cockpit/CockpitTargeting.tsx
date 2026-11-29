import React, { useEffect, useRef, useState } from "react";
import type { DashcamController } from "../dashcamTV";

/**
 * HD-16: the targeting computer on the navicomputer. While a target is being
 * acquired it shows the universe's own target preview (TargetPreviewTVPanel),
 * mirrored frame by frame from its canvas; once the target is locked and the
 * ship under way, it switches to the flight cam, the same feed the universe's
 * panel shows on its Flight tab. Neither renders the scene a second time.
 *
 * When the trip ends, the flight cam doesn't just cut: the last frame holds,
 * "Arrived" and the destination come up over it, the screen fades slowly to
 * black, and then the card goes back to its idle label.
 */

type Phase = "hidden" | "intro" | "static_pre" | "live_feed" | "outro_terminator" | string;

const TARGET_STATUS: Record<string, string> = {
  hidden: "TARGETING IDLE",
  intro: "ACQUIRING SIGNAL…",
  static_pre: "ACQUIRING SIGNAL…",
  live_feed: "TARGET LOCKED · LIVE",
  outro_terminator: "SIGNAL LOST",
};

const FLIGHT_STATUS: Record<string, string> = {
  intro: "FLIGHT CAM · CONNECTING…",
  static_pre: "FLIGHT CAM · CONNECTING…",
  live_feed: "FLIGHT CAM · LIVE",
  outro_terminator: "FLIGHT CAM · FEED ENDED",
};

// The travel phases in which the flight cam replaces the targeting feed: the
// target is locked and the ship is under way (short hops never reach light
// speed, so cruising counts too).
const FLIGHT_PHASES = new Set(["transit_cruise", "lightspeed_engaged", "arrival_approach"]);

/** The end of a trip on the flight cam: the message, the fade to black, then idle (ms). */
const ARRIVAL_MS = 3600;

interface Props {
  /** The target preview's phase. */
  phase: Phase;
  /** The flight cam's phase. */
  flightPhase?: Phase;
  /** Where the trip is (under way: the flight cam). */
  travelPhase?: string;
  getFlightCam?: () => DashcamController | null;
  /** Where the trip is headed, for the arrival message. */
  destinationLabel?: string | null;
}

const CockpitTargeting: React.FC<Props> = ({
  phase,
  flightPhase = "hidden",
  travelPhase,
  getFlightCam,
  destinationLabel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const flight = !!getFlightCam && flightPhase !== "hidden" && FLIGHT_PHASES.has(travelPhase ?? "");

  // The flight cam just ended: hold its last frame for the arrival (derived
  // from the change in props, during render, as React recommends).
  const [wasFlight, setWasFlight] = useState(flight);
  const [heading, setHeading] = useState<string | null>(destinationLabel ?? null);
  const [ending, setEnding] = useState<{ label: string | null; arrived: boolean } | null>(null);
  if (flight && destinationLabel && destinationLabel !== heading) setHeading(destinationLabel);
  if (wasFlight !== flight) {
    setWasFlight(flight);
    if (wasFlight && !flight) setEnding({ label: heading, arrived: travelPhase === "arrived" });
    if (flight) setEnding(null);
  }
  useEffect(() => {
    if (!ending) return;
    const timer = window.setTimeout(() => setEnding(null), ARRIVAL_MS);
    return () => window.clearTimeout(timer);
  }, [ending]);

  const live = flight || !!ending || phase !== "hidden";

  // Targeting: copy the target preview's canvas each frame.
  useEffect(() => {
    if (!live || flight || ending) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    const copy = () => {
      frame = requestAnimationFrame(copy);
      const source = document.querySelector<HTMLCanvasElement>('canvas[data-cockpit-mirror="targeting"]');
      if (!source || source.width === 0) return;
      if (canvas.width !== source.width || canvas.height !== source.height) {
        canvas.width = source.width;
        canvas.height = source.height;
      }
      ctx.drawImage(source, 0, 0);
    };
    frame = requestAnimationFrame(copy);
    return () => cancelAnimationFrame(frame);
  }, [live, flight, ending]);

  // Flight cam: this canvas becomes one of the feed's screens (on arrival it
  // stops being one, and keeps the last frame it was given).
  useEffect(() => {
    if (!flight) return;
    const canvas = canvasRef.current;
    const cam = getFlightCam?.();
    if (!canvas || !cam) return;
    cam.addDisplay(canvas);
    return () => cam.removeDisplay(canvas);
  }, [flight, getFlightCam]);

  const status = ending
    ? ending.arrived
      ? `ARRIVED${ending.label ? ` · ${ending.label.toUpperCase()}` : ""}`
      : "FLIGHT CAM · FEED ENDED"
    : flight
      ? (FLIGHT_STATUS[flightPhase] ?? "FLIGHT CAM")
      : (TARGET_STATUS[phase] ?? "TARGETING");

  return (
    <div className={`cockpit-targeting${live ? " is-live" : ""}${flight || ending ? " is-flight" : ""}`}>
      <div className="cockpit-targeting__label">{status}</div>
      {live ? (
        <div className="cockpit-targeting__screen">
          {/* Keyed so the switch to the flight cam starts from a fresh canvas;
              the arrival keeps the flight cam's. */}
          <canvas key={flight || ending ? "flight" : "target"} ref={canvasRef} className="cockpit-targeting__feed" />
          {ending && (
            <div className={`cockpit-targeting__arrival${ending.arrived ? " is-arrived" : ""}`} aria-live="polite">
              {ending.arrived && (
                <div className="cockpit-targeting__arrival-text">
                  <span>ARRIVED</span>
                  {ending.label && <b>{ending.label}</b>}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="cockpit-targeting__idle" />
      )}
    </div>
  );
};

export default CockpitTargeting;
