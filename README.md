# Webhook Delivery Platform

[![CI](https://github.com/dhargitai/webhook-delivery-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/dhargitai/webhook-delivery-platform/actions/workflows/ci.yml)

A multi-tenant platform that accepts events through a public REST API and reliably delivers them, as signed HTTP requests, to every endpoint subscribed to that event type. It takes care of retries with exponential backoff and jitter, rate limiting, circuit breaking for dead endpoints, protection against SSRF, replay of failed deliveries, and a dashboard with a live delivery log.

This is a **learning and portfolio project**. It is designed for a realistic production load (1,000 tenants, 5k events/s peak, fan-out 3, about 15k deliveries/s, first attempt within 5 s at p99), but built and demoed as a thin vertical slice at hundreds of events per second. Every simplification is deliberate and has a documented scale-up path.

> **Status: all four phases are complete.** `docker compose up` runs the whole Phase 1 stack: events are accepted through `POST /v1/events` (API key auth, idempotency, per-tenant rate limit), stored atomically in a Postgres outbox, moved onto RabbitMQ by the relay, and fanned out by the dispatcher into one delivery job per subscribed endpoint on the lane queues, with endpoint and subscription management around it (creating an endpoint returns its signing secret once, and registering one whose host is, or resolves to, an address that is not public is refused with the reason). A dispatch that fails (a broker or database error) is retried after a pause through a retry queue, and only dead-lettered, with its reason, once its attempts run out. **The worker now delivers each job once:** it reads the endpoint, signs the event with the signature service and POSTs it through the SSRF-safe client (and still answers `GET /status`). **A failed attempt is retried:** it is logged, then the job is published to a retry tier queue (5 s, 30 s, 5 min, 30 min, 2 h, 5 h, 10 h, each with jitter) and the broker's confirm is awaited before the original is acked, so a crash duplicates a delivery (same `webhook-id`) and never loses it. The tier queues dead-letter into `retry.ready`, which the worker also consumes, for 8 attempts in all. A delivery that fails its 8th attempt is dead-lettered, with its reason, in the same order (confirmed before the ack). **Every attempt is written to a MongoDB attempt log** (status, HTTP code, latency, response snippet and error, kept for 30 days) before the job is acked; while Mongo is down the worker dead-letters jobs (an infrastructure error is not retried). **A stopped worker finishes its jobs in flight:** on SIGTERM it takes no new job, completes and acks (or parks the retry of) every job it holds, then closes its channels and connections, within Compose's 30 s grace. **Phase 3 adds resilience and fairness:** the worker asks a Redis circuit breaker before every call. It opens on a high failure rate; while it is open, the endpoint's jobs are parked until about when it can half-open and come back through `retry.ready` (never on a fresh lane) without using up an attempt, until a single probe finds the endpoint up again. A job may wait like that for 40 s per attempt; a circuit that reopens later than that counts as a failed attempt at once, so the deliveries of an endpoint that never recovers move through the retries to the DLQ. If Redis is unreachable, the worker delivers without the breaker. Retries never take more than their own share of a worker (5 jobs at once, against 40 per fresh lane, which stays above the per-endpoint cap of 20 calls at once, so a hanging endpoint never fills its lane), and a retry that is parked comes back through `retry.ready`, never on a fresh lane. The relay also purges published events once they are 30 days old, at boot and then daily, in batches; an event not yet published is never purged. **Endpoint signing secrets are encrypted at rest** (AES-256-GCM envelope encryption under the `SECRETS_KEK_V1` key): the API stores each new one sealed, the Compose `migrate` step seals any older plaintext one in place, and only the worker decrypts them, in memory, for 60 s at a time. **A secret can be rotated** (`POST /v1/endpoints/:id/secret-rotations` returns the new one once): for 24 h every request carries two signatures, one per secret, so the receiver can deploy the new secret without dropping deliveries; a second rotation in that window is refused with `409`. **An isolation load test** (`docker compose run --rm load-test`) floods the stack with a noisy tenant and a hanging endpoint and measures the others; its results are under [Measured results](#measured-results): with one worker, both the ingest target and the 5 s first-attempt target are met. A capacity profile under that load (Task 50) shows where the shared capacity goes, in [`docs/capacity-profile-v0.1.md`](docs/capacity-profile-v0.1.md). **Phase 4 starts with reading the attempt log:** `GET /v1/attempts` lists a tenant's delivery attempts newest first, narrowed by endpoint, status or event, in pages of up to 200 that continue from an opaque cursor, with no total count. **A delivery or a whole event can be replayed** (`POST /v1/events/:event_id/replays`, optionally with one `endpoint_id`): the replay is stored and published like an event, reaches the receiver with the same `webhook-id`, counts its attempts from 1 again, and its attempts carry a `replay_id` in the log; a whole-event replay goes to the event's current subscribers, so it also recovers an event whose dispatch was dead-lettered. **An endpoint's circuit can be read** (`GET /v1/endpoints/:id/circuit`): closed, open (with its cooldown level and when the cooldown ends) or half-open, straight from the breaker's state in Redis, and a `503` while Redis cannot answer. **One event can be traced through every service's log** by its `event_id`: the API, relay, dispatcher and worker lines about it each carry it with its `tenant_id` (and a delivery's its `delivery_id` and `attempt_no`, a replay's its `replay_id`). **The worker serves Prometheus metrics** at `GET /metrics`: attempts by outcome, delivery latency, first-attempt latency (the 5 s SLA, from the acceptance time in each `event_id`), the depth of the working queues, the events waiting in the outbox and the endpoints whose circuit is open. **Dashboard users can log in:** `seed` also creates each tenant's user and prints its password once, and `POST /v1/auth/tokens` exchanges email and password for a 1 h access token, which every API route but `POST /v1/events` (API keys only) accepts in place of an API key, scoped to the user's tenant. **The dashboard gateway** (port 3003) answers `GET /status` and serves Socket.IO, whose handshake needs that token and puts the connection in its tenant's room. **Attempts appear live:** each worker publishes every attempt it logs, and the gateway binds only the tenants with a dashboard connected to it and pushes each of them its own attempts, batched every 250 ms (at most 100 at a time), as `attempts` events holding the same items `GET /v1/attempts` returns. **The dashboard has started** (http://localhost:5173 in Compose): a seeded user signs in, stays signed in across a reload until the token's hour is up, and sees whether its live connection to the gateway is up; the API and the gateway grant CORS to its origin only. **Endpoints are managed in the dashboard:** a list of the tenant's endpoints, creating one (its signing secret shown once, with Copy), disabling, enabling and deleting it, and a page per endpoint where its description and its subscriptions are edited; `PATCH /v1/endpoints/:id` changes an endpoint's description or status, and a disabled endpoint gets no new deliveries until it is enabled again. **The delivery log is in the dashboard** (`/attempts`): the tenant's attempts newest first, a virtualized list that loads the next page as it is scrolled, narrowed by endpoint, status or event id, under a header that names its columns, with the filters kept in the address so a filtered view survives a reload and can be linked to; each endpoint's page links to its own log. **New attempts arrive live:** a pill above the log counts the ones the gateway pushed that match the filters ("12 new"), without moving the rows or the scroll position, and a click puts them on top and scrolls up; after the live connection drops and comes back, or past 1,000 waiting, a click reloads the log instead, so nothing missed stays hidden. **Failed deliveries can be replayed from the log:** each failed row has "Replay delivery", and a log narrowed to one event has "Replay event" (to its current subscribers); "Replay failed deliveries" replays, after a confirm, every delivery in the filtered log whose latest attempt failed, one at a time and at most 500 a run, waiting out the ingest limit's `429`s, with its progress shown and a "Cancel replay" that sends no further replay. **Each endpoint's circuit shows in the dashboard:** closed, open with a countdown to when it can reopen (then half-open), or unknown while Redis cannot answer, on the endpoint's page (read again every 5 s) and as a column of the endpoint list (every 15 s). **No delivery is lost when workers crash:** a fault-injection run (Task 45) sent 13,500 events while one of two workers was stopped every 15 s, 7 times with `SIGKILL`, and every delivery succeeded or was dead-lettered, each repeat explained by a kill (see [Measured results](#no-delivery-lost-across-worker-crashes-task-45)). **The three demo scenes are scripted and judged** ([Demo](#demo)): the receiver going down and coming back through the breaker, a worker killed mid-delivery, and a repeated `Idempotency-Key`, each passing from a clean `docker compose up`. **Every query of the attempt log is explained and saved** (`docker compose run --rm explain`): each is an index scan without a sort stage. Each PRD success criterion and its measured number is under [Results against the PRD](#results-against-the-prd), and what is simplified and how it scales under [Scale-up paths](#scale-up-paths).

## Contents

- [Webhook Delivery Platform](#webhook-delivery-platform)
  - [Contents](#contents)
  - [Principles](#principles)
  - [Architecture](#architecture)
    - [Signature scheme (Standard Webhooks style)](#signature-scheme-standard-webhooks-style)
  - [Tech stack](#tech-stack)
  - [Repository layout](#repository-layout)
    - [How workspace libraries resolve](#how-workspace-libraries-resolve)
  - [Getting started](#getting-started)
    - [Prerequisites](#prerequisites)
    - [Install and run](#install-and-run)
    - [Full stack](#full-stack)
    - [Demo](#demo)
  - [Scripts](#scripts)
  - [Testing](#testing)
  - [Measured results](#measured-results)
    - [Results against the PRD](#results-against-the-prd)
    - [Load test runs](#load-test-runs)
    - [Where the capacity goes (Task 50)](#where-the-capacity-goes-task-50)
    - [No delivery lost across worker crashes (Task 45)](#no-delivery-lost-across-worker-crashes-task-45)
  - [Scale-up paths](#scale-up-paths)
  - [Configuration](#configuration)
  - [Deployment](#deployment)
    - [Setting it up](#setting-it-up)
    - [Not built](#not-built)
  - [Roadmap](#roadmap)
  - [Documentation](#documentation)
  - [License](#license)

## Principles

- **At-least-once delivery plus idempotency.** Exactly-once over HTTP is impossible. Every attempt carries a stable `webhook-id` so receivers can deduplicate.
- **Atomic acceptance.** An event is either durably accepted and will be published, or rejected. A Postgres outbox avoids dual writes.
- **Isolation over throughput.** A slow endpoint or a noisy tenant must not break the 5 s first-attempt SLA for others.
- **Measure, don't assert.** Every sizing claim gets a measured number from the demo.
- **Simple where it can be, deep where it matters.** Complex behaviour sits behind small, unit-testable modules.

## Architecture

```mermaid
flowchart LR
    Tenant>Tenant system] -- "POST /v1/events" --> API[Public API]
    API -- "one txn: events row<br/>(idempotency + outbox)" --> PG[(Postgres)]
    PG -- "poll, SKIP LOCKED" --> Relay[Outbox relay]
    Relay -- "publish + confirms" --> Ex{{events exchange}}
    Ex --> QDisp[/dispatch queue/] --> Disp[Dispatcher]
    Disp -- "subscriptions" --> PG
    Disp --> ExDel{{deliveries exchange}}
    ExDel --> QFresh[/fresh.shard.NN/] --> Worker[Delivery worker]
    Worker -- "breaker, cap, tokens" --> Redis
    Worker -- "signed POST" --> Receiver>Receiver / mock]
    Worker --> Attempts[(MongoDB attempts, TTL 30d)]
    Worker -. "fail" .-> Tiers[/retry tier queues/] -. "TTL expiry" .-> QRetry[/retry.ready/] --> Worker
    Worker -. "delay (cap hit)" .-> QDelay[/short delay queue/] -.-> QFresh
    QDelay -. "retry" .-> QRetry
    Worker -. "exhausted" .-> DLQ[/DLQ/]
    Worker -. "summary" .-> GW[Dashboard gateway] -.-> UI>React dashboard]
```

How it fits together:

1. **Ingest.** `POST /v1/events` writes one row to the `events` table, which is both the idempotency store and the outbox, then returns `202`.
2. **Relay.** The outbox relay polls unpublished rows (about every 100 ms, `FOR UPDATE SKIP LOCKED`) and publishes them to RabbitMQ with publisher confirms.
3. **Dispatch.** The dispatcher fans each event out into one delivery job per subscribed endpoint, idempotent on `delivery_id = hash(event_id, endpoint_id)`. A failed dispatch is parked in a retry queue (`DISPATCHER_RETRY_DELAY_MS`) and handled again as a whole, up to `DISPATCHER_MAX_ATTEMPTS` times; a malformed message goes straight to the DLQ.
4. **Deliver.** Workers send a signed, SSRF-safe HTTP POST (3 s connect and 10 s total timeout, no redirects, 64 KB response cap) and log every attempt to MongoDB.
5. **Retry.** Failures go to TTL tier queues (5 s, 30 s, 5 min, 30 min, 2 h, 5 h, 10 h) that dead-letter into a shared `retry.ready` lane, giving 8 attempts over about 17.6 h, then a DLQ. A `TIME_SCALE` factor compresses the schedule for demos.
6. **Protect.** A Redis circuit breaker, a per-endpoint concurrency cap and token bucket, and a per-tenant ingest rate limit keep one tenant or endpoint from harming the others.
7. **Observe.** A React dashboard shows a filterable, virtualized delivery log with live updates over WebSocket and one-click replay.

### Signature scheme (Standard Webhooks style)

Each request carries `webhook-id` (stable across retries), `webhook-timestamp` (regenerated on every attempt) and `webhook-signature: v1,<base64>`, an HMAC-SHA256 over `id.timestamp.rawBody`. During secret rotation the header carries several space-separated signatures. Receivers should reject timestamps older than 5 minutes and deduplicate on `webhook-id`.

[`docs/verify-webhook.mjs`](docs/verify-webhook.mjs) verifies a request with nothing but `node:crypto`, to copy as it is. A spec checks it against what the platform really signs: either secret during a rotation, and a tampered body or id, another secret, a stale or future timestamp, or a missing header refused.

```js
import { verifyWebhook } from './verify-webhook.mjs';

// In the handler, with the body exactly as received, before any JSON parsing:
if (!verifyWebhook({ headers: req.headers, rawBody, secrets: [process.env.WEBHOOK_SECRET] })) {
  return res.status(401).end();
}
```

## Tech stack

| Area                    | Choice                                                                         |
| ----------------------- | ------------------------------------------------------------------------------ |
| Language                | TypeScript (strict, ESM, `nodenext`)                                           |
| Backend                 | Node.js 24, NestJS 12                                                          |
| Package manager         | Bun workspaces (Node is the runtime)                                           |
| Config and events store | PostgreSQL                                                                     |
| Attempt log             | MongoDB (one document per delivery attempt, 30-day TTL)                        |
| Fast state              | Redis (the ingest rate limit, the circuit breaker, and the per-endpoint concurrency cap and token bucket) |
| Messaging               | RabbitMQ with quorum queues                                                    |
| Frontend                | React 19 and Vite, TanStack Query and TanStack Router, Redux Toolkit, MUI with the MUI X Data Grid, TanStack Virtual, Redux-saga (the live connection and the bulk replay) |
| Realtime                | Socket.IO gateway (token handshake, tenant rooms), RxJS batching               |
| Testing                 | Vitest, Testcontainers                                                         |
| Tooling                 | oxlint (type-aware), Prettier, Nest's default Logger, `@prometheus-io/client` (the worker's `GET /metrics`) |

## Repository layout

```
apps/
  api/              @wdp/api: public REST API (ingestion, endpoints, subscriptions, the attempt log)
  relay/            @wdp/relay: outbox relay, Postgres events to RabbitMQ (no HTTP)
  dispatcher/       @wdp/dispatcher: fans each event out into delivery jobs on the lane queues (no HTTP)
  worker/           @wdp/worker: the delivery worker: consumes the lanes, limits calls per endpoint, signs and POSTs each job, logs each attempt; also GET /status
  gateway/          @wdp/gateway: the dashboard gateway: GET /status, and Socket.IO behind the dashboard token
  dashboard/        @wdp/dashboard: the React dashboard (Vite): sign-in, the live connection, endpoint and subscription management with each endpoint's circuit, and the delivery log with its live updates and replays
  mock-receiver/    @wdp/mock-receiver: a customer endpoint stand-in with configurable failures, latency and hangs
  ops/              @wdp/ops: the db:migrate and db:seed commands
libs/
  domain/           @wdp/domain: aggregates and the delivery state machine
  core/             @wdp/core: deep modules (retry policy, signing, SSRF guard, breaker, ...)
  messaging/        @wdp/messaging: broker contracts and topology
  observability/    @wdp/observability: logging and metrics
  common/           @wdp/common: Nest modules for the shared connections (Postgres, RabbitMQ, MongoDB)
  demo/             @wdp/demo: the three demo scenes, their judges, and the ports they drive (the API, the receiver's controls, the worker kill)
test/                 system-level e2e specs that span several apps
migrations/           SQL schema (node-pg-migrate)
Dockerfile            one image for every service, Node 24 runtime
docker-compose.yml    the full stack
docs/
  PRD-v1.18.md       product requirements and locked design parameters
  PRD-task-v1.48.md  implementation task breakdown, with status per task
  capacity-profile-v0.1.md  where the shared capacity goes under load (Task 50)
tsconfig.base.json  shared compiler options and @wdp/* path aliases
tsconfig.json       root typecheck over apps/ and libs/
```

`@wdp/domain` and `@wdp/core` hold the logic written so far (idempotent ingest, request hashing, API keys, the token-bucket rate limiter, lane routing, endpoint URL rules, endpoint signing secrets, the Kysely event store, the migration runner, the outbox relay with its loop, the dispatcher with its subscription lookup, the signature service, the retry policy, the safe HTTP client, the SSRF guard, the delivery attempt with its endpoint target lookup, the attempt log with its Mongo adapter, the circuit breaker, the per-endpoint limiter (concurrency cap and token bucket), and the envelope encryption of endpoint secrets with its 60 s cache and backfill, and their rotation with a 24 h overlap). `@wdp/messaging` holds the RabbitMQ layer (topology including the retry tier and delay queues, confirmed publisher, consumer, message contracts); `@wdp/observability` holds the correlation fields every log line about an event or a delivery carries, and the delivery metrics. `@wdp/common` holds the Nest modules that open, log and close the connections the services share, and is the only library that imports Nest. `migrations/` holds the SQL schema. `apps/dashboard` is a browser app: it has a tsconfig of its own (bundler resolution, DOM libraries), imports no `@wdp/*` library, and its specs run in a jsdom Vitest project of their own.

### How workspace libraries resolve

- **Dev and typechecking:** `@wdp/*` resolves to each library's `src` through the paths in `tsconfig.base.json`, so no rebuild is needed while editing.
- **Tests:** Vitest aliases `@wdp/*` to each library's `src` explicitly (`vitest.aliases.ts`). The tsconfig paths are not used, because a lib's build tsconfig empties them and its sources would otherwise load a sibling lib from `dist` while specs load `src`, giving two module copies.
- **Builds:** the build tsconfigs set `"paths": {}`, so imports resolve through `node_modules` to each library's compiled `dist`. `bun run build` builds everything in dependency order.
- **Linking:** an app only gets a library linked once its `package.json` lists it, for example `"@wdp/core": "workspace:*"`, followed by `bun install`.

## Getting started

### Prerequisites

- [Bun](https://bun.sh) (package manager and workspace tool)
- Node.js 24 (runtime)
- Docker with Compose, for the full stack, and for the integration and end-to-end tests (they start Postgres, Redis, RabbitMQ and MongoDB through Testcontainers)

### Install and run

```bash
bun install

# API with watch mode
bun run --filter @wdp/api start:dev

# or build everything and run the compiled API
bun run build
bun run --filter @wdp/api start:prod
```

The API needs `DATABASE_URL`, `REDIS_URL`, `MONGO_URL`, `SECRETS_KEK_V1` and `DASHBOARD_JWT_SECRET` (see [Configuration](#configuration)) and listens on `PORT` (default `3000`). All routes live under `/v1` and need `Authorization: Bearer <api key>` or, on every route but `POST /v1/events`, `Bearer <dashboard token>` from `POST /v1/auth/tokens` (the one route that needs neither); errors are `application/problem+json`. To run the apps by hand you need a Postgres, a Redis and a RabbitMQ; the next section starts all of them for you.

### Full stack

Node is the runtime in every image; Bun is only the package manager and is not in the final image.

```bash
docker compose up --build        # first run builds one image, about a minute and a half
docker compose run --rm seed     # creates the "demo" tenant, prints its API key and dashboard login once
```

`up` starts Postgres, MongoDB (the attempt log), Redis, RabbitMQ, a one-shot `migrate` that applies the SQL migrations and seals any endpoint secret still stored in plaintext, then the `api` (port 3000), `relay`, `dispatcher`, `worker` (port 3001, delivers the jobs; `GET /status`), `gateway` (port 3003: `GET /status` and the dashboard's Socket.IO endpoint), `dashboard` (port 5173, the Vite dev server with hot reload from `apps/dashboard/src`; open it and sign in with the login `seed` prints) and `mock-receiver` (port 4000). The RabbitMQ management UI is at <http://localhost:15672> (login `guest` / `guest`). `docker compose run --rm seed --tenant acme` seeds another tenant (`--email <address>` names its dashboard user, `admin@<tenant>.local` by default); running it again reuses the tenant and issues one more key, and earlier keys keep working, while the user gets a new password and the old one stops working. The apps restart after a crash or a failed boot (for example a worker started while MongoDB was unreachable comes up once it is back); a service stopped with `docker stop` or `docker compose stop` stays stopped.

The demo path, with the key from `seed` in `$KEY`:

```bash
# Register the mock receiver. It is plain http on a private name, which only
# the dev-only SSRF_ALLOW_HOSTS=mock-receiver setting in docker-compose.yml allows,
# for the API when you register it and for the worker when it calls it.
curl -s -X POST localhost:3000/v1/endpoints -H "Authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"url":"http://mock-receiver:4000/hook?fail=0.3"}'          # note the "id"; the response also holds the signing "secret", shown only now

curl -s -X PUT localhost:3000/v1/endpoints/<id>/subscriptions -H "Authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"event_types":["invoice.paid"]}'

# Change its description or switch it off; a disabled endpoint gets no new deliveries.
curl -s -X PATCH localhost:3000/v1/endpoints/<id> -H "Authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"status":"disabled"}'

# Optional: rotate the secret. For 24 h the old one keeps signing next to the
# new one (two signatures per request); a second rotation then answers 409.
curl -s -X POST localhost:3000/v1/endpoints/<id>/secret-rotations -H "Authorization: Bearer $KEY"

curl -s -X POST localhost:3000/v1/events -H "Authorization: Bearer $KEY" \
  -H 'Idempotency-Key: demo-1' -H 'content-type: application/json' \
  -d '{"type":"invoice.paid","payload":{"invoice":"INV-42"}}'     # 202 {"event_id": ...}

# Replay it: to one endpoint, or with no body to every current subscriber.
# The receiver sees the same webhook-id; the attempts carry the replay_id.
curl -s -X POST localhost:3000/v1/events/<event_id>/replays -H "Authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"endpoint_id":"<id>"}'  # 202 {"replay_id": ...}

# Its circuit: closed, open or half_open, with the cooldown level and its end.
curl -s localhost:3000/v1/endpoints/<id>/circuit -H "Authorization: Bearer $KEY"  # {"state":"closed","level":0,"open_until":null}

# As the dashboard does: log in with the seeded user's email and password for a
# 1 h token, then use it in place of the key (not on POST /v1/events).
TOKEN=$(curl -s -X POST localhost:3000/v1/auth/tokens -H 'content-type: application/json' \
  -d '{"email":"admin@demo.local","password":"<password from seed>"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
curl -s localhost:3000/v1/endpoints -H "Authorization: Bearer $TOKEN"

# Watch the tenant's attempts live, as the dashboard will: every 250 ms at most,
# a batch of the items GET /v1/attempts returns. Post an event in another shell.
TOKEN=$TOKEN node -e 'require("socket.io-client").io("http://localhost:3003", { transports: ["websocket"], auth: { token: process.env.TOKEN } }).on("attempts", (batch) => console.log(batch))'

# Its trace: every service's lines about the event, accepted to delivered.
docker compose logs api relay dispatcher worker | grep <event_id>

# The metrics, as Prometheus scrapes them from each worker.
curl -s localhost:3001/metrics | grep ^wdp_
```

Within a second the outbox is empty and the worker has delivered the job: `curl localhost:4000/stats` shows `received: 1`, and the `wdp.fresh.shard.NN` queues are empty again (see them in the management UI, or `docker compose exec rabbitmq rabbitmqctl list_queues name messages`). With `fail=0.3` about a third of deliveries fail, and those are retried through the tier queues, up to 8 attempts. Delays are real time by default (5 s up to 10 h); compress them for a demo with `TIME_SCALE=30 RETRY_MIN_DELAY_MS=500 docker compose up`. Every attempt is in the attempt log as well: `docker compose exec mongo mongosh wdp --eval 'db.attempts.find().limit(3)'` shows one document per attempt, and a failed one has `status: 'failure'` and its `error`. Sending the same `Idempotency-Key` again returns the same `event_id` and creates no second delivery. Stop and start `relay`, `dispatcher` or `worker` with `docker compose stop|start` to watch events wait and then drain.

The worker calls the mock receiver, and it can also be driven by hand. It answers `POST /hook` (any path below it), and the query string sets its behaviour:

| Query            | Effect                                                       |
| ---------------- | ------------------------------------------------------------ |
| `fail=0.3`       | Fails about 30% of requests (default 0)                      |
| `failStatus=503` | The status of a failure (default 500)                        |
| `status=429`     | The status of every request that does not fail (default 200) |
| `latency=200`    | Waits 200 ms before answering (up to 60000)                  |
| `hang=1`         | Never answers, to exercise the 10 s timeout                  |

The SLA reads from the first-attempt histogram, whose buckets have an edge at 5 s: `histogram_quantile(0.99, sum(rate(wdp_first_attempt_latency_seconds_bucket[5m])) by (le))` is the p99, and `sum(rate(wdp_first_attempt_latency_seconds_bucket{le="5"}[5m])) / sum(rate(wdp_first_attempt_latency_seconds_count[5m]))` the share within 5 s. The gauges (queue depth, outbox, open circuits) describe the whole system, so with several workers each reports the same value: read them with `max()`.

`PUT /outages/<key>` takes down every hook under `/hook/<key>` (each answers `503` at once, whatever its query string asks) until `DELETE /outages/<key>` lifts it, so one endpoint can fail and recover without changing its URL; the key is 1 to 64 letters, digits, `-` or `_`. `GET /stats` counts what arrived (including deliveries per `webhook-id`, so a retry shows as a repeat), `POST /stats/reset` clears it, and `GET /health` is its health check. Bad values are refused with a 400 that names the parameter. `docker compose down -v` removes the stack and its data.

The isolation load test runs in the same network. It creates its own tenants (named after `--label`), sends 6 of them at 90 events/s each while a noisy tenant tries 400 events/s at an endpoint that never answers, for 2 minutes, then reads the attempt log and judges the run: every victim's p99 time to first attempt within 5 s, at least 500 accepted events/s, and no delivery missing. It prints the JSON report on stdout and a table on stderr, and exits 1 on a failed verdict:

```bash
docker compose run --rm load-test --label one-worker > one-worker.json
docker compose up -d --scale worker=2          # the second run: two workers
docker compose run --rm load-test --label two-workers > two-workers.json
```

`--duration`, `--tenants`, `--rate`, `--fanout`, `--noisy-rate` and `--drain` change the scenario. `--victim-fail 0.2` makes every victim endpoint fail that share of its requests (below the breaker's 50% trip rate), and the report then adds how long after a failed first attempt its retry started, and how far past its scheduled window.

To profile a run, layer the instrumentation over the stack: `docker compose -f docker-compose.yml -f docker-compose.profile.yml up -d --build` loads `pg_stat_statements` with I/O and WAL timing, names each service's Postgres connections, and has the API and the worker write V8 CPU profiles to `.profiles/` when they stop. The collector that drives it is in [`docs/load-tests/2026-12-03-profile/tools/`](docs/load-tests/2026-12-03-profile/tools/).

The fault-injection run (Task 45) is driven from the host, since it stops workers: `docs/load-tests/2026-12-17-fault/run.sh <label>` brings the stack up with two workers and retries at 1000 times speed (`TIME_SCALE=1000`), starts `docker compose run --rm fault-run --label <label>`, stops one worker every 15 s (10 stops, every third a graceful `SIGTERM`, the rest `SIGKILL`) while logging each stop to `.fault-run/stops.log`, and writes `<label>.json` and `<label>.log` next to itself. It exits 1 on a failed verdict. It leaves the stack at test speed: `docker compose up -d --scale worker=1` (with `TIME_SCALE` and `RETRY_MIN_DELAY_MS` unset) brings it back.

### Demo

The three scenes of the PRD, scripted and judged (Task 46). Each one checks its outcome and prints PASS or FAIL with its evidence, and the command exits 1 if a scene fails. It runs on the host, because scene 2 kills worker containers:

```bash
docker compose down -v                                   # a clean stack
TIME_SCALE=30 RETRY_MIN_DELAY_MS=500 docker compose up -d --build
docker compose run --rm seed                             # note the API key and the dashboard login
bun install && bun run build
bun run --cwd apps/ops demo -- --api-key <key>           # or --scene 1, 2 or 3
```

Sign in to the dashboard (http://localhost:5173) with the login `seed` printed to watch the demo's own endpoints. The narration says where to look, with timestamps on stderr, and the JSON report goes to stdout.

1. **The receiver goes down** (scene 1, about 40 s). The receiver's outage switch makes every call answer `503` while 30 events go out at 2 a second. The failed attempts are retried with backoff, and the endpoint's circuit opens: on its chip in the dashboard, with a countdown. When the receiver comes back, one probe after the cooldown closes the circuit, and every event is delivered.
2. **A worker is killed mid-delivery** (scene 2, about 10 s). An event goes to a receiver that takes 5 s to answer. While the call is open, every worker gets a `SIGKILL` and is started again. The job was never acked, so it comes back and is delivered: the receiver sees the same `webhook-id` twice, and the log holds one successful attempt.
3. **The same `Idempotency-Key` twice** (scene 3, seconds). The same event is sent twice under one key and gets one `event_id` and one delivery. The key with another body is refused with `422`.

Every run uses new endpoints, event types and receiver keys, so the demo can be run again on the same stack. Scene 2 restarts the worker, which can then come up on the other port of its range: `docker compose port worker 3001` says which (3001 or 3002) before you scrape its `/metrics`. A recorded run, all three scenes passing in 46 s, is in [`docs/demo/`](docs/demo/).

## Scripts

Run from the repository root.

| Script                     | What it does                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run build`            | Builds all libraries and apps in dependency order                                                                                                   |
| `bun run typecheck`        | Type-checks `apps/`, `libs/` and `test/` with no emit                                                                                               |
| `bun run db:migrate`       | Applies the SQL migrations to `DATABASE_URL`. Run `bun run build` first; Compose does this for you                                                  |
| `bun run db:seal-secrets`  | Seals the endpoint secrets still stored in plaintext (endpoints registered before encryption at rest), with `SECRETS_KEK_V1`. Idempotent; Compose's `migrate` runs it |
| `bun run db:seed`          | Creates a tenant and prints an API key and its dashboard user's login, `-- --tenant <name>` to name it, `-- --email <address>` to name the user. Run `bun run build` first; with Compose use `docker compose run --rm seed` |
| `bun run --cwd apps/ops load-test -- --label <name>` | The isolation load test against a running stack (see [Full stack](#full-stack)). Run `bun run build` first; with Compose use `docker compose run --rm load-test --label <name>` |
| `bun run --cwd apps/ops fault-run -- --label <name>` | The fault-injection run's judge (Task 45). Run it through `docs/load-tests/2026-12-17-fault/run.sh <label>`, which also stops the workers |
| `bun run --cwd apps/ops demo -- --api-key <key>` | The three-scene demo, judged, against the Compose stack from the host (see [Demo](#demo)). Run `bun run build` first |
| `bun run --cwd apps/ops explain` | Explains every query `GET /v1/attempts` can send against the attempt log, and exits 1 unless each is an index scan without a sort stage. Run `bun run build` first; with Compose use `docker compose run --rm explain`, which prints its JSON report |
| `bun run lint`             | Runs oxlint with type-aware rules                                                                                                                   |
| `bun run format`           | Formats sources with Prettier                                                                                                                       |
| `bun run test`             | Runs unit tests (`*.spec.ts`)                                                                                                                       |
| `bun run test:watch`       | Runs unit tests in watch mode                                                                                                                       |
| `bun run test:cov`         | Runs unit tests with coverage                                                                                                                       |
| `bun run test:integration` | Runs integration tests (`*.int-spec.ts`) against real Postgres, Redis and RabbitMQ. Needs Docker                                                    |
| `bun run test:e2e`         | Runs end-to-end tests (`*.e2e-spec.ts`) against the real app. Needs Docker                                                                          |

Per-app scripts (`start`, `start:dev`, `start:debug`, `start:prod`) live in each app's `package.json` and run with `bun run --filter @wdp/api <script>` (or `@wdp/relay`, `@wdp/dispatcher`).

## Testing

Tests assert external behaviour, and each one exists to catch a regression: it must fail when the bug it targets is present and pass when it is fixed. Beyond the suites, the fault-injection run (Task 45, [Measured results](#no-delivery-lost-across-worker-crashes-task-45)) checks the at-least-once guarantee against the whole Compose stack while workers are killed; its judge is unit-tested and its readers have integration specs.

| Level                        | Targets                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                         | The dashboard (its jsdom project: signing in, the stored session and its expiry, the live connection's state, the live attempts kept for the "N new" pill and what its click shows, replaying a delivery or an event and the bulk replay (which deliveries it takes, its limit, waiting out a `429`, stopping on a refusal, a cancel or a sign-out), each endpoint's circuit on its page and in the list (each state, the countdown to half-open, following a change at its polling interval), and the Socket.IO client wrapper against a real server), retry policy, signature service, SSRF guard, delivery state machine, the wording of a circuit-open failure, secret encryption (independent AES-256-GCM vectors, tampering, the binding to tenant and endpoint) and its 60 s cache, cursor codec, the delivery metrics (outcomes, latencies in their buckets, a gauge whose source fails shown as absent or `NaN` while the scrape still answers), the documented webhook verification example against real signatures, the mock receiver's outage switch, the demo's verdicts on each scene, and the judge of a query plan. Pure or nearly pure, table-driven, no containers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Integration (Testcontainers) | Built: idempotent ingest under concurrent duplicates, the schema's constraints, endpoint and subscription queries, the rate limiter's Lua script against real Redis, the broker topology including the retry tier and delay queues (a message returns to `retry.ready` after its TTL, a parked job to its own lane), confirmed publishing and consumer ack ordering against real RabbitMQ (redelivery after a crash, the delivery limit, graceful stop), the outbox relay (crash between publishing and committing, `SKIP LOCKED` with two relays, no false "published" when nothing receives the event), the retention purge (published events past 30 days removed in batches, oldest first, unpublished ones never, two purgers at once without blocking), and the dispatcher (fan-out onto the right lanes, stable job ids across redelivery, retry of transient failures after a pause, dead-lettering with the reason once the attempts run out, immediate dead-lettering of malformed events, tenant isolation), the endpoint target lookup, the attempt log against real MongoDB (the stored fields, the indexes and the 30-day TTL, and `explain()` showing each log query served by its own index with no sort stage) and read back a page at a time (every attempt exactly once, newest first, across page boundaries that fall among attempts sharing a millisecond, `has_more` without a count, each filter and their combinations, another tenant's cursor showing none of its attempts, and an index scan with no sort stage for every filter combination, with and without a cursor), and the worker against real Postgres, RabbitMQ and MongoDB (a signed delivery, every lane consumed, every attempt logged and none for a skipped one, a repeated job keeping its `webhook-id` with a fresh timestamp, a failed or SSRF-refused attempt retried with the same `webhook-id` and a fresh timestamp, on a schedule that lengthens with each failure, a retry that cannot be published keeping its job queued, a worker killed mid-delivery losing nothing because another worker redelivers the job, a delivery that fails its last attempt dead-lettered once with its reason (and kept queued while that cannot be published), a malformed message dead-lettered, tenant isolation, a worker stopped mid-delivery finishing and acking its job, or parking its retry, and taking no new one), and the circuit breaker against real Redis (opening on the failure rate over a sliding window, a single probe once the cooldown has passed, closing or reopening on its result, a dead probe replaced once its lease runs out, and its status read without moving it: open while the cooldown lasts, half-open once it has passed without electing the probe), and the breaker in the worker (calls to a dead endpoint stop once its circuit opens while its jobs are parked without using up an attempt, a single probe after the cooldown, closing or reopening on its result, and delivering without delay while Redis is unreachable), and the per-endpoint concurrency cap against real Redis (exactly 20 permits under racing acquires, leaked permits expiring, a late release not freeing another worker's slot), and the per-endpoint token bucket against real Redis (requests over the rate denied, refill, neither limit spending the other's capacity, a per-endpoint override honoured), and the limiter in the worker (a hanging endpoint holding at most 20 slots while others on its lane keep delivering, a stored rate override honoured without using up attempts), and fresh versus retry traffic in the worker (a backlog of retries holding no more than the retry prefetch while fresh jobs on the same lane arrive within 1 s, a deferred retry returning through `retry.ready` and never by a fresh lane), and endpoint secrets at rest (the schema's checks on the sealed columns, the backfill sealing plaintext rows in place, in batches, skipping a row another transaction holds, and the worker's lookup opening only a secret sealed for its own endpoint), and secret rotation (the checks on the previous-secret columns, a rotation keeping the old secret for 24 h by the database clock and refusing a second one until then, and the lookup returning the previous secret only while its overlap lasts), and the metrics' readers (the unpublished events and replays counted together, only open and half-open circuits counted, each queue's depth with a missing queue left out) and the worker's `GET /metrics` (attempts by outcome, both latencies, every gauge from its real source), and replays (storing one only for the tenant's own event and endpoint, removed with its event or endpoint, and the replay outbox handing each out once with its event's payload, marked by its own id, without two relays taking the same one). Postgres, Redis, RabbitMQ and MongoDB start once per run; each spec gets its own migrated database, unique keys, its own exchange and queue namespace, or its own MongoDB database. |
| End-to-end                   | Built: the HTTP API against the real app (auth, ingest, idempotency, rate limiting, endpoints and subscriptions, endpoint targets that are not public refused with the reason, no plaintext secret anywhere in a stored endpoint row, secret rotation with its `409` during the overlap, tenant isolation, and the attempt log read a page at a time through `next_cursor`, narrowed by each filter, in the API's shape, a malformed cursor refused with `400`, and another tenant's cursor showing none of its attempts; replays accepted with `202`, refused with `404` for another tenant's event or endpoint, and spending the ingest budget; an endpoint's circuit read as closed, open with the level and reopening time stored in Redis, or half-open, `404` for another tenant's endpoint, and `503` within its deadline while Redis is unreachable); the relay publishing a stored replay; the relay app (starts, publishes, purges events past retention, shuts down cleanly); and the whole Phase 1 pipeline with the real apps (`POST /v1/events` through the relay and dispatcher to one job per subscribed endpoint, including a late-registered endpoint and finishing the event in flight on shutdown); and the first delivery (an event through the API, relay, dispatcher and worker to a receiver that verifies the signature, subscription filtering, one delivery for a repeated `Idempotency-Key`, and after a rotation two signatures that each verify until the overlap ends, then the new secret's only). Also built: a failing receiver retried until it recovers, with every attempt logged; a replayed delivery reaching the receiver with its original `webhook-id` and logged as attempt 1 of its replay, a failing replay retried under it, and a replay of an event whose dispatch was dead-lettered reaching its current subscribers; one event traced through every service's log by its `event_id`, each line naming its tenant, and a replay's lines naming the replay; and the load-test command at toy scale (every victim delivery accounted for while a noisy tenant floods a hanging endpoint, its endpoints deleted at the end, and every victim's first retry measured when a share of first attempts fail). Also built: a dead receiver's circuit opening, no call reaching it while the API still reads it open, and every event delivered once it is back without using up an attempt, all observed through the API. The three demo scenes run against the Compose stack instead ([Demo](#demo)), each judged by the `demo` command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Measured results

### Results against the PRD

Each success criterion of the PRD (section 8), with its measured number and where it comes from. The runs are on one laptop (Apple M2, 8 GB, Docker given 8 CPUs and 3.8 GiB), so the numbers are a lower bound for this design, not its capacity.

| Criterion | Measured | Source |
| --- | --- | --- |
| **Functional:** the three demo scenes from a clean `docker compose up` | All three pass in 46 s: the circuit open 4.5 s into the outage after 20 failed attempts, closed again 10 s after the receiver came back, 30 of 30 events delivered; a worker killed 2 s into a 5 s call, its delivery redelivered under the same `webhook-id` and logged once as a success; one `event_id` and one delivery for a repeated `Idempotency-Key`, and `422` for another body under it. Run again on the same stack, every scene passing, once each run got its own event types (a second run's scene 3 had found the first run's endpoint still subscribed) | [`docs/demo/`](docs/demo/) |
| **Correctness:** no lost events and no undocumented repeats across a fault-injection run of at least 10,000 events | 13,500 events, 27,000 deliveries: 26,998 succeeded, 2 dead-lettered after 8 failures, **0 lost**; 20 repeats, every one explained by one of the 7 `SIGKILL`s | [Task 45, run 3](#no-delivery-lost-across-worker-crashes-task-45) |
| **Performance:** at least 500 events/s sustained, p99 time to first attempt under 5 s, with a noisy tenant and a dead endpoint active | **641.7** accepted events/s; victims' p99 **1.0 s** | [Run D](#load-test-runs) |
| **Isolation:** with one tenant flooding and one endpoint hanging, other tenants' p99 within the SLA | **1.9 s** on the hanging endpoint's own lane, 1.0 s elsewhere, no victim event dropped or rate limited, 35,799 noisy requests refused | [Run D](#load-test-runs) |
| **Security:** the SSRF suite blocks every deny-list category, a rebinding case included; the signature example works against real output | The SSRF guard's table-driven suite (loopback, RFC 1918, link-local, CGNAT, IPv6 ULA, IPv4-mapped IPv6) and a DNS rebinding case with a fake resolver, all blocked, the connection pinned to the checked address; the verification example passing against the real signer | `libs/core/src/ssrf-guard.spec.ts`, `safe-http-client.spec.ts`, [`docs/verify-webhook.mjs`](docs/verify-webhook.mjs) |
| **Observability:** queue depth, success rate and latency percentiles in metrics and logs; one event traceable by correlation id | The worker's `/metrics` after the demo (33 successes and 20 `http_error` attempts, every queue empty, no open circuit); one event's five log lines across the API, relay, dispatcher and worker, 88 ms from acceptance to delivery. Of 33 first attempts, 11 started within 5 s: the other 22 were scene 1's, held on the open circuit of a receiver that was down, as designed | [`docs/demo/2026-12-18-metrics.txt`](docs/demo/2026-12-18-metrics.txt), [`docs/demo/2026-12-18-trace.log`](docs/demo/2026-12-18-trace.log) |
| **Log queries** (Phase 4 validation): every attempt log query an index scan with no sort stage | 16 of 16 filter and cursor cases: an index scan, no `SORT`, no `COLLSCAN`. On the demo's 52 attempts, so they show which index serves each query, not its cost at volume | [`docs/explain/2026-12-18.json`](docs/explain/2026-12-18.json) |
| **Readiness:** a scale-up path for each simplification, and this table | Below, and [Scale-up paths](#scale-up-paths) | |

### Load test runs

The isolation load test (Task 30), run on 2026-11-28 (Runs A and B) and, after Task 48 and then Task 49, on 2026-12-03 (Runs C and D) with `docker compose run --rm load-test` against the whole Compose stack on one laptop: an Apple M2 with 8 GB, Docker given 8 CPUs and 3.8 GiB. The scenario: 6 victim tenants at 90 events/s each (540/s, each under the 100/s ingest limit, every event to one endpoint answering in 20 ms), and a noisy tenant trying 400 events/s, whose admitted events all go to one endpoint that never answers. 120 s of load; latency is from an event's acceptance (the time in its UUIDv7 `event_id`) to the start of its first delivery attempt, read from the attempt log. Raw reports: [`docs/load-tests/`](docs/load-tests/).

| Run | Workers | Accepted events/s | Noisy `429` | Victim events dropped¹ | Missing | p99 on the hanging endpoint's lane | p99 on other lanes | Verdict |
| --- | ------- | ----------------- | ----------- | ---------------------- | ------- | ---------------------------------- | ------------------ | ------- |
| A   | 1       | **641.7**         | 35,797      | 0                      | 0       | 29.2 s (p50 21.9 s, 16,200 deliveries) | 6.3 s (p50 0.5 s, 48,600 deliveries) | FAIL |
| B   | 2       | 619.9             | 33,114      | 3,029                  | 0       | 50.7 s (5,156 deliveries)          | 33.7 s (56,615 deliveries) | FAIL |
| C   | 1       | 641.8             | 35,780      | 0                      | 0       | 39.6 s (p50 0.17 s, 12,599 deliveries) | 0.7 s (p50 0.11 s, 52,196 deliveries) | FAIL² |
| D   | 1       | 641.7             | 35,799      | 0                      | 0       | 1.9 s (p50 0.14 s, 19,800 deliveries) | 1.0 s (p50 0.13 s, 45,000 deliveries) | **PASS** |

¹ Sends the generator dropped because the API left too many requests unanswered (more than 4 s of a tenant's rate); an event never sent is an ingest isolation failure its latency cannot show.

² The generator fell 256 ms behind its schedule, 6 ms over the 250 ms the run allows, and 5 victim sends failed, so by its own rule the run is not valid. It is recorded because the rig cannot do better (later attempts on the same day fell up to 1.4 s behind), and its shape matches the earlier, invalid reruns.

What the runs show:

- **Ingest target met in every one-worker run, latency target only in Run D.** Run A sustained 641.7 accepted events/s while refusing 35,797 noisy requests, and no victim was ever rate limited. But no victim group met the 5 s p99 before Run D.
- **A hanging endpoint stalls its lane.** In Run A the victims sharing its lane were 4.7 times slower than the rest (p99 29.2 s against 6.3 s). Two causes compound: its 20 permitted calls fill the lane's whole prefetch of 20 on one worker, and its deliveries, re-parked every 5 s while its circuit is open and without using an attempt, return to that same lane forever (Tasks 48 and 49).
- **Task 48 removed the pile-up on the hanging endpoint's lane, not its start-up stall.** Deliveries waiting on an open circuit now come back through `retry.ready` and, after 40 s, count as failed attempts, so they no longer queue ahead of the lane's other jobs: in Run C the lane's p50 fell from 21.9 s to 0.17 s, and from 70 s into the run no victim first attempt took more than 0.6 s. The whole-run p99 (39.6 s) comes from the first 60 s: before the circuit opens, the hanging endpoint's calls (86 timeouts in the first 10 s) fill its lane, and the backlog takes about a minute to drain on one worker (Task 49).
- **Task 49 removed the start-up stall, and the one-worker run passes.** The lane prefetch is now 40, above the 20-slot cap, so the hanging endpoint's calls take half its lane rather than all of it. In Run D (valid: the generator at most 242 ms behind, no victim drop or failed send) no victim first attempt took more than 2.0 s on the hanging endpoint's lane or 1.3 s elsewhere; p99 1.9 s and 1.0 s. That lane still trails the others slightly. Two workers were rerun only in Task 50's profile, on a degraded rig (below).
- **A second worker did not help.** Run B was worse on every lane and dropped victim events at ingest, so the limit is shared rather than per worker. During the runs Postgres stayed near 100% CPU; a per-query profile put about half its statement time in ingest (the `events` insert, its tenant key check, the API-key lookup made even for refused requests), 14% in the dispatcher's subscription lookup and 17% in the worker's endpoint lookups. Statement time added up to only about a third of a core, so most of Postgres's load lies outside statement execution, likely one WAL flush per ingest commit on Docker's virtual disk (not verified; Task 50).
- **One laptop is a noisy rig.** Every service, the brokers, the databases and the generator share 8 CPUs, and a repeat of Run B dropped 12,573 victim events instead of 3,029. The numbers are a lower bound for this design, not its capacity.

### Where the capacity goes (Task 50)

A profile of the same scenario on 2026-12-03 ([`docs/capacity-profile-v0.1.md`](docs/capacity-profile-v0.1.md)). By that afternoon the laptop was swapping (6.7 GB of 7 GB), and even a plain rerun of Run D's scenario failed (p99 14.5 s on the other lanes), so every profile run is invalid as a latency measurement; what they show is where the time and CPU went:

- **The single worker is pinned near one core and gave way first**: even without the noisy tenant, every lane backed up. Per job it spends about 9% of its CPU on four Redis round trips, 7% on a new connection and DNS lookup per delivery, 7.8% on the attempt insert and 5.3% on `debug` logging.
- **Postgres's CPU outside statements is not the WAL flush.** Statements take 0.34 of its 1.1 cores; with `synchronous_commit` off its WAL waits vanish but its CPU does not move. The per-commit flush holds about 2.4 of the API's connections instead. The remaining ~0.75 core is not attributed.
- **A refused request** costs about 3% of statement time (the API-key lookup before the rate limit) and an estimated 7% of the API's CPU. **The relay's poll** is 11% of statement time and holds its transaction open across the broker round trip.
- **The noisy tenant's circuit-open parks keep about 3,600 messages standing in `retry.ready`**, the queue every tenant's retries share. That is the first fix (Task 51, built): park such a job until its circuit can reopen, not every 5 s. Its effect on this backlog is not yet measured: that needs a rested rig.

### No delivery lost across worker crashes (Task 45)

The fault-injection run of 2026-12-17 ([`docs/load-tests/2026-12-17-fault/`](docs/load-tests/2026-12-17-fault/)): 3 tenants at 30 events/s for 150 s, fan-out 2, every endpoint failing 30% of requests, two workers with retries at 1000 times speed, and one worker stopped every 15 s (10 stops: 7 `SIGKILL`, 3 `SIGTERM`). The run judges itself from the attempt log, the DLQ and the stop log: a delivery is lost if it has neither a success nor a dead letter, and a delivery that logged an attempt twice must be explained by a `SIGKILL`, either cutting that attempt or cutting the job between two attempts (a park published but not acked).

| Run | Accepted events | Deliveries | Succeeded | Dead-lettered | Lost | Repeats explained by a `SIGKILL` | Unexplained | Verdict |
| --- | --------------- | ---------- | --------- | ------------- | ---- | -------------------------------- | ----------- | ------- |
| 3   | 13,500          | 27,000     | 26,998    | 2             | **0** | 20 (all during an attempt)      | **0**       | **PASS** |

The two runs before it failed on the measurement, not the platform, and each changed the judge: run 1 counted 79 repeats as unexplained because `docker kill` returns 1 to 2 s after the worker is dead, so every stop is now logged as the window from issuing it to its return, and it had 29 sends fail with no error in the API, so each event now carries an `Idempotency-Key` and a failed send is resent under it; run 2 found one repeat forked by a kill while its retry was being parked, 20 s before either copy ran, which the between-attempts explanation now covers. Neither lost a delivery. Not covered: the relay and the dispatcher are never stopped, and the stops follow a fixed pattern.

## Scale-up paths

Every simplification is deliberate. What is built, and the path when it no longer holds:

| Area | Built here | Scale-up path |
| --- | --- | --- |
| Outbox | One `events` table, both the idempotency store and the outbox, with a partial index on unpublished rows | Hourly partitions (with a separate idempotency table, since a unique constraint on a partitioned table must include the partition key), or logical decoding (Debezium) in place of polling |
| Relay | Polls every 100 ms, batches of 200 | `LISTEN/NOTIFY` as a wake-up on top of the poll, if relay latency measurably matters |
| Payloads | Carried inline in every message, up to 64 KB | Offloaded to MongoDB or object storage, the message carrying a reference |
| Dispatch | Subscribers read from Postgres for every event | A Redis subscription cache, invalidated on change |
| Lanes and workers | 4 shared fresh lanes and one worker; changing `LANE_COUNT` remaps endpoints, so it needs a drain | 16 lanes, more workers, and dedicated queues and worker pools for heavy tenants |
| Brokers and stores | One RabbitMQ node, one MongoDB, one Redis, one Postgres | Three RabbitMQ nodes for the quorum queues, a MongoDB replica set, Redis Cluster (the breaker's and limiter's keys are already hash-tagged per endpoint), a Postgres replica |
| Attempt log | A 30-day TTL index; a combined filter scans one single-field index and filters the rest | Daily collections dropped whole, if the TTL deleter lags; a compound index per filter combination in use |
| Secrets | The key-encryption key from an environment variable, behind a `KeyProvider` port | A KMS adapter for `KeyProvider`, and re-wrapping data keys under a new key-encryption key (`secret_kek_id` already allows it) |
| Dashboard auth | One seeded user per tenant, a 1 h token with no refresh or revocation, no login rate limit | Refresh tokens, revocation, a login rate limit, SSO |
| Dashboard | The Vite dev server, one production chunk | A static build behind a CDN, code-split |
| Live view | Best effort: a summary lost to a restart is not resent; the client catches up through the cursor API | A per-tenant stream the gateway resumes from an offset |
| Metrics | Served by every worker, gauges computed at each scrape; open circuits found by a Redis `SCAN` | A dedicated exporter for the system-wide gauges, and a set of open circuits kept by the breaker's own scripts |
| Replays | Not idempotent: each request is a new replay | An `Idempotency-Key` on replays, as on events |
| Tracing | Correlation ids in every log line | OpenTelemetry spans across the services |
| Deployment | Docker Compose | Kubernetes (k3s) with Helm or Kustomize and a CI pipeline, the documented next step; a public demo deployment is planned as its own task |

## Configuration

The API validates these at boot and refuses to start if one is invalid or a required one is missing (see `.env.example`):

| Variable                 | Default  | Purpose                                                                                                                                                                                                                                                                       |
| ------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                   | `3000`   | HTTP port of the API                                                                                                                                                                                                                                                          |
| `DATABASE_URL`           | required | Postgres connection string                                                                                                                                                                                                                                                    |
| `REDIS_URL`              | required | Redis connection string                                                                                                                                                                                                                                                       |
| `MONGO_URL`              | required | MongoDB connection string of the attempt log, which `GET /v1/attempts` reads (the worker writes it and creates its indexes). Connected on the first read, so the API starts and takes events while MongoDB is down |
| `MONGO_DB`               | `wdp`    | Database of the `attempts` collection; the worker's |
| `INGEST_RATE_PER_SECOND` | `100`    | Per-tenant ingest limit, sustained                                                                                                                                                                                                                                            |
| `INGEST_BURST`           | `200`    | Per-tenant ingest limit, bucket size                                                                                                                                                                                                                                          |
| `SECRETS_KEK_V1`         | required | Standard base64 of the 32-byte key that wraps every endpoint secret's own data key (AES-256-GCM). The worker needs the same key; generate one with `openssl rand -base64 32`, and never change it while secrets sealed under it exist |
| `DASHBOARD_ORIGIN`       | `http://localhost:5173` | The dashboard's web origin, the only one granted CORS. A bare origin as the browser sends it (no trailing slash or path), or the API refuses to start. The gateway reads the same value |
| `DASHBOARD_JWT_SECRET`   | required | HS256 secret of the dashboard's 1 h access tokens, at least 32 characters. The gateway needs the same value to verify them; generate one with `openssl rand -base64 32`. Changing it logs every dashboard user out |
| `SSRF_ALLOW_HOSTS`       | empty    | Comma-separated hosts that may be registered as endpoints over plain http and any port. They are also exempt from the registration check of where the host resolves. Development only, so the Compose mock receiver can be used; keep empty in production. The connect-time SSRF guard is built in `@wdp/core`; the worker applies it, with this same list |

The worker reads `DATABASE_URL`, `RABBITMQ_URL`, `BROKER_NAMESPACE`, `LANE_COUNT` (it must match the dispatcher's) and `SSRF_ALLOW_HOSTS` as above, `REDIS_URL` (required: the circuit breakers' state, shared by every worker; while Redis is unreachable the worker delivers without the breaker), `SECRETS_KEK_V1` (required, the API's key, to open endpoint secrets), plus:

| Variable                | Default  | Purpose                                                                                                                                    |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                  | `3001`   | HTTP port of `GET /status` and `GET /metrics`                                                                                                               |
| `WORKER_PREFETCH`       | `40`     | Jobs handled at once per lane queue. Must stay above the per-endpoint concurrency cap (20), or the worker refuses to start: on one worker a hanging endpoint's calls could fill its lane |
| `WORKER_RETRY_PREFETCH` | `5`      | Retries handled at once, from the shared `retry.ready` queue                                                                               |
| `TIME_SCALE`            | `1`      | Divides every retry delay: 1 in production, 30 for a demo, 1000 in tests. Part of the retry queues' names, so a new value makes new queues |
| `CIRCUIT_DEFERRAL_BUDGET_MS` | `40000` | How long, in real time, one attempt may wait on an open circuit, parked until about when it can reopen (park queues from 5 s, scaled, doubling up to this budget). A circuit that reopens later than the budget left counts as a failed attempt at once. Not scaled by `TIME_SCALE` |
| `RETRY_MIN_DELAY_MS`    | `0`      | No retry delay is shorter than this, however large the scale (demo 500, tests 20)                                                          |
| `CONTACT_EMAIL`          | empty    | The contact address the dashboard's About page shows, given only to a signed-in visitor (`GET /v1/about/contact`). Kept out of the repository: set it in your own `.env` and on the deployment. Empty, the page shows no contact |
| `MONGO_URL`             | required | MongoDB connection string of the attempt log                                                                                               |
| `MONGO_DB`              | `wdp`    | Database of the `attempts` collection                                                                                                      |

The gateway reads `PORT` (default `3003`), the HTTP port of `GET /status` and of Socket.IO (`/socket.io/`), `DASHBOARD_JWT_SECRET` (required, the API's, to verify the token in the socket handshake, sent as `auth: { token }`), `RABBITMQ_URL` and `BROKER_NAMESPACE` (the workers' own: the live attempt feed comes from the attempts exchange they publish to), and `DASHBOARD_ORIGIN` (the API's, granted CORS on Socket.IO's long-polling requests).

The dashboard reads `VITE_API_URL` (default `http://localhost:3000`) and `VITE_GATEWAY_URL` (default `http://localhost:3003`), inlined by Vite and checked at startup. They are the addresses the browser reaches, so in Compose they are the host's ports, not the service names. Its dev server keeps port 5173 (`strictPort`), the origin the API and the gateway grant; if the port is taken it stops rather than moving.

The relay reads `DATABASE_URL` too, plus:

| Variable                   | Default  | Purpose                                                                    |
| -------------------------- | -------- | -------------------------------------------------------------------------- |
| `RABBITMQ_URL`             | required | RabbitMQ connection string                                                 |
| `BROKER_NAMESPACE`         | `wdp`    | Prefix of every exchange and queue; shared by all services of a deployment |
| `RELAY_BATCH_SIZE`         | `200`    | Events taken per batch                                                     |
| `RELAY_POLL_INTERVAL_MS`   | `100`    | Pause after a batch that was not full                                      |
| `RELAY_CONFIRM_TIMEOUT_MS` | `5000`   | How long to wait for the broker's confirm                                  |
| `RELAY_ERROR_BACKOFF_MS`   | `1000`   | Pause after a failed run                                                   |
| `EVENTS_RETENTION_DAYS`    | `30`     | Published events older than this (from their creation) are purged          |
| `PURGE_BATCH_SIZE`         | `1000`   | Events deleted per purge batch                                             |
| `PURGE_INTERVAL_MS`        | `86400000` | Pause between purges (24 h); a full batch runs again at once            |
| `PURGE_ERROR_BACKOFF_MS`   | `60000`  | Pause after a failed purge                                                 |

The dispatcher reads `DATABASE_URL`, `RABBITMQ_URL` and `BROKER_NAMESPACE` too, plus:

| Variable                        | Default | Purpose                                                                                                                                                          |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LANE_COUNT`                    | `4`     | Number of fresh-delivery lanes (16 in the design). Changing it remaps endpoints to lanes, so drain the queues first                                              |
| `DISPATCHER_PREFETCH`           | `20`    | Events handled at once                                                                                                                                           |
| `DISPATCHER_CONFIRM_TIMEOUT_MS` | `5000`  | How long to wait for the broker's confirm                                                                                                                        |
| `DISPATCHER_RETRY_DELAY_MS`     | `5000`  | How long a failed dispatch waits in the retry queue before the next try. Part of the queue's name (`<ns>.dispatch.retry.<ms>`), so changing it makes a new queue |
| `DISPATCHER_MAX_ATTEMPTS`       | `10`    | Dispatch tries per event, the first included. After the last, the event is dead-lettered with `x-failure-kind` and `x-failure-reason` headers                    |

See [`docs/PRD-v1.18.md`](docs/PRD-v1.18.md), section 6, "Locked parameters", for the full list of values.

## Deployment

The public demo (Task 52) runs the whole stack with `docker-compose.prod.yml` on one VM under [Coolify](https://coolify.io), behind Cloudflare. A visitor opens an invite link, gets a guest tenant of their own for an hour, and runs the three demo scenes from the dashboard's Demo page. What keeps it safe to share:

- **Nothing but the mock receiver is ever called:** in public mode (`SSRF_ALLOW_HOSTS_ONLY`) an endpoint may target the internal mock receiver only, refused by name at registration and at every connection.
- **Nothing internal is reachable:** no service publishes a port. Coolify's proxy reaches the dashboard, the API and the gateway by domain; the databases, the broker, the worker's kill route and the receiver's outage switch have no route.
- **No container holds the Docker socket:** scene 2's worker kill is the worker ending its own process (`POST /chaos/kills`, behind `CHAOS_TOKEN`), and the restart policy brings it back.
- **Limits:** invite codes (`DEMO_INVITE_CODES`, one per person or group, removed to revoke), at most 10 live guests, one scene run at a time across the site, per guest 400 events, 20 endpoints and 10 runs, per visitor's IP 5 sign-ins and 20 runs an hour. Expired guests are deleted every minute.
- **Every service restarts by itself,** a lost broker connection included, and has CPU and memory limits, so the demo cannot starve whatever else the VM runs.

CI (`.github/workflows/ci.yml`) runs the checks and the three suites on every push; on `main` it pushes the images to GHCR and asks Coolify to deploy.

### Setting it up

`<domain>` below is the domain the demo lives under.

1. **DNS (Cloudflare).** Three `A` records to the VM's address: `webhook-platform`, `api.webhook-platform` and `ws.webhook-platform`. Start them **DNS only** (grey cloud), so Coolify can get its Let's Encrypt certificates.
2. **GitHub variables.** In *Settings → Secrets and variables → Actions → Variables*, add the repository variables `DEMO_API_URL` = `https://api.webhook-platform.<domain>` and `DEMO_GATEWAY_URL` = `https://ws.webhook-platform.<domain>` (https, no trailing slash). The dashboard's image is built with them, and its build fails without them.
3. **Images.** Merge to `main`: CI builds and pushes `ghcr.io/dhargitai/wdp-app` and `wdp-dashboard`. Then either make both packages public (*Packages → package settings*), or give Coolify a GitHub token with `read:packages` (*Coolify → Servers → your server → Docker registries*).
4. **Coolify.** A new resource from the Git repository, build pack *Docker Compose*, compose file `docker-compose.prod.yml`. Assign the domains: `https://webhook-platform.<domain>` to `dashboard`, `https://api.webhook-platform.<domain>:3000` to `api`, `https://ws.webhook-platform.<domain>:3003` to `gateway`. Set the environment, each secret generated afresh:

   | Variable | Value |
   | --- | --- |
   | `IMAGE_TAG` | `latest` |
   | `POSTGRES_PASSWORD`, `RABBITMQ_PASSWORD` | `openssl rand -hex 24` (URL-safe) |
   | `SECRETS_KEK_V1` | `openssl rand -base64 32` |
   | `DASHBOARD_JWT_SECRET`, `CHAOS_TOKEN` | `openssl rand -hex 32` |
   | `DEMO_INVITE_CODES` | comma-separated codes, e.g. `openssl rand -hex 8` each |
   | `DASHBOARD_ORIGIN` | `https://webhook-platform.<domain>` |

   Deploy. A missing variable stops the deploy with its name.
5. **Deploy on merge.** Copy the resource's deploy webhook URL, and create an API token (*Keys & Tokens*). Add them as the repository secrets `COOLIFY_WEBHOOK` and `COOLIFY_TOKEN`. Until they exist, CI's deploy step only says so.
6. **Cloudflare proxy.** Once the certificates are issued, switch the three records to **Proxied** (orange cloud) and set *SSL/TLS* to **Full (strict)**. The API already trusts two proxies (`TRUSTED_PROXY_HOPS=2`, Cloudflare and Coolify's) for the visitor's address. If a Let's Encrypt renewal fails behind the proxy, switch Coolify's certificates to the DNS challenge with a Cloudflare API token.
7. **Check.** Open `https://webhook-platform.<domain>/try?invite=<code>`, start the demo, and run the three scenes.

**Hardening, not done:** someone who calls the VM directly, skipping Cloudflare, could pick the address the per-IP limits read (the other limits still hold). Letting only [Cloudflare's address ranges](https://www.cloudflare.com/ips/) reach ports 80 and 443 closes that, for everything on the VM.

### Not built

Kubernetes (k3s) with Helm or Kustomize, dedicated queues and worker pools for heavy tenants, a partitioned outbox, and payload offloading are the documented next phase (see [Scale-up paths](#scale-up-paths)). Production readiness notes from the design: three RabbitMQ nodes for quorum queues, network-level egress rules as defence in depth for SSRF, and a KMS-backed `KeyProvider` in place of the environment key.
   | `CONTACT_EMAIL` | optional: the About page's contact address, shown to signed-in visitors only |

## Roadmap

| Phase                                         | Goal                                                                                                                                            |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Foundation and atomic ingestion** (done) | Docker Compose, migrations, tenant, endpoint and subscription CRUD, `POST /v1/events` with idempotency, outbox relay, dispatcher, mock receiver |
| **2. Delivery, retries and DLQ** (done)       | Delivery worker with signing and the SSRF-safe client, retry tiers, ack ordering, graceful shutdown, Mongo attempt log                          |
| **3. Resilience and fairness** (done)         | Circuit breaker, token bucket and concurrency cap, sharded lanes, secret encryption and rotation, load test results                             |
| **4. Dashboard, observability and demo** (done) | React dashboard, live updates and replay, metrics and logs, results table, scripted three-scene demo                                            |

The three demo scenes: (1) kill the receiver and watch retries, the breaker opening and closing, and deliveries resuming; (2) kill a worker mid-delivery and lose nothing; (3) send the same `Idempotency-Key` twice and get one event.

## Documentation

- [`docs/PRD-v1.18.md`](docs/PRD-v1.18.md): the product requirements document, covering scope, user stories, deep modules, implementation decisions and locked parameters, testing strategy, phases and risks.
- [`docs/PRD-task-v1.48.md`](docs/PRD-task-v1.48.md): the implementation task breakdown, with the status of every task.
- [`docs/capacity-profile-v0.1.md`](docs/capacity-profile-v0.1.md): where the shared capacity goes under load (Task 50), with its run data in [`docs/load-tests/2026-12-03-profile/`](docs/load-tests/2026-12-03-profile/).

## License

UNLICENSED. This is a private portfolio project.
