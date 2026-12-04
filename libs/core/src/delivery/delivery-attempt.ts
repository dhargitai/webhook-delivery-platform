import {
  type BreakerDecision,
  breakerOutcome,
  type EndpointCircuit,
} from '../circuit-breaker.js';
import type { DeliveryJob } from '../dispatch/delivery-publisher.js';
import type { EndpointSlots } from '../endpoint-limiter.js';
import type { HttpFailureKind, HttpResult } from '../safe-http-client.js';
import type { SignatureService } from '../signature-service.js';
import type {
  EndpointTarget,
  EndpointTargetLookup,
} from './endpoint-target-lookup.js';

/**
 * Why an attempt failed: how its HTTP call went wrong, or `circuit_open` for
 * an attempt that waited out its deferral budget on an open circuit and is
 * counted as failed without a call (see `CircuitDeferralBudget`).
 */
export type AttemptFailureKind = HttpFailureKind | 'circuit_open';

/** What happened to one attempt. A failed HTTP call is an outcome, not a throw. */
export type AttemptOutcome =
  | { kind: 'delivered'; status: number; latencyMs: number; snippet: string }
  | {
      kind: 'failed';
      failure: AttemptFailureKind;
      status?: number;
      error?: string;
      latencyMs: number;
      snippet?: string;
    }
  | { kind: 'skipped'; reason: 'endpoint_missing' | 'endpoint_disabled' }
  /**
   * The endpoint was not called now, but will be later: put the job back. An
   * open circuit also says how long until it may half-open (`retryAfterMs`,
   * 0 when it already may); a busy endpoint frees up by itself, at no time it
   * can name.
   */
  | { kind: 'deferred'; reason: 'circuit_open'; retryAfterMs: number }
  | { kind: 'deferred'; reason: 'concurrency_cap' | 'rate_limited' };

/** Why an attempt was put off without calling the endpoint. */
export type DeferralReason = Extract<
  AttemptOutcome,
  { kind: 'deferred' }
>['reason'];

export interface DeliveryAttemptDeps {
  lookup: EndpointTargetLookup;
  client: {
    post(
      url: string,
      headers: Record<string, string>,
      body: string,
    ): Promise<HttpResult>;
  };
  /** The endpoint's circuit: asked before the call, told its result after. */
  breaker: EndpointCircuit;
  /** The endpoint's concurrency cap and rate: a slot is held for the call. */
  limiter: EndpointSlots;
  signatures: SignatureService;
  now: () => Date;
}

/**
 * One try at delivering one job: read the endpoint, ask its circuit, take one
 * of its slots, sign the event and POST it, tell the circuit how the call
 * went, then give the slot back. It decides nothing about what a failure
 * means (retry, give up); it only reports what happened, so that policy can
 * change without touching it.
 */
export class DeliveryAttempt {
  constructor(private readonly deps: DeliveryAttemptDeps) {}

  /** Rejects only when the endpoint lookup fails; HTTP failures are outcomes. */
  async attempt(job: DeliveryJob): Promise<AttemptOutcome> {
    const target = await this.deps.lookup.find(job.tenantId, job.endpointId);
    // The endpoint may have been deleted or disabled after the job was queued.
    if (!target) return { kind: 'skipped', reason: 'endpoint_missing' };
    if (target.status !== 'active') {
      return { kind: 'skipped', reason: 'endpoint_disabled' };
    }

    // Asked only once a call is sure to follow: a probe elected for a job
    // that is then skipped would hold the election without testing anything.
    const decision = await this.deps.breaker.allow(job.endpointId);
    if (decision.kind === 'deny') {
      return {
        kind: 'deferred',
        reason: 'circuit_open',
        retryAfterMs: decision.retryAfterMs,
      };
    }

    // After the circuit: a job deferred by an open circuit takes no slot and
    // spends no token, so an outage does not drain the endpoint's bucket. A
    // half-open endpoint has had no calls through its cooldown, so its probe
    // finds the slots free and the bucket full.
    const slot = await this.deps.limiter.acquire(job.endpointId, target.rate);
    if (slot.kind === 'denied') {
      return { kind: 'deferred', reason: slot.reason };
    }
    try {
      return await this.call(job, target, decision);
    } finally {
      // Held for the call only, not for what the caller does with its result.
      await this.deps.limiter.release(slot.permit);
    }
  }

  /** Signs and sends the job, and tells the circuit how the call went. */
  private async call(
    job: DeliveryJob,
    target: EndpointTarget,
    decision: Exclude<BreakerDecision, { kind: 'deny' }>,
  ): Promise<AttemptOutcome> {
    // Serialised once: these exact bytes are signed and sent.
    const body = JSON.stringify({
      id: job.eventId,
      type: job.eventType,
      data: job.payload,
    });
    // The id is stable across attempts so receivers can deduplicate; the
    // timestamp is taken on every attempt, so a retry hours later still falls
    // inside the receiver's tolerance window.
    const webhookId = job.deliveryId;
    const timestamp = Math.floor(this.deps.now().getTime() / 1000);
    // One signature per secret: during a rotation overlap a receiver still on
    // the previous secret verifies the request as well as one on the new.
    const signature = this.deps.signatures.sign(
      target.signingSecrets,
      webhookId,
      timestamp,
      body,
    );

    const result = await this.deps.client.post(
      target.url,
      {
        'content-type': 'application/json',
        'webhook-id': webhookId,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signature,
      },
      body,
    );
    // A probe's token is what lets its result, and no other, close or reopen
    // a half-open circuit.
    await this.deps.breaker.record(
      job.endpointId,
      breakerOutcome(result),
      decision.kind === 'probe' ? decision.token : undefined,
    );

    if (result.outcome === 'success') {
      return {
        kind: 'delivered',
        status: result.status,
        latencyMs: result.latencyMs,
        snippet: result.snippet,
      };
    }
    return {
      kind: 'failed',
      failure: result.kind,
      status: result.status,
      error: result.error,
      latencyMs: result.latencyMs,
      snippet: result.snippet,
    };
  }
}
