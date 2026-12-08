import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript release script without type declarations
import { compare, next, parse } from "../scripts/set-version.mjs";

describe("release versions", () => {
  it("accepts semver and nothing else", () => {
    expect(parse("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, pre: [] });
    expect(parse("1.0.0-rc.1")?.pre).toEqual(["rc", "1"]);
    for (const bad of ["1.2", "v1.2.3", "01.2.3", "1.2.3-", "1.2.3-01", "1.2.3+build", ""]) expect(parse(bad)).toBeNull();
  });

  it("orders versions the way semver does", () => {
    const ordered = ["0.9.9", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0"];
    for (let i = 1; i < ordered.length; i++) {
      expect(compare(ordered[i - 1], ordered[i])).toBeLessThan(0);
      expect(compare(ordered[i], ordered[i - 1])).toBeGreaterThan(0);
    }
    expect(compare("1.2.3", "1.2.3")).toBe(0);
  });

  it("bumps by keyword", () => {
    expect(next("0.0.0", "minor")).toBe("0.1.0");
    expect(next("1.4.2", "patch")).toBe("1.4.3");
    expect(next("1.4.2", "minor")).toBe("1.5.0");
    expect(next("1.4.2", "major")).toBe("2.0.0");
    expect(next("1.5.0-rc.2", "patch")).toBe("1.5.0");
  });

  it("takes an explicit version only if it moves forward", () => {
    expect(next("1.4.2", "1.5.0-rc.1")).toBe("1.5.0-rc.1");
    expect(() => next("1.4.2", "1.4.2")).toThrow(/does not sort above/);
    expect(() => next("1.4.2", "1.4.0")).toThrow(/does not sort above/);
    expect(() => next("1.4.2", "v1.5.0")).toThrow(/no leading v/);
    expect(() => next("1.4.2", "next")).toThrow(/expected patch, minor, major/);
  });
});
