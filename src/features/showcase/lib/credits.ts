import type { Release } from "../../../lib/api/release";

/**
 * The Credits page's categories that have credits, in admin order, each with
 * its credits. Empty categories are left out; a release published before
 * credits existed has neither list.
 */
export const creditSections = (release: Release) => {
  const categories = release.collections.creditCategories ?? [];
  const credits = release.collections.credits ?? [];
  return categories
    .map((category) => ({ category, items: credits.filter((credit) => credit.categorySlug === category.slug) }))
    .filter((section) => section.items.length > 0);
};

/** Whether there is anything to show: without it, the footer drops its Credits link and the page sends visitors home. */
export const selectHasCredits = (release: Release) => creditSections(release).length > 0;
