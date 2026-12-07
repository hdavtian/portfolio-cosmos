import { describe, expect, it } from "vitest";
import { singletonSchemas } from "./collections.js";
import { pickHomeVariant, type HomeVariantInput } from "./homepage.js";

const base: HomeVariantInput = { mode: "off", isPhone: false, preview: null, assigned: null, random: 0.3 };

describe("homepage setting", () => {
  it("defaults to off, so releases from before it still validate", () => {
    expect(singletonSchemas.homepage.parse(undefined)).toEqual({ mode: "off" });
  });

  it("refuses an unknown mode", () => {
    expect(singletonSchemas.homepage.safeParse({ mode: "sometimes" }).success).toBe(false);
  });
});

describe("pickHomeVariant", () => {
  it("shows the current homepage when off", () => {
    expect(pickHomeVariant(base)).toEqual({ variant: "current", reason: "off", assign: null });
  });

  it("shows the alternate homepage to everyone when all", () => {
    expect(pickHomeVariant({ ...base, mode: "all" }).variant).toBe("alternate");
  });

  it("splits a new visitor by the random draw and remembers it", () => {
    expect(pickHomeVariant({ ...base, mode: "split", random: 0.2 })).toEqual({ variant: "current", reason: "split", assign: "current" });
    expect(pickHomeVariant({ ...base, mode: "split", random: 0.7 })).toEqual({ variant: "alternate", reason: "split", assign: "alternate" });
  });

  it("keeps a returning visitor on the version they were given", () => {
    expect(pickHomeVariant({ ...base, mode: "split", assigned: "alternate", random: 0.1 })).toEqual({ variant: "alternate", reason: "split", assign: null });
  });

  it("always shows phones the current homepage", () => {
    expect(pickHomeVariant({ ...base, mode: "all", isPhone: true }).variant).toBe("current");
    expect(pickHomeVariant({ ...base, mode: "split", isPhone: true, random: 0.9 })).toEqual({ variant: "current", reason: "phone", assign: null });
  });

  it("lets a preview address override everything, phones included, without assigning", () => {
    expect(pickHomeVariant({ ...base, mode: "off", isPhone: true, preview: "alternate" })).toEqual({ variant: "alternate", reason: "preview", assign: null });
    expect(pickHomeVariant({ ...base, mode: "all", preview: "current" }).variant).toBe("current");
  });
});
