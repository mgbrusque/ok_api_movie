export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export interface Box { left: number; top: number; width: number; height: number }

export function nextIndex(origin: Box, candidates: Box[], direction: Direction): number {
  const horizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';
  const sign = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1;
  const ox = origin.left + origin.width / 2, oy = origin.top + origin.height / 2;
  let winner = -1, best = Infinity;
  candidates.forEach((box, index) => {
    const dx = box.left + box.width / 2 - ox, dy = box.top + box.height / 2 - oy;
    const primary = (horizontal ? dx : dy) * sign;
    if (primary <= 1) return;
    const cross = Math.abs(horizontal ? dy : dx);
    const overlap = horizontal
      ? box.top < origin.top + origin.height && box.top + box.height > origin.top
      : box.left < origin.left + origin.width && box.left + box.width > origin.left;
    // Measure the gap between edges so a wide input is not penalized for
    // having its center far away from a smaller button directly above it.
    const gap = horizontal
      ? Math.max(0, sign > 0 ? box.left - (origin.left + origin.width) : origin.left - (box.left + box.width))
      : Math.max(0, sign > 0 ? box.top - (origin.top + origin.height) : origin.top - (box.top + box.height));
    const score = gap + (overlap ? cross * .001 : cross * 3 + 10000);
    if (score < best) { best = score; winner = index; }
  });
  return winner;
}

export function moveFocus(scope: HTMLElement, direction: Direction) {
  const targets = Array.from(scope.querySelectorAll<HTMLElement>('[data-tv-focus]'))
    .filter(el => el.getClientRects().length > 0 && !el.matches(':disabled') && el.tabIndex >= 0);
  const active = document.activeElement as HTMLElement | null;
  const current = active && targets.includes(active) ? active : null;
  const target = current ? targets[nextIndex(current.getBoundingClientRect(), targets.map(el => el.getBoundingClientRect()), direction)] : targets[0];
  if (target) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
