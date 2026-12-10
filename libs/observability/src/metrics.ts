import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from '@prometheus-io/client';

/** What a service scrapes its metrics from. */
export type MetricsRegistry = Registry;

/**
 * A registry of its own, never the library's global one, with the process's
 * CPU, memory and event-loop metrics, so a pinned worker shows as one.
 */
export function createMetricsRegistry(): MetricsRegistry {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  return registry;
}

/**
 * The PRD's metrics (§6, "Metrics"). Endpoint and tenant ids stay out of every
 * label, so the number of series is bounded whatever the traffic.
 */
export const METRIC_NAMES = {
  outboxUnpublished: 'wdp_outbox_unpublished',
  queueDepth: 'wdp_queue_depth',
  deliveryAttempts: 'wdp_delivery_attempts_total',
  deliveryLatency: 'wdp_delivery_latency_seconds',
  firstAttemptLatency: 'wdp_first_attempt_latency_seconds',
  breakerOpenEndpoints: 'wdp_breaker_open_endpoints',
} as const;

/** From the fastest receivers up to the 10 s HTTP timeout. */
export const DELIVERY_LATENCY_BUCKETS = [
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

/**
 * Dense around the 5 s first-attempt SLA, with 5 as an edge, so the share of
 * first attempts within it is read exactly, not interpolated.
 */
export const FIRST_ATTEMPT_BUCKETS = [
  0.1, 0.25, 0.5, 1, 2, 3, 4, 5, 7.5, 10, 30, 60,
];

/** Where the gauges read the system's state from, at each scrape. */
export interface DeliveryMetricSources {
  outboxUnpublished(): Promise<number>;
  /** Ready messages per queue name; a queue left out has no series. */
  queueDepths(): Promise<Map<string, number>>;
  openCircuits(): Promise<number>;
}

export interface DeliveryMetricsOptions {
  /** Never the global registry, so every test and app gets its own. */
  registry: MetricsRegistry;
  sources: DeliveryMetricSources;
  /** A gauge whose source failed; the scrape still answers. */
  onCollectError: (metric: string, error: unknown) => void;
}

/** One logged attempt, already reduced to what the metrics need. */
export interface AttemptObservation {
  /** `success`, or the failure kind: a fixed, small set. */
  outcome: string;
  /** The HTTP call's duration; absent when no call was made. */
  callLatencyMs?: number;
  /** From the event's acceptance; only for the first attempt of a delivery. */
  firstAttemptLatencyMs?: number;
}

export interface DeliveryMetrics {
  recordAttempt(attempt: AttemptObservation): void;
}

export function createDeliveryMetrics({
  registry,
  sources,
  onCollectError,
}: DeliveryMetricsOptions): DeliveryMetrics {
  const registers = [registry];

  // A count that cannot be read is NaN rather than its last or a zero value:
  // an unlabelled series cannot be made absent, and NaN is never mistaken
  // for "nothing pending".
  const countGauge = (
    name: string,
    help: string,
    read: () => Promise<number>,
  ): Gauge => {
    const gauge: Gauge = new Gauge({
      name,
      help,
      registers,
      collect: async () => {
        try {
          gauge.set(await read());
        } catch (error) {
          gauge.set(Number.NaN);
          onCollectError(name, error);
        }
      },
    });
    return gauge;
  };

  countGauge(
    METRIC_NAMES.outboxUnpublished,
    'Accepted events and replays not yet published by the relay',
    () => sources.outboxUnpublished(),
  );
  countGauge(
    METRIC_NAMES.breakerOpenEndpoints,
    'Endpoints whose circuit is open or half-open',
    () => sources.openCircuits(),
  );

  const queueDepth: Gauge<'queue'> = new Gauge({
    name: METRIC_NAMES.queueDepth,
    help: 'Ready messages in each working queue',
    labelNames: ['queue'],
    registers,
    collect: async () => {
      // Cleared first, so a queue the source stops reporting (or every
      // queue, while the broker cannot answer) leaves no stale series.
      queueDepth.reset();
      try {
        for (const [queue, depth] of await sources.queueDepths()) {
          queueDepth.set({ queue }, depth);
        }
      } catch (error) {
        onCollectError(METRIC_NAMES.queueDepth, error);
      }
    },
  });

  const attempts = new Counter({
    name: METRIC_NAMES.deliveryAttempts,
    help: 'Logged delivery attempts, by outcome',
    labelNames: ['outcome'],
    registers,
  });
  const deliveryLatency = new Histogram({
    name: METRIC_NAMES.deliveryLatency,
    help: "Duration of a delivery attempt's HTTP call",
    buckets: DELIVERY_LATENCY_BUCKETS,
    registers,
  });
  const firstAttemptLatency = new Histogram({
    name: METRIC_NAMES.firstAttemptLatency,
    help: "Time from an event's acceptance to the start of its first delivery attempt",
    buckets: FIRST_ATTEMPT_BUCKETS,
    registers,
  });

  return {
    recordAttempt({ outcome, callLatencyMs, firstAttemptLatencyMs }) {
      attempts.inc({ outcome });
      if (callLatencyMs !== undefined) {
        deliveryLatency.observe(callLatencyMs / 1000);
      }
      if (firstAttemptLatencyMs !== undefined) {
        // The worker's clock may trail the API's, which made the event id.
        firstAttemptLatency.observe(Math.max(0, firstAttemptLatencyMs) / 1000);
      }
    },
  };
}
