import React from "react";
import { createPortal } from "react-dom";
import "./CockpitButton.scss";

/**
 * HD-18: one button for the cockpit, in one place: "Enter cockpit" outside,
 * "Leave cockpit" inside, always at the top right beside Show Console. Inside,
 * it's drawn on the body so it shows over the cockpit at the same spot.
 */

export type CockpitToggleStage = "approach" | "inside" | "leaving" | "gone" | null;

export const describeCockpitBlock = (blockedBy: string | null): string =>
  !blockedBy
    ? "Cockpit view (C)"
    : blockedBy === "loading"
      ? "Cockpit view: available once the universe has loaded"
      : blockedBy === "this destination"
        ? "Cockpit view isn't available right now"
        : `Cockpit view isn't available while exploring ${blockedBy}`;

export const CockpitToggleButton: React.FC<{
  stage: CockpitToggleStage;
  blockedBy: string | null;
  onEnter: () => void;
  onLeave: () => void;
}> = ({ stage, blockedBy, onEnter, onLeave }) => {
  const inside = stage === "approach" || stage === "inside";
  const stepping = stage === "leaving" || stage === "gone";
  const button = (
    <button
      type="button"
      className={`cosmos-cockpit-button${inside || stepping ? " cosmos-cockpit-button--over-cockpit" : ""}${inside ? " is-inside" : ""}`}
      data-testid="cockpit-toggle"
      disabled={stepping || (!inside && !!blockedBy)}
      title={inside ? "Leave cockpit (C)" : describeCockpitBlock(blockedBy)}
      onClick={inside ? onLeave : onEnter}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {inside ? "Leave cockpit" : "Enter cockpit"}
    </button>
  );
  return inside || stepping ? createPortal(button, document.body) : button;
};

export default CockpitToggleButton;
