/**
 * Checks that a configured value is a bare web origin (`scheme://host[:port]`)
 * written as a browser writes it, and returns it. CORS compares the request's
 * `Origin` header with it as a string, so a trailing slash, a path, an
 * upper-case host or a default port spelled out would never match, and the
 * mistake would show only as a browser refusing every request.
 */
export function parseOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new Error(`not a web origin: ${JSON.stringify(value)}`, {
      cause: error,
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`not an http(s) origin: ${JSON.stringify(value)}`);
  }
  // URL normalises what the origin leaves out, so a value that differs from
  // its own origin carried something extra or was spelled differently.
  if (url.origin !== value) {
    throw new Error(
      `not a bare origin: ${JSON.stringify(value)}, write it as ${JSON.stringify(url.origin)}`,
    );
  }
  return value;
}
