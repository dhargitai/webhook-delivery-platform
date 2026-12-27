import { z } from 'zod';

/**
 * The contract between whatever produces events (the simulator, a live feed, a
 * recording) and the scene that draws them. Everything visible comes from one
 * of these events; an animation that needs to know more extends the contract.
 *
 * The TypeScript types are derived from the schemas, so what the compiler
 * promises and what `parseVizEvent` checks cannot drift apart.
 */

const id = z.string().min(1);
/** A length of time in ms on the source's clock, so already compressed. */
const duration = z.number().nonnegative();
/** Which try of a delivery, from 1, as the platform counts them. */
const attemptNo = z.number().int().positive();
const httpStatus = z.number().int().min(100).max(599);

const base = {
  /** Contract version: a recording from an incompatible one is refused. */
  v: z.literal(1),
  /** Goes up by 1 with each event, so a gap means some were missed. */
  seq: z.number().int().nonnegative(),
  /** When it happened, in ms on the source's own clock, never the viewer's. */
  at: z.number().nonnegative(),
};

/** One event on its way to one endpoint. */
const deliveryRef = {
  deliveryId: id,
  eventId: id,
  tenantId: id,
  endpointId: id,
  /**
   * Set on everything a replay does. The platform gives a replay the delivery
   * id of the original and counts its attempts from 1 again, so this is all
   * that tells the two apart (see `capsuleKey`).
   */
  replayId: id.optional(),
};

/**
 * Why an attempt failed, in the platform's own words. All but `circuit_open`
 * are what became of a request. `circuit_open` made none: the attempt waited
 * for an open circuit until its time ran out, and was counted as failed.
 */
const failureReason = z.enum([
  'http_error',
  'redirect',
  'response_too_large',
  'connect_timeout',
  'timeout',
  'network_error',
  'ssrf_blocked',
  'invalid_url',
  'circuit_open',
]);

const parkReason = z.enum(['circuit_open', 'concurrency_cap', 'rate_limited']);

const circuitState = z.enum(['closed', 'open', 'half_open']);

const vizEventSchema = z.discriminatedUnion('type', [
  /** A tenant's event was accepted. The tenant is the producer. */
  z.object({
    ...base,
    type: z.literal('event.published'),
    eventId: id,
    tenantId: id,
    eventType: id,
  }),
  /** The event was fanned out: one of these per subscribed endpoint. */
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('delivery.created'),
  }),
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('attempt.started'),
    attempt: attemptNo,
  }),
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('attempt.succeeded'),
    attempt: attemptNo,
    status: httpStatus,
    latencyMs: duration,
  }),
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('attempt.failed'),
    attempt: attemptNo,
    reason: failureReason,
    /** Absent when no response came back. */
    status: httpStatus.optional(),
    latencyMs: duration,
  }),
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('retry.scheduled'),
    nextAttempt: attemptNo,
    delayMs: duration,
    /** The step of the retry schedule, from 0: a longer wait each time. */
    tier: z.number().int().nonnegative(),
  }),
  /** Put aside without a request, and without using up an attempt. */
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('delivery.parked'),
    reason: parkReason,
    delayMs: duration,
  }),
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('delivery.dead_lettered'),
    attempts: attemptNo,
  }),
  /** A delivery starts over as a replay. The original stays where it ended. */
  z.object({
    ...base,
    ...deliveryRef,
    type: z.literal('delivery.replayed'),
    replayId: id,
  }),
  z.object({
    ...base,
    type: z.literal('circuit.changed'),
    endpointId: id,
    state: circuitState,
    /** When the cooldown ends, on the same clock as `at`. */
    openUntil: z.number().nonnegative().optional(),
  }),
]);

export type VizEvent = z.output<typeof vizEventSchema>;
export type FailureReason = z.output<typeof failureReason>;
export type ParkReason = z.output<typeof parkReason>;
export type CircuitState = z.output<typeof circuitState>;

export type ParsedVizEvent =
  | { ok: true; event: VizEvent }
  /** `problem` names each bad field, for a log line. */
  | { ok: false; problem: string };

/**
 * Checks an event that came from outside this program, such as a socket or a
 * file. It returns a refusal rather than throwing: one bad event must not stop
 * the ones after it. Fields the contract does not know are dropped.
 */
export function parseVizEvent(input: unknown): ParsedVizEvent {
  const result = vizEventSchema.safeParse(input);
  if (result.success) return { ok: true, event: result.data };
  const problem = result.error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
  return { ok: false, problem };
}

/**
 * What identifies one capsule: a delivery, or one replay of it. JSON keeps the
 * two parts apart whatever characters the ids hold.
 */
export function capsuleKey({
  deliveryId,
  replayId,
}: {
  deliveryId: string;
  replayId?: string;
}): string {
  return JSON.stringify([deliveryId, replayId ?? null]);
}
