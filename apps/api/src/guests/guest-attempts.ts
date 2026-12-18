/** A guest's attempts in the attempt log, deleted with the guest. */
export abstract class GuestAttempts {
  abstract deleteForTenant(tenantId: string): Promise<void>;
}
