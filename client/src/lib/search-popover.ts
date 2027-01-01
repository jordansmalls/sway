/**
 * Determines whether a focusout/blur event leaving a search popover container
 * should dismiss the popover.
 *
 * Returns `false` when:
 * - focus leaves without a target (`nextFocused === null`),
 * - focus remains inside `container`, or
 * - focus falls back to an ancestor of `container` (for example Radix
 *   `DialogContent` with `tabIndex={-1}` or `document.body` when tapping a
 *   non-focusable `<button>` on iOS/macOS Safari or macOS Firefox before
 *   `click` dispatches).
 *
 * Taps/clicks outside `container` (including on dialog background/padding)
 * are dismissed by the document `pointerdown` listener instead.
 */
export function shouldCloseSearchPopoverOnBlur<
  T extends { contains(other: T | null): boolean } = Node,
>(container: T | null, nextFocused: T | null): boolean {
  if (!container || !nextFocused) return false;
  if (container.contains(nextFocused)) return false;
  if (nextFocused.contains(container)) return false;
  return true;
}
