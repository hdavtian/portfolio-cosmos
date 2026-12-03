import React, { useEffect, useState } from "react";
import CockpitHud from "./CockpitHud";
import CockpitHoloMap, { type HoloBody } from "./CockpitHoloMap";

/**
 * HD-16: the navicomputer on the cockpit's right wall ("Systems"). The
 * holographic chart fills most of the screen; picking a body on it lays in a
 * destination, shown on the right with Engage and Clear, so travel is two
 * steps. Above that, the targeting feed (the flight cam once in light
 * speed); along the bottom, the travel readout.
 */

export interface NavConsoleTarget {
  id: string;
  label: string;
  type: "section" | "moon";
  parentId?: string;
}

export interface NavPick {
  id: string;
  type: "section" | "moon";
}

export interface NavConsoleProps {
  targets: NavConsoleTarget[];
  currentTarget: string | null;
  isNavigating: boolean;
  onNavigate: (targetId: string, targetType: "section" | "moon") => void;
  /** What the holographic chart shows, read live. */
  getBodies?: () => HoloBody[];
  /** The targeting computer's feed, if the host provides one. */
  targeting?: React.ReactNode;
  /** The Star Destroyer's patrol switch, and what it's doing. */
  destroyerPatrol?: {
    on: boolean;
    onToggle: () => void;
    describe: () => string;
  };
}

interface Props extends NavConsoleProps {
  style: React.CSSProperties;
  /** The destination picked on the chart, waiting for Engage. */
  picked: NavPick | null;
  onPick: (pick: NavPick | null) => void;
  /** Zoomed in and in your hands (not the wall screen). */
  active?: boolean;
}

const CockpitNavConsole: React.FC<Props> = ({
  style,
  targets,
  currentTarget,
  isNavigating,
  onNavigate,
  getBodies,
  targeting,
  destroyerPatrol,
  active = false,
  picked,
  onPick,
}) => {
  const pickedTarget = picked
    ? targets.find((t) => t.id.toLowerCase() === picked.id.toLowerCase())
    : undefined;
  const pickedParent = pickedTarget?.parentId
    ? targets.find((t) => t.id === pickedTarget.parentId)
    : undefined;
  const pickedLabel = pickedTarget?.label ?? picked?.id ?? "";
  const alreadyThere =
    !!picked &&
    !isNavigating &&
    currentTarget?.toLowerCase() === picked.id.toLowerCase();

  // The picked destination's distance from the Falcon, kept current.
  const [distance, setDistance] = useState<number | null>(null);
  useEffect(() => {
    if (!picked || !getBodies) return;
    const measure = () => {
      const bodies = getBodies();
      const ship = bodies.find((b) => b.kind === "ship");
      const there = bodies.find(
        (b) => b.targetId?.toLowerCase() === picked.id.toLowerCase(),
      );
      setDistance(
        ship && there
          ? Math.hypot(there.x - ship.x, there.y - ship.y, there.z - ship.z)
          : null,
      );
    };
    measure();
    const timer = window.setInterval(measure, 250);
    return () => window.clearInterval(timer);
  }, [picked, getBodies]);

  const engage = () => {
    if (!picked) return;
    onNavigate(picked.id, picked.type);
    onPick(null);
  };

  return (
    <div
      className={`cockpit-screen cockpit-screen--on cockpit-screen--running cockpit-nav${active ? " cockpit-nav--active" : ""}`}
      style={style}
    >
      <header className="cockpit-nav__header">
        <span>NAVICOMPUTER</span>
        <span
          className={`cockpit-nav__state${isNavigating ? " is-active" : ""}`}
        >
          {isNavigating
            ? "COURSE LAID IN"
            : picked
              ? "DESTINATION SET"
              : "AWAITING COURSE"}
        </span>
      </header>
      <div className="cockpit-nav__body">
        <div className="cockpit-nav__map">
          {getBodies ? (
            <CockpitHoloMap
              getBodies={getBodies}
              currentTarget={currentTarget}
              pickedTarget={picked?.id ?? null}
              onPick={(id, type) => onPick({ id, type })}
              destroyerPatrol={destroyerPatrol}
              active={active}
            />
          ) : (
            <p className="cockpit-nav__placeholder">
              HOLOGRAPHIC CHART OFFLINE
            </p>
          )}
          {/* Floating over the chart: the targeting feed, top right. */}
          <div className="cockpit-nav__targeting cockpit-nav__float">
            {targeting ?? (
              <p className="cockpit-nav__placeholder">TARGETING IDLE</p>
            )}
          </div>
          {/* And the destination, bottom left, while one is picked. */}
          {picked && (
            <section
              className="cockpit-nav__dest is-set cockpit-nav__float"
              aria-label="Destination"
            >
              <div className="cockpit-nav__dest-label">DESTINATION</div>
              {picked ? (
                <>
                  <div className="cockpit-nav__dest-name">{pickedLabel}</div>
                  {distance !== null && (
                    <div className="cockpit-nav__dest-distance">
                      <i>DIST</i>
                      {Math.round(distance).toLocaleString("en-US")}u
                    </div>
                  )}
                  <div className="cockpit-nav__dest-sub">
                    {pickedParent
                      ? `Moon of ${pickedParent.label}`
                      : picked.type === "moon"
                        ? "Moon"
                        : "System destination"}
                  </div>
                  <div className="cockpit-nav__dest-actions">
                    <button
                      type="button"
                      className="cockpit-nav__engage"
                      onClick={engage}
                      disabled={alreadyThere}
                    >
                      {alreadyThere ? "You are here" : "Engage"}
                    </button>
                    <button
                      type="button"
                      className="cockpit-nav__clear"
                      onClick={() => onPick(null)}
                    >
                      Clear
                    </button>
                  </div>
                </>
              ) : null}
            </section>
          )}
        </div>
      </div>
      <footer className="cockpit-nav__footer">
        <CockpitHud style={{}} variant="console" />
      </footer>
    </div>
  );
};

export default CockpitNavConsole;
