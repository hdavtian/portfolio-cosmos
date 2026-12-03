import { useCallback, useEffect, useRef, useState } from "react";

/**
 * HD-17: the status line at the top of the window for tools that make
 * something happen a little later: "Star Destroyer approaching" (pulsing)
 * until it arrives, then "Star Destroyer has arrived" in another color for a
 * few seconds, then it fades away. Both lines also go to the ship's log, so
 * the cockpit's terminal shows them.
 *
 * Only some tools announce (the fly-over, calling Mjolnir); switching the
 * patrol and the like don't. One notice at a time: a new one replaces it.
 */

export type ArrivalNoticeStage = "approaching" | "arrived" | "leaving";

export interface ArrivalNoticeState {
  id: number;
  text: string;
  stage: ArrivalNoticeStage;
  /** HD-18: a one-off message's look (no arrival to wait for). */
  tone?: "rejected" | "info";
}

export interface ArrivalWatch {
  /** Shown (and logged) while it's on its way. */
  approaching: string;
  /** Shown (and logged) once it's here. */
  arrived: string;
  /** Polled a few times a second. */
  hasArrived: () => boolean;
  /** False when the thing was called off (the notice just goes). */
  stillComing?: () => boolean;
  /** Give up after this long without arriving (ms). */
  timeoutMs?: number;
}

/** How often to check, the shortest "approaching" (so the change is seen), how long "arrived" stays. */
const POLL_MS = 200;
const MIN_APPROACH_MS = 2000;
const ARRIVED_MS = 4500;
/** Matches the fade in ArrivalNotice.scss. */
const LEAVE_MS = 800;
const DEFAULT_TIMEOUT_MS = 90_000;

export function useArrivalNotice(log: (text: string) => void) {
  const [notice, setNotice] = useState<ArrivalNoticeState | null>(null);
  const nextId = useRef(1);
  const timers = useRef<number[]>([]);
  const logRef = useRef(log);
  useEffect(() => {
    logRef.current = log;
  });

  const clearTimers = () => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
  };
  const later = (ms: number, run: () => void) => {
    timers.current.push(window.setTimeout(run, ms));
  };

  const announce = useCallback((watch: ArrivalWatch) => {
    clearTimers();
    const id = nextId.current++;
    const startedAt = performance.now();
    const timeout = watch.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    setNotice({ id, text: watch.approaching, stage: "approaching" });
    logRef.current(watch.approaching);

    const leave = () => {
      setNotice((current) => (current?.id === id ? { ...current, stage: "leaving" } : current));
      later(LEAVE_MS, () => setNotice((current) => (current?.id === id ? null : current)));
    };
    const check = () => {
      const elapsed = performance.now() - startedAt;
      if (watch.stillComing && !watch.stillComing()) {
        leave();
        return;
      }
      if (elapsed >= MIN_APPROACH_MS && watch.hasArrived()) {
        setNotice({ id, text: watch.arrived, stage: "arrived" });
        logRef.current(watch.arrived);
        later(ARRIVED_MS, leave);
        return;
      }
      if (elapsed >= timeout) {
        leave();
        return;
      }
      later(POLL_MS, check);
    };
    later(POLL_MS, check);
  }, []);

  /**
   * HD-18: a one-off message, shown at once in the "arrived" stage for a few
   * seconds (replacing any notice), then gone. Logged unless told not to.
   */
  const say = useCallback((text: string, tone: "rejected" | "info" = "info", options: { log?: boolean } = {}) => {
    clearTimers();
    const id = nextId.current++;
    setNotice({ id, text, stage: "arrived", tone });
    if (options.log !== false) logRef.current(text);
    later(ARRIVED_MS, () => {
      setNotice((current) => (current?.id === id ? { ...current, stage: "leaving" } : current));
      later(LEAVE_MS, () => setNotice((current) => (current?.id === id ? null : current)));
    });
  }, []);

  useEffect(() => clearTimers, []);

  return { notice, announce, say };
}
