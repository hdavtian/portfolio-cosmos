import React from "react";
import CockpitHud from "./CockpitHud";

/**
 * HD-16: the navicomputer on the cockpit's right wall ("Systems"). The
 * destinations as a list (the same targets and the same navigate call as the
 * universe's left-hand navigation), a holographic map of the system in the
 * middle, and on the right the travel readout and the targeting feed. Picking
 * a destination starts the trip; you can stay here and watch it, or turn back
 * to the windshield.
 */

export interface NavConsoleTarget {
  id: string;
  label: string;
  type: "section" | "moon";
  parentId?: string;
}

export interface NavConsoleProps {
  targets: NavConsoleTarget[];
  currentTarget: string | null;
  isNavigating: boolean;
  onNavigate: (targetId: string, targetType: "section" | "moon") => void;
  /** The holographic map of the system, if the host provides one. */
  holoMap?: React.ReactNode;
  /** The targeting computer's feed, if the host provides one. */
  targeting?: React.ReactNode;
}

interface Props extends NavConsoleProps {
  style: React.CSSProperties;
}

const CockpitNavConsole: React.FC<Props> = ({
  style,
  targets,
  currentTarget,
  isNavigating,
  onNavigate,
  holoMap,
  targeting,
}) => {
  const planets = targets.filter((target) => target.type === "section");
  const moonsOf = (planetId: string) => targets.filter((target) => target.type === "moon" && target.parentId === planetId);
  const orphanMoons = targets.filter(
    (target) => target.type === "moon" && !planets.some((planet) => planet.id === target.parentId),
  );

  const item = (target: NavConsoleTarget, nested = false) => (
    <li key={target.id}>
      <button
        type="button"
        className={`cockpit-nav__target${nested ? " is-moon" : ""}${currentTarget === target.id ? " is-current" : ""}`}
        onClick={() => onNavigate(target.id, target.type)}
      >
        <span className="cockpit-nav__glyph" aria-hidden="true">
          {nested ? "◦" : "◉"}
        </span>
        {target.label}
      </button>
    </li>
  );

  return (
    <div className="cockpit-screen cockpit-screen--on cockpit-screen--running cockpit-nav" style={style}>
      <header className="cockpit-nav__header">
        <span>NAVICOMPUTER</span>
        <span className={`cockpit-nav__state${isNavigating ? " is-active" : ""}`}>
          {isNavigating ? "COURSE LAID IN" : "AWAITING COURSE"}
        </span>
      </header>
      <div className="cockpit-nav__body">
        <nav className="cockpit-nav__list" aria-label="Destinations">
          <ul>
            {planets.map((planet) => (
              <React.Fragment key={planet.id}>
                {item(planet)}
                {moonsOf(planet.id).map((moon) => item(moon, true))}
              </React.Fragment>
            ))}
            {orphanMoons.map((moon) => item(moon, true))}
          </ul>
        </nav>
        <div className="cockpit-nav__map">
          {holoMap ?? <p className="cockpit-nav__placeholder">HOLOGRAPHIC CHART OFFLINE</p>}
        </div>
        <aside className="cockpit-nav__side">
          <CockpitHud style={{}} variant="console" />
          <div className="cockpit-nav__targeting">
            {targeting ?? <p className="cockpit-nav__placeholder">TARGETING IDLE</p>}
          </div>
        </aside>
      </div>
    </div>
  );
};

export default CockpitNavConsole;
