import { z } from "zod";

/**
 * HD-26: which homepage visitors see. "current" is the project list with the
 * two feature cards; "alternate" leads with the 3D universe and keeps a small
 * way into the portfolio.
 *
 *   off   - everyone sees the current homepage
 *   all   - everyone sees the alternate homepage
 *   split - each visitor is given one of the two at random, 50/50, and keeps it
 *
 * Phones always see the current homepage and are left out of the test.
 */
export const homepageModeSchema = z.enum(["off", "all", "split"]);

export const homepageSchema = z.object({
  mode: homepageModeSchema,
});

export const HOMEPAGE_DEFAULT: Homepage = { mode: "off" };

export type HomepageMode = z.infer<typeof homepageModeSchema>;
export type Homepage = z.infer<typeof homepageSchema>;
export type HomeVariant = "current" | "alternate";

export interface HomeVariantInput {
  mode: HomepageMode;
  /** Phones are never in the test. */
  isPhone: boolean;
  /** `?home=3duniverse|current`: shows that page, whatever the setting, for a look. */
  preview: HomeVariant | null;
  /** The version this visitor was given in an earlier split, if any. */
  assigned: HomeVariant | null;
  /** 0 to 1, for a first split assignment. */
  random: number;
}

export interface HomeVariantChoice {
  variant: HomeVariant;
  /** Whether this visitor counts in the test, and how it was decided. */
  reason: "preview" | "phone" | "off" | "all" | "split";
  /** A new split assignment to remember, or null. */
  assign: HomeVariant | null;
}

/** Which homepage to show. Pure, so the rules are tested on their own. */
export const pickHomeVariant = ({ mode, isPhone, preview, assigned, random }: HomeVariantInput): HomeVariantChoice => {
  if (preview) return { variant: preview, reason: "preview", assign: null };
  if (isPhone) return { variant: "current", reason: "phone", assign: null };
  if (mode === "off") return { variant: "current", reason: "off", assign: null };
  if (mode === "all") return { variant: "alternate", reason: "all", assign: null };
  if (assigned) return { variant: assigned, reason: "split", assign: null };
  const variant: HomeVariant = random < 0.5 ? "current" : "alternate";
  return { variant, reason: "split", assign: variant };
};
