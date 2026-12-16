import { z } from 'zod';
import type { ApiClient } from '../api/api-client.js';

export type EndpointStatus = 'active' | 'disabled';

/** An endpoint as the dashboard holds it: camelCase, a real `Date`. */
export interface Endpoint {
  id: string;
  url: string;
  description: string | null;
  status: EndpointStatus;
  createdAt: Date;
}

export interface NewEndpoint {
  url: string;
  description: string | null;
}

/** What `PATCH /v1/endpoints/:id` may change; a field left out stays. */
export interface EndpointChanges {
  description?: string | null;
  status?: EndpointStatus;
}

/** A new endpoint with its signing secret, which the API shows only once. */
export interface CreatedEndpoint {
  endpoint: Endpoint;
  secret: string;
}

const endpointSchema = z
  .object({
    id: z.string(),
    url: z.string(),
    description: z.string().nullable(),
    status: z.enum(['active', 'disabled']),
    created_at: z.iso.datetime(),
  })
  .transform((wire): Endpoint => ({
    id: wire.id,
    url: wire.url,
    description: wire.description,
    status: wire.status,
    createdAt: new Date(wire.created_at),
  }));

const createdEndpointSchema = z
  .object({ secret: z.string() })
  .and(endpointSchema)
  .transform(({ secret, ...endpoint }): CreatedEndpoint => ({
    endpoint,
    secret,
  }));

const endpointListSchema = z.object({ data: z.array(endpointSchema) });

const subscriptionsSchema = z.object({ event_types: z.array(z.string()) });

const endpointPath = (id: string) => `/endpoints/${encodeURIComponent(id)}`;

export async function listEndpoints(client: ApiClient): Promise<Endpoint[]> {
  return (await client.get('/endpoints', endpointListSchema)).data;
}

export function getEndpoint(client: ApiClient, id: string): Promise<Endpoint> {
  return client.get(endpointPath(id), endpointSchema);
}

export function createEndpoint(
  client: ApiClient,
  input: NewEndpoint,
): Promise<CreatedEndpoint> {
  return client.post('/endpoints', createdEndpointSchema, input);
}

export function updateEndpoint(
  client: ApiClient,
  id: string,
  changes: EndpointChanges,
): Promise<Endpoint> {
  return client.patch(endpointPath(id), endpointSchema, changes);
}

export function deleteEndpoint(client: ApiClient, id: string): Promise<void> {
  return client.delete(endpointPath(id));
}

/** Sorted, as the API keeps the set. */
export async function listSubscriptions(
  client: ApiClient,
  id: string,
): Promise<string[]> {
  return (
    await client.get(`${endpointPath(id)}/subscriptions`, subscriptionsSchema)
  ).event_types;
}

/** Replaces the whole set; the API answers with it deduplicated and sorted. */
export async function replaceSubscriptions(
  client: ApiClient,
  id: string,
  eventTypes: string[],
): Promise<string[]> {
  return (
    await client.put(`${endpointPath(id)}/subscriptions`, subscriptionsSchema, {
      event_types: eventTypes,
    })
  ).event_types;
}
