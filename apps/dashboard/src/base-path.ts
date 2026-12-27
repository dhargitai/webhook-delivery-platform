/**
 * The path of `address` below the folder that the dashboard is served from.
 * The router does this for its own routes; this is for what is decided outside
 * it, from the address bar. An address outside the folder stays as it is.
 */
export function pathBelow(basePath: string, address: string): string {
  const folder = basePath.replace(/\/$/, '');
  if (address === folder) return '/';
  return address.startsWith(`${folder}/`)
    ? address.slice(folder.length)
    : address;
}
