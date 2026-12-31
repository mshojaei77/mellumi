const DEFAULT_SCROLL_THRESHOLD_PX = 96;

export function isNearScrollEnd(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
  threshold = DEFAULT_SCROLL_THRESHOLD_PX,
): boolean {
  if (![scrollHeight, scrollTop, clientHeight, threshold].every(Number.isFinite)) return false;
  return scrollHeight - scrollTop - clientHeight <= Math.max(0, threshold);
}
