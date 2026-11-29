import React, { useEffect, useRef, useState } from "react";
import {
  getRecentOnScreenMessages,
  subscribeOnScreenMessages,
  subscribeOnScreenTelemetry,
  type OnScreenMessage,
  type OnScreenTelemetry,
} from "../../ui/onScreenMessaging";

/**
 * HD-16: the travel messages and readouts, projected onto the windshield.
 * The same feed as the third-person view's centre box (onScreenMessaging):
 * the latest message, the destination, the distance counting down and the
 * speed, styled as light on glass. Each new message flickers in; it fades out
 * when there's nothing to say.
 */

// How long a message stays after its own duration has passed, if nothing replaces it.
const MESSAGE_LINGER_MS = 600;
const DESTINATION_PATTERN = /setting destination to "([^"]+)"/i;

interface Props {
  style: React.CSSProperties;
  /** Away from the windshield (the walls, the monitor, a pan): out of sight, still listening. */
  hidden?: boolean;
  /** "glass" on the windshield; "console" laid out in the navicomputer's screen. */
  variant?: "glass" | "console";
}

/**
 * What has been said already, for a HUD appearing mid-trip (the cockpit
 * reopening for it): the destination, and a message still current.
 */
const catchUp = () => {
  const recent = getRecentOnScreenMessages();
  let destination: string | null = null;
  for (const earlier of recent) {
    const named = DESTINATION_PATTERN.exec(earlier.text);
    if (named) destination = named[1];
  }
  const latest = recent[recent.length - 1] ?? null;
  const remainingMs = latest ? latest.createdAt + latest.durationMs - Date.now() : 0;
  return { destination, message: remainingMs > 0 ? latest : null, remainingMs };
};

const CockpitHud: React.FC<Props> = ({ style, hidden = false, variant = "glass" }) => {
  const [initial] = useState(catchUp);
  const [message, setMessage] = useState<OnScreenMessage | null>(initial.message);
  const [messageShown, setMessageShown] = useState(initial.message !== null);
  const [destination, setDestination] = useState<string | null>(initial.destination);
  const [telemetry, setTelemetry] = useState<OnScreenTelemetry>({ distance: null, speed: null });
  const [shownDistance, setShownDistance] = useState(0);
  const distanceRef = useRef<number | null>(null);

  useEffect(() => {
    let hideTimer = 0;
    const show = (next: OnScreenMessage, remainingMs: number) => {
      const named = DESTINATION_PATTERN.exec(next.text);
      if (named) setDestination(named[1]);
      setMessage(next);
      setMessageShown(true);
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => setMessageShown(false), remainingMs + MESSAGE_LINGER_MS);
    };
    // A message caught up on at mount fades when its time is up.
    if (initial.message) {
      hideTimer = window.setTimeout(() => setMessageShown(false), initial.remainingMs + MESSAGE_LINGER_MS);
    }
    const unsubscribe = subscribeOnScreenMessages((next) => show(next, next.durationMs));
    return () => {
      unsubscribe();
      window.clearTimeout(hideTimer);
    };
  }, [initial]);

  useEffect(() => {
    // The first report comes at once: no distance then means no trip under
    // way, so a destination caught up on is stale.
    let first = true;
    return subscribeOnScreenTelemetry((next) => {
        if (first && next.distance === null) setDestination(null);
        first = false;
        setTelemetry(next);
        // The trip is over when a distance that was counting down goes; not
        // merely while none has been reported yet (just after the
        // destination is announced).
        if (next.distance === null && distanceRef.current !== null) setDestination(null);
        distanceRef.current = next.distance;
      });
  }, []);

  // The distance counts toward the real value rather than jumping, as in the
  // third-person readout.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setShownDistance((previous) => {
        const target = distanceRef.current ?? 0;
        if (Math.abs(target - previous) < 0.5) return target;
        const delta = target - previous;
        return previous + Math.sign(delta) * Math.max(0.8, Math.abs(delta) * 0.18);
      });
    }, 70);
    return () => window.clearInterval(timer);
  }, []);

  const hasReadouts = telemetry.distance !== null || telemetry.speed !== null;
  const active = messageShown || hasReadouts;

  return (
    <div
      className={`cockpit-hud cockpit-hud--${variant}${active && !hidden ? " is-active" : ""}`}
      style={style}
      aria-live={variant === "glass" ? "polite" : undefined}
    >
      {destination && <div className="cockpit-hud__destination">{destination}</div>}
      {message && (
        // Keyed by message, so each new one replays the flicker.
        <div key={message.id} className={`cockpit-hud__message${messageShown ? " is-shown" : ""}`}>
          {message.text}
        </div>
      )}
      {hasReadouts && (
        <div className="cockpit-hud__readouts">
          {telemetry.distance !== null && (
            <span>
              <i>DIST</i>
              {Math.max(0, shownDistance).toFixed(0)}u
            </span>
          )}
          {telemetry.speed !== null && (
            <span>
              <i>SPD</i>
              {telemetry.speed.toFixed(0)}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export default CockpitHud;
