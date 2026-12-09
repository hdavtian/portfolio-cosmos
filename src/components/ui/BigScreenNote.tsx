import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { trackEvent } from "../../lib/analytics";
import { isPhone } from "../../lib/device";
import "./bigScreenNote.css";

/**
 * The universe and the progression film are built for a computer with a
 * good-sized display. On a phone, a note says so while the experience loads:
 * once per visit (tab) for each, never on a computer. It doesn't block: "Continue
 * anyway", or a tap anywhere else (the loader's Enter, say), puts it away.
 * "Send me the link" opens the phone's share sheet (or copies the link), so the
 * visitor can open it later on a computer. The rest of the portfolio works on
 * phones, so it says that too, with a way back to it.
 */
export type BigScreenExperience = "universe" | "film";

const LEAD: Record<BigScreenExperience, string> = {
  universe: "This is an interactive journey through space, designed for a desktop or laptop with a good-sized display.",
  film: "This film is designed for a desktop or laptop with a good-sized display.",
};

const SHARE_TITLE: Record<BigScreenExperience, string> = {
  universe: "Harma Davtian: the Universe",
  film: "Harma Davtian: Tech Progression",
};

const seenKey = (experience: BigScreenExperience) => `big-screen-note:${experience}`;

const wasSeen = (experience: BigScreenExperience) => {
  try {
    return sessionStorage.getItem(seenKey(experience)) === "1";
  } catch {
    return false;
  }
};

const markSeen = (experience: BigScreenExperience) => {
  try {
    sessionStorage.setItem(seenKey(experience), "1");
  } catch {
    /* private mode: it may show again, no harm */
  }
};

export function BigScreenNote({ experience }: { experience: BigScreenExperience }) {
  const [open, setOpen] = useState(() => isPhone() && !wasSeen(experience));
  const [status, setStatus] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) trackEvent("big_screen_note_shown", { experience });
    // Once, when it first shows for this experience.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A tap anywhere else is going on anyway (the loader's Enter, the film).
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (cardRef.current?.contains(event.target as Node)) return;
      markSeen(experience);
      setOpen(false);
      trackEvent("big_screen_note_continue", { experience, how: "tap_elsewhere" });
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open, experience]);

  if (!open) return null;

  const close = (how: string) => {
    markSeen(experience);
    setOpen(false);
    trackEvent("big_screen_note_continue", { experience, how });
  };

  const sendLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: SHARE_TITLE[experience], text: "Open this on a computer", url });
        trackEvent("big_screen_note_send_link", { experience, method: "share" });
        setStatus("Link sent. See you on the big screen.");
      } catch {
        /* the share sheet was closed */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      trackEvent("big_screen_note_send_link", { experience, method: "copy" });
      setStatus("Link copied. Paste it into a message to yourself.");
    } catch {
      trackEvent("big_screen_note_send_link", { experience, method: "email" });
      window.location.href = `mailto:?subject=${encodeURIComponent(SHARE_TITLE[experience])}&body=${encodeURIComponent(url)}`;
    }
  };

  return (
    <div ref={cardRef} className="big-screen-note" role="dialog" aria-modal="false" aria-labelledby="big-screen-note-title">
      <p className="big-screen-note__kicker">
        <svg className="big-screen-note__icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2.5" y="4" width="19" height="12.5" rx="1.6" />
          <path d="M9 20h6M12 16.5V20" />
        </svg>
        <span id="big-screen-note-title">Best experienced on a larger screen</span>
      </p>
      <p className="big-screen-note__body">
        {LEAD[experience]} It has been tuned to run on phones, but much of the detail is lost on a small screen. For the
        full experience, visit again from a computer.
      </p>
      <p className="big-screen-note__body big-screen-note__body--aside">
        <Link to="/" onClick={() => close("back_to_portfolio")}>
          The rest of the portfolio
        </Link>{" "}
        works well right here.
      </p>
      <div className="big-screen-note__actions">
        <button type="button" className="big-screen-note__button is-primary" onClick={() => close("continue")}>
          Continue anyway
        </button>
        <button type="button" className="big-screen-note__button" onClick={() => void sendLink()}>
          Send me the link
        </button>
      </div>
      {status ? (
        <p className="big-screen-note__status" role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}

/** On a phone, a small tag on the links into the universe and the film: they're best on a computer. */
export function BestOnDesktopTag({ compact = false }: { compact?: boolean }) {
  const [phone] = useState(isPhone);
  if (!phone) return null;
  return compact ? (
    <span className="big-screen-tag is-compact" title="Best on a desktop or laptop">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="4" width="19" height="12.5" rx="1.6" />
        <path d="M9 20h6M12 16.5V20" />
      </svg>
      <span className="big-screen-tag__sr">(best on a desktop or laptop)</span>
    </span>
  ) : (
    <span className="big-screen-tag">Best on desktop</span>
  );
}
