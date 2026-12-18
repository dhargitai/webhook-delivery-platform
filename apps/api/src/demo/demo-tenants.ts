/** What a scene run needs to know of, and to do for, the guest's tenant. */
export abstract class DemoTenants {
  /** Whether the tenant is a guest still alive. */
  abstract isLiveGuest(tenantId: string): Promise<boolean>;
  /** A fresh API key of the tenant, for one run. */
  abstract mintApiKey(tenantId: string): Promise<{ id: string; key: string }>;
  abstract deleteApiKey(id: string): Promise<void>;
}
