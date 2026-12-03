/**
 * HD-19: the cockpit's places, and the way a pilot walks between them: the
 * windshield ("front") in the middle, a wall either side, and the screens
 * zoomed into from their wall (the ship's log from the windshield). A
 * shortcut's walk takes the same steps a pilot would: back out, turn, turn,
 * zoom in.
 */

export type CockpitPlace = "front" | "left" | "right" | "monitor" | "navmonitor" | "scanner" | "console";
export type CockpitScreen = "monitor" | "navmonitor" | "scanner" | "console";

const PARENT: Record<CockpitPlace, CockpitPlace | null> = {
  front: null,
  left: "front",
  right: "front",
  console: "front",
  monitor: "left",
  scanner: "left",
  navmonitor: "right",
};

const chainUp = (place: CockpitPlace): CockpitPlace[] => {
  const chain = [place];
  for (let next = PARENT[place]; next; next = PARENT[next]) chain.push(next);
  return chain;
};

/**
 * The stops from one place to another, not counting where we are: from the
 * ship's computer to the navicomputer, ["left", "front", "right", "navmonitor"].
 * The two screens side by side on the left wall go straight across.
 */
export function cockpitRoute(from: CockpitPlace, to: CockpitPlace): CockpitPlace[] {
  if (from === to) return [];
  if (PARENT[from] === "left" && PARENT[to] === "left") return [to];
  const up = chainUp(from);
  const down = chainUp(to);
  const meet = up.find((place) => down.includes(place)) ?? "front";
  return [...up.slice(1, up.indexOf(meet) + 1), ...down.slice(0, down.indexOf(meet)).reverse()];
}

/** A step between a screen and the place it's zoomed from is a zoom; the rest are pans. */
export const isZoomStep = (from: CockpitPlace, to: CockpitPlace): boolean =>
  (PARENT[to] === from && to !== "left" && to !== "right") ||
  (PARENT[from] === to && from !== "left" && from !== "right") ||
  (PARENT[from] === "left" && PARENT[to] === "left");
