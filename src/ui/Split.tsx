/**
 * Two regions side by side or stacked, with a bar between them that is dragged
 * to resize them. The chosen sizes are kept in the browser.
 *
 * On narrow screens the regions are stacked by the page instead, each as tall
 * as its content, so the bar and the split disappear (`display: contents`).
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { beginDrag } from "./drag";
import { cx } from "./kit";

/** Width of the bar, which is also the gap between panes. */
export const BAR = 8;
const LAYOUT_KEY = "jinjr:layout";

function readLayout(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}");
    return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Saves the size of the split called `id`, or with null forgets it. */
export function writeLayout(id: string, size: number | null) {
  try {
    const layout = readLayout();
    if (size === null) delete layout[id];
    else layout[id] = size;
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // storage full or unavailable: the layout lasts for this visit only
  }
}

/** The share of its room each split now drawn gives its first region, by name. */
const drawn = new Map<string, number>();

/**
 * The share of its room the split called `id` is asked to give its first region: the one it has
 * now if it is drawn, else the one saved for it, else null. The least sizes of its regions can
 * make it be drawn otherwise.
 */
export function givenShare(id: string): number | null {
  const live = drawn.get(id);
  if (live !== undefined) return live;
  const stored = readLayout()[id];
  return typeof stored === "number" && Number.isFinite(stored) && stored > 0 && stored < 1 ? stored : null;
}

/** Forgets every saved size whose name `gone` picks out. */
export function forgetLayout(gone: (id: string) => boolean) {
  try {
    const layout = readLayout();
    const ids = Object.keys(layout).filter(gone);
    if (!ids.length) return;
    for (const id of ids) delete layout[id];
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // storage unavailable: there is nothing to forget
  }
}

export interface SplitProps {
  /** The size is saved under this name. */
  id: string;
  /** "x": first is left of second. "y": first is above second. */
  axis: "x" | "y";
  /** What the bar sits between, for screen readers: "template and inputs". */
  label: string;
  /**
   * Starting size of the first region: its share of the space (between 0 and 1),
   * or with `fixed` its size in pixels, the second region taking the rest.
   */
  initial: number;
  fixed?: boolean;
  /** Smallest size of each region, in pixels: one number for both, or one each. */
  min: number | [first: number, second: number];
  /** Null leaves the whole space to the second region, without a bar. */
  first: ReactNode;
  second: ReactNode;
}

export function Split({ id, axis, label, initial, fixed = false, min, first, second }: SplitProps) {
  const root = useRef<HTMLDivElement>(null);
  const firstRegion = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => {
    const stored = readLayout()[id];
    const valid = typeof stored === "number" && Number.isFinite(stored) && stored > 0 && (fixed || stored < 1);
    return valid ? stored : initial;
  });
  // The size as of the last pointer or key event. A release can arrive before
  // the render of the move just before it, so this, not `size`, is what is saved.
  const latest = useRef(size);
  /** While a drag is on: where on the bar it was grabbed, the size it started from, and the pointer that holds the bar. */
  const drag = useRef<{ grab: number; from: number; pointer: number; bar: HTMLElement } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** While a drag is on: tells the page it is over. */
  const release = useRef<(() => void) | null>(null);
  /** As laid out, in percent: the first region's share of the space, and the least and most it can have. */
  const [shown, setShown] = useState<{ now: number; least: number; most: number } | null>(null);
  const x = axis === "x";
  const [minFirst, minSecond] = typeof min === "number" ? [min, min] : min;
  const open = first != null;

  const extent = (element: HTMLElement | null) => {
    const box = element?.getBoundingClientRect();
    return box ? (x ? box.width : box.height) : 0;
  };
  /** Space the two regions share, in pixels. */
  const room = () => Math.max(0, extent(root.current) - BAR);
  /** The size that puts the first region at `pixels`, kept within what both regions need. */
  const fromPixels = (pixels: number) => {
    const total = room();
    if (total <= 0) return latest.current;
    const clamped = Math.min(Math.max(pixels, minFirst), Math.max(minFirst, total - minSecond));
    return fixed ? clamped : Math.min(clamped / total, 1);
  };
  const resize = (next: number) => {
    latest.current = next;
    setSize(next);
  };
  /**
   * Moves the bar so that the first region is `pixels` long, as far as the minimums allow.
   * False when that leaves it where it is drawn: then nothing changes, so a window too
   * small for the saved size does not replace it with a smaller one.
   */
  const moveTo = (pixels: number) => {
    const next = fromPixels(pixels);
    if (Math.abs((fixed ? next : next * room()) - extent(firstRegion.current)) < 0.5) return false;
    resize(next);
    return true;
  };
  /** Goes back to the starting size and forgets the saved one. */
  const reset = () => {
    resize(initial);
    writeLayout(id, null);
  };

  const stop = () => {
    const ended = drag.current;
    if (!ended) return;
    drag.current = null;
    release.current?.();
    release.current = null;
    // Ended from outside (another drag began, the bar went away), the pointer may still be held to the bar.
    if (ended.bar.hasPointerCapture(ended.pointer)) ended.bar.releasePointerCapture(ended.pointer);
    setDragging(false);
    // A click on the bar without a move is not a choice of size.
    if (latest.current !== ended.from) writeLayout(id, latest.current);
  };
  // The bar can go away under the pointer (the side panel closed from the keyboard): no release will reach it.
  useEffect(() => {
    if (!open) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // A split taken away mid-drag (the panes rearranged, the window made narrow) no longer has a drag to end.
  useEffect(() => () => release.current?.(), []);
  // What this split is asked for, for whoever works out where the panes would be drawn.
  useEffect(() => {
    if (fixed) return;
    drawn.set(id, size);
    return () => void drawn.delete(id);
  }, [id, size, fixed]);
  // Screen readers are told where the bar is, not where it was asked to be. Measured once
  // before the first paint too: the observer reports a frame later, and until then the bar
  // would announce made-up limits of 0 and 100.
  useLayoutEffect(() => {
    if (!open || !root.current || !firstRegion.current) return;
    const measure = () => {
      const total = room();
      const percent = (pixels: number) => Math.round(Math.min(Math.max(pixels / total, 0), 1) * 100);
      // Nothing to report while the regions are stacked and the bar is hidden.
      setShown(total > 0 ? { now: percent(extent(firstRegion.current)), least: percent(minFirst), most: percent(total - minSecond) } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    observer.observe(firstRegion.current);
    return () => observer.disconnect();
    // The limits change when the panes on either side do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, x, minFirst, minSecond]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // One drag at a time: a second finger does not start another.
    if (event.button !== 0 || !event.isPrimary) return;
    // A drag is not a reason to take the keyboard away from the editor, or to select text.
    event.preventDefault();
    const bar = event.currentTarget.getBoundingClientRect();
    // While it lasts, the pointer keeps its resize shape and selects no text wherever it goes.
    release.current = beginDrag(stop, x ? "col-resize" : "row-resize");
    drag.current = { grab: x ? event.clientX - bar.left : event.clientY - bar.top, from: latest.current, pointer: event.pointerId, bar: event.currentTarget };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  /** Whether an event is from the pointer that holds the bar: another finger on it moves and ends nothing. */
  const holds = (event: PointerEvent<HTMLDivElement>) => drag.current?.pointer === event.pointerId;
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (holds(event)) stop();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !holds(event) || !root.current) return;
    const box = root.current.getBoundingClientRect();
    moveTo((x ? event.clientX - box.left : event.clientY - box.top) - drag.current.grab);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Leave browser shortcuts such as Alt+Left alone.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 64 : 16;
    // From where the bar is drawn, which the minimums can make differ from the saved size.
    const now = extent(firstRegion.current);
    let moved = false;
    if (event.key === (x ? "ArrowLeft" : "ArrowUp")) moved = moveTo(now - step);
    else if (event.key === (x ? "ArrowRight" : "ArrowDown")) moved = moveTo(now + step);
    else if (event.key === "Home") moved = moveTo(0);
    else if (event.key === "End") moved = moveTo(Infinity);
    else if (event.key === "Enter") reset();
    else return;
    if (moved) writeLayout(id, latest.current);
    event.preventDefault();
  };

  const atLeast = (pixels: number) => (x ? { minWidth: pixels } : { minHeight: pixels });
  const region = "min-h-0 min-w-0 max-lg:contents lg:[&>*]:h-full";
  const percent = shown?.now ?? (fixed ? 0 : Math.round(size * 100));
  return (
    <div ref={root} className={cx("min-h-0 min-w-0 max-lg:contents lg:flex", !x && "lg:flex-col")}>
      {open && (
        <div ref={firstRegion} className={region} style={{ flex: fixed ? `0 1 ${size}px` : `${size} 1 0px`, ...atLeast(minFirst) }}>
          {first}
        </div>
      )}
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation={x ? "vertical" : "horizontal"}
          aria-label={`Resize ${label}`}
          aria-valuenow={percent}
          aria-valuemin={shown?.least ?? 0}
          aria-valuemax={shown?.most ?? 100}
          aria-valuetext={`${percent}% for the ${x ? "left" : "top"} side`}
          title="Drag to resize. Double-click to reset."
          data-dragging={dragging || undefined}
          className={cx(
            "group relative z-10 shrink-0 touch-none select-none max-lg:hidden",
            // A wider target for fingers, which cannot hit eight pixels.
            "pointer-coarse:before:absolute pointer-coarse:before:-inset-2 pointer-coarse:before:content-['']",
            x ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize",
          )}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onLostPointerCapture={onPointerEnd}
          onDoubleClick={reset}
          onKeyDown={onKeyDown}
        >
          <span
            className={cx(
              "pointer-events-none absolute rounded-full bg-accent opacity-0 transition-opacity group-hover:opacity-50 group-data-dragging:opacity-100",
              x ? "inset-y-2 left-[3px] w-0.5" : "inset-x-2 top-[3px] h-0.5",
            )}
          />
        </div>
      )}
      <div className={region} style={{ flex: fixed || !open ? "1 1 0px" : `${Math.max(0, 1 - size)} 1 0px`, ...atLeast(minSecond) }}>
        {second}
      </div>
    </div>
  );
}
