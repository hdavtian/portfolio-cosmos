import React, { useEffect, useRef } from "react";

/**
 * HD-16: the targeting computer on the navicomputer. The universe's own
 * target preview (TargetPreviewTVPanel) keeps rendering while the cockpit is
 * open, just out of sight; this mirrors its canvas frame by frame, so there
 * is no second render of the scene and no tug of war over which canvas the
 * preview draws into.
 */

type Phase = "hidden" | "intro" | "static_pre" | "live_feed" | "outro_terminator" | string;

const STATUS: Record<string, string> = {
  hidden: "TARGETING IDLE",
  intro: "ACQUIRING SIGNAL…",
  static_pre: "ACQUIRING SIGNAL…",
  live_feed: "TARGET LOCKED · LIVE",
  outro_terminator: "SIGNAL LOST",
};

const CockpitTargeting: React.FC<{ phase: Phase }> = ({ phase }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = phase !== "hidden";

  useEffect(() => {
    if (!live) return;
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
  }, [live]);

  return (
    <div className={`cockpit-targeting${live ? " is-live" : ""}`}>
      <div className="cockpit-targeting__label">{STATUS[phase] ?? "TARGETING"}</div>
      {live ? <canvas ref={canvasRef} className="cockpit-targeting__feed" /> : <div className="cockpit-targeting__idle" />}
    </div>
  );
};

export default CockpitTargeting;
