import {
  GuestQuota,
  type GuestQuotaAnswer,
  type GuestQuotaKind,
} from '../guest-quota.js';

/** The quota's contract in memory: guests are the tenants opened here. */
export class FakeGuestQuota extends GuestQuota {
  readonly guests = new Map<string, Record<GuestQuotaKind, number>>();
  readonly opened: { tenantId: string; ttlSeconds: number }[] = [];

  open(tenantId: string, ttlSeconds: number): Promise<void> {
    this.opened.push({ tenantId, ttlSeconds });
    this.guests.set(tenantId, { events: 0, runs: 0 });
    return Promise.resolve();
  }

  take(
    tenantId: string,
    kind: GuestQuotaKind,
    limit: number,
  ): Promise<GuestQuotaAnswer> {
    const used = this.guests.get(tenantId);
    if (used === undefined) return Promise.resolve('not_guest');
    if (used[kind] >= limit) return Promise.resolve('exceeded');
    used[kind] += 1;
    return Promise.resolve('taken');
  }

  used(tenantId: string): Promise<Record<GuestQuotaKind, number>> {
    return Promise.resolve(this.guests.get(tenantId) ?? { events: 0, runs: 0 });
  }
}
