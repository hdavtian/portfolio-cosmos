import { forwardRef } from "react";
import "./TourDurationBar.css";

type TourDurationBarProps = {
  /** Green for the showcase, blue for the Skills lattice. */
  tone?: "green" | "blue";
  /** Showcase peek: warmer while the preview runs. */
  peek?: boolean;
  /** Stacking order; the 3D universe needs it above its HUD. */
  zIndex?: number;
};

/**
 * The auto-tour duration bar along the top of the window. The ref is the
 * fill: the owner's render loop sets `style.transform = scaleX(share)` every
 * frame, so the bar never drifts from the tour's own clock.
 */
export const TourDurationBar = forwardRef<HTMLDivElement, TourDurationBarProps>(
  function TourDurationBar({ tone = "green", peek = false, zIndex }, ref) {
    return (
      <div
        className={`tour-duration${tone === "blue" ? " tour-duration--blue" : ""}`}
        style={zIndex === undefined ? undefined : ({ "--tour-duration-z": zIndex } as React.CSSProperties)}
        aria-hidden="true"
      >
        <div ref={ref} className={`tour-duration__fill${peek ? " is-peek" : ""}`} />
      </div>
    );
  },
);
