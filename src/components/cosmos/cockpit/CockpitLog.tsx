import React, { useEffect, useRef, useState } from "react";

/**
 * HD-16: the ship's log, on the screen in the console between the seats. What
 * the Falcon has done (courses set, light speed, orbits) and what it has seen
 * (the Star Destroyer's patrol, contacts close by), newest at the bottom; and
 * a few things the pilot can do from here (Tools).
 */

export interface CockpitLogEntry {
  id: number;
  /** Local time, HH:MM:SS. */
  time: string;
  text: string;
  kind: "nav" | "orbit" | "contact" | "patrol" | "system";
}

export interface CockpitTool {
  id: string;
  label: string;
  hint: string;
  onRun: () => void;
}

const KIND_LABEL: Record<CockpitLogEntry["kind"], string> = {
  nav: "NAV",
  orbit: "ORB",
  contact: "CON",
  patrol: "SDP",
  system: "SYS",
};

interface Props {
  entries: CockpitLogEntry[];
  tools: CockpitTool[];
  /** Zoomed in: it can be scrolled and clicked. */
  active: boolean;
}

const CockpitLog: React.FC<Props> = ({ entries, tools, active }) => {
  const [tab, setTab] = useState<"log" | "tools">("log");
  const [ran, setRan] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // Newest at the bottom, kept in view as entries arrive.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries.length, tab]);

  useEffect(() => {
    if (!ran) return;
    const timer = window.setTimeout(() => setRan(null), 2200);
    return () => window.clearTimeout(timer);
  }, [ran]);

  const newest = entries[entries.length - 1]?.id;

  return (
    <div className={`cockpit-log${active ? " is-active" : ""}`}>
      <div className="cockpit-log__head">
        <b>SHIP'S LOG</b>
        <div className="cockpit-log__tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "log"} className={tab === "log" ? "is-active" : ""} onClick={() => setTab("log")}>
            Log
          </button>
          <button type="button" role="tab" aria-selected={tab === "tools"} className={tab === "tools" ? "is-active" : ""} onClick={() => setTab("tools")}>
            Tools
          </button>
        </div>
      </div>
      {tab === "log" ? (
        <ol ref={listRef} className="cockpit-log__list" aria-live={active ? "polite" : "off"}>
          {entries.length === 0 && <li className="cockpit-log__empty">No entries yet. Set a course to begin.</li>}
          {entries.map((entry) => (
            <li key={entry.id} className={`cockpit-log__entry is-${entry.kind}${entry.id === newest ? " is-new" : ""}`}>
              <time>{entry.time}</time>
              <span className="cockpit-log__kind">{KIND_LABEL[entry.kind]}</span>
              <span className="cockpit-log__text">{entry.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        <ul className="cockpit-log__tools">
          {tools.map((tool) => (
            <li key={tool.id}>
              <button
                type="button"
                onClick={() => {
                  tool.onRun();
                  setRan(tool.id);
                }}
              >
                {tool.label}
              </button>
              <span>{ran === tool.id ? "Done." : tool.hint}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default CockpitLog;
