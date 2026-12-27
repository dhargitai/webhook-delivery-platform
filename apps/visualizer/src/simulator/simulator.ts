import type { VizEvent } from '../contract/viz-event.js';
import { Agenda } from './agenda.js';
import { callEndpoint, type EndpointBehaviour } from './behaviour.js';
import { CircuitBreaker, SIMULATED_BREAKER } from './circuit-breaker.js';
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
    /** Set on a replay, which otherwise has the ids of the original. */
    replayId?: string;
  };
}

/** What changes about an endpoint as the story goes on. */
interface EndpointState {
  behaviour: EndpointBehaviour;
  /** When it began to behave this way. */
  behaviourSince: number;
  breaker: CircuitBreaker;
}

export interface SimulatorOptions {
  /** A whole number: the same one always tells the same story. */
  seed: number;
  world?: World;
  /** Divides every retry wait; calls take as long as they do in reality. */
  timeScale?: number;
  /** No traffic until `startTraffic`, only what `send` is told. */
  isQuiet?: boolean;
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
  private readonly world: World;
  private readonly agenda = new Agenda<() => void>();
  private readonly retryPolicy: ReturnType<typeof compressedPolicy>;
  private readonly endpoints = new Map<string, EndpointState>();
  private clock = 0;
  private seq = 0;
  private eventCount = 0;
  private deliveryCount = 0;
  private replayCount = 0;
  /** The dead-letter queue, by delivery id. A replay takes nothing out of it. */
  private readonly dead = new Map<string, Delivery>();
  /** Whether the tenants send events of their own accord. */
  private hasTraffic = false;
  /** What the current `advance` has produced so far. */
  private emitted: VizEvent[] = [];

  constructor({
    seed,
    world = WORLD,
    timeScale = DEFAULT_TIME_SCALE,
    isQuiet = false,
  }: SimulatorOptions) {
    this.world = world;
    this.random = createRandom(seed);
    this.retryPolicy = compressedPolicy(timeScale);
    for (const tenant of world.tenants) {
      for (const { id } of tenant.endpoints) this.addEndpoint(id);
    }
    if (!isQuiet) this.startTraffic();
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
   * as it was going to. Being told the same again changes nothing, so an
   * endpoint that is recovering does not start over.
   */
  setEndpointBehaviour(endpointId: string, behaviour: EndpointBehaviour): void {
    const state = this.stateOf(endpointId);
    if (state.behaviour === behaviour) return;
    state.behaviour = behaviour;
    state.behaviourSince = this.clock;
  }

  /**
   * Sends a dead letter on its way again, as the platform does: the same
   * delivery with a new replay id, fanned out anew, its attempts from 1. The
   * platform would also replay a delivery that is not dead; here that is
   * refused, since only a dead letter gives a viewer a reason to.
   */
  replay(deliveryId: string): void {
    const original = this.dead.get(deliveryId);
    if (original === undefined) {
      throw new RangeError(`${deliveryId} is not in the dead-letter queue`);
    }
    const replayId = `rpl-${++this.replayCount}`;
    const { endpoint, ref } = original;
    const delivery = { endpoint, ref: { ...ref, replayId } };
    // Told by the next `advance`, like everything else. The clock may stand
    // between two whole ms, where nothing happens.
    this.agenda.add(Math.ceil(this.clock), () => {
      this.emit({ type: 'delivery.replayed', ...delivery.ref });
      this.after(logNormal(this.random, FAN_OUT), () => this.queue(delivery));
    });
  }

  /** From now on every tenant sends its usual events. Does so only once. */
  startTraffic(): void {
    if (this.hasTraffic) return;
    this.hasTraffic = true;
    // As for a replay: the clock may stand between two whole ms.
    this.agenda.add(Math.ceil(this.clock), () => {
      for (const tenant of this.world.tenants) this.scheduleNextEvent(tenant);
    });
  }

  /** One event of a tenant, now, besides any traffic there is. */
  send(tenantId: string, eventType: string): void {
    const tenant = this.world.tenants.find(({ id }) => id === tenantId);
    if (tenant === undefined) throw new RangeError(`no tenant ${tenantId}`);
    this.agenda.add(Math.ceil(this.clock), () =>
      this.publish(tenant, eventType),
    );
  }

  private addEndpoint(endpointId: string): void {
    const breaker = new CircuitBreaker(
      SIMULATED_BREAKER,
      this.random,
      (change) => this.emit({ type: 'circuit.changed', endpointId, ...change }),
    );
    this.endpoints.set(endpointId, {
      behaviour: 'healthy',
      behaviourSince: 0,
      breaker,
    });
  }

  private scheduleNextEvent(tenant: SimTenant): void {
    this.after(exponential(this.random, tenant.meanGapMs), () => {
      this.publish(tenant, pick(this.random, tenant.eventTypes));
      this.scheduleNextEvent(tenant);
    });
  }

  private publish(tenant: SimTenant, eventType: string): void {
    const eventId = `evt-${++this.eventCount}`;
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
    this.queue({ endpoint, ref });
  }

  private queue(delivery: Delivery): void {
    this.emit({ type: 'delivery.created', ...delivery.ref });
    this.after(logNormal(this.random, PICK_UP), () =>
      this.attempt(delivery, 1),
    );
  }

  /**
   * Makes an attempt, if the endpoint's circuit lets it. `waitedMs` is how long
   * this attempt has already been parked.
   */
  private attempt(delivery: Delivery, attempt: number, waitedMs = 0): void {
    const { breaker } = this.stateOf(delivery.endpoint.id);
    const decision = breaker.allow(this.clock);
    if (decision.kind === 'deny') {
      this.parkOrFail(delivery, attempt, waitedMs, decision.retryAfterMs);
    } else {
      const token = decision.kind === 'probe' ? decision.token : undefined;
      this.call(delivery, attempt, token);
    }
  }

  /**
   * The circuit is open, so there is no call. The attempt waits until about
   * when the circuit can be tested, without being used up. If that is further
   * off than an attempt may wait, it counts as failed at once: the circuit of
   * an endpoint that never recovers never closes, and its deliveries would
   * otherwise go round for ever.
   */
  private parkOrFail(
    delivery: Delivery,
    attempt: number,
    waitedMs: number,
    retryAfterMs: number,
  ): void {
    const { ref } = delivery;
    const reason = 'circuit_open';
    const leftMs = this.retryPolicy.circuitDeferralBudgetMs - waitedMs;
    if (leftMs <= 0 || retryAfterMs > leftMs) {
      this.emit({
        type: 'attempt.failed',
        ...ref,
        attempt,
        reason,
        latencyMs: 0,
      });
      this.retryOrGiveUp(delivery, attempt);
      return;
    }
    const delayMs = this.retryPolicy.circuitParkDelay(retryAfterMs);
    this.emit({ type: 'delivery.parked', ...ref, reason, delayMs });
    this.after(delayMs, () =>
      this.attempt(delivery, attempt, waitedMs + delayMs),
    );
  }

  private call(delivery: Delivery, attempt: number, probe?: number): void {
    const { endpoint, ref } = delivery;
    const { behaviour, behaviourSince, breaker } = this.stateOf(endpoint.id);
    this.emit({ type: 'attempt.started', ...ref, attempt });
    // Decided when the call starts, told when it ends.
    const result = callEndpoint(
      endpoint,
      behaviour,
      this.clock - behaviourSince,
      this.random,
    );
    this.after(result.latencyMs, () => {
      const { latencyMs } = result;
      if (result.ok) {
        const { status } = result;
        this.emit({
          type: 'attempt.succeeded',
          ...ref,
          attempt,
          status,
          latencyMs,
        });
      } else {
        const { reason, status } = result;
        this.emit({
          type: 'attempt.failed',
          ...ref,
          attempt,
          reason,
          ...(status !== undefined && { status }),
          latencyMs,
        });
      }
      // Every failure the behaviours can produce (a timeout, a refusal, a 5xx)
      // is one the platform's breaker counts against the endpoint too.
      breaker.record(this.clock, result.ok, probe);
      if (!result.ok) this.retryOrGiveUp(delivery, attempt);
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
      this.dead.set(ref.deliveryId, delivery);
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

  private stateOf(endpointId: string): EndpointState {
    const state = this.endpoints.get(endpointId);
    if (state === undefined) throw new RangeError(`no endpoint ${endpointId}`);
    return state;
  }

  private after(delayMs: number, step: () => void): void {
    this.agenda.add(this.clock + Math.round(delayMs), step);
  }

  private emit(event: WithoutStamp<VizEvent>): void {
    this.emitted.push({ v: 1, seq: ++this.seq, at: this.clock, ...event });
  }
}
