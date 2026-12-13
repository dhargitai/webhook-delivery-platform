import { z } from 'zod';

/** An accepted event, published by the outbox relay for the dispatcher. */
export const eventPublishedSchema = z
  .object({
    eventId: z.string().min(1),
    tenantId: z.string().min(1),
    eventType: z.string().min(1),
    payload: z.json(),
    createdAt: z.iso.datetime(),
    // Set when the message is a replay of the event rather than the event
    // itself: every delivery it leads to carries it, so the attempt log can
    // tell a replay's attempts from the original's.
    replayId: z.uuid().optional(),
    // Narrows a replay to the delivery to this one endpoint. Absent, the
    // replay goes to the event's current subscribers.
    endpointId: z.string().min(1).optional(),
  })
  // Only a replay is ever narrowed: an original event always goes to every
  // subscriber.
  .refine((event) => event.endpointId === undefined || event.replayId, {
    message: 'only a replay can be narrowed to one endpoint',
    path: ['endpointId'],
  });
export type EventPublished = z.output<typeof eventPublishedSchema>;

/** One event bound for one endpoint, published by the dispatcher for a worker. */
export const deliveryRequestedSchema = z.object({
  deliveryId: z.string().min(1),
  eventId: z.string().min(1),
  tenantId: z.string().min(1),
  endpointId: z.string().min(1),
  eventType: z.string().min(1),
  payload: z.json(),
  // Which try of this delivery the job is. Absent on a first delivery; a retry
  // sets it, so the attempt log can tell the tries apart.
  attemptNo: z.number().int().positive().optional(),
  // How long, in ms, this attempt has waited parked because the endpoint's
  // circuit was open. Absent means never; a new attempt starts again from none.
  deferredMs: z.number().int().positive().optional(),
  // The replay this delivery belongs to; absent on an original delivery. Its
  // attempts count from 1 again, under the original's delivery id.
  replayId: z.uuid().optional(),
});
export type DeliveryRequested = z.output<typeof deliveryRequestedSchema>;

/**
 * One logged attempt, published by a worker for the gateways' live feed. The
 * attempt is the view `GET /v1/attempts` returns (`AttemptView` in
 * `@wdp/core`), so the dashboard can match it to a fetched page by `id`; the
 * tenant is outside it, because the view never names the tenant.
 */
export const attemptLoggedSchema = z.object({
  tenantId: z.string().min(1),
  attempt: z.strictObject({
    // The attempt log's ObjectId in hex.
    id: z.string().regex(/^[0-9a-f]{24}$/),
    endpoint_id: z.string().min(1),
    event_id: z.string().min(1),
    delivery_id: z.string().min(1),
    attempt_no: z.number().int().positive(),
    ts: z.iso.datetime(),
    status: z.enum(['success', 'failure']),
    // Null, never left out, for a field the attempt does not have, as in the
    // API.
    http_status: z.number().int().nullable(),
    latency_ms: z.number().nonnegative(),
    response_snippet: z.string().nullable(),
    error: z.string().nullable(),
    replay_id: z.uuid().nullable(),
  }),
});
export type AttemptLogged = z.output<typeof attemptLoggedSchema>;

/** The body of a message did not match its contract. Retrying cannot fix it. */
export class MalformedMessageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export function encodeMessage(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value));
}

/** Parses and validates a message body; consumers never trust the wire. */
export function decodeMessage<T extends z.ZodType>(
  body: Buffer,
  schema: T,
): z.output<T> {
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch (cause) {
    throw new MalformedMessageError('message body is not valid JSON', {
      cause,
    });
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new MalformedMessageError(`invalid message: ${problems}`);
  }
  return result.data;
}
