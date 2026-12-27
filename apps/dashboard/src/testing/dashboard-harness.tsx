import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect } from 'vitest';
import type { Attempt } from '../attempts/attempts-api.js';
import type {
  ConnectLive,
  LiveEvent,
  LiveSocket,
} from '../live/live-connection.js';
import { Root } from '../root.js';
import { setViewportWidth } from './viewport.js';

/** Test helpers for rendering the signed-in dashboard against a fake API. */

export const config = {
  apiUrl: 'http://api.test',
  gatewayUrl: 'http://gateway.test',
};

export const SESSION_KEY = 'wdp.session';

/** A token shaped like the API's; the dashboard only reads its payload. */
export function tokenFor(tenantId: string): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: 'user-1', tenant_id: tenantId })}.signature`;
}

/**
 * Signs `tenantId`'s user in, as a reload with a live session would find it;
 * `guest` marks a public demo guest's session.
 */
export function storeSession(
  tenantId: string,
  { guest = false }: { guest?: boolean } = {},
): void {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      token: tokenFor(tenantId),
      expiresAt: Date.now() + 60_000,
      ...(guest && { guest: true }),
    }),
  );
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const problem = (status: number, title: string, extra: object = {}) =>
  new Response(
    JSON.stringify({ type: 'about:blank', title, status, ...extra }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  );

/** A socket the test drives, standing in for Socket.IO's client. */
export class FakeLiveSocket implements LiveSocket {
  active = true;
  closed = false;
  private readonly listeners = new Map<LiveEvent, (() => void)[]>();
  private readonly attemptListeners: ((attempts: Attempt[]) => void)[] = [];

  constructor(
    readonly url: string,
    readonly token: string,
  ) {}

  on(event: LiveEvent, listener: () => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  onAttempts(listener: (attempts: Attempt[]) => void): void {
    this.attemptListeners.push(listener);
  }

  close(): void {
    this.closed = true;
    this.active = false;
  }

  /** Pushes a batch of attempts, as the gateway's `attempts` event would. */
  push(attempts: Attempt[]): void {
    act(() => {
      for (const listener of this.attemptListeners) listener(attempts);
    });
  }

  /** Fires an event as the client would, with `active` as it would be then. */
  fire(event: LiveEvent, { active = this.active } = {}): void {
    this.active = active;
    act(() => {
      for (const listener of this.listeners.get(event) ?? []) listener();
    });
  }
}

/** Records every socket the dashboard opens. */
export function fakeConnectLive() {
  const sockets: FakeLiveSocket[] = [];
  const connectLive: ConnectLive = (url, token) => {
    const socket = new FakeLiveSocket(url, token);
    sockets.push(socket);
    return socket;
  };
  /** The socket open now; fails if there is not exactly one. */
  const open = () => {
    const live = sockets.filter((socket) => !socket.closed);
    expect(live).toHaveLength(1);
    return live[0] as FakeLiveSocket;
  };
  return { connectLive, sockets, open };
}

export interface ApiRequest {
  method: string;
  path: string;
  /** The tenant named by the bearer token's claim, if any. */
  tenantId: string | null;
  /** The parsed JSON body, if one was sent. */
  body: unknown;
}

export type Handler = (
  request: ApiRequest,
) => Response | undefined | Promise<Response | undefined>;

function tenantOf(authorization: string | null): string | null {
  const payload = authorization?.replace(/^Bearer /, '').split('.')[1];
  if (payload === undefined) return null;
  const claims: unknown = JSON.parse(
    atob(payload.replaceAll('-', '+').replaceAll('_', '/')),
  );
  return typeof claims === 'object' &&
    claims !== null &&
    'tenant_id' in claims &&
    typeof claims.tenant_id === 'string'
    ? claims.tenant_id
    : null;
}

/**
 * A fetch that hands each request, with the tenant its token names, to
 * `handle`. A request the test did not expect answers 500.
 */
export function fakeApi(handle: Handler) {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (typeof input !== 'string') throw new Error('expected a URL string');
    const response = await handle({
      method: init?.method ?? 'GET',
      path: input.replace(config.apiUrl, ''),
      tenantId: tenantOf(new Headers(init?.headers).get('authorization')),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return response ?? problem(500, 'Internal Server Error');
  };
  return fetch;
}

export interface WireEndpoint {
  id: string;
  url: string;
  description: string | null;
  status: string;
  created_at: string;
}

/** `GET /v1/endpoints/:id/circuit` as the API answers it. */
export type WireCircuit =
  | { state: 'closed'; level: 0; open_until: null }
  | { state: 'open' | 'half_open'; level: number; open_until: string };

const closedCircuit: WireCircuit = {
  state: 'closed',
  level: 0,
  open_until: null,
};

export const endpointOf = (
  id: number,
  url: string,
  extra: { description?: string | null; status?: string } = {},
): WireEndpoint => ({
  id: `0193b5a2-7c1e-7a3b-9f00-${String(id).padStart(12, '0')}`,
  url,
  description: extra.description ?? null,
  status: extra.status ?? 'active',
  created_at: '2026-12-16T09:00:00.000Z',
});

/**
 * The endpoint routes of the API, in memory, one tenant's endpoints apart
 * from another's. Every request is recorded; `failNext` answers the next
 * matching one with a given response instead.
 */
export class FakeEndpointApi {
  readonly requests: ApiRequest[] = [];
  private readonly endpoints = new Map<string, WireEndpoint[]>();
  private readonly subscriptions = new Map<string, string[]>();
  private readonly circuits = new Map<string, WireCircuit>();
  private readonly failures: {
    method: string;
    path: string;
    response: Response;
  }[] = [];
  private counter = 0;

  constructor(readonly tenantId: string) {}

  /** An endpoint the tenant already has. */
  seed(
    url: string,
    extra: { description?: string | null; status?: string } = {},
  ) {
    this.counter += 1;
    const endpoint = endpointOf(this.counter, url, extra);
    this.endpointsOf(this.tenantId).push(endpoint);
    return endpoint;
  }

  /** Subscriptions the endpoint already has. */
  subscribe(id: string, eventTypes: string[]): void {
    this.subscriptions.set(id, [...eventTypes].sort());
  }

  /** The endpoint's circuit from now on; closed until this is called. */
  setCircuit(id: string, circuit: WireCircuit): void {
    this.circuits.set(id, circuit);
  }

  /** Deletes an endpoint as another tab or an API client would, unseen. */
  deleteElsewhere(id: string): void {
    const endpoints = this.endpointsOf(this.tenantId);
    endpoints.splice(
      endpoints.findIndex((e) => e.id === id),
      1,
    );
  }

  failNext(method: string, path: string, response: Response): void {
    this.failures.push({ method, path, response });
  }

  /** The requests that changed something, without the reads. */
  writes(): ApiRequest[] {
    return this.requests.filter((r) => r.method !== 'GET');
  }

  /** Answers the endpoint routes only, so it combines with other fakes. */
  readonly handler: Handler = (request) => {
    if (!request.path.startsWith('/v1/endpoints')) return undefined;
    this.requests.push(request);
    const failure = this.failures.find(
      (f) => f.method === request.method && f.path === request.path,
    );
    if (failure !== undefined) {
      this.failures.splice(this.failures.indexOf(failure), 1);
      return failure.response;
    }
    if (request.tenantId === null) return problem(401, 'Unauthorized');
    return this.handle(request, this.endpointsOf(request.tenantId));
  };

  readonly fetch = fakeApi(this.handler);

  private handle(
    { method, path, body }: ApiRequest,
    endpoints: WireEndpoint[],
  ): Response | undefined {
    if (path === '/v1/endpoints' && method === 'GET') {
      return json(200, { data: endpoints });
    }
    if (path === '/v1/endpoints' && method === 'POST') {
      const input = body as { url: string; description: string | null };
      this.counter += 1;
      const endpoint = endpointOf(this.counter, input.url, {
        description: input.description,
      });
      endpoints.push(endpoint);
      return json(201, { ...endpoint, secret: `whsec_secret${this.counter}` });
    }
    const match = /^\/v1\/endpoints\/([^/]+)(\/subscriptions|\/circuit)?$/.exec(
      path,
    );
    const endpoint = endpoints.find((e) => e.id === match?.[1]);
    if (match === null || endpoint === undefined) {
      return problem(404, 'Not Found');
    }
    if (match[2] === '/circuit') {
      return method === 'GET'
        ? json(200, this.circuits.get(endpoint.id) ?? closedCircuit)
        : undefined;
    }
    if (match[2] !== undefined) {
      if (method === 'PUT') {
        const types = (body as { event_types: string[] }).event_types;
        this.subscriptions.set(endpoint.id, [...new Set(types)].sort());
      }
      return json(200, {
        event_types: this.subscriptions.get(endpoint.id) ?? [],
      });
    }
    if (method === 'GET') return json(200, endpoint);
    if (method === 'PATCH') {
      Object.assign(endpoint, body);
      return json(200, endpoint);
    }
    if (method === 'DELETE') {
      endpoints.splice(endpoints.indexOf(endpoint), 1);
      return new Response(null, { status: 204 });
    }
    return undefined;
  }

  private endpointsOf(tenantId: string): WireEndpoint[] {
    let endpoints = this.endpoints.get(tenantId);
    if (endpoints === undefined) {
      endpoints = [];
      this.endpoints.set(tenantId, endpoints);
    }
    return endpoints;
  }
}

export interface WireAttempt {
  id: string;
  endpoint_id: string;
  event_id: string;
  delivery_id: string;
  attempt_no: number;
  ts: string;
  status: 'success' | 'failure';
  http_status: number | null;
  latency_ms: number;
  response_snippet: string | null;
  error: string | null;
  replay_id: string | null;
}

export interface AttemptPageBody {
  data: WireAttempt[];
  next_cursor: string | null;
  has_more: boolean;
}

export const eventIdOf = (n: number) =>
  `0193b5a2-7c1e-7a3b-9f00-e${String(n).padStart(11, '0')}`;

/** Newest first, as the API's indexes sort: `ts`, then `id`, descending. */
const newestFirst = (a: WireAttempt, b: WireAttempt) =>
  b.ts.localeCompare(a.ts) || b.id.localeCompare(a.id);

/**
 * `GET /v1/attempts` in memory, one tenant's log apart from another's, with
 * its three filters, `limit` and keyset paging. The cursor is the last row's
 * id, which is enough here, since the real one is opaque to the dashboard.
 * Every request is recorded; `failNext` answers the next one with a given
 * response instead.
 */
export class FakeAttemptApi {
  readonly requests: ApiRequest[] = [];
  private readonly pages: AttemptPageBody[] = [];
  private readonly attempts = new Map<string, WireAttempt[]>();
  private readonly failures: Response[] = [];
  private counter = 0;

  constructor(readonly tenantId: string) {}

  /**
   * An attempt in `tenantId`'s log (the fake's own tenant by default), each
   * one a second newer than the one seeded before it. By default a success
   * to the first seeded endpoint, attempt 1 of its own event.
   */
  seed(
    extra: Partial<WireAttempt> = {},
    tenantId: string = this.tenantId,
  ): WireAttempt {
    this.counter += 1;
    const attempt: WireAttempt = {
      id: this.counter.toString(16).padStart(24, '0'),
      endpoint_id: endpointOf(1, '').id,
      event_id: eventIdOf(this.counter),
      delivery_id: `delivery-${this.counter}`,
      attempt_no: 1,
      ts: new Date(
        Date.UTC(2026, 11, 16, 9) + this.counter * 1000,
      ).toISOString(),
      status: 'success',
      http_status: 200,
      latency_ms: 42,
      response_snippet: 'ok',
      error: null,
      replay_id: null,
      ...extra,
    };
    this.logOf(tenantId).push(attempt);
    return attempt;
  }

  failNext(response: Response): void {
    this.failures.push(response);
  }

  /** The query string of each log request, in order. */
  queries(): URLSearchParams[] {
    return this.requests.map(
      (r) => new URL(r.path, config.apiUrl).searchParams,
    );
  }

  /** The body of each page answered, in order. */
  responses(): AttemptPageBody[] {
    return [...this.pages];
  }

  /** Answers `GET /v1/attempts` only, so it combines with other fakes. */
  readonly handler: Handler = (request) => {
    const url = new URL(request.path, config.apiUrl);
    if (request.method !== 'GET' || url.pathname !== '/v1/attempts') {
      return undefined;
    }
    this.requests.push(request);
    const failure = this.failures.shift();
    if (failure !== undefined) return failure;
    if (request.tenantId === null) return problem(401, 'Unauthorized');

    const query = url.searchParams;
    const matches = (value: string, filter: string | null) =>
      filter === null || value === filter;
    const log = this.logOf(request.tenantId)
      .filter(
        (a) =>
          matches(a.endpoint_id, query.get('endpoint_id')) &&
          matches(a.event_id, query.get('event_id')) &&
          matches(a.status, query.get('status')),
      )
      .sort(newestFirst);
    const cursor = query.get('cursor');
    const start =
      cursor === null ? 0 : log.findIndex((a) => a.id === cursor) + 1;
    const limit = Number(query.get('limit') ?? 50);
    const data = log.slice(start, start + limit);
    const hasMore = start + limit < log.length;
    const page: AttemptPageBody = {
      data,
      next_cursor: hasMore ? (data.at(-1)?.id ?? null) : null,
      has_more: hasMore,
    };
    this.pages.push(page);
    return json(200, page);
  };

  readonly fetch = fakeApi(this.handler);

  private logOf(tenantId: string): WireAttempt[] {
    let log = this.attempts.get(tenantId);
    if (log === undefined) {
      log = [];
      this.attempts.set(tenantId, log);
    }
    return log;
  }
}

/** A replay the dashboard asked for, as `FakeReplayApi` recorded it. */
export interface RecordedReplay {
  tenantId: string | null;
  eventId: string;
  /** Absent for a whole event's replay, which sends no body. */
  endpointId?: string;
}

/**
 * `POST /v1/events/:event_id/replays` in memory. Every replay asked for is
 * recorded, in order; `failNext` answers the next one with a given response
 * instead, and `hold` keeps the answers pending until its release is called.
 */
export class FakeReplayApi {
  readonly replays: RecordedReplay[] = [];
  private readonly failures: Response[] = [];
  private gate: Promise<void> | null = null;
  private counter = 0;

  failNext(response: Response): void {
    this.failures.push(response);
  }

  /** Holds every answer from now on; the returned function lets them go. */
  hold(): () => void {
    let release = () => {};
    this.gate = new Promise((resolve) => {
      release = () => {
        this.gate = null;
        resolve();
      };
    });
    return () => act(release);
  }

  /** Answers the replay route only, so it combines with other fakes. */
  readonly handler: Handler = async (request) => {
    const match = /^\/v1\/events\/([^/]+)\/replays$/.exec(request.path);
    if (request.method !== 'POST' || match?.[1] === undefined) return undefined;
    const body: unknown = request.body;
    const endpointId =
      typeof body === 'object' &&
      body !== null &&
      'endpoint_id' in body &&
      typeof body.endpoint_id === 'string'
        ? body.endpoint_id
        : undefined;
    this.replays.push({
      tenantId: request.tenantId,
      eventId: decodeURIComponent(match[1]),
      ...(endpointId !== undefined && { endpointId }),
    });
    if (this.gate !== null) await this.gate;
    const failure = this.failures.shift();
    if (failure !== undefined) return failure;
    if (request.tenantId === null) return problem(401, 'Unauthorized');
    this.counter += 1;
    return json(202, {
      replay_id: `0193b5a2-7c1e-7a3b-9f00-f${String(this.counter).padStart(11, '0')}`,
    });
  };
}

/** How a scripted run ends. */
export interface RunOutcome {
  state: 'passed' | 'failed' | 'error';
  evidence: string[];
  reasons: string[];
}

/**
 * The demo's scene runs in memory. A run plays its script: every read of it
 * shows one more narration line, and the read after the last line shows its
 * outcome. `failNext` answers the next start with a given response instead.
 */
export class FakeDemoApi {
  readonly started: { tenantId: string | null; scene: unknown }[] = [];
  private readonly failures: Response[] = [];
  private readonly runs = new Map<
    string,
    {
      scene: unknown;
      startedAt: string;
      narration: string[];
      outcome: RunOutcome | null;
      reads: number;
    }
  >();
  private next: {
    narration: string[];
    outcome: RunOutcome | null;
    startedAt?: string;
  } = {
    narration: [],
    outcome: { state: 'passed', evidence: [], reasons: [] },
  };

  failNext(response: Response): void {
    this.failures.push(response);
  }

  /** What the next run started will say and how it ends; null never ends. */
  script(run: {
    narration: string[];
    outcome: RunOutcome | null;
    startedAt?: string;
  }): void {
    this.next = run;
  }

  readonly handler: Handler = (request) => {
    if (request.method === 'POST' && request.path === '/v1/demo/runs') {
      const body: unknown = request.body;
      const scene =
        typeof body === 'object' && body !== null && 'scene' in body
          ? body.scene
          : undefined;
      this.started.push({ tenantId: request.tenantId, scene });
      const failure = this.failures.shift();
      if (failure !== undefined) return failure;
      const id = `0193b5a2-7c1e-7a3b-9f00-d${String(this.runs.size + 1).padStart(11, '0')}`;
      this.runs.set(id, {
        scene,
        startedAt: this.next.startedAt ?? new Date().toISOString(),
        narration: this.next.narration,
        outcome: this.next.outcome,
        reads: 0,
      });
      return json(202, { run_id: id });
    }
    const match = /^\/v1\/demo\/runs\/([^/]+)$/.exec(request.path);
    if (request.method === 'GET' && match?.[1] !== undefined) {
      const run = this.runs.get(match[1]);
      if (run === undefined) return problem(404, 'Not Found');
      run.reads += 1;
      const said = run.narration.slice(0, run.reads);
      const ended =
        run.outcome !== null && run.reads > run.narration.length
          ? run.outcome
          : null;
      return json(200, {
        id: match[1],
        scene: run.scene,
        state: ended?.state ?? 'running',
        started_at: run.startedAt,
        narration: said.map((line, i) => ({
          at: new Date(Date.parse(run.startedAt) + i * 1000).toISOString(),
          line,
        })),
        evidence: ended?.evidence ?? [],
        reasons: ended?.reasons ?? [],
      });
    }
    return undefined;
  };
}

/**
 * `GET /v1/about/contact`: the address for a signed-in caller, 401 without a
 * token, and 404 when the deployment has none configured (`email` null).
 * Every request is recorded.
 */
export class FakeAboutApi {
  readonly requests: ApiRequest[] = [];

  constructor(readonly email: string | null = 'someone@example.test') {}

  readonly handler: Handler = (request) => {
    if (request.method !== 'GET' || request.path !== '/v1/about/contact') {
      return undefined;
    }
    this.requests.push(request);
    if (request.tenantId === null) return problem(401, 'Unauthorized');
    if (this.email === null) {
      return problem(404, 'Not Found', { code: 'CONTACT_NOT_CONFIGURED' });
    }
    return json(200, { email: this.email });
  };

  readonly fetch = fakeApi(this.handler);
}

/** One fetch for several fakes: the first that owns a request answers it. */
export function combine(...fakes: { handler: Handler }[]) {
  return fakeApi(async (request) => {
    for (const fake of fakes) {
      const response = await fake.handler(request);
      if (response !== undefined) return response;
    }
    return undefined;
  });
}

/** The tenant's two endpoints and their (initially empty) delivery log. */
export function tenantWithLog(tenantId = 'tenant-a') {
  const endpoints = new FakeEndpointApi(tenantId);
  const billing = endpoints.seed('https://hooks.acme.test/billing');
  const shipping = endpoints.seed('https://hooks.acme.test/shipping');
  const attempts = new FakeAttemptApi(tenantId);
  const replays = new FakeReplayApi();
  return {
    attempts,
    replays,
    billing,
    shipping,
    fetch: combine(endpoints, attempts, replays),
  };
}

/** The rows of the delivery log, once it has loaded. */
export async function logRows(): Promise<HTMLElement[]> {
  const log = await screen.findByRole('list', { name: 'Delivery attempts' });
  return within(log).getAllByRole('listitem');
}

/**
 * Scrolls the log to the bottom of what it has loaded, as a user would.
 * jsdom has no layout, so the bottom is read from the height the list
 * claims for its loaded rows; jsdom keeps the `scrollTop` it is given.
 */
export async function scrollLogToBottom(): Promise<void> {
  const region = await screen.findByRole('region', { name: 'Delivery log' });
  const content = region.firstElementChild;
  if (!(content instanceof HTMLElement)) throw new Error('no log content');
  region.scrollTop = Number.parseFloat(content.style.height);
  fireEvent.scroll(region);
}

export const END_OF_LOG = 'End of the delivery log';

/** An attempt as the live feed hands it on, from the API's wire shape. */
export function liveAttempt(wire: WireAttempt): Attempt {
  return {
    id: wire.id,
    endpointId: wire.endpoint_id,
    eventId: wire.event_id,
    deliveryId: wire.delivery_id,
    attemptNo: wire.attempt_no,
    ts: new Date(wire.ts),
    status: wire.status,
    httpStatus: wire.http_status,
    latencyMs: wire.latency_ms,
    responseSnippet: wire.response_snippet,
    error: wire.error,
    replayId: wire.replay_id,
  };
}

/** A live connection that never connects; these tests do not watch it. */
const quietLive: ConnectLive = () => ({
  on: () => {},
  onAttempts: () => {},
  active: true,
  close: () => {},
});

/**
 * The dashboard at `path`, against `fetch`, rendered as a test sees it, with
 * the history it navigates, so a test can read the address.
 */
export function renderAt(
  path: string,
  fetch: typeof globalThis.fetch,
  {
    connectLive = quietLive,
    viewportWidth,
    basePath = '/',
  }: {
    connectLive?: ConnectLive;
    /** A width in px for `useMediaQuery`; without one, the wide layout. */
    viewportWidth?: number;
    /** The folder it is served from; `path` includes it. */
    basePath?: string;
  } = {},
) {
  if (viewportWidth !== undefined) setViewportWidth(viewportWidth);
  const history = createMemoryHistory({ initialEntries: [path] });
  const rendered = render(
    <Root
      config={config}
      basePath={basePath}
      fetch={fetch}
      connectLive={connectLive}
      history={history}
      virtualizeGrids={false}
      fixedViewport={{ width: 1000, height: 600 }}
      // A failed load shows at once instead of after three retries.
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  return { ...rendered, history };
}
