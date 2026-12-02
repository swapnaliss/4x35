// A dependency-free row windowing hook for the review grid (M2-18, ADR 0012: only a window of rows
// is in the DOM). Its shape follows TanStack Virtual's `useVirtualizer` (count, estimateSize,
// overscan, getScrollElement, measureElement, scrollToIndex, getVirtualItems, getTotalSize) so the
// grid can swap to `@tanstack/react-virtual` without changing the grid itself. Rows are measured
// with a ResizeObserver (an expanded row grows); offsets are prefix sums over the measured or
// estimated heights. Rows in `keep` (the focused row) are always rendered, so focus never unmounts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export interface WindowedItem {
  index: number;
  key: string;
  start: number;
  size: number;
}

export interface WindowedRowsOptions {
  count: number;
  getKey: (index: number) => string;
  estimateSize: number;
  overscan?: number;
  getScrollElement: () => HTMLElement | null;
  /** Height of sticky content above the rows inside the scroll element (the header row). */
  paddingStart?: number;
  /** Indexes always rendered (the focused row). */
  keep?: readonly number[];
}

export interface WindowedRows {
  items: WindowedItem[];
  totalSize: number;
  /** The last index in the visible window (without overscan), for loading the next page. */
  lastVisible: number;
  measureElement: (el: HTMLElement | null) => void;
  /** Scrolls the least distance that shows the row (`block: "nearest"`). */
  scrollToIndex: (index: number) => void;
  /** Number of rows that fit in the viewport, for Page Up / Page Down. */
  pageSize: number;
}

export function useWindowedRows({
  count,
  getKey,
  estimateSize,
  overscan = 8,
  getScrollElement,
  paddingStart = 0,
  keep = [],
}: WindowedRowsOptions): WindowedRows {
  const sizes = useRef(new Map<string, number>());
  const [version, setVersion] = useState(0);
  const [viewport, setViewport] = useState({ top: 0, height: 0 });

  // Prefix sums: offsets[i] is the top of row i, offsets[count] the total height.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version re-reads the measured sizes
  const offsets = useMemo(() => {
    const out = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) {
      out[i + 1] = (out[i] ?? 0) + (sizes.current.get(getKey(i)) ?? estimateSize);
    }
    return out;
  }, [count, getKey, estimateSize, version]);

  useLayoutEffect(() => {
    const el = getScrollElement();
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setViewport((v) =>
        v.top === el.scrollTop && v.height === el.clientHeight
          ? v
          : { top: el.scrollTop, height: el.clientHeight },
      );
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [getScrollElement]);

  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    observer.current = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const key = el.dataset.windowKey;
        if (!key) continue;
        const h = el.offsetHeight;
        if (h > 0 && sizes.current.get(key) !== h) {
          sizes.current.set(key, h);
          changed = true;
        }
      }
      if (changed) setVersion((v) => v + 1);
    });
    return () => observer.current?.disconnect();
  }, []);

  // Sizes are recorded only by the ResizeObserver (it reports each element once on observe and on
  // every later change, such as a record read landing or a row expanding), and each change bumps
  // the version so the offsets are recomputed: rows never overlap.
  const measureElement = useCallback((el: HTMLElement | null) => {
    if (el) observer.current?.observe(el);
  }, []);

  // Binary search: the first row whose bottom is below `y`.
  const rowAt = useCallback(
    (y: number) => {
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((offsets[mid + 1] ?? 0) <= y) lo = mid + 1;
        else hi = mid;
      }
      return Math.max(0, lo);
    },
    [offsets, count],
  );

  // Row content y of the viewport's top edge is scrollTop; the sticky header takes paddingStart.
  const top = viewport.top;
  const height = Math.max(estimateSize, (viewport.height || estimateSize * 10) - paddingStart);
  const first = count === 0 ? 0 : rowAt(top);
  const last = count === 0 ? -1 : rowAt(top + height);
  const start = Math.max(0, first - overscan);
  const end = Math.min(count - 1, last + overscan);

  const items: WindowedItem[] = [];
  const add = (i: number) =>
    items.push({
      index: i,
      key: getKey(i),
      start: offsets[i] ?? 0,
      size: (offsets[i + 1] ?? 0) - (offsets[i] ?? 0),
    });
  for (const k of keep) if (k >= 0 && k < count && (k < start || k > end)) add(k);
  for (let i = start; i <= end; i++) add(i);
  items.sort((a, b) => a.index - b.index);

  const scrollToIndex = useCallback(
    (index: number) => {
      const el = getScrollElement();
      if (!el || index < 0 || index >= count) return;
      const rowTop = (offsets[index] ?? 0) + paddingStart;
      const rowBottom = (offsets[index + 1] ?? 0) + paddingStart;
      // The sticky header covers `paddingStart` pixels at the top of the viewport.
      if (rowTop - paddingStart < el.scrollTop) el.scrollTop = rowTop - paddingStart;
      else if (rowBottom > el.scrollTop + el.clientHeight)
        el.scrollTop = rowBottom - el.clientHeight;
    },
    [getScrollElement, offsets, count, paddingStart],
  );

  return {
    items,
    totalSize: offsets[count] ?? 0,
    lastVisible: last,
    measureElement,
    scrollToIndex,
    pageSize: Math.max(1, Math.floor(height / estimateSize)),
  };
}
