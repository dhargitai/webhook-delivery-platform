import { DomainError } from './domain-error.js';

const NOUNS = {
  events: 'events',
  endpoints: 'endpoints',
  runs: 'scene runs',
} as const;

/**
 * A public demo guest used up one of its quotas. They never refill: a fresh
 * guest session, from the same invite link, starts with full ones.
 */
export class GuestQuotaExceededError extends DomainError {
  readonly code = 'GUEST_QUOTA_EXCEEDED';

  constructor(
    readonly kind: keyof typeof NOUNS,
    readonly limit: number,
  ) {
    super(
      `This guest session has used all its ${limit} ${NOUNS[kind]}. Open your invite link again for a fresh one.`,
    );
  }
}
