import React from "react";
import type { CockpitScreen } from "./cockpitRoute";

/** A shortcut's destination: a screen, or the windshield ("front"). */
export type ShortcutTarget = CockpitScreen | "front";
import "./CockpitShortcuts.scss";

/**
 * HD-19: a row of shortcut buttons in the cockpit's lower right, one per
 * screen, and one for the view out of the window. Each one is lit (something new there), muted (seen; still works),
 * or "you are here". Clicking walks the camera to that screen the way a
 * pilot would, unless "Skip transitions" is checked, when it glides straight
 * there.
 */

export type ShortcutState = "lit" | "muted" | "here";

export interface CockpitShortcut {
  id: ShortcutTarget;
  label: string;
  /** What it's for, in the hint; and, when lit, what's new. */
  hint: string;
  state: ShortcutState;
}

interface Props {
  shortcuts: CockpitShortcut[];
  /** The screen being walked to, while the walk plays. */
  going: ShortcutTarget | null;
  onPick: (id: ShortcutTarget) => void;
  skipTransitions: boolean;
  onSkipTransitions: (skip: boolean) => void;
  hidden?: boolean;
}

const ICONS: Record<ShortcutTarget, React.ReactNode> = {
  // The windshield's arch, looking out.
  front: (
    <>
      <path d="M3.5 18.5V12a8.5 8.5 0 0 1 17 0v6.5z" />
      <path d="M12 3.5v15M3.8 13h16.4" />
    </>
  ),
  // A monitor on its stand.
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="11" rx="1.5" />
      <path d="M9 19.5h6M12 15.5v4M7 8.5h6M7 11.5h9" />
    </>
  ),
  // The viewer's lens.
  scanner: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  // A chart's compass rose.
  navmonitor: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M14.5 9.5l-1.8 4.6-3.2.4 1.8-4.6z" />
    </>
  ),
  // The log's lines.
  console: (
    <>
      <rect x="4.5" y="3.5" width="15" height="17" rx="1.5" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
};

const CockpitShortcuts: React.FC<Props> = ({ shortcuts, going, onPick, skipTransitions, onSkipTransitions, hidden }) => (
  <div className={`cockpit-shortcuts${hidden ? " is-hidden" : ""}`} data-testid="cockpit-shortcuts">
    <div className="cockpit-shortcuts__row" role="toolbar" aria-label="Cockpit screens">
      {shortcuts.map((shortcut) => {
        const here = shortcut.state === "here";
        return (
          <button
            key={shortcut.id}
            type="button"
            className={`cockpit-shortcut is-${shortcut.state}${going === shortcut.id ? " is-going" : ""}`}
            data-shortcut={shortcut.id}
            data-state={shortcut.state}
            aria-label={`${shortcut.label}${here ? " (you are here)" : ""}`}
            aria-current={here ? "location" : undefined}
            onClick={() => onPick(shortcut.id)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {ICONS[shortcut.id]}
            </svg>
            <span className="cockpit-shortcut__hint" role="tooltip">
              <b>{shortcut.label}</b>
              <i>{here ? "You are here" : shortcut.hint}</i>
            </span>
          </button>
        );
      })}
    </div>
    <label className="cockpit-shortcuts__skip">
      <input type="checkbox" checked={skipTransitions} onChange={(event) => onSkipTransitions(event.target.checked)} />
      Skip transitions
    </label>
  </div>
);

export default CockpitShortcuts;
