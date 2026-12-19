export type LockAttempt =
  | { acquired: true }
  /** Held by another run: milliseconds until it expires at the latest. */
  | { acquired: false; retryAfterMs: number };

/** The site-wide lock: one scene run at a time, across every guest. */
export abstract class DemoRunLock {
  /** Takes the lock for `token`, for at most `ttlMs`. */
  abstract acquire(token: string, ttlMs: number): Promise<LockAttempt>;
  /** Frees the lock if `token` still holds it; never another run's. */
  abstract release(token: string): Promise<void>;
}
