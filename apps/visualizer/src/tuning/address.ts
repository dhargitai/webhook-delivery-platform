/**
 * A number from the address of the page, such as `?places=5`, so that a
 * measurement or an odd case can be opened again exactly as it was.
 */
export function numberFromAddress(
  name: string,
  { fallback, max }: { fallback: number; max: number },
): number {
  const given = new URLSearchParams(window.location.search).get(name);
  const asked = Number(given ?? fallback);
  return Number.isFinite(asked) ? Math.min(max, Math.max(0, asked)) : fallback;
}
