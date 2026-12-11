import { describe, expect, it } from "vitest";
import { GALLERY } from "../src/gallery/models";

describe("model gallery", () => {
  const models = GALLERY.flatMap((family) => family.models);

  it("has no empty family and no repeated family id", () => {
    for (const family of GALLERY) expect(family.models.length, family.id).toBeGreaterThan(0);
    expect(new Set(GALLERY.map((f) => f.id)).size).toBe(GALLERY.length);
  });

  it("lists each repo once, as owner/name", () => {
    for (const { repo } of models) expect(repo).toMatch(/^[\w.-]+\/[\w.-]+$/);
    expect(new Set(models.map((m) => m.repo)).size).toBe(models.length);
  });
});
