import { useEffect, useRef, useState } from "react";
import type { CockpitLogEntry } from "./CockpitLog";
import type { HoloBody } from "./CockpitHoloMap";

/**
 * HD-16: the ship's log as the cockpit shows it. The universe's own log is
 * mostly for developers (camera traces, debug channels, tool calls), so only
 * its flight events come through; the cockpit adds what it sees itself: the
 * Star Destroyer's patrol, moving from one thing to the next, contacts (the
 * Destroyer or Mjolnir close by, then gone), and what Mjolnir does while
 * it's near. Kept for the whole visit, so it
 * records while you look elsewhere.
 */

export interface ShipLogLike {
  id: number;
  text: string;
  timestamp: string;
}

const FLIGHT_EVENTS: Array<[RegExp, CockpitLogEntry["kind"]]> = [
  [/^Setting course for /, "nav"],
  [/^Lightspeed engaged/, "nav"],
  [/^Navigation ready/, "nav"],
  [/^Stable orbit established/, "orbit"],
  [/^Orbit departed/, "orbit"],
  [/^Departing orbit/, "orbit"],
  [/^Orbit hold/, "orbit"],
  [/^Systems online/, "system"],
  // HD-17: the status line's "approaching / has arrived" (from the ship's tools).
  [/^(Star Destroyer|Mjolnir) (approaching|has arrived)$/, "contact"],
];

/** Within this (world units) a vessel is a contact; it's lost past the second. */
const CONTACT_RANGE = 400;
const CONTACT_LOST = 460;
const CONTACT_NAMES: Partial<Record<HoloBody["kind"], string>> = {
  destroyer: "Star Destroyer",
  mjolnir: "unidentified object (Mjolnir)",
};
const MAX_ENTRIES = 200;

const clock = () =>
  new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function useCockpitLog(options: {
  shipLogs?: ShipLogLike[];
  patrol?: { on: boolean; describe: () => string };
  getBodies?: () => HoloBody[];
  /** Mjolnir: what it's doing (logged while it's near). */
  mjolnir?: { describe: () => string };
}) {
  const { shipLogs, patrol, getBodies, mjolnir } = options;
  const [entries, setEntries] = useState<CockpitLogEntry[]>([]);
  // HD-19: the vessels in contact now ("destroyer,mjolnir"), for the viewer's shortcut.
  const [contacts, setContacts] = useState("");
  const nextId = useRef(1);
  const seenShipLog = useRef(new Set<number>());

  const add = (text: string, kind: CockpitLogEntry["kind"], time = clock()) => {
    const entry: CockpitLogEntry = { id: nextId.current++, time, text, kind };
    setEntries((list) => [...list, entry].slice(-MAX_ENTRIES));
  };
  const addRef = useRef(add);
  useEffect(() => {
    addRef.current = add;
  });

  // The universe's flight events (those from before the cockpit opened too).
  useEffect(() => {
    for (const log of shipLogs ?? []) {
      if (seenShipLog.current.has(log.id)) continue;
      seenShipLog.current.add(log.id);
      const match = FLIGHT_EVENTS.find(([pattern]) => pattern.test(log.text));
      if (match) addRef.current(log.text.replace(/\s+—\s+/g, " · "), match[1], log.timestamp);
    }
  }, [shipLogs]);

  // The patrol: switched on or off, and each new thing it does.
  const patrolOn = patrol?.on ?? false;
  const wasOn = useRef<boolean | null>(null);
  useEffect(() => {
    if (wasOn.current !== null && wasOn.current !== patrolOn) {
      addRef.current(patrolOn ? "Destroyer patrol on" : "Destroyer patrol off", "patrol");
    }
    wasOn.current = patrolOn;
  }, [patrolOn]);
  const latest = useRef({ patrol, getBodies, mjolnir });
  useEffect(() => {
    latest.current = { patrol, getBodies, mjolnir };
  });
  useEffect(() => {
    let lastDoing = "";
    let lastHammer = "";
    const inContact = new Set<string>();
    const timer = window.setInterval(() => {
      const { patrol: p, getBodies: bodiesNow, mjolnir: hammer } = latest.current;
      if (p?.on) {
        const doing = p.describe();
        if (doing && doing !== lastDoing && doing !== "Patrol off" && doing !== "Starting patrol") {
          addRef.current(`Destroyer: ${doing}`, "patrol");
        }
        lastDoing = doing;
      } else {
        lastDoing = "";
      }
      const bodies = bodiesNow?.() ?? [];
      const ship = bodies.find((body) => body.kind === "ship");
      for (const [kind, name] of Object.entries(CONTACT_NAMES) as Array<[HoloBody["kind"], string]>) {
        const vessel = bodies.find((body) => body.kind === kind);
        const distance =
          ship && vessel ? Math.hypot(vessel.x - ship.x, vessel.y - ship.y, vessel.z - ship.z) : Infinity;
        if (!inContact.has(kind) && distance < CONTACT_RANGE) {
          inContact.add(kind);
          addRef.current(`Contact: ${name} at ${Math.round(distance).toLocaleString("en-US")}u`, "contact");
        } else if (inContact.has(kind) && distance > CONTACT_LOST) {
          inContact.delete(kind);
          addRef.current(`Contact lost: ${name}`, "contact");
        }
      }
      const inContactNow = [...inContact].sort().join(",");
      setContacts((current) => (current === inContactNow ? current : inContactNow));
      // Mjolnir's moves, while it's near enough to see.
      if (hammer && inContact.has("mjolnir")) {
        const doing = hammer.describe();
        if (doing !== lastHammer && doing !== "Wandering") addRef.current(`Mjolnir: ${doing}`, "contact");
        lastHammer = doing;
      } else {
        lastHammer = "";
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return { entries, contacts, add: (text: string, kind: CockpitLogEntry["kind"]) => addRef.current(text, kind) };
}
