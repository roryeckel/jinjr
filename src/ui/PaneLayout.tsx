/**
 * The four workspace panes, in the arrangement the user gave them. A pane is
 * dragged by its header: onto the middle of another pane to swap with it, onto
 * one of its edges to take that half of its place, or onto an edge of the
 * workspace to take that whole side. The arrangement is kept in the browser.
 *
 * Each pane is drawn once, into an element of its own that is put wherever the
 * arrangement says. Moving a pane therefore rebuilds nothing: the editor keeps
 * its undo history and every pane keeps its state.
 *
 * On narrow screens the panes are stacked in their usual order and are not moved.
 */
import { GripVertical } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { beginDrag } from "./drag";
import { Menu, MenuItem, PaneMoverContext, type PaneMover } from "./kit";
import {
  DEFAULT_LAYOUT,
  isPane,
  isSplitId,
  minimums,
  movePane,
  newSplitId,
  PANES,
  parseLayout,
  placePanes,
  sameArrangement,
  splitLabel,
  splitsOf,
  zoneAt,
  type Box,
  type Drop,
  type LayoutNode,
  type PaneId,
  type Side,
} from "./layout";
import { BAR, forgetLayout, givenShare, Split, writeLayout } from "./Split";

const PANES_KEY = "jinjr:panes";
const TITLES: Record<PaneId, string> = { template: "Template", output: "Output", inputs: "Inputs", tools: "Tools" };
/** Tailwind's `lg`: below it the panes are stacked. */
const WIDE = "(min-width: 64rem)";
/** A pointer this close to an edge of the workspace, or beyond it, means that whole side. */
const EDGE = 12;
/** A press becomes a drag after moving this far, so a click on a header moves nothing. */
const SLACK = 6;

/** The share of its room a split gives its first part until its divider is dragged. */
const initialShare = (id: string) => (id === "rows" ? 0.55 : 0.5);

/** Back in the starting arrangement, the dividers go by their usual names again. */
const settle = (tree: LayoutNode) => (sameArrangement(tree, DEFAULT_LAYOUT) ? DEFAULT_LAYOUT : tree);

function readArrangement(): LayoutNode {
  let tree = DEFAULT_LAYOUT;
  try {
    tree = settle(parseLayout(JSON.parse(localStorage.getItem(PANES_KEY) ?? "null")) ?? DEFAULT_LAYOUT);
  } catch {
    // not JSON: the starting arrangement
  }
  return tree;
}

function writeArrangement(tree: LayoutNode) {
  try {
    if (tree === DEFAULT_LAYOUT) localStorage.removeItem(PANES_KEY);
    else localStorage.setItem(PANES_KEY, JSON.stringify(tree));
  } catch {
    // storage full or unavailable: the arrangement lasts for this visit only
  }
}

/** Whether the screen is wide enough for the panes to sit side by side. `before` is called just ahead of each change. */
function useWide(before: () => void): boolean {
  const ahead = useRef(before);
  ahead.current = before;
  const subscribe = useCallback((notify: () => void) => {
    const media = matchMedia(WIDE);
    const change = () => {
      ahead.current();
      notify();
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return useSyncExternalStore(subscribe, () => matchMedia(WIDE).matches);
}

/** The element each pane is drawn into. It fills the place it is put in; stacked, it is not a box at all. */
function makeHosts(): Record<PaneId, HTMLElement> {
  const host = () => {
    const element = document.createElement("div");
    element.className = "min-h-0 min-w-0 transition-opacity max-lg:contents lg:h-full lg:data-moving:opacity-40 lg:[&>section]:h-full";
    return element;
  };
  return { template: host(), output: host(), inputs: host(), tools: host() };
}

/** A place in the arrangement, holding the element of the pane that sits there. */
function Slot({ host }: { host: HTMLElement }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Only when it is somewhere else: putting an element where it already is still takes the keyboard from it.
    if (place.current && host.parentNode !== place.current) place.current.appendChild(host);
  }, [host]);
  return <div ref={place} className="min-h-0 min-w-0 max-lg:contents" />;
}

/**
 * For controls outside the panes, such as Settings: what puts the panes back
 * where they started, or null while they are there.
 */
const outside = { reset: null as (() => void) | null, watchers: new Set<() => void>() };
const watchReset = (notify: () => void) => {
  outside.watchers.add(notify);
  return () => void outside.watchers.delete(notify);
};
function offerReset(reset: (() => void) | null) {
  if (outside.reset === reset) return;
  outside.reset = reset;
  for (const notify of outside.watchers) notify();
}
export function usePaneReset(): (() => void) | null {
  return useSyncExternalStore(watchReset, () => outside.reset);
}

/** A drag in hand. */
interface Drag {
  /** Stops moving the pane, and waits for the release so that it presses nothing. */
  giveUp(): void;
  /** Forgets the drag at once. */
  end(): void;
}

export function PaneLayout({ panes }: { panes: Record<PaneId, ReactNode> }) {
  const [hosts] = useState(makeHosts);
  const [tree, setTree] = useState(readArrangement);
  const latest = useRef(tree);
  latest.current = tree;
  const preview = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** What an element loses when it is moved in the page, noted just before the panes move. */
  const kept = useRef<{ scrolled: [Element, number, number][]; focused: HTMLElement | null } | null>(null);
  const keep = () => {
    const all = Object.values(hosts);
    const scrolled: [Element, number, number][] = [];
    for (const host of all) {
      for (const element of host.querySelectorAll("*")) {
        if (element.scrollTop || element.scrollLeft) scrolled.push([element, element.scrollTop, element.scrollLeft]);
      }
    }
    const active = document.activeElement;
    kept.current = { scrolled, focused: active instanceof HTMLElement && all.some((host) => host.contains(active)) ? active : null };
  };
  // A window made narrow or wide moves the panes too, when they are not in their starting places.
  const wide = useWide(keep);
  const shown = wide ? tree : DEFAULT_LAYOUT;

  useLayoutEffect(() => {
    const state = kept.current;
    kept.current = null;
    if (!state) return;
    for (const [element, top, left] of state.scrolled) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
    state.focused?.focus({ preventScroll: true });
  }, [shown, wide]);

  // Stacked panes are not moved: a pane held while the window is made narrow is let go of.
  useEffect(() => {
    if (!wide) drag.current?.giveUp();
  }, [wide]);
  useEffect(() => () => drag.current?.end(), []);
  // Sizes saved for splits that are not there, such as those of a stored arrangement that could not be read.
  useEffect(() => {
    const ids = new Set(splitsOf(latest.current).map((split) => split.id));
    forgetLayout((id) => isSplitId(id) && !ids.has(id));
  }, []);

  const arrange = (wanted: LayoutNode) => {
    const from = latest.current;
    const next = settle(wanted);
    if (next === from) return;
    keep();
    // A divider that is gone takes its size with it.
    const staying = new Set(splitsOf(next).map((split) => split.id));
    for (const split of splitsOf(from)) if (!staying.has(split.id)) writeLayout(split.id, null);
    writeArrangement(next);
    latest.current = next;
    setTree(next);
  };
  useEffect(() => {
    offerReset(tree === DEFAULT_LAYOUT ? null : () => arrange(DEFAULT_LAYOUT));
    return () => offerReset(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);
  /** The arrangement after `pane` is dropped at `drop`: the one there is now if that moves nothing. */
  const after = (pane: PaneId, drop: Drop) => settle(movePane(latest.current, pane, drop, newSplitId(latest.current)));

  /**
   * Where the panes are drawn now, and the workspace: the area they are given, which in a
   * window too small for their least sizes they run past. Null while they are stacked.
   */
  const measure = () => {
    // A plain object: the browser's rectangle keeps its numbers where a spread does not find them.
    const boxOf = (element: Element): Box => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const given = frame.current?.parentElement;
    if (!given) return null;
    const all = boxOf(given);
    if (all.right <= all.left || all.bottom <= all.top) return null;
    return { all, boxes: new Map(PANES.map((pane) => [pane, boxOf(hosts[pane])])) };
  };
  /** Where `pane` would go if let go at this point, and the place it would then take; null where letting go changes nothing. */
  const dropAt = (pane: PaneId, x: number, y: number): { drop: Drop; box: Box } | null => {
    const measured = measure();
    if (!measured) return null;
    const { all, boxes } = measured;
    const edges: [Side, number][] = [["left", x - all.left], ["right", all.right - x], ["top", y - all.top], ["bottom", all.bottom - y]];
    const [side, distance] = edges.reduce((best, next) => (next[1] < best[1] ? next : best));
    let drop: Drop | null = null;
    if (distance < EDGE) drop = { on: "all", zone: side };
    else {
      for (const [other, box] of boxes) {
        if (other === pane || x < box.left || x >= box.right || y < box.top || y >= box.bottom) continue;
        drop = { on: other, zone: zoneAt((x - box.left) / (box.right - box.left), (y - box.top) / (box.bottom - box.top)) };
      }
    }
    const next = drop && after(pane, drop);
    if (!drop || !next || next === latest.current) return null;
    // As the dividers will lay it out: those that stay keep the size they were given, new ones start
    // where they always do, and no pane is made smaller than it can be.
    const box = placePanes(next, all, (split) => givenShare(split.id) ?? initialShare(split.id), BAR, minimums(next, BAR)).get(pane);
    return box ? { drop, box } : null;
  };

  const grab = (pane: PaneId) => (event: ReactPointerEvent<HTMLElement>) => {
    // One pane at a time: a second finger is not a second drag.
    if (event.button !== 0 || !event.isPrimary || !matchMedia(WIDE).matches) return;
    const target = event.target as Element;
    // The controls in a header keep their own presses. The handle is both: pressed it opens its menu, dragged it moves the pane.
    const onHandle = Boolean(target.closest("[data-pane-handle]"));
    if (!onHandle && target.closest("button, a, input, select, textarea, label")) return;
    // A drag whose release never arrived must not stand in the way of this one.
    drag.current?.end();
    // A drag is not a reason to take the keyboard away from the editor, or to select text.
    if (!onHandle) event.preventDefault();
    const header = event.currentTarget;
    const pointer = event.pointerId;
    const from = { x: event.clientX, y: event.clientY };
    let state: "pressed" | "moving" | "given up" = "pressed";
    /** Whether the press became a drag at any time, so that its release is not a click. */
    let dragged = false;
    let drop: Drop | null = null;
    /** While the pane is moving: tells the page its drag is over. */
    let over: (() => void) | null = null;

    /** Puts the page back as it is when nothing is dragged. */
    const putDown = () => {
      delete hosts[pane].dataset.moving;
      header.style.cursor = "";
      if (preview.current) preview.current.style.display = "none";
      if (header.hasPointerCapture(pointer)) header.releasePointerCapture(pointer);
      over?.();
      over = null;
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointer || state === "given up") return;
      if (state === "pressed") {
        if (Math.hypot(move.clientX - from.x, move.clientY - from.y) < SLACK) return;
        // A divider held by another pointer is let go of; so is this pane, if a divider is taken up next.
        // While it lasts, the pointer keeps its grabbing shape and selects no text wherever it goes.
        over = beginDrag(giveUp, "grabbing");
        state = "moving";
        dragged = true;
        // Keep hearing from the pointer when it leaves the window.
        try {
          header.setPointerCapture(pointer);
        } catch {
          // the pointer is already gone; the release will say so
        }
        hosts[pane].dataset.moving = "";
        header.style.cursor = "grabbing";
      }
      const found = dropAt(pane, move.clientX, move.clientY);
      drop = found?.drop ?? null;
      const shade = preview.current;
      if (!shade) return;
      shade.style.display = found ? "flex" : "none";
      if (!found) return;
      shade.textContent = TITLES[pane];
      shade.style.left = `${found.box.left}px`;
      shade.style.top = `${found.box.top}px`;
      shade.style.width = `${found.box.right - found.box.left}px`;
      shade.style.height = `${found.box.bottom - found.box.top}px`;
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", end);
      if (drag.current === held) drag.current = null;
      if (state === "moving") putDown();
      state = "given up";
    };
    const giveUp = () => {
      if (state === "moving") putDown();
      state = "given up";
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return;
      const place = state === "moving" ? drop : null;
      end();
      if (dragged) {
        // Letting go at the end of a drag, or of one given up, is not a click on whatever is under the pointer.
        const swallow = (click: MouseEvent) => {
          click.stopPropagation();
          click.preventDefault();
        };
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      }
      if (place) arrange(after(pane, place));
    };
    // No release follows a pointer the browser took away, or a window that lost the pointer.
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === pointer) end();
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || state !== "moving") return;
      key.stopPropagation();
      giveUp();
    };
    // The pointer pressed again without having come up: its release was missed, and what follows is not this drag's.
    const onPress = (press: PointerEvent) => {
      if (press.pointerId === pointer) end();
    };
    const held: Drag = { giveUp, end };
    drag.current = held;
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", end);
  };

  /** The control before a pane's title: a grip to drag, and a menu of the same moves for the keyboard. */
  const handle = (pane: PaneId) => (
    <Menu
      label={<GripVertical size={12} className="shrink-0" />}
      button={{
        variant: "ghost",
        size: "sm",
        // As wide as the header's padding, which is where it sits (see Pane).
        className: "!w-2.5 cursor-grab !rounded-sm !px-0 !text-faint hover:!text-ink",
        "aria-label": `Move the ${TITLES[pane]} pane`,
        title: "Drag to move this pane. Click for places to put it.",
      }}
    >
      {(close) => {
        // Only the moves that change something. Each is worked out again when chosen.
        const move = (label: string, drop: Drop) =>
          after(pane, drop) === latest.current ? null : (
            <MenuItem key={label} onClick={() => { close(); arrange(after(pane, drop)); }}>{label}</MenuItem>
          );
        return (
          <>
            {PANES.filter((other) => other !== pane).map((other) => move(`Swap with ${TITLES[other]}`, { on: other, zone: "center" }))}
            {move("Move to the left, full height", { on: "all", zone: "left" })}
            {move("Move to the right, full height", { on: "all", zone: "right" })}
            {move("Move to the top, full width", { on: "all", zone: "top" })}
            {move("Move to the bottom, full width", { on: "all", zone: "bottom" })}
            {latest.current !== DEFAULT_LAYOUT && (
              <MenuItem hint="Puts all four panes back where they started." onClick={() => { close(); arrange(DEFAULT_LAYOUT); }}>Reset the layout</MenuItem>
            )}
          </>
        );
      }}
    </Menu>
  );

  // One per pane, and the same ones until the arrangement changes, so that drawing this again does not redraw the panes.
  const movers = useMemo(
    () => Object.fromEntries(PANES.map((pane) => [pane, { grab: grab(pane), handle: handle(pane) }])) as Record<PaneId, PaneMover>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tree],
  );

  const least = minimums(shown, BAR);
  const draw = (node: LayoutNode): ReactNode =>
    isPane(node) ? (
      <Slot key={node} host={hosts[node]} />
    ) : (
      <Split
        key={node.id}
        id={node.id}
        axis={node.axis}
        label={splitLabel(node)}
        initial={initialShare(node.id)}
        min={least.get(node.id) ?? 0}
        first={draw(node.first)}
        second={draw(node.second)}
      />
    );

  return (
    <>
      {/* Not a box of its own: it marks where the workspace is, so that the area the panes are given can be measured. */}
      <div ref={frame} className="contents lg:[&>*]:h-full">{draw(shown)}</div>
      {PANES.map((pane) => createPortal(<PaneMoverContext.Provider value={movers[pane]}>{panes[pane]}</PaneMoverContext.Provider>, hosts[pane], pane))}
      {createPortal(
        <div
          ref={preview}
          aria-hidden="true"
          data-testid="pane-drop"
          style={{ display: "none" }}
          className="pointer-events-none fixed z-40 items-center justify-center rounded-lg border-2 border-accent bg-accent-soft/75 text-[11px] font-semibold tracking-wider text-accent uppercase transition-[left,top,width,height] duration-100"
        />,
        document.body,
      )}
    </>
  );
}
