/**
 * A viewport width for `useMediaQuery`. jsdom has no `matchMedia` (MUI then
 * reads every query as false, the wide layout), so a test that needs a size
 * installs this fake, which answers `min-width` and `max-width` queries for
 * that width. `test-setup.ts` removes it after every test.
 */
export function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (media: string): MediaQueryList => ({
      media,
      matches: matchesWidth(media, width),
      onchange: null,
      // The width never changes within a test, so nothing is ever notified.
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

/**
 * Back to jsdom's own window, which has no `matchMedia`. A spec that runs in
 * the node environment has no window at all, so nothing to reset.
 */
export function resetViewport(): void {
  if (typeof window === 'undefined') return;
  Reflect.deleteProperty(window, 'matchMedia');
}

/** Whether every `(min-width: Npx)` and `(max-width: Npx)` in `media` holds. */
function matchesWidth(media: string, width: number): boolean {
  const conditions = [...media.matchAll(/\((min|max)-width:\s*([\d.]+)px\)/g)];
  if (conditions.length === 0) {
    throw new Error(`the viewport fake cannot answer "${media}"`);
  }
  return conditions.every(([, bound, px]) =>
    bound === 'min' ? width >= Number(px) : width <= Number(px),
  );
}
