import React from "react";
import { createPortal } from "react-dom";
import type { ArrivalNoticeState } from "./useArrivalNotice";
import "./ArrivalNotice.scss";

/**
 * HD-17: the status line at the top of the window ("Star Destroyer
 * approaching" → "Star Destroyer has arrived"). Rendered on the body so it
 * shows over the cockpit too. Read out by screen readers as it changes.
 */
export const ArrivalNotice: React.FC<{ notice: ArrivalNoticeState }> = ({ notice }) =>
  createPortal(
    <div
      className={`arrival-notice is-${notice.stage}${notice.tone ? ` tone-${notice.tone}` : ""}`}
      role="status"
      aria-live="polite"
      data-testid="arrival-notice"
    >
      <span className="arrival-notice__lamp" aria-hidden="true" />
      {notice.text}
    </div>,
    document.body,
  );
