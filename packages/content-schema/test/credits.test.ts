import { describe, expect, it } from "vitest";
import { creditCategorySchema, creditIssues, creditSchema } from "../src";

const credit = (overrides: Record<string, unknown> = {}) => ({
  slug: "millennium-falcon",
  sortOrder: 0,
  title: "Millennium Falcon",
  categorySlug: "3d-models",
  description: "<p>Model by a test author, CC BY 4.0.</p>",
  ...overrides,
});

describe("creditSchema", () => {
  it("requires a title, a category and a description", () => {
    expect(creditSchema.safeParse(credit()).success).toBe(true);
    for (const missing of ["title", "categorySlug", "description"]) {
      expect(creditSchema.safeParse(credit({ [missing]: "" })).success, missing).toBe(false);
    }
  });

  it("treats a blank or null link label, URL and image as none", () => {
    for (const blank of ["", null]) {
      const parsed = creditSchema.parse(credit({ linkLabel: blank, url: blank, mediaId: blank }));
      expect(parsed.linkLabel).toBeUndefined();
      expect(parsed.url).toBeUndefined();
      expect(parsed.mediaId).toBeUndefined();
    }
  });

  it("accepts a link and an image when given, and rejects a URL that is not http(s)", () => {
    const parsed = creditSchema.parse(
      credit({ linkLabel: "View on Sketchfab", url: "https://sketchfab.com/", mediaId: "6aa9cb492b8a773842005853" }),
    );
    expect(parsed.url).toBe("https://sketchfab.com/");
    expect(parsed.mediaId).toBe("6aa9cb492b8a773842005853");
    expect(creditSchema.safeParse(credit({ url: "javascript:alert(1)" })).success).toBe(false);
  });
});

describe("creditIssues", () => {
  const categories = [creditCategorySchema.parse({ slug: "3d-models", sortOrder: 0, name: "3D Models" })];

  it("finds credits whose category does not exist", () => {
    const credits = [creditSchema.parse(credit()), creditSchema.parse(credit({ slug: "font", categorySlug: "gone" }))];
    expect(creditIssues(credits, categories)).toEqual([
      { index: 1, message: 'is in category "gone", which does not exist' },
    ]);
  });

  it("finds nothing when every credit has its category", () => {
    expect(creditIssues([creditSchema.parse(credit())], categories)).toEqual([]);
  });
});
