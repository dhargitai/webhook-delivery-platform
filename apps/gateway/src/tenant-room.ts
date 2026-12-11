/** The Socket.IO room of a tenant's connected dashboards. */
export function tenantRoom(tenantId: string): string {
  return `tenant:${tenantId}`;
}
