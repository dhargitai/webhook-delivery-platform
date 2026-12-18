import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { CircuitState, DemoAttempt } from './judge.js';

export interface SendOutcome {
  status: number;
  /** Present on a `202`. */
  eventId?: string;
}

/** The public API calls the demo makes, as the demo tenant. */
export interface DemoApi {
  createEndpoint(url: string, eventTypes: readonly string[]): Promise<string>;
  sendEvent(
    type: string,
    payload: object,
    idempotencyKey?: string,
  ): Promise<SendOutcome>;
  circuit(endpointId: string): Promise<CircuitState>;
  /** Every attempt matching the filter, across all pages. */
  attempts(filter: {
    eventId?: string;
    endpointId?: string;
  }): Promise<DemoAttempt[]>;
}

/** The mock receiver's controls, as the demo reaches them. */
export interface ReceiverControl {
  setOutage(key: string, down: boolean): Promise<void>;
  /** How often the receiver has seen this `webhook-id`. */
  hits(webhookId: string): Promise<number>;
}

/** Stops every worker abruptly and starts it again. */
export interface WorkerKiller {
  /** Resolves with how many workers it killed, once they are started again. */
  killAndRestart(): Promise<number>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The demo's API client. Plain `fetch`: the demo sends a few events a
 * second, so the load test's keep-alive client is not needed.
 */
export class HttpDemoApi implements DemoApi {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  async createEndpoint(url: string, eventTypes: readonly string[]) {
    const created = await this.call('POST', '/v1/endpoints', { url });
    if (created.status !== 201 || !isObject(created.body)) {
      throw new Error(
        `registering ${url} answered HTTP ${created.status}: ${JSON.stringify(created.body)}`,
      );
    }
    const id = created.body['id'];
    if (typeof id !== 'string') throw new Error(`registering ${url}: no id`);
    const subscribed = await this.call(
      'PUT',
      `/v1/endpoints/${id}/subscriptions`,
      { event_types: eventTypes },
    );
    if (subscribed.status !== 200) {
      throw new Error(
        `subscribing ${id} answered HTTP ${subscribed.status}: ${JSON.stringify(subscribed.body)}`,
      );
    }
    return id;
  }

  async sendEvent(type: string, payload: object, idempotencyKey?: string) {
    const { status, body } = await this.call(
      'POST',
      '/v1/events',
      { type, payload },
      idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey },
    );
    const eventId = isObject(body) ? body['event_id'] : undefined;
    return typeof eventId === 'string' ? { status, eventId } : { status };
  }

  async circuit(endpointId: string): Promise<CircuitState> {
    const { status, body } = await this.call(
      'GET',
      `/v1/endpoints/${endpointId}/circuit`,
    );
    // A 503 means Redis could not answer: the state is unknown, not closed.
    if (status !== 200 || !isObject(body)) return 'unknown';
    const state = body['state'];
    return state === 'closed' || state === 'open' || state === 'half_open'
      ? state
      : 'unknown';
  }

  async attempts(filter: { eventId?: string; endpointId?: string }) {
    const all: DemoAttempt[] = [];
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({ limit: '200' });
      if (filter.eventId !== undefined) query.set('event_id', filter.eventId);
      if (filter.endpointId !== undefined) {
        query.set('endpoint_id', filter.endpointId);
      }
      if (cursor !== undefined) query.set('cursor', cursor);
      const { status, body } = await this.call('GET', `/v1/attempts?${query}`);
      if (status !== 200 || !isObject(body) || !Array.isArray(body['data'])) {
        throw new Error(`listing attempts answered HTTP ${status}`);
      }
      for (const item of body['data']) all.push(toAttempt(item));
      const next = body['next_cursor'];
      cursor = typeof next === 'string' ? next : undefined;
    } while (cursor !== undefined);
    return all;
  }

  private async call(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: unknown }> {
    const response = await fetch(new URL(path, this.baseUrl), {
      method,
      headers: {
        ...headers,
        authorization: `Bearer ${this.apiKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text === '' ? undefined : JSON.parse(text);
    } catch {
      // Not JSON: kept as text, for the error message.
    }
    return { status: response.status, body: parsed };
  }
}

function toAttempt(item: unknown): DemoAttempt {
  if (!isObject(item)) throw new Error('an attempt is not an object');
  const { event_id, delivery_id, attempt_no, status } = item;
  if (
    typeof event_id !== 'string' ||
    typeof delivery_id !== 'string' ||
    typeof attempt_no !== 'number' ||
    (status !== 'success' && status !== 'failure')
  ) {
    throw new Error(
      `an attempt has an unexpected shape: ${JSON.stringify(item)}`,
    );
  }
  return {
    eventId: event_id,
    deliveryId: delivery_id,
    attemptNo: attempt_no,
    status,
  };
}

export class HttpReceiverControl implements ReceiverControl {
  constructor(private readonly baseUrl: string) {}

  async setOutage(key: string, down: boolean) {
    const response = await fetch(new URL(`/outages/${key}`, this.baseUrl), {
      method: down ? 'PUT' : 'DELETE',
    });
    if (response.status !== 204) {
      throw new Error(
        `${down ? 'starting' : 'lifting'} the outage of ${key} answered HTTP ${response.status}`,
      );
    }
  }

  async hits(webhookId: string) {
    const response = await fetch(new URL('/stats', this.baseUrl));
    if (!response.ok) {
      throw new Error(`the receiver's /stats answered HTTP ${response.status}`);
    }
    const body: unknown = await response.json();
    const byId = isObject(body) ? body['byWebhookId'] : undefined;
    const count = isObject(byId) ? byId[webhookId] : undefined;
    return typeof count === 'number' ? count : 0;
  }
}

const run = promisify(execFile);

/**
 * Kills the Compose stack's workers with `SIGKILL` and starts them again.
 * Every replica, since which one holds the call is not known. `docker kill`
 * counts as a manual stop, so the restart policy would leave them down: the
 * start is explicit, as in the fault run's script.
 */
export class DockerWorkerKiller implements WorkerKiller {
  async killAndRestart() {
    const { stdout } = await run('docker', ['compose', 'ps', '-q', 'worker']);
    const ids = stdout.split('\n').filter((id) => id !== '');
    if (ids.length === 0) throw new Error('no worker container is running');
    await run('docker', ['kill', '-s', 'KILL', ...ids]);
    await run('docker', ['start', ...ids]);
    return ids.length;
  }
}

export interface HttpWorkerKillerOptions {
  /** How often `/status` is asked while the worker restarts. */
  pollMs?: number;
  /** How long the worker may take to go down and come back. */
  timeoutMs?: number;
}

/**
 * Kills the worker through its own `POST /chaos/kills`: it ends its process
 * with `SIGKILL`, and the restart policy starts it again, since Docker did not
 * stop it. No Docker socket is needed, which matters on a shared host. One
 * worker: with several replicas the request reaches one of them.
 */
export class HttpWorkerKiller implements WorkerKiller {
  private readonly pollMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly workerUrl: string,
    private readonly token: string,
    { pollMs = 250, timeoutMs = 60_000 }: HttpWorkerKillerOptions = {},
  ) {
    this.pollMs = pollMs;
    this.timeoutMs = timeoutMs;
  }

  async killAndRestart() {
    const response = await fetch(new URL('/chaos/kills', this.workerUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (response.status !== 202) {
      throw new Error(`the worker refused the kill: HTTP ${response.status}`);
    }
    // The process dies just after it answers, so a `/status` that still
    // answers at first is the dying one: wait for it to go, then to return.
    const deadline = Date.now() + this.timeoutMs;
    await this.until(false, deadline);
    await this.until(true, deadline);
    return 1;
  }

  private async until(up: boolean, deadline: number): Promise<void> {
    while ((await this.isUp()) !== up) {
      if (Date.now() >= deadline) {
        throw new Error(
          `the worker did not go down and come back within ${this.timeoutMs} ms`,
        );
      }
      await sleep(this.pollMs);
    }
  }

  private async isUp(): Promise<boolean> {
    try {
      const response = await fetch(new URL('/status', this.workerUrl));
      return response.ok;
    } catch {
      // Refused or reset while the container restarts.
      return false;
    }
  }
}
