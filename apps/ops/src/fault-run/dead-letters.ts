import {
  type BrokerConnection,
  decodeMessage,
  deliveryRequestedSchema,
  FAILURE_REASON_HEADER,
  MalformedMessageError,
} from '@wdp/messaging';
import type { DeadLetter } from './fault-report.js';

/** What a job the consumer rejected carries: no reason header at all. */
const NO_REASON = '(none)';

export interface DeadLetterRead {
  /** The run's tenants' dead-lettered delivery jobs. */
  deadLetters: DeadLetter[];
  /** Messages that are no delivery job, such as a dead-lettered event. */
  notJobs: number;
}

/**
 * Reads the DLQ without taking anything from it: it is the whole stack's, and
 * an operator or a later run may need what is there. Every message is fetched
 * unacked, so the broker hands out each one once, then all are returned.
 */
export async function readDeadLetters(
  conn: BrokerConnection,
  queue: string,
  { tenantIds }: { tenantIds: readonly string[] },
): Promise<DeadLetterRead> {
  const tenants = new Set(tenantIds);
  const deadLetters: DeadLetter[] = [];
  let notJobs = 0;
  const channel = await conn.createChannel();
  try {
    for (;;) {
      const message = await channel.get(queue, { noAck: false });
      if (message === false) break;
      let job;
      try {
        job = decodeMessage(message.content, deliveryRequestedSchema);
      } catch (error) {
        if (!(error instanceof MalformedMessageError)) throw error;
        notJobs += 1;
        continue;
      }
      if (!tenants.has(job.tenantId)) continue;
      deadLetters.push({
        eventId: job.eventId,
        endpointId: job.endpointId,
        reason: reasonOf(message.properties.headers?.[FAILURE_REASON_HEADER]),
      });
    }
  } finally {
    // Requeued before the channel closes, which would requeue them anyway,
    // so a failed read never leaves the DLQ short of a message.
    channel.nackAll(true);
    await channel.close();
  }
  return { deadLetters, notJobs };
}

function reasonOf(header: unknown): string {
  if (typeof header === 'string') return header;
  if (Buffer.isBuffer(header)) return header.toString('utf8');
  return NO_REASON;
}
