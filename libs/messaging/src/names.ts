import { laneRoutingKey } from '@wdp/domain';

/** Routing key of an accepted event on the events exchange. */
export const EVENT_PUBLISHED_ROUTING_KEY = 'event.published';

/**
 * Routing key of `retry.ready` on the deliveries exchange: where a delivery
 * lands once its wait in a retry tier queue is over.
 */
export const RETRY_READY_ROUTING_KEY = 'retry.ready';

/**
 * Routing key of a tenant's logged attempts on the attempts exchange. A
 * gateway binds exactly this key for each tenant it has a dashboard for, so
 * an id that could split the key or act as a binding wildcard is refused: it
 * could otherwise reach another tenant's attempts.
 */
export function attemptRoutingKey(tenantId: string): string {
  if (!/^[^.*#]+$/.test(tenantId)) {
    throw new RangeError(
      `a tenant id in a routing key must be non-empty, without '.', '*' or '#', got "${tenantId}"`,
    );
  }
  return `tenant.${tenantId}.attempt`;
}

/** Header: which dispatch attempt a message is on. Absent on the first. */
export const DISPATCH_ATTEMPT_HEADER = 'x-dispatch-attempt';
/** Header on a dead-lettered message: what kind of failure put it there. */
export const FAILURE_KIND_HEADER = 'x-failure-kind';
/** Header on a dead-lettered message: why, in words. */
export const FAILURE_REASON_HEADER = 'x-failure-reason';
/** An event whose dispatch kept failing until its attempts ran out. */
export const DISPATCH_EXHAUSTED = 'dispatch-exhausted';
/** A delivery whose attempts all failed until its budget ran out. */
export const DELIVERY_EXHAUSTED = 'delivery-exhausted';

export interface TopologyNames {
  eventsExchange: string;
  dispatchQueue: string;
  deliveriesExchange: string;
  /**
   * A topic exchange of every logged attempt, by `attemptRoutingKey`, for the
   * dashboard's live feed. Best effort: nothing but the gateways' own
   * short-lived queues is ever bound to it.
   */
  attemptsExchange: string;
  /** Receives everything the queues reject or give up on. */
  deadLetterExchange: string;
  deadLetterQueue: string;
  /**
   * Where a failed dispatch waits before another try. The delay is part of the
   * name because RabbitMQ refuses to change a queue's TTL after the fact.
   */
  dispatchRetryQueue(delayMs: number): string;
  /** The queue behind fresh-delivery lane `index`. */
  laneQueue(index: number): string;
  /**
   * Where deliveries whose retry wait is over are consumed from, shared by
   * every lane.
   */
  retryReadyQueue: string;
  /**
   * Where a failed delivery waits `delayMs` before it moves to `retryReadyQueue`.
   * The delay is the effective one (after scaling and floor), and part of the
   * name because RabbitMQ refuses to change a queue's TTL after the fact.
   */
  retryTierQueue(delayMs: number): string;
  /**
   * Where a job parked without using up an attempt waits `delayMs` before it
   * returns to fresh lane `lane`. One per lane, so the broker can send it back
   * by a fixed routing key.
   */
  parkQueue(delayMs: number, lane: number): string;
  /**
   * Where a retry parked without using up an attempt waits `delayMs` before it
   * returns to `retryReadyQueue`, never to a fresh lane: a retry stays retry
   * traffic, within the retry consumer's share of a worker.
   */
  retryParkQueue(delayMs: number): string;
}

/**
 * Every exchange and queue name, derived from one namespace. Services use the
 * default; tests pass their own so specs sharing a broker never collide.
 */
export function topologyNames(namespace = 'wdp'): TopologyNames {
  return {
    eventsExchange: `${namespace}.events`,
    dispatchQueue: `${namespace}.dispatch`,
    deliveriesExchange: `${namespace}.deliveries`,
    attemptsExchange: `${namespace}.attempts`,
    deadLetterExchange: `${namespace}.dlx`,
    deadLetterQueue: `${namespace}.dlq`,
    dispatchRetryQueue: (delayMs) => `${namespace}.dispatch.retry.${delayMs}`,
    laneQueue: (index) => `${namespace}.${laneRoutingKey(index)}`,
    retryReadyQueue: `${namespace}.${RETRY_READY_ROUTING_KEY}`,
    retryTierQueue: (delayMs) => `${namespace}.retry.${delayMs}`,
    parkQueue: (delayMs, lane) =>
      `${namespace}.delay.${delayMs}.${laneRoutingKey(lane)}`,
    retryParkQueue: (delayMs) => `${namespace}.delay.${delayMs}.retry`,
  };
}
