import { register as globalRegistry, Registry } from '@prometheus-io/client';
import { describe, expect, it, vi } from 'vitest';
import {
  createDeliveryMetrics,
  type DeliveryMetricSources,
  FIRST_ATTEMPT_BUCKETS,
  METRIC_NAMES,
} from './metrics.js';

/** Sources whose answers a test can change between scrapes. */
class FakeSources implements DeliveryMetricSources {
  unpublished: number | Error = 0;
  depths: Map<string, number> | Error = new Map();
  open: number | Error = 0;

  outboxUnpublished(): Promise<number> {
    return settle(this.unpublished);
  }
  queueDepths(): Promise<Map<string, number>> {
    return settle(this.depths);
  }
  openCircuits(): Promise<number> {
    return settle(this.open);
  }
}

function settle<T>(value: T | Error): Promise<T> {
  return value instanceof Error
    ? Promise.reject(value)
    : Promise.resolve(value);
}

function setUp() {
  const registry = new Registry();
  const sources = new FakeSources();
  const onCollectError = vi.fn();
  const metrics = createDeliveryMetrics({ registry, sources, onCollectError });
  /** One scrape, as the values Prometheus would read, keyed by series. */
  const scrape = async () => {
    const values = new Map<string, number>();
    for (const metric of await registry.getMetricsAsJSON()) {
      for (const entry of metric.values) {
        const { value, labels } = entry;
        // A histogram's values name their own series (_bucket, _sum, _count),
        // which the library's types leave out.
        const metricName =
          'metricName' in entry && typeof entry.metricName === 'string'
            ? entry.metricName
            : undefined;
        const pairs = Object.entries(labels)
          .map(([k, v]) => `${k}="${String(v)}"`)
          .join(',');
        values.set(
          `${metricName ?? metric.name}${pairs ? `{${pairs}}` : ''}`,
          value,
        );
      }
    }
    return values;
  };
  return { registry, sources, onCollectError, metrics, scrape };
}

describe('createDeliveryMetrics', () => {
  it("registers the PRD's six metrics on the given registry only", async () => {
    const { registry } = setUp();

    const names = (await registry.getMetricsAsJSON()).map((m) => m.name);

    expect(names.sort()).toEqual(
      [
        'wdp_breaker_open_endpoints',
        'wdp_delivery_attempts_total',
        'wdp_delivery_latency_seconds',
        'wdp_first_attempt_latency_seconds',
        'wdp_outbox_unpublished',
        'wdp_queue_depth',
      ].sort(),
    );
    expect(Object.values(METRIC_NAMES).sort()).toEqual(names.sort());
    expect(globalRegistry.getSingleMetric('wdp_queue_depth')).toBeUndefined();
  });

  it('has a bucket edge at the 5 s first-attempt SLA, so the share within it is exact', () => {
    expect(FIRST_ATTEMPT_BUCKETS).toContain(5);
  });

  describe('recordAttempt', () => {
    it('counts each attempt under its outcome', async () => {
      const { metrics, scrape } = setUp();

      metrics.recordAttempt({ outcome: 'success', callLatencyMs: 20 });
      metrics.recordAttempt({ outcome: 'success', callLatencyMs: 30 });
      metrics.recordAttempt({ outcome: 'http_error', callLatencyMs: 40 });

      const values = await scrape();
      expect(values.get('wdp_delivery_attempts_total{outcome="success"}')).toBe(
        2,
      );
      expect(
        values.get('wdp_delivery_attempts_total{outcome="http_error"}'),
      ).toBe(1);
    });

    it('observes the call latency in seconds', async () => {
      const { metrics, scrape } = setUp();

      metrics.recordAttempt({ outcome: 'success', callLatencyMs: 250 });

      const values = await scrape();
      expect(values.get('wdp_delivery_latency_seconds_count')).toBe(1);
      expect(values.get('wdp_delivery_latency_seconds_sum')).toBe(0.25);
      expect(values.get('wdp_delivery_latency_seconds_bucket{le="0.1"}')).toBe(
        0,
      );
      expect(values.get('wdp_delivery_latency_seconds_bucket{le="0.25"}')).toBe(
        1,
      );
    });

    it('observes no call latency for an attempt that made no call', async () => {
      const { metrics, scrape } = setUp();

      metrics.recordAttempt({ outcome: 'circuit_open' });

      const values = await scrape();
      expect(
        values.get('wdp_delivery_attempts_total{outcome="circuit_open"}'),
      ).toBe(1);
      expect(values.get('wdp_delivery_latency_seconds_count')).toBe(0);
    });

    it('observes the first-attempt latency only when given, a negative one as 0', async () => {
      const { metrics, scrape } = setUp();

      metrics.recordAttempt({ outcome: 'success', callLatencyMs: 10 });
      metrics.recordAttempt({
        outcome: 'success',
        callLatencyMs: 10,
        firstAttemptLatencyMs: 4_200,
      });
      // The worker's clock behind the API's that made the id.
      metrics.recordAttempt({
        outcome: 'success',
        callLatencyMs: 10,
        firstAttemptLatencyMs: -40,
      });

      const values = await scrape();
      expect(values.get('wdp_first_attempt_latency_seconds_count')).toBe(2);
      expect(values.get('wdp_first_attempt_latency_seconds_sum')).toBe(4.2);
      expect(
        values.get('wdp_first_attempt_latency_seconds_bucket{le="0.1"}'),
      ).toBe(1);
      expect(
        values.get('wdp_first_attempt_latency_seconds_bucket{le="5"}'),
      ).toBe(2);
    });
  });

  describe('gauges', () => {
    it('reads each gauge from its source at scrape time', async () => {
      const { sources, scrape } = setUp();
      sources.unpublished = 12;
      sources.open = 3;
      sources.depths = new Map([
        ['wdp.dispatch', 7],
        ['wdp.fresh.shard.00', 0],
      ]);

      const values = await scrape();

      expect(values.get('wdp_outbox_unpublished')).toBe(12);
      expect(values.get('wdp_breaker_open_endpoints')).toBe(3);
      expect(values.get('wdp_queue_depth{queue="wdp.dispatch"}')).toBe(7);
      expect(values.get('wdp_queue_depth{queue="wdp.fresh.shard.00"}')).toBe(0);
    });

    it('drops the series of a queue the source no longer reports', async () => {
      const { sources, scrape } = setUp();
      sources.depths = new Map([
        ['wdp.dispatch', 7],
        ['wdp.dlq', 1],
      ]);
      await scrape();
      sources.depths = new Map([['wdp.dispatch', 2]]);

      const values = await scrape();

      expect(values.get('wdp_queue_depth{queue="wdp.dispatch"}')).toBe(2);
      expect(values.has('wdp_queue_depth{queue="wdp.dlq"}')).toBe(false);
    });

    it('shows a count it cannot read as NaN, never a stale or zero value, and still answers the scrape', async () => {
      const { sources, scrape, onCollectError } = setUp();
      sources.open = 4;
      sources.unpublished = 9;
      await scrape();
      const outage = new Error('redis down');
      sources.open = outage;

      const values = await scrape();

      expect(values.get('wdp_breaker_open_endpoints')).toBeNaN();
      expect(values.get('wdp_outbox_unpublished')).toBe(9);
      expect(onCollectError).toHaveBeenCalledWith(
        'wdp_breaker_open_endpoints',
        outage,
      );
    });

    it('shows no queue depth while the depths cannot be read', async () => {
      const { sources, scrape, onCollectError } = setUp();
      sources.depths = new Map([['wdp.dispatch', 7]]);
      await scrape();
      const outage = new Error('broker down');
      sources.depths = outage;

      const values = await scrape();

      expect(
        [...values.keys()].filter((k) => k.startsWith('wdp_queue_depth')),
      ).toEqual([]);
      expect(onCollectError).toHaveBeenCalledWith('wdp_queue_depth', outage);
    });

    it('renders a scrape in the Prometheus text format', async () => {
      const { registry, sources } = setUp();
      sources.unpublished = 12;

      const text = await registry.metrics();

      expect(registry.contentType).toContain('text/plain');
      expect(text).toContain('# TYPE wdp_outbox_unpublished gauge');
      expect(text).toContain('wdp_outbox_unpublished 12');
    });
  });
});
