/**
 * HD-18: why the cockpit can't open here, in words (the button's tooltip, and
 * the status line when the Falcon is clicked). Null-safe: no block, the hint.
 */
export const describeCockpitBlock = (blockedBy: string | null): string =>
  !blockedBy
    ? "Cockpit view (C)"
    : blockedBy === "loading"
      ? "Cockpit view: available once the universe has loaded"
      : blockedBy === "this destination"
        ? "Cockpit view isn't available right now"
        : `Cockpit view isn't available while exploring ${blockedBy}`;
