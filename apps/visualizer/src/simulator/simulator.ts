import type { VizEvent } from '../contract/viz-event.js';
import { Agenda } from './agenda.js';
import { callEndpoint, type EndpointBehaviour } from './behaviour.js';
import {
  createRandom,
  exponential,
  logNormal,
  pick,
  type Random,
} from './random.js';
import { compressedPolicy, DEFAULT_TIME_SCALE } from './retry-schedule.js';
import {
  type SimEndpoint,
  type SimTenant,
  type World,
  WORLD,
} from './world.js';

/**
 * From accepting an event to fanning it out, in ms. The platform's relay looks
 * for new events about every 100 ms, so it is usually less than that.
 */
const FAN_OUT = { median: 50, spread: 0.4 };
/** From a delivery being queued to a worker starting on it, in ms. */
const PICK_UP = { median: 8, spread: 0.5 };

/** `Omit` for each member of the union, which keeps the members apart. */
type WithoutStamp<T> = T extends VizEvent ? Omit<T, 'v' | 'seq' | 'at'> : never;

/** What happens to one delivery, passed along from step to step. */
interface Delivery {
  endpoint: SimEndpoint;
  ref: {
    deliveryId: string;
    eventId: string;
    tenantId: string;
    endpointId: string;
  };
}

export interface SimulatorOptions {
  /** A whole number: the same one always tells the same story. */
  seed: number;
  world?: World;
  /** Divides every retry wait; calls take as long as they do in reality. */
  timeScale?: number;
}

/**
 * Makes up the platform's traffic as a discrete-event simulation: a clock that
 * is only a number, and an agenda of what happens when. Each step does its
 * work and adds the next steps to the agenda, and the clock jumps from one step
 * to the next, so quiet time costs nothing.
 *
 * It never reads the real time or `Math.random`, so the seed and the moments
 * asked for decide everything. Times are whole ms.
 */
export class Simulator {
  private readonly random: Random;
  private readonly agenda = new Agenda<() => void>();
  private readonly retryPolicy: ReturnType<typeof compressedPolicy>;
  /** Every endpoint's behaviour, by id. */
  private readonly behaviours = new Map<string, EndpointBehaviour>();
  private clock = 0;
  private seq = 0;
  private eventCount = 0;
  private deliveryCount = 0;
  /** What the current `advance` has produced so far. */
  private emitted: VizEvent[] = [];

  constructor({
    seed,
    world = WORLD,
    timeScale = DEFAULT_TIME_SCALE,
  }: SimulatorOptions) {
    this.random = createRandom(seed);
    this.retryPolicy = compressedPolicy(timeScale);
    for (const tenant of world.tenants) {
      for (const { id } of tenant.endpoints) this.behaviours.set(id, 'healthy');
      this.scheduleNextEvent(tenant);
    }
  }

  /** Every event since the last call, up to and including the moment `toMs`. */
  advance(toMs: number): VizEvent[] {
    if (!(toMs >= this.clock)) {
      throw new RangeError(`cannot go from ${this.clock} ms to ${toMs} ms`);
    }
    this.emitted = [];
    for (;;) {
      const next = this.agenda.takeDue(toMs);
      if (next === undefined) break;
      this.clock = next.at;
      next.item();
    }
    this.clock = toMs;
    return this.emitted;
  }

  /**
   * Changes how an endpoint answers from now on. A call already under way ends
   * as it was going to.
   */
  setEndpointBehaviour(endpointId: string, behaviour: EndpointBehaviour): void {
    this.behaviourOf(endpointId);
    this.behaviours.set(endpointId, behaviour);
  }

  private scheduleNextEvent(tenant: SimTenant): void {
    this.after(exponential(this.random, tenant.meanGapMs), () => {
      this.publish(tenant);
      this.scheduleNextEvent(tenant);
    });
  }

  private publish(tenant: SimTenant): void {
    const eventId = `evt-${++this.eventCount}`;
    const eventType = pick(this.random, tenant.eventTypes);
    this.emit({
      type: 'event.published',
      eventId,
      tenantId: tenant.id,
      eventType,
    });
    this.after(logNormal(this.random, FAN_OUT), () => {
      for (const endpoint of tenant.endpoints) {
        if (!endpoint.eventTypes.includes(eventType)) continue;
        this.createDelivery(tenant, endpoint, eventId);
      }
    });
  }

  private createDelivery(
    tenant: SimTenant,
    endpoint: SimEndpoint,
    eventId: string,
  ): void {
    const ref = {
      deliveryId: `dlv-${++this.deliveryCount}`,
      eventId,
      tenantId: tenant.id,
      endpointId: endpoint.id,
    };
    this.emit({ type: 'delivery.created', ...ref });
    this.after(logNormal(this.random, PICK_UP), () =>
      this.attempt({ endpoint, ref }, 1),
    );
  }

  private attempt(delivery: Delivery, attempt: number): void {
    const { endpoint, ref } = delivery;
    this.emit({ type: 'attempt.started', ...ref, attempt });
    const behaviour = this.behaviourOf(endpoint.id);
    // Decided when the call starts, told when it ends.
    const result = callEndpoint(endpoint, behaviour, this.random);
    this.after(result.latencyMs, () => {
      if (result.ok) {
        const { status, latencyMs } = result;
        this.emit({
          type: 'attempt.succeeded',
          ...ref,
          attempt,
          status,
          latencyMs,
        });
        return;
      }
      const { reason, status, latencyMs } = result;
      this.emit({
        type: 'attempt.failed',
        ...ref,
        attempt,
        reason,
        ...(status !== undefined && { status }),
        latencyMs,
      });
      this.retryOrGiveUp(delivery, attempt);
    });
  }

  /** The platform's own policy decides; this only carries it out. */
  private retryOrGiveUp(delivery: Delivery, failedAttempt: number): void {
    const { ref } = delivery;
    const next = this.retryPolicy.next(failedAttempt, this.random);
    if (next.action === 'dead') {
      this.emit({
        type: 'delivery.dead_lettered',
        ...ref,
        attempts: failedAttempt,
      });
      return;
    }
    const nextAttempt = failedAttempt + 1;
    this.emit({
      type: 'retry.scheduled',
      ...ref,
      nextAttempt,
      delayMs: next.delay,
      tier: next.tier,
    });
    this.after(next.delay, () => this.attempt(delivery, nextAttempt));
  }

  private behaviourOf(endpointId: string): EndpointBehaviour {
    const behaviour = this.behaviours.get(endpointId);
    if (behaviour === undefined) {
      throw new RangeError(`no endpoint ${endpointId}`);
    }
    return behaviour;
  }

  private after(delayMs: number, step: () => void): void {
    this.agenda.add(this.clock + Math.round(delayMs), step);
  }

  private emit(event: WithoutStamp<VizEvent>): void {
    this.emitted.push({ v: 1, seq: ++this.seq, at: this.clock, ...event });
  }
}
