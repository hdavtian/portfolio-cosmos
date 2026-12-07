import { useState } from "react";
import { useReleaseQuery } from "../../../lib/query/contentQueries";
import type { Release } from "../../../lib/api/release";
import { browsePortfolio, decideHomeVariant, isBrowsingPortfolio } from "../lib/homeVariant";
import { ShowcaseIndexPage } from "./ShowcaseIndexPage";
import { UniverseHome } from "./UniverseHome";

const selectMode = (release: Release) => release.homepage.mode;

/**
 * HD-26: "/" shows the project list (the current homepage) or the alternate
 * one that leads with the universe, as the admin's Homepage setting says.
 * Until the content has loaded the setting is unknown, so nothing is drawn
 * rather than one page and then the other.
 */
export function ShowcaseHomeRoute() {
  const mode = useReleaseQuery(selectMode);
  const [browsing, setBrowsing] = useState(isBrowsingPortfolio);

  if (mode.isPending) return null;
  // Content that won't load: the list page has its own message for that.
  const { variant } = decideHomeVariant(mode.data ?? "off");

  if (variant === "alternate" && !browsing) {
    return (
      <UniverseHome
        onBrowse={() => {
          browsePortfolio();
          setBrowsing(true);
          window.scrollTo({ top: 0 });
        }}
      />
    );
  }
  return <ShowcaseIndexPage />;
}
