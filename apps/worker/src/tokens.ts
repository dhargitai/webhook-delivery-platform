// Injection tokens for non-class values owned by the worker. The connections
// it shares with the other services come from `@wdp/common`.
export const ATTEMPT_LOG = Symbol('ATTEMPT_LOG');
// A token rather than the class, so tests can swap in a breaker with shorter
// timings than the PRD's.
export const CIRCUIT_BREAKER = Symbol('CIRCUIT_BREAKER');
// A token for the same reason: tests can swap in a limiter with a smaller cap.
export const ENDPOINT_LIMITER = Symbol('ENDPOINT_LIMITER');
// Opens endpoint secrets: a `SecretOpener`, an interface, so a token.
export const SECRET_OPENER = Symbol('SECRET_OPENER');
// The worker's own metrics registry, scraped at GET /metrics.
export const METRICS_REGISTRY = Symbol('METRICS_REGISTRY');
// The delivery metrics (`DeliveryMetrics`, an interface) on that registry.
export const DELIVERY_METRICS = Symbol('DELIVERY_METRICS');
