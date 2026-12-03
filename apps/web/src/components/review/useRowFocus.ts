// Keyboard focus follows a keyboard move in the review grid (M2-18; M2-GATE #49).
//
// The request names the row index it is for. A render that commits before the move's own state
// update (a sync store update from a record read landing, say) must not satisfy it with the row
// that is still focused: that left DOM focus on the old row while the grid's roving tabindex had
// already moved on, and every later key acted on the old row.
import { type RefObject, useCallback, useEffect, useRef } from "react";

export function useRowFocus(container: RefObject<HTMLElement | null>) {
  const request = useRef<number | null>(null);

  const tryFocus = useCallback(() => {
    const i = request.current;
    if (i === null) return;
    const el = container.current?.querySelector<HTMLElement>(`[data-row-index="${i}"]`);
    if (!el) return;
    request.current = null;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
  }, [container]);

  /** Asks for focus on row `i`: now when it is rendered, else once the window renders it. */
  const requestFocus = useCallback(
    (i: number) => {
      request.current = i;
      tryFocus();
    },
    [tryFocus],
  );

  // Every commit: the requested row may have just been rendered by the window.
  useEffect(() => {
    tryFocus();
  });

  return requestFocus;
}
