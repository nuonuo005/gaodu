export interface ArticleScrollSide {
  scroller: HTMLElement;
  lineAt(top: number): number | undefined;
  topAt(line: number): number | undefined;
}

function scrollRange(element: HTMLElement): number {
  return Math.max(0, element.scrollHeight - element.clientHeight);
}

/** Interpolate within source blocks; clamp when the viewport reaches the end. */
export function interpolatePosition(points: readonly (readonly [number, number])[], value: number): number | undefined {
  if (!points.length) return undefined;
  let low = 0;
  let high = points.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (points[mid][0] <= value) low = mid;
    else high = mid;
  }
  const [start, from] = points[low];
  const [end, to] = points[high];
  if (value <= start || end <= start) return from;
  if (value >= end) return to;
  return from + (to - from) * (value - start) / (end - start);
}

export function domArticleScroll(scroller: HTMLElement, anchors: HTMLElement = scroller): ArticleScrollSide {
  const measure = (): [number, number][] => {
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const points: [number, number][] = [];
    for (const element of Array.from(anchors.querySelectorAll<HTMLElement>('[data-kx-line]'))) {
      const line = Number(element.dataset.kxLine);
      const top = element.getBoundingClientRect().top - origin;
      const previous = points.at(-1);
      if (!Number.isFinite(line) || (previous && (line <= previous[0] || top <= previous[1]))) continue;
      points.push([line, top]);
    }
    return points;
  };
  return {
    scroller,
    lineAt: (top) => interpolatePosition(measure().map(([line, y]) => [y, line]), top),
    topAt: (line) => interpolatePosition(measure(), line),
  };
}

/** Coalesce scroll work into one frame and suppress echoes caused by our own writes. */
export function linkArticleScroll(left: ArticleScrollSide, right: ArticleScrollSide) {
  const win = left.scroller.ownerDocument.defaultView!;
  const expected = new Map<ArticleScrollSide, number>();
  let frame: number | undefined;
  let pending: ArticleScrollSide | undefined;

  const write = (side: ArticleScrollSide, position: number) => {
    const top = Math.max(0, Math.min(position, scrollRange(side.scroller)));
    if (Math.abs(side.scroller.scrollTop - top) <= 1) return;
    side.scroller.scrollTop = top;
    expected.set(side, side.scroller.scrollTop);
  };

  const sync = (source: ArticleScrollSide) => {
    const target = source === left ? right : left;
    if (!source.scroller.isConnected || !target.scroller.isConnected ||
        !source.scroller.clientHeight || !target.scroller.clientHeight) return;
    const range = scrollRange(source.scroller);
    const top = source.scroller.scrollTop;
    const max = scrollRange(target.scroller);
    if (range <= 1) return;
    if (top <= 1) { write(target, 0); return; }
    if (top >= range - 1) { write(target, max); return; }
    const line = source.lineAt(top);
    const destination = line === undefined ? undefined : target.topAt(line);
    write(target, destination ?? (top / range) * max);
  };

  const onScroll = (side: ArticleScrollSide) => {
    const assigned = expected.get(side);
    expected.delete(side);
    if (assigned !== undefined && Math.abs(side.scroller.scrollTop - assigned) <= 1) return;
    pending = side;
    if (frame !== undefined) return;
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      if (pending) sync(pending);
      pending = undefined;
    });
  };
  const fromLeft = () => onScroll(left);
  const fromRight = () => onScroll(right);
  left.scroller.addEventListener('scroll', fromLeft, { passive: true });
  right.scroller.addEventListener('scroll', fromRight, { passive: true });

  return {
    alignToSource: () => sync(left),
    alignToPreview: () => sync(right),
    restorePreviewLine(line: number) {
      const top = right.topAt(line);
      if (top !== undefined) write(right, top);
    },
    dispose() {
      left.scroller.removeEventListener('scroll', fromLeft);
      right.scroller.removeEventListener('scroll', fromRight);
      if (frame !== undefined) win.cancelAnimationFrame(frame);
    },
  };
}
