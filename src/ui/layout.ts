/**
 * Where the four workspace panes sit: a tree in which every split holds two
 * parts, side by side or stacked, and every leaf is a pane. Moving a pane
 * rewrites the tree; the sizes of the splits are kept by the dividers, under
 * each split's id.
 */

export const PANES = ["template", "output", "inputs", "tools"] as const;
export type PaneId = (typeof PANES)[number];
export type Side = "left" | "right" | "top" | "bottom";

export interface SplitNode {
  /** Names the divider: its size is saved under this. */
  id: string;
  /** "x": first is left of second. "y": first is above second. */
  axis: "x" | "y";
  first: LayoutNode;
  second: LayoutNode;
}
export type LayoutNode = PaneId | SplitNode;

/**
 * Where a dragged pane is let go: on the middle of another pane (they swap),
 * on one of its edges (it takes that half of the pane's place), or on an edge
 * of the whole workspace (it takes that side, as long or as tall as the workspace).
 */
export type Drop = { on: PaneId; zone: Side | "center" } | { on: "all"; zone: Side };

/** Template beside output, inputs beside tools. */
export const DEFAULT_LAYOUT: LayoutNode = {
  id: "rows",
  axis: "y",
  first: { id: "columns-top", axis: "x", first: "template", second: "output" },
  second: { id: "columns-bottom", axis: "x", first: "inputs", second: "tools" },
};

export const isPane = (node: LayoutNode): node is PaneId => typeof node === "string";

/**
 * Whether `id` can name a split of the panes: one of the starting three, or one made by a move.
 * Sizes are saved by name next to the side panel's, so no other name is taken for one.
 */
export const isSplitId = (id: string): boolean => /^(rows|columns-top|columns-bottom|split-[0-9a-z]+)$/.test(id);

/** A name for a new split that no split of `tree` has. */
export function newSplitId(tree: LayoutNode, now = Date.now()): string {
  const taken = new Set(splitsOf(tree).map((split) => split.id));
  let n = now;
  while (taken.has(`split-${n.toString(36)}`)) n++;
  return `split-${n.toString(36)}`;
}

/** The panes of a part of the layout, in reading order. */
export function panesOf(node: LayoutNode): PaneId[] {
  return isPane(node) ? [node] : [...panesOf(node.first), ...panesOf(node.second)];
}

export function splitsOf(node: LayoutNode): SplitNode[] {
  return isPane(node) ? [] : [node, ...splitsOf(node.first), ...splitsOf(node.second)];
}

/** The layout with every pane replaced by what `change` gives for it. */
function mapPanes(node: LayoutNode, change: (pane: PaneId) => LayoutNode): LayoutNode {
  if (isPane(node)) return change(node);
  const first = mapPanes(node.first, change);
  const second = mapPanes(node.second, change);
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

/** The layout without `pane`: the part that shared a split with it takes the split's place. */
function without(node: LayoutNode, pane: PaneId): LayoutNode | null {
  if (isPane(node)) return node === pane ? null : node;
  const first = without(node.first, pane);
  const second = without(node.second, pane);
  if (first === null) return second;
  if (second === null) return first;
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

/** Whether two layouts put the same panes in the same places, whatever their dividers are called. */
export function sameArrangement(a: LayoutNode, b: LayoutNode): boolean {
  if (isPane(a) || isPane(b)) return a === b;
  return a.axis === b.axis && sameArrangement(a.first, b.first) && sameArrangement(a.second, b.second);
}

/**
 * The layout after `pane` is dropped at `drop`. A split made for it is called `id`.
 * Returns `tree` itself when the drop leaves every pane where it is, so the dividers keep their sizes.
 */
export function movePane(tree: LayoutNode, pane: PaneId, drop: Drop, id: string): LayoutNode {
  if (drop.on === pane) return tree;
  let next: LayoutNode;
  if (drop.zone === "center") {
    const other = drop.on;
    next = mapPanes(tree, (at) => (at === pane ? other : at === other ? pane : at));
  } else {
    const rest = without(tree, pane);
    if (rest === null) return tree;
    const before = drop.zone === "left" || drop.zone === "top";
    const axis = drop.zone === "left" || drop.zone === "right" ? "x" : "y";
    const join = (other: LayoutNode): SplitNode => ({ id, axis, first: before ? pane : other, second: before ? other : pane });
    next = drop.on === "all" ? join(rest) : mapPanes(rest, (at) => (at === drop.on ? join(at) : at));
  }
  return sameArrangement(next, tree) ? tree : next;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where each pane is drawn when `tree` fills `area`. Every split gives its first part
 * `share(split)` of the room its divider, `bar` wide, leaves, as far as the least sizes
 * of its two parts allow: those are `least`, by the split's id (see `minimums`). In an
 * area too small for them, panes are placed beyond it, as they are drawn.
 */
export function placePanes(
  tree: LayoutNode,
  area: Box,
  share: (split: SplitNode) => number,
  bar: number,
  least?: Map<string, [first: number, second: number]>,
): Map<PaneId, Box> {
  const placed = new Map<PaneId, Box>();
  const place = (node: LayoutNode, box: Box) => {
    if (isPane(node)) {
      placed.set(node, box);
      return;
    }
    const x = node.axis === "x";
    const room = Math.max(0, (x ? box.right - box.left : box.bottom - box.top) - bar);
    const [minFirst, minSecond] = least?.get(node.id) ?? [0, 0];
    const first = Math.min(Math.max(room * share(node), minFirst), Math.max(minFirst, room - minSecond));
    // Where there is not room for both, each still gets its least size and the second runs past the end of the box.
    const second = Math.max(room - first, minSecond);
    const from = (x ? box.left : box.top) + first + bar;
    place(node.first, x ? { ...box, right: box.left + first } : { ...box, bottom: box.top + first });
    place(node.second, x ? { ...box, left: from, right: from + second } : { ...box, top: from, bottom: from + second });
  };
  place(tree, area);
  return placed;
}

/** A stored layout, if it is one: every pane exactly once, every split with a name of its own. */
export function parseLayout(stored: unknown): LayoutNode | null {
  const panes = new Set<string>();
  const ids = new Set<string>();
  const read = (node: unknown): LayoutNode | null => {
    if (typeof node === "string") {
      if (!(PANES as readonly string[]).includes(node) || panes.has(node)) return null;
      panes.add(node);
      return node as PaneId;
    }
    if (typeof node !== "object" || node === null) return null;
    const { id, axis, first, second } = node as Record<string, unknown>;
    if (typeof id !== "string" || !isSplitId(id) || ids.has(id) || (axis !== "x" && axis !== "y")) return null;
    ids.add(id);
    const a = read(first);
    const b = a && read(second);
    return a && b ? { id, axis, first: a, second: b } : null;
  };
  const tree = read(stored);
  return tree && panes.size === PANES.length ? tree : null;
}

/** How many panes sit side by side where the layout is widest. */
function columnsOf(node: LayoutNode): number {
  if (isPane(node)) return 1;
  const [first, second] = [columnsOf(node.first), columnsOf(node.second)];
  return node.axis === "x" ? first + second : Math.max(first, second);
}

/** The least width and height of a pane, in pixels, while no more than two sit side by side. */
export const PANE_MIN = { width: 280, height: 110 };

/**
 * The least each part of every split can be dragged to, in pixels, by the split's id.
 * `bar` is the width of a divider. The layout never asks for more width than two panes
 * side by side do: with three or four in a row, each may be made narrower instead.
 */
export function minimums(tree: LayoutNode, bar: number): Map<string, [first: number, second: number]> {
  const columns = columnsOf(tree);
  const widest = 2 * PANE_MIN.width + bar;
  const width = Math.min(PANE_MIN.width, Math.floor((widest - (columns - 1) * bar) / columns));
  const result = new Map<string, [number, number]>();
  const measure = (node: LayoutNode): { width: number; height: number } => {
    if (isPane(node)) return { width, height: PANE_MIN.height };
    const [a, b] = [measure(node.first), measure(node.second)];
    const x = node.axis === "x";
    result.set(node.id, x ? [a.width, b.width] : [a.height, b.height]);
    return {
      width: x ? a.width + bar + b.width : Math.max(a.width, b.width),
      height: x ? Math.max(a.height, b.height) : a.height + bar + b.height,
    };
  };
  measure(tree);
  return result;
}

/** What a divider sits between, for screen readers: "the template and the output". */
export function splitLabel(node: SplitNode): string {
  const { first, second } = node;
  const x = node.axis === "x";
  if (isPane(first) && isPane(second)) return `the ${first} and the ${second}`;
  if (isPane(first)) return `the ${first} and the panes ${x ? "to its right" : "below it"}`;
  if (isPane(second)) return `the ${second} and the panes ${x ? "to its left" : "above it"}`;
  return x ? "the left and right columns" : "the top and bottom rows";
}

/** The drop under a pointer `x` and `y` across a pane, each from 0 to 1: an edge within `edge` of it, else the middle. */
export function zoneAt(x: number, y: number, edge = 0.3): Side | "center" {
  const near: [Side, number][] = [["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]];
  const [side, distance] = near.reduce((best, next) => (next[1] < best[1] ? next : best));
  return distance < edge ? side : "center";
}
