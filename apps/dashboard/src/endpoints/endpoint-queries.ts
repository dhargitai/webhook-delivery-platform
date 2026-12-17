import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  type ApiClient,
  ApiError,
  createApiClient,
} from '../api/api-client.js';
import { signedOut } from '../auth/auth-slice.js';
import { useRuntime } from '../runtime-context.js';
import { useAppDispatch, useAppSelector } from '../store.js';
import {
  createEndpoint,
  deleteEndpoint,
  type EndpointChanges,
  getCircuit,
  getEndpoint,
  listEndpoints,
  listSubscriptions,
  type NewEndpoint,
  replaceSubscriptions,
  updateEndpoint,
} from './endpoints-api.js';

/**
 * The API as the signed-in user. A 401 means the token is no longer
 * accepted, so it ends the session, which shows the sign-in form again.
 */
export function useApiClient(): ApiClient {
  const { config, fetch } = useRuntime();
  const token = useAppSelector((state) => state.auth.session?.token);
  const dispatch = useAppDispatch();
  if (token === undefined) {
    throw new Error('useApiClient() is used without a session');
  }
  return useMemo(
    () =>
      createApiClient({
        fetch,
        apiUrl: config.apiUrl,
        token,
        onUnauthorized: () => dispatch(signedOut()),
      }),
    [fetch, config.apiUrl, token, dispatch],
  );
}

/** Every endpoint query sits under this key, so one invalidation covers them. */
const endpointsKey = ['endpoints'] as const;

export function useEndpoints() {
  const client = useApiClient();
  return useQuery({
    queryKey: endpointsKey,
    queryFn: () => listEndpoints(client),
  });
}

export function useEndpoint(id: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...endpointsKey, id],
    queryFn: () => getEndpoint(client, id),
  });
}

export function useSubscriptions(id: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...endpointsKey, id, 'subscriptions'],
    queryFn: () => listSubscriptions(client, id),
  });
}

/**
 * The endpoint's circuit, read again every `intervalMs` while the tab is
 * visible (TanStack Query pauses an interval in a hidden tab by default),
 * since nothing pushes circuit changes. Under `['endpoints']`, so a change to
 * the endpoint reads it again at once.
 */
export function useCircuit(id: string, intervalMs: number) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...endpointsKey, id, 'circuit'],
    queryFn: () => getCircuit(client, id),
    refetchInterval: intervalMs,
    // The next poll is the retry: retrying with backoff would keep a 503
    // from showing as unknown for seconds.
    retry: false,
  });
}

/** Refetches every endpoint query once a change has been accepted. */
function useInvalidateEndpoints() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: endpointsKey });
}

export function useCreateEndpoint() {
  const client = useApiClient();
  const invalidate = useInvalidateEndpoints();
  return useMutation({
    mutationFn: (input: NewEndpoint) => createEndpoint(client, input),
    onSuccess: invalidate,
  });
}

export function useUpdateEndpoint() {
  const client = useApiClient();
  const invalidate = useInvalidateEndpoints();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: EndpointChanges }) =>
      updateEndpoint(client, id, changes),
    onSuccess: invalidate,
  });
}

export function useDeleteEndpoint() {
  const client = useApiClient();
  const invalidate = useInvalidateEndpoints();
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await deleteEndpoint(client, id);
      } catch (error) {
        // Already deleted (in another tab, or by an API client): what the
        // user asked for holds, so it is no failure to report.
        if (!(error instanceof ApiError && error.status === 404)) {
          throw error;
        }
      }
    },
    onSuccess: invalidate,
  });
}

export function useReplaceSubscriptions(id: string) {
  const client = useApiClient();
  const invalidate = useInvalidateEndpoints();
  return useMutation({
    mutationFn: (eventTypes: string[]) =>
      replaceSubscriptions(client, id, eventTypes),
    onSuccess: invalidate,
  });
}
