import { z } from 'zod';
import type { Session } from './auth-slice.js';

const sessionSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.number().int().positive(),
  guest: z.boolean().optional(),
});

/**
 * Keeps the session in the browser's sessionStorage, so a reload stays
 * signed in until the token expires, and a closed tab forgets it. A value
 * that is expired or not a session is removed on read.
 */
export class SessionStorage {
  constructor(
    private readonly storage: Storage,
    private readonly key = 'wdp.session',
  ) {}

  /** The stored session, if any lasts past `now` (epoch milliseconds). */
  load(now: number): Session | null {
    const raw = this.storage.getItem(this.key);
    if (raw === null) {
      return null;
    }
    const session = sessionSchema.safeParse(parseJson(raw));
    if (!session.success || session.data.expiresAt <= now) {
      this.clear();
      return null;
    }
    return session.data;
  }

  save(session: Session): void {
    this.storage.setItem(this.key, JSON.stringify(session));
  }

  clear(): void {
    this.storage.removeItem(this.key);
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    // Not JSON: as unusable as any other wrong shape.
    return undefined;
  }
}
