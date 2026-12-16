import { z } from 'zod';
import type { ApiClient } from '../api/api-client.js';

const replayCreatedSchema = z
  .object({ replay_id: z.string() })
  .transform((wire) => wire.replay_id);

/**
 * Replays an event, and resolves with the replay's id once the API has
 * stored it. With an endpoint, only the event's delivery to that endpoint is
 * replayed; without one, the request has no body, and the event goes to its
 * current subscribers. Either way the receiver sees the original
 * `webhook-id`, and the attempts count from 1 again.
 */
export function replayEvent(
  client: ApiClient,
  eventId: string,
  endpointId?: string,
): Promise<string> {
  return client.post(
    `/events/${encodeURIComponent(eventId)}/replays`,
    replayCreatedSchema,
    endpointId === undefined ? undefined : { endpoint_id: endpointId },
  );
}
