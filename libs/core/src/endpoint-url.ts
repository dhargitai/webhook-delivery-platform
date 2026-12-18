export type EndpointUrlResult =
  { ok: true; url: string } | { ok: false; reason: string };

export interface EndpointUrlOptions {
  /**
   * Hosts exempt from the https and port rules, compared as whole names,
   * case-insensitively. It is what lets the Compose mock receiver, a plain-http
   * service on a private name, be registered: in development, and on the public
   * demo together with `allowHostsOnly`. Empty in any other production.
   */
  allowHosts?: readonly string[];
  /**
   * Makes `allowHosts` the only hosts a URL may name, as on the public demo,
   * where an endpoint may target the internal mock receiver and nothing else.
   */
  allowHostsOnly?: boolean;
}

/** Why a host off the list is refused when the list is the only one allowed. */
export function onlyHostsReason(allowHosts: readonly string[]): string {
  return `only ${allowHosts.join(', ')} can receive webhooks here`;
}

const ALLOWED_PORTS = ['443', '8443'];

/**
 * Registration-time check of a webhook URL: https only, no credentials, port
 * 443 or 8443. Returns the normalised URL, or a reason the developer can act
 * on.
 *
 * This is the first line of defence only. Whether the host resolves to a
 * private address is checked at connect time by the SSRF guard, because a name
 * can point somewhere else tomorrow.
 */
export function validateEndpointUrl(
  raw: string,
  { allowHosts = [], allowHostsOnly = false }: EndpointUrlOptions = {},
): EndpointUrlResult {
  if (!URL.canParse(raw)) {
    return {
      ok: false,
      reason: 'must be an absolute URL, for example https://example.com/hook',
    };
  }
  const url = new URL(raw);
  // The URL parser lower-cases the host, so only the list needs normalising.
  const hostAllowed = allowHosts.some(
    (host) => host.toLowerCase() === url.hostname,
  );

  if (allowHostsOnly && !hostAllowed) {
    return { ok: false, reason: onlyHostsReason(allowHosts) };
  }
  if (hostAllowed) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { ok: false, reason: 'only http and https URLs are allowed' };
    }
  } else if (url.protocol !== 'https:') {
    return { ok: false, reason: 'only https URLs are allowed' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'URLs with credentials are not allowed' };
  }
  // The URL parser reports the default port of the scheme as an empty string.
  if (!hostAllowed && url.port !== '' && !ALLOWED_PORTS.includes(url.port)) {
    return {
      ok: false,
      reason: `port ${url.port} is not allowed, use 443 or 8443`,
    };
  }
  return { ok: true, url: url.href };
}
