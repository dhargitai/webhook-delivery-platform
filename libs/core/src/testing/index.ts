// Test support, published as `@wdp/core/testing` so apps do not reach into src.
export { createTestDatabase, type TestDatabase } from './test-database.js';
export { FakeAttemptLog } from './fake-attempt-log.js';
export {
  FakeEventStore,
  SequentialEventIdGenerator,
} from './fake-event-store.js';
export {
  sealedEndpointRow,
  sealedPreviousSecretColumns,
  sealedSecretColumns,
  testCipher,
  testKek,
} from './sealed-secret.js';
export { testDashboardSecret } from './dashboard-auth.js';
export { FakeGuestQuota } from './fake-guest-quota.js';
