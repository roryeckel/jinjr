/**
 * One drag at a time among those that take over the page while they last: a
 * divider being resized, a pane being moved. While one is on, the pointer keeps
 * the drag's shape wherever it goes and selects no text. Two can start together
 * with two fingers, or a mouse and a finger: the later one ends the earlier.
 */

let current: { end(): void } | null = null;

/**
 * Starts a drag that shows `cursor`, first ending the one in hand, if any, by
 * calling the `end` it gave. Call what this returns when the drag is over: it
 * puts the pointer and text selection back, unless another drag has taken over.
 * An `end` must not start a drag itself.
 */
export function beginDrag(end: () => void, cursor: string): () => void {
  const claim = { end };
  const previous = current;
  current = claim;
  previous?.end();
  const body = document.body.style;
  body.cursor = cursor;
  body.userSelect = "none";
  return () => {
    if (current !== claim) return;
    current = null;
    body.cursor = "";
    body.userSelect = "";
  };
}
