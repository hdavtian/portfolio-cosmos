import { z } from "zod";
import { httpUrlSchema, mediaRefSchema, slugSchema, sortOrderSchema } from "./primitives.js";

// The Credits page (HD-24): the sites, models, images and sounds the site
// draws on, listed under categories like a film's closing credits. Both the
// categories and the credits within each are ordered by hand in the admin.

/** A heading on the Credits page: "Websites", "3D Models", and so on. */
export const creditCategorySchema = z.object({
  slug: slugSchema,
  sortOrder: sortOrderSchema,
  name: z.string().trim().min(1).max(100),
});

/**
 * "" from an empty admin field means "none". So does null: MongoDB writes an
 * absent field as null, and the record comes back with it on the next edit.
 */
const blankAsAbsent = (value: unknown) => (value === "" || value === null ? undefined : value);

export const creditSchema = z.object({
  slug: slugSchema,
  /** The credit's place within its category. */
  sortOrder: sortOrderSchema,
  title: z.string().trim().min(1).max(200),
  /** The slug of a credit category. Required: the page lists credits under their category. */
  categorySlug: slugSchema,
  /**
   * Rich text (HTML from the admin's editor), carrying whatever the license
   * asks for: author, source, license name. Cleaned by the API on save to the
   * same short list of formatting as image comments, and again by the site.
   */
  description: z.string().trim().min(1, "A description is required").max(10_000),
  linkLabel: z.preprocess(blankAsAbsent, z.string().trim().max(120).optional()),
  /** Opens in a new tab. */
  url: z.preprocess(blankAsAbsent, httpUrlSchema.optional()),
  mediaId: z.preprocess(blankAsAbsent, mediaRefSchema.optional()),
});

export type CreditCategory = z.infer<typeof creditCategorySchema>;
export type Credit = z.infer<typeof creditSchema>;

/** Credits whose category does not exist, by index, for the publish check. */
export const creditIssues = (
  credits: Credit[],
  categories: CreditCategory[],
): { index: number; message: string }[] => {
  const known = new Set(categories.map((category) => category.slug));
  return credits.flatMap((credit, index) =>
    known.has(credit.categorySlug)
      ? []
      : [{ index, message: `is in category "${credit.categorySlug}", which does not exist` }],
  );
};
