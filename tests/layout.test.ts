import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  isSplitId,
  minimums,
  movePane,
  newSplitId,
  PANES,
  panesOf,
  parseLayout,
  placePanes,
  sameArrangement,
  splitLabel,
  splitsOf,
  zoneAt,
  type Drop,
  type LayoutNode,
  type PaneId,
  type Side,
  type SplitNode,
} from "../src/ui/layout";

const split = (id: string, axis: "x" | "y", first: LayoutNode, second: LayoutNode): SplitNode => ({ id, axis, first, second });
const SIDES: Side[] = ["left", "right", "top", "bottom"];
const NEW = "split-new";

describe("pane layout", () => {
  it("swaps two panes dropped on each other's middle, keeping the dividers", () => {
    const next = movePane(DEFAULT_LAYOUT, "template", { on: "tools", zone: "center" }, NEW);
    expect(next).toEqual(
      split("rows", "y", split("columns-top", "x", "tools", "output"), split("columns-bottom", "x", "inputs", "template")),
    );
    // Swapping back is the starting arrangement again.
    expect(movePane(next, "tools", { on: "template", zone: "center" }, NEW)).toEqual(DEFAULT_LAYOUT);
  });

  it("puts a pane dropped on another's edge in that half of its place", () => {
    // The output is left alone in the top row, which it now has to itself.
    expect(movePane(DEFAULT_LAYOUT, "template", { on: "tools", zone: "top" }, NEW)).toEqual(
      split("rows", "y", "output", split("columns-bottom", "x", "inputs", split(NEW, "y", "template", "tools"))),
    );
    expect(movePane(DEFAULT_LAYOUT, "tools", { on: "template", zone: "right" }, NEW)).toEqual(
      split("rows", "y", split("columns-top", "x", split(NEW, "x", "template", "tools"), "output"), "inputs"),
    );
  });

  it("gives a pane dropped on an edge of the workspace that whole side", () => {
    expect(movePane(DEFAULT_LAYOUT, "template", { on: "all", zone: "left" }, NEW)).toEqual(
      split(NEW, "x", "template", split("rows", "y", "output", split("columns-bottom", "x", "inputs", "tools"))),
    );
    expect(movePane(DEFAULT_LAYOUT, "output", { on: "all", zone: "bottom" }, NEW)).toEqual(
      split(NEW, "y", split("rows", "y", "template", split("columns-bottom", "x", "inputs", "tools")), "output"),
    );
  });

  it("returns the same layout when a drop leaves every pane where it is", () => {
    const stay: [PaneId, Drop][] = [
      ["template", { on: "template", zone: "center" }],
      ["template", { on: "output", zone: "left" }],
      ["output", { on: "template", zone: "right" }],
      ["tools", { on: "inputs", zone: "right" }],
    ];
    for (const [pane, drop] of stay) expect(movePane(DEFAULT_LAYOUT, pane, drop, NEW)).toBe(DEFAULT_LAYOUT);
    const tall = movePane(DEFAULT_LAYOUT, "template", { on: "all", zone: "left" }, "split-tall");
    expect(movePane(tall, "template", { on: "all", zone: "left" }, NEW)).toBe(tall);
  });

  it("keeps every pane exactly once and every divider's name its own, whatever is dropped where", () => {
    let tree = DEFAULT_LAYOUT;
    // Every drop there is, one after another on whatever the last one left, all at the same moment:
    // a new divider's name is still one no other divider has.
    for (let round = 0; round < 3; round++) {
      for (const pane of PANES) {
        for (const on of [...PANES, "all"] as const) {
          for (const zone of [...SIDES, "center"] as const) {
            if (on === "all" && zone === "center") continue;
            tree = movePane(tree, pane, { on, zone } as Drop, newSplitId(tree, 1000));
            expect([...panesOf(tree)].sort()).toEqual([...PANES].sort());
            const ids = splitsOf(tree).map((s) => s.id);
            expect(ids).toHaveLength(3);
            expect(new Set(ids).size).toBe(3);
            expect(parseLayout(JSON.parse(JSON.stringify(tree)))).toEqual(tree);
          }
        }
      }
    }
  });

  it("names a new divider as no divider of the layout is named", () => {
    expect(newSplitId(DEFAULT_LAYOUT, 1000)).toBe("split-rs");
    const one = movePane(DEFAULT_LAYOUT, "template", { on: "all", zone: "left" }, "split-rs");
    expect(newSplitId(one, 1000)).toBe("split-rt");
    expect(isSplitId(newSplitId(one))).toBe(true);
  });

  it("tells arrangements apart by where the panes are, not by what the dividers are called", () => {
    const renamed = split("split-a", "y", split("split-b", "x", "template", "output"), split("split-c", "x", "inputs", "tools"));
    expect(sameArrangement(renamed, DEFAULT_LAYOUT)).toBe(true);
    expect(sameArrangement(movePane(DEFAULT_LAYOUT, "template", { on: "output", zone: "center" }, NEW), DEFAULT_LAYOUT)).toBe(false);
    expect(sameArrangement({ ...renamed, axis: "x" }, DEFAULT_LAYOUT)).toBe(false);
  });

  it("refuses a stored layout that is not one", () => {
    expect(parseLayout(JSON.parse(JSON.stringify(DEFAULT_LAYOUT)))).toEqual(DEFAULT_LAYOUT);
    const good = split("split-a", "y", split("split-b", "x", "template", "output"), split("split-c", "x", "inputs", "tools"));
    expect(parseLayout(good)).toEqual(good);
    const top = good.first as SplitNode;
    const bad: unknown[] = [
      null,
      "template",
      42,
      // a pane twice, and one missing
      { ...good, first: { ...top, second: "template" } },
      // a pane missing
      { ...good, first: "template" },
      // two dividers with one name
      { ...good, first: { ...top, id: "split-a" } },
      { ...good, axis: "z" },
      { ...good, first: { ...top, second: "outputs" } },
      { id: "split-a", axis: "y", first: "template" },
      // names that are not a pane split's: the side panel keeps its size under "side"
      { ...good, id: "side" },
      { ...good, id: "constructor" },
      { ...good, id: "" },
      { ...good, id: 7 },
    ];
    for (const stored of bad) expect(parseLayout(stored)).toBeNull();
  });

  it("gives each pane its usual least size, and narrower ones when more than two share a row", () => {
    expect(Object.fromEntries(minimums(DEFAULT_LAYOUT, 8))).toEqual({ rows: [110, 110], "columns-top": [280, 280], "columns-bottom": [280, 280] });
    // The template full height on the left: the right side needs room for the inputs beside the tools.
    const tall = movePane(DEFAULT_LAYOUT, "template", { on: "all", zone: "left" }, "split-tall");
    const three = Object.fromEntries(minimums(tall, 8));
    expect(three["split-tall"][0] + 8 + three["split-tall"][1]).toBeLessThanOrEqual(568);
    expect(three["split-tall"][1]).toBe(three["columns-bottom"][0] + 8 + three["columns-bottom"][1]);
    expect(three.rows).toEqual([110, 110]);
    // All four in one row still ask for no more than two panes do.
    const row = movePane(tall, "output", { on: "all", zone: "right" }, "split-row");
    const four = Object.fromEntries(minimums(row, 8));
    expect(four["split-row"][0] + 8 + four["split-row"][1]).toBeLessThanOrEqual(568);
    // All four stacked: each keeps its least height.
    let stack: LayoutNode = DEFAULT_LAYOUT;
    for (const [i, pane] of (["output", "inputs", "tools"] as const).entries()) stack = movePane(stack, pane, { on: "all", zone: "bottom" }, `split-b${i}`);
    expect(Object.fromEntries(minimums(stack, 8))["split-b2"]).toEqual([110 * 3 + 16, 110]);
  });

  it("names a divider after what it sits between", () => {
    const [rows, top, bottom] = splitsOf(DEFAULT_LAYOUT);
    expect([rows, top, bottom].map(splitLabel)).toEqual(["the top and bottom rows", "the template and the output", "the inputs and the tools"]);
    const tall = movePane(DEFAULT_LAYOUT, "template", { on: "all", zone: "left" }, "split-tall");
    const labels = splitsOf(tall).map(splitLabel);
    expect(labels).toEqual(["the template and the panes to its right", "the output and the panes below it", "the inputs and the tools"]);
    // No two dividers of one layout share a name.
    const row = movePane(tall, "output", { on: "all", zone: "right" }, "split-row");
    expect(new Set(splitsOf(row).map(splitLabel)).size).toBe(3);
  });

  it("works out where each pane is drawn from the shares of the dividers", () => {
    const area = { left: 10, top: 20, right: 1018, bottom: 828 };
    const share = (node: SplitNode) => (node.id === "rows" ? 0.75 : 0.5);
    // 1000 by 800 once the dividers, 8 wide, are taken off.
    expect(Object.fromEntries(placePanes(DEFAULT_LAYOUT, area, share, 8))).toEqual({
      template: { left: 10, top: 20, right: 510, bottom: 620 },
      output: { left: 518, top: 20, right: 1018, bottom: 620 },
      inputs: { left: 10, top: 628, right: 510, bottom: 828 },
      tools: { left: 518, top: 628, right: 1018, bottom: 828 },
    });
    // The template under the output: the output gets the row's whole width, and so does the template.
    const under = movePane(DEFAULT_LAYOUT, "template", { on: "output", zone: "bottom" }, NEW);
    const placed = placePanes(under, area, share, 8);
    expect(placed.get("output")).toEqual({ left: 10, top: 20, right: 1018, bottom: 316 });
    expect(placed.get("template")).toEqual({ left: 10, top: 324, right: 1018, bottom: 620 });
    // The panes cover the area between them, with nothing but the dividers left over.
    const size = (box: { left: number; top: number; right: number; bottom: number }) => (box.right - box.left) * (box.bottom - box.top);
    expect([...placed.values()].reduce((sum, box) => sum + size(box), 0)).toBe(1008 * 808 - 8 * 1008 * 2 - 8 * 200);
  });

  it("gives no pane less than its least size when working out where panes are drawn", () => {
    // The template on the right of the tools, in a row whose divider was dragged far to the right.
    const next = movePane(DEFAULT_LAYOUT, "template", { on: "tools", zone: "right" }, NEW);
    const area = { left: 8, top: 0, right: 1016, bottom: 700 };
    const share = (node: SplitNode) => (node.id === "columns-bottom" ? 0.82 : 0.5);
    const loose = placePanes(next, area, share, 8);
    // Half of what the share leaves is 86 wide: less than a pane can have with three in the row.
    expect(loose.get("template")).toMatchObject({ left: 930, right: 1016 });
    const placed = placePanes(next, area, share, 8, minimums(next, 8));
    expect(placed.get("inputs")).toMatchObject({ left: 8, right: 632 });
    expect(placed.get("tools")).toMatchObject({ left: 640, right: 824 });
    expect(placed.get("template")).toMatchObject({ left: 832, right: 1016 });
    // Where there is not room for both, each keeps its least size and the second runs past the area, as it is drawn.
    const tight = placePanes(DEFAULT_LAYOUT, { left: 0, top: 0, right: 400, bottom: 100 }, () => 0.5, 8, minimums(DEFAULT_LAYOUT, 8));
    expect(tight.get("template")).toEqual({ left: 0, top: 0, right: 280, bottom: 110 });
    expect(tight.get("output")).toEqual({ left: 288, top: 0, right: 568, bottom: 110 });
    expect(tight.get("inputs")).toEqual({ left: 0, top: 118, right: 280, bottom: 228 });
    // One part that needs more than its share takes it from the other, down to the other's least size.
    const stacked = movePane(DEFAULT_LAYOUT, "template", { on: "tools", zone: "bottom" }, NEW);
    const short = placePanes(stacked, { left: 0, top: 0, right: 1000, bottom: 400 }, (node) => (node.id === "rows" ? 0.55 : 0.5), 8, minimums(stacked, 8));
    expect(short.get("output")).toMatchObject({ top: 0, bottom: 164 });
    expect(short.get("tools")).toMatchObject({ top: 172, bottom: 282 });
    expect(short.get("template")).toMatchObject({ top: 290, bottom: 400 });
  });

  it("reads the edge or the middle of a pane from where the pointer is", () => {
    expect(zoneAt(0.5, 0.5)).toBe("center");
    expect(zoneAt(0.1, 0.5)).toBe("left");
    expect(zoneAt(0.9, 0.5)).toBe("right");
    expect(zoneAt(0.5, 0.1)).toBe("top");
    expect(zoneAt(0.5, 0.95)).toBe("bottom");
    // In a corner the nearer edge wins.
    expect(zoneAt(0.05, 0.2)).toBe("left");
    expect(zoneAt(0.2, 0.05)).toBe("top");
    expect(zoneAt(0.35, 0.65)).toBe("center");
  });
});
