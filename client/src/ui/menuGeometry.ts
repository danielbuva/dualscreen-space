export type Bounds = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

export const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;
type Arrow = typeof arrows[number];

export function flipFrom(first: Bounds, last: Bounds) {
  return `translate(${first.left - last.left}px, ${first.top - last.top}px) scale(${first.width / last.width}, ${first.height / last.height})`;
}

export function revealInsets(source: Bounds, target: Bounds) {
  const width = Math.min(source.width, target.width);
  const height = Math.min(source.height, target.height);
  const left = Math.max(0, Math.min(target.width - width, source.left - target.left));
  const top = Math.max(0, Math.min(target.height - height, source.top - target.top));
  return [top, target.width - left - width, target.height - top - height, left];
}

export function spatialTarget(origin: Bounds, candidates: readonly Bounds[], key: Arrow) {
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  let best = -1;
  let bestScore = Infinity;

  candidates.forEach((box, index) => {
    const dx = box.left + box.width / 2 - origin.left - origin.width / 2;
    const dy = box.top + box.height / 2 - origin.top - origin.height / 2;
    const forward = sign * (horizontal ? dx : dy);
    if (forward <= 1) return;
    const across = Math.abs(horizontal ? dy : dx);
    const lane = horizontal ? (origin.height + box.height) / 2 : (origin.width + box.width) / 2;
    // Stay in the current row or column when it has a neighbor.
    const score = forward + 2 * across + (across >= lane ? 1000 : 0);
    if (score < bestScore) {
      best = index;
      bestScore = score;
    }
  });

  return best;
}
