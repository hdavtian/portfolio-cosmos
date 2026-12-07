import { pickHomeVariant, type HomepageMode, type HomeVariant, type HomeVariantChoice } from "@hd/content-schema";
import { setVisitProperties } from "../../../lib/analytics";

/**
 * HD-26: which homepage this visitor sees (rules in pickHomeVariant). The
 * choice is made once per page load and then held, so a release refreshing
 * underneath can't swap the page mid-visit.
 */
const ASSIGNED_KEY = "hd-home-variant";
const PREVIEW_KEY = "hd-home-preview";
const BROWSE_KEY = "hd-home-browse";

const read = (storage: () => Storage, key: string): string | null => {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
};
const write = (storage: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Private browsing: the choice simply isn't remembered.
  }
};
const local = () => window.localStorage;
const session = () => window.sessionStorage;
const asVariant = (value: string | null): HomeVariant | null =>
  value === "current" || value === "alternate" ? value : null;

/** The preview address's names for the two pages. */
const PREVIEW_NAMES: Record<string, HomeVariant> = { "3duniverse": "alternate", current: "current" };

/**
 * `?home=3duniverse` or `?home=current` shows that page for the rest of the
 * visit (tab), whatever the setting; `?home=` with anything else clears it.
 * Only a preview: visitors are never sent to these addresses, "/" itself
 * shows whichever page the setting gives them.
 */
const readPreview = (): HomeVariant | null => {
  const param = new URLSearchParams(window.location.search).get("home");
  if (param !== null) write(session, PREVIEW_KEY, PREVIEW_NAMES[param.toLowerCase()] ?? null);
  return asVariant(read(session, PREVIEW_KEY));
};

/** Phones are left out of the test: a touch screen that is small both ways. */
const isPhone = () =>
  window.matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) < 600;

let decided: HomeVariantChoice | null = null;

export function decideHomeVariant(mode: HomepageMode): HomeVariantChoice {
  if (decided) return decided;
  const choice = pickHomeVariant({
    mode,
    isPhone: isPhone(),
    preview: readPreview(),
    assigned: asVariant(read(local, ASSIGNED_KEY)),
    random: Math.random(),
  });
  if (choice.assign) write(local, ASSIGNED_KEY, choice.assign);
  decided = choice;
  // Every event from here on says which homepage this visit was shown.
  setVisitProperties({ home_variant: choice.variant, home_reason: choice.reason });
  return choice;
}

/**
 * A visitor on the alternate homepage who chose "browse the portfolio" sees
 * the project list at "/" for the rest of the visit, so Back and Home don't
 * keep returning them to the invitation. Their variant doesn't change.
 */
export const isBrowsingPortfolio = () => read(session, BROWSE_KEY) === "1";
export const browsePortfolio = () => write(session, BROWSE_KEY, "1");
