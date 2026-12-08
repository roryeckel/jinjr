/**
 * Two regions side by side or stacked, with a bar between them that is dragged
 * to resize them. The chosen sizes are kept in the browser.
 *
 * On narrow screens the regions are stacked by the page instead, each as tall
 * as its content, so the bar and the split disappear (`display: contents`).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cx } from "./kit";

/** Width of the bar, which is also the gap between panes. */
const BAR = 8;
const LAYOUT_KEY = "jinjr:layout";

function readLayout(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}");
    return typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeLayout(id: string, size: number | null) {
  try {
    const layout = readLayout();
    if (size === null) delete layout[id];
    else layout[id] = size;
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // storage full or unavailable: the layout lasts for this visit only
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
  const [size, setSize] = useState(() => {
    const stored = readLayout()[id];
    const valid = typeof stored === "number" && Number.isFinite(stored) && stored > 0 && (fixed || stored < 1);
    return valid ? stored : initial;
  });
  const [dragging, setDragging] = useState(false);
  /** Distance from the pointer to the start of the bar when the drag began. */
  const grab = useRef(0);
  const x = axis === "x";
  const [minFirst, minSecond] = typeof min === "number" ? [min, min] : min;

  /** Space the two regions share, in pixels. */
  const room = () => {
    const box = root.current?.getBoundingClientRect();
    return Math.max(0, (box ? (x ? box.width : box.height) : 0) - BAR);
  };
  /** The size that puts the first region at `pixels`, kept within what both regions need. */
  const fromPixels = (pixels: number) => {
    const total = room();
    const clamped = Math.min(Math.max(pixels, minFirst), Math.max(minFirst, total - minSecond));
    return fixed ? clamped : total > 0 ? clamped / total : initial;
  };
  const pixels = () => (fixed ? size : size * room());

  const stop = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    writeLayout(id, size);
  };
  // While dragging, the pointer keeps its resize shape and selects no text wherever it goes.
  useEffect(() => {
    if (!dragging) return;
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = x ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };
  }, [dragging, x]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const bar = event.currentTarget.getBoundingClientRect();
    grab.current = x ? event.clientX - bar.left : event.clientY - bar.top;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !root.current) return;
    const box = root.current.getBoundingClientRect();
    setSize(fromPixels((x ? event.clientX - box.left : event.clientY - box.top) - grab.current));
  };
  const commit = (next: number, save = true) => {
    setSize(next);
    writeLayout(id, save ? next : null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const back = x ? "ArrowLeft" : "ArrowUp";
    const forward = x ? "ArrowRight" : "ArrowDown";
    if (event.key === back) commit(fromPixels(pixels() - step));
    else if (event.key === forward) commit(fromPixels(pixels() + step));
    else if (event.key === "Home") commit(fromPixels(0));
    else if (event.key === "End") commit(fromPixels(Infinity));
    else if (event.key === "Enter") commit(initial, false);
    else return;
    event.preventDefault();
  };

  const atLeast = (pixels: number) => (x ? { minWidth: pixels } : { minHeight: pixels });
  const region = "min-h-0 min-w-0 max-lg:contents lg:[&>*]:h-full";
  return (
    <div ref={root} className={cx("min-h-0 min-w-0 max-lg:contents lg:flex", !x && "lg:flex-col")}>
      {first != null && (
        <div className={region} style={{ flex: fixed ? `0 1 ${size}px` : `${size} 1 0px`, ...atLeast(minFirst) }}>
          {first}
        </div>
      )}
      {first != null && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation={x ? "vertical" : "horizontal"}
          aria-label={`Resize ${label}`}
          aria-valuenow={Math.round(fixed ? size : size * 100)}
          aria-valuemin={fixed ? minFirst : 0}
          aria-valuemax={fixed ? undefined : 100}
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
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
          onDoubleClick={() => commit(initial, false)}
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
      <div className={region} style={{ flex: fixed || first == null ? "1 1 0px" : `${1 - size} 1 0px`, ...atLeast(minSecond) }}>
        {second}
      </div>
    </div>
  );
}
