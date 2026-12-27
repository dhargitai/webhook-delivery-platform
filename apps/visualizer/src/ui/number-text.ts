const UNKNOWN = '–';

/** How often something happens, per second. */
export function rateText(perSecond: number): string {
  return perSecond.toFixed(1);
}

/** A share from 0 to 1. Rounded down: 100% means that nothing was lost. */
export function shareText(share: number | null): string {
  return share === null ? UNKNOWN : `${Math.floor(share * 100)}%`;
}

export function latencyText(latencyMs: number | null): string {
  if (latencyMs === null) return UNKNOWN;
  const ms = Math.round(latencyMs);
  return ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`;
}
