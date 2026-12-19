**Status:** Approved
**Date:** 2026-12-18
**Author:** David Hargitai
**Version:** 1.48
**Source PRD:** PRD-v1.18

# Implementation Tasks: Multi-tenant Webhook Delivery Platform

Legend: ✅ done (acceptance criteria pre-checked), ⬜ to do. Status was verified against the code on 2026-11-11, not taken from the PRD's phase checkmarks.

## 1. Global Project Context

- **Internal services (exist):** `api` (public REST API), `relay` (outbox relay, Postgres to RabbitMQ), `dispatcher` (fans each event out into delivery jobs), `mock-receiver` (customer endpoint stand-in), `ops` (migrate and seed commands).
- **New services:** `worker` (delivery worker, NestJS), `gateway` (dashboard gateway, NestJS with Socket.IO), `dashboard` (React UI with TanStack Query, Redux, Redux-saga, TanStack Virtual).
- **Shared libraries:** `domain`, `core` (deep modules), `messaging`, `observability`. Package scope `@wdp/*`, Bun workspaces, Node 24.
- **Databases:** Postgres (config, tenants, endpoints, subscriptions, and the `events` table that doubles as the outbox), MongoDB (attempt log, 30-day TTL), Redis (rate limits, breaker state, limiter state).
- **Messaging:** RabbitMQ with quorum queues, TTL plus dead-letter tier queues, publisher confirms and manual acks.
- **External dependencies:** none required; the mock receiver replaces real customer endpoints.
- **Ecosystem placement:** a standalone repository; other portfolio projects do not import from it.
- **Architecture:** tenant system, `POST /v1/events`, Postgres outbox, relay, events exchange, dispatcher, fresh lane queues, worker, signed POST to the receiver. Failures go through retry tier queues, then `retry.ready`, then the DLQ. Attempt summaries flow to the gateway and the dashboard.

## 2. Feature Summary

Tenants publish events through a public REST API, and the platform delivers every accepted event at least once, as a signed HTTP request, to each subscribed endpoint. It adds retries with exponential backoff and jitter, circuit breaking, per-endpoint and per-tenant limits, SSRF protection, secret encryption and rotation, replay, and a dashboard with a live delivery log. The MVP is a thin vertical slice demoed at hundreds of events per second.

## 3. Global Prerequisites (If any)

- Docker with Compose, for the stack and for Testcontainers.
- `SECRETS_KEK_V1`: a base64 32-byte key, needed from Task 22.
- `TIME_SCALE` (default 1, demo 30, tests 1000), needed from Task 16.
- `DASHBOARD_JWT_SECRET`: the dashboard tokens' HS256 secret (at least 32 characters), shared by `api` and `gateway`, needed from Task 38.
- A MongoDB container in the integration test setup (started with Postgres, Redis and RabbitMQ since Task 15).
- Locked PRD parameters (section 6) must not change without asking.

## 4. Task Breakdown

### Phase 1: Foundation and atomic ingestion (done)

### Task 1: Platform foundation ✅

**Original Story:** Technical (no numbered story)
**Scope:** `ops`, Compose, migrations
**Blocked by:** None

**What to build:**
A Compose stack with Postgres, Mongo, Redis and RabbitMQ, versioned SQL migrations, and seeding of tenants and API keys (`whk_<prefix>_<secret>`).

**Acceptance Criteria:**

- [x] `docker compose up` starts the stack and applies migrations
- [x] A seed command creates a tenant and prints an API key once
- [x] API keys are stored as a prefix plus a SHA-256 hash and verified in constant time

### Task 2: Event ingestion with idempotency ✅

**Original Story:** 1, 2, 16
**Scope:** `api`, `core`, Postgres
**Blocked by:** Task 1

**What to build:**
`POST /v1/events` stores one `events` row (idempotency store and outbox) and returns `202 {event_id}`.

**Acceptance Criteria:**

- [x] A new key inserts the event and returns `202`
- [x] The same key and same request hash returns the original `event_id`
- [x] The same key with a different body returns `422`
- [x] Concurrent requests with the same key create one event

### Task 3: Per-tenant ingest rate limit ✅

**Original Story:** 18
**Scope:** `api`, `core`, Redis
**Blocked by:** Task 2

**What to build:**
A Redis token bucket per tenant (100/s sustained, burst 200) on ingestion.

**Acceptance Criteria:**

- [x] Requests over the limit return `429` with `Retry-After`
- [x] One tenant's flood does not consume another tenant's budget

### Task 4: Endpoint and subscription management ✅

**Original Story:** 3, 6 (partly: HTTPS, port and userinfo rules)
**Scope:** `api`, Postgres
**Blocked by:** Task 1

**What to build:**
Create, list, get and delete for endpoints, and replacing and listing their event-type subscriptions, validated at registration. There is no update route: an endpoint's URL, description and `status` (`active`/`disabled`) cannot be changed through the API yet (see Task 40).

**Acceptance Criteria:**

- [x] An endpoint can be registered and subscribed to event types
- [x] Invalid URLs are rejected at registration
- [x] Tenants cannot see each other's endpoints

### Task 5: Outbox relay ✅

**Original Story:** 16
**Scope:** `relay`, `messaging`
**Blocked by:** Task 2

**What to build:**
Poll unpublished rows in batches with `SKIP LOCKED`, publish with confirms, then mark `published_at`.

**Acceptance Criteria:**

- [x] A crash between publish and mark causes a republish, never a loss
- [x] Two relays do not take the same rows
- [x] No false "published" when nothing receives the event

### Task 6: Dispatcher fan-out onto lanes ✅

**Original Story:** 17 (lane sharding only)
**Scope:** `dispatcher`, `core`, `messaging`
**Blocked by:** Tasks 4, 5

**What to build:**
Fan each event out into one delivery job per subscribed endpoint, sharded onto fresh lane queues by endpoint. Subscribers are read from Postgres on every event; the PRD's Redis subscription cache is not built and has no task (a scale-up path). A failed dispatch is retried through a retry queue and dead-lettered only once its attempts run out (Task 47).

**Acceptance Criteria:**

- [x] One job per subscribed endpoint on the right lane
- [x] Job ids are stable across redelivery (`delivery_id = hash(event_id, endpoint_id)`)
- [x] Failed and malformed events are dead-lettered

### Task 7: Mock receiver ✅

**Original Story:** Technical
**Scope:** `mock-receiver`
**Blocked by:** Task 1

**What to build:**
A customer endpoint stand-in with configurable failure rate, status, latency and hang, plus stats.

**Acceptance Criteria:**

- [x] Query parameters set the behaviour and bad values return `400`
- [x] `GET /stats` counts deliveries per `webhook-id`

### Phase 2: Delivery, retries and DLQ

### Task 47: Fix: transient dispatch failures are retried, not dead-lettered ✅

**Original Story:** 16 (at-least-once delivery of every accepted event)
**Scope:** `dispatcher`, `core`, `messaging`
**Blocked by:** None (do it first in Phase 2, on a `fix/` branch)

**What to build:**
Today any dispatch failure, including one job whose publish confirm timed out, rejects the event message without requeue. That sends the whole event to the DLQ although it is already marked published and some of its jobs may already be queued, so nothing recovers it without a manual replay. Transient failures (a publish error or confirm timeout, a subscription lookup error) must instead be retried with a pause, re-handling the whole event: job ids are deterministic, so the jobs that already went out come out again with the same ids. Only messages that no retry can fix (malformed bodies) go to the DLQ at once. A failure that persists past a bound still ends in the DLQ with its reason rather than looping forever.

Broker behaviour, measured on RabbitMQ 4.4.0 with this project's queue arguments (delivery limit 5): `nack` with requeue never counts toward the delivery limit (30 of 30 deliveries, nothing dead-lettered), while `reject` with requeue does (6 deliveries, then the DLQ). Both redeliver at once, with no pause. So neither requeue alone gives the pause, and `nack` gives no bound either. Before 4.3 every return counted toward the limit, and Compose and the tests use the floating `rabbitmq:4` tag, so the image must be pinned to 4.4 for this behaviour to hold.

**Acceptance Criteria:**

- [x] An event whose first dispatch hits a transient publish failure is dispatched to every subscribed endpoint without manual action
- [x] Re-handling after a partial failure republishes the already sent jobs with the same `delivery_id`s and adds no extra endpoints' jobs
- [x] Retries pause between attempts and do not spin the consumer
- [x] A malformed event message is still dead-lettered at once
- [x] A failure that persists past the bound ends in the DLQ with its reason
- [x] Compose and the integration tests run the same pinned RabbitMQ version
- [x] The integration test fails against the current code (event dead-lettered on the first transient failure)

### Task 0: Greenfield service setup (worker) ✅

**Original Story:** Infrastructure
**Scope:** `worker`
**Blocked by:** None (blocks every task with `worker` in its scope)

**What to build:**
A minimal worker service accessible in the development environment that returns `200 OK` on `GET /status`. Built as a Nest HTTP app in `apps/worker` and a `worker` Compose service. The route has no `/v1` prefix (that is the public API's), `PORT` defaults to 3001, and it is a liveness check only: it probes no dependency, since the worker has none yet.

**Acceptance Criteria:**

- [x] `GET /status` returns `200 OK` in the development environment

### Task 8: Events retention purge ✅

**Original Story:** Locked parameter
**Scope:** `core`, Postgres
**Blocked by:** Task 2

**What to build:**
A daily batched purge of published `events` rows older than 30 days. Built as `EventPurger` and `KyselyEventPurger` in `@wdp/core`: `purgeBatch()` deletes up to one batch of published rows created before the cutoff, oldest first, in one statement, and returns the count. The cutoff is taken from the database clock (`now()`), the one that stamps `created_at`. The batch is selected `FOR UPDATE SKIP LOCKED`, so two relays purging at once neither block each other nor delete the same rows. Migration 0006 adds a partial index on `created_at` of published rows, so the purge reads only the oldest rows. The relay runs it as a second `RelayLoop` next to the outbox loop: at boot, then every `PURGE_INTERVAL_MS` (24 h), a full batch running again at once until nothing is due, and it stops with the relay. New settings: `EVENTS_RETENTION_DAYS` (30), `PURGE_BATCH_SIZE` (1000), `PURGE_INTERVAL_MS` and `PURGE_ERROR_BACKOFF_MS` (60 s). Age is counted from `created_at`, so: an `Idempotency-Key` is forgotten with its row after 30 days; a retry runs up to about 17.6 h after creation, so in its last hours an attempt document can outlive its event's payload, and a replay then (Task 32) finds none; an event that stayed unpublished for over 30 days is purged soon after it is finally published.

**Acceptance Criteria:**

- [x] Published rows older than 30 days are removed in batches
- [x] Unpublished rows are never removed, whatever their age

### Task 9: Endpoint signing secret ✅

**Original Story:** 4
**Scope:** `api`, Postgres
**Blocked by:** Task 4

**What to build:**
Creating an endpoint generates a `whsec_<base64 of 32 random bytes>` secret and shows it once. The secret is stored in plaintext until Task 22 lands; Task 22 is blocked only by this task, so it can follow straight after. Built as `generateEndpointSecret` in `@wdp/core`, stored in `endpoints.signing_secret` (migration 0004 backfills existing endpoints, so none is without a secret), and returned as `secret` by `POST /v1/endpoints` only. The worker reads it through `EndpointTargetLookup` (Task 14); rotation belongs to Task 29.

**Acceptance Criteria:**

- [x] The creation response contains the secret, and later reads do not
- [x] Each endpoint gets a distinct secret

### Task 10: SignatureService ✅

**Original Story:** 7
**Scope:** `core`
**Blocked by:** None

**What to build:**
`sign(secrets[], id, timestamp, rawBody)` and `verify(...)`: HMAC-SHA256 over `id.timestamp.body`, several signatures during rotation, constant-time compare, 5-minute tolerance.

**Acceptance Criteria:**

- [x] Known vectors match
- [x] A tampered body or an old timestamp fails verification
- [x] A header with several signatures verifies against any matching secret

### Task 11: SafeHttpClient limits ✅

**Original Story:** 25 (part)
**Scope:** `core`
**Blocked by:** None

**What to build:**
`post(url, headers, body) -> Result` with a 3 s connect and 10 s total timeout, no redirects and a 64 KB response cap, classifying outcomes. The limits are constructor options (`connectTimeoutMs`, `totalTimeoutMs`, `maxResponseBytes`), not a `limits` argument. A failed result has a `kind`: `http_error`, `redirect`, `response_too_large` (also for a 2xx), `connect_timeout`, `timeout`, `network_error`, `ssrf_blocked` (added by Task 12) or `invalid_url`; `post` never throws. An optional `lookup` option is the connect-time DNS hook Task 12 plugs into.

**Acceptance Criteria:**

- [x] Timeouts, redirects and oversized responses each produce a distinct failed result
- [x] Only 2xx is a success

### Task 12: Connect-time SSRF guard ✅

**Original Story:** 25
**Scope:** `core`
**Blocked by:** Task 11

**What to build:**
Resolve DNS, check the deny-list (loopback, RFC1918, link-local, CGNAT, IPv6 ULA, mapped IPv4), and pin the IP with correct SNI and Host. A dev-only `SSRF_ALLOW_HOSTS` allowlist stays off in the suite. The guard plugs into `SafeHttpClient` through its `lookup` option; Task 11's tests cover only plain http, so the https path (SNI, `secureConnect`) is tested here. Built as `SsrfGuard` and `isBlockedAddress` in `@wdp/core`: `lookup` resolves, refuses the whole host if any address is blocked, and returns the checked addresses; nothing is cached. Node never calls `lookup` for a host that is already an IP address, so `blockedHostReason` and the client's `hostCheck` option cover those. A refusal is a failed result of kind `ssrf_blocked`. The client also got a `ca` option (extra trusted root, verification stays on), used by the https tests.

**Acceptance Criteria:**

- [x] The suite blocks every deny-list category
- [x] A DNS rebinding case is blocked using a fake resolver
- [x] The connection uses the checked IP

### Task 13: Explained URL rejections at registration ✅

**Original Story:** 6 (rest)
**Scope:** `api`, `core`
**Blocked by:** Tasks 4, 12

**What to build:**
Registration resolves the host and rejects disallowed targets with a reason. Built as `SsrfGuard.refusalReason(url)` in `@wdp/core`, which reuses the connect-time guard's deny-list: a literal IP host is judged as it is (IPv6 brackets stripped), a name by every address it resolves to (one blocked address refuses it), and an allowlisted host (`SSRF_ALLOW_HOSTS`, the same list the URL rules use) is never refused. A host that does not resolve, or whose lookup fails, is accepted: the name may not exist yet, and the worker checks every connection again, so that check stays the authority. `EndpointsService.create` asks before generating the secret and throws `UrlNotAllowedError` (`@wdp/domain`, code `URL_NOT_ALLOWED`), which the problem-details filter maps to `422` with the reason in `detail` and in `errors[{ path: 'url' }]`, where the syntax rejections already are. The Zod URL rules still run first, so a malformed URL never reaches DNS. Registration now waits on the system resolver.

**Acceptance Criteria:**

- [x] Registering `https://169.254.169.254/` returns `422 url_not_allowed` naming the reason

### Task 14: First delivery end to end ✅

**Original Story:** 1, 8
**Scope:** `worker`, `core`, `messaging`
**Blocked by:** Tasks 0, 6, 9, 10, 12

**What to build:**
The worker consumes a fresh-lane job, signs it, POSTs it to the receiver through the SafeHttpClient and the SSRF guard (one `SsrfGuard` supplies the client's `lookup` and `hostCheck`, with `SSRF_ALLOW_HOSTS` read by the worker), and acks. `webhook-id` is stable and `webhook-timestamp` is regenerated on every attempt. Built as `DeliveryAttempt` and `EndpointTargetLookup` (the worker's read path to an endpoint's url, secret and status, scoped by tenant) in `@wdp/core`, and `JobMessageHandler` and `WorkerRunner` in `apps/worker`. The `webhook-id` is the `delivery_id`; the body is the envelope `{id: event_id, type, data: payload}`, serialised once, so the signed bytes are the sent bytes. The worker consumes every lane, one channel per lane, with `WORKER_PREFETCH` (20) each. A failed attempt (any non-2xx, timeout or SSRF block) and a job for a missing or disabled endpoint were logged and acked, not retried: Task 18 replaced that branch. A malformed job, or an unexpected error such as a failed endpoint lookup, is dead-lettered by the consumer. Compose gives the worker `SSRF_ALLOW_HOSTS` and the same `depends_on` as the dispatcher.

**Acceptance Criteria:**

- [x] An accepted event reaches the mock receiver with a valid signature
- [x] Every outbound request goes through the SSRF guard; the mock receiver is reachable only through the worker's `SSRF_ALLOW_HOSTS`
- [x] The job is acked only after the attempt is handled
- [x] A later attempt carries the same `webhook-id` and a fresh timestamp

### Task 15: Attempt log in Mongo ✅

**Original Story:** 9
**Scope:** `worker`, Mongo
**Blocked by:** Task 14

**What to build:**
Write one attempt document per attempt (status, HTTP code, latency, snippet up to 1 KB, error) with the covered compound indexes and a 30-day TTL. Built as the `AttemptLog` port, `AttemptRecord` and `toAttemptRecord` (the mapping from an outcome) in `@wdp/core`, and `MongoAttemptLog` (`record`, and `ensureIndexes`, which the worker calls at boot before it consumes). The document uses the PRD's snake_case names; `ts` is a `Date` (the TTL needs one) and is when the attempt started. `error` is the failure kind, plus `: <message>` when there is one, and fields an attempt does not have are left out. A skipped attempt (endpoint missing or disabled) made no call and is not logged. `JobMessageHandler` writes the record before the ack, so an acked job is always in the log; a failed write rejects the handler and dead-letters the job (Task 18 kept this: an infrastructure error is not retried). `attemptNo` is optional on the job and the message (absent means 1); Task 18 sets it on retries. Every index, the event one included, ends in `ts, _id` descending, so no log query needs a sort stage; the TTL is a separate `ts` index, because a compound index cannot expire. The worker reads `MONGO_URL` and `MONGO_DB` (default `wdp`).

**Acceptance Criteria:**

- [x] Every attempt is recorded with the PRD fields
- [x] The indexes and the TTL exist

### Task 16: RetryPolicy ✅

**Original Story:** 21
**Scope:** `core`
**Blocked by:** None

**What to build:**
A pure `next(attempt, rng) -> {action, delay, tier, bucket}` (no `now`: nothing in the result depends on a clock; `attempt` is the 1-based failed attempt): 7 tiers (5 s to 10 h), 3 jitter buckets (0.8x, 1.0x, 1.2x), `TIME_SCALE` with floors, passed as the `timeScale` and `minDelayMs` options.

**Acceptance Criteria:**

- [x] The schedule and jitter bounds are table-tested
- [x] The 8th failed attempt returns `dead`
- [x] The time scale and its floor are applied

### Task 17: Retry tier topology ✅

**Original Story:** 21
**Scope:** `messaging`
**Blocked by:** Task 16

**What to build:**
21 fixed-TTL tier queues that dead-letter into `retry.ready`, with queue names that encode the scaled delay (a floor can give a tier's three buckets the same delay, so identical names are declared once). Also the short delay queue (5 s, scaled) that returns a parked job to its fresh lane, used by Tasks 24 and 27: one per lane, so it can dead-letter by a fixed routing key straight back to that lane. `retry.ready` reuses the existing quorum arguments (delivery limit and dead-letter exchange); the tier and delay queues are quorum queues with a fixed TTL and no delivery limit, since nothing consumes them. Built as `declareRetryTopology` in `@wdp/messaging`, fed from `RetryPolicy.delays()` and `parkDelayMs`; a worker publishes to a queue by name (`retryTierQueue(delay)`, `parkQueue(delay, lane)`) on the default exchange. Since Task 28 a parked retry waits in one retry delay queue (`retryParkQueue(delay)`) that returns it to `retry.ready` instead.

**Acceptance Criteria:**

- [x] Against a real broker, a message returns to `retry.ready` after its TTL
- [x] Against a real broker, a parked job returns to its own fresh lane after the delay
- [x] A new `TIME_SCALE` creates new queues instead of failing

### Task 18: Failed attempt becomes a retry, with correct ack order ✅

**Original Story:** 21, 23
**Scope:** `worker`
**Blocked by:** Tasks 14, 15, 16, 17

**What to build:**
On a failed attempt: log it, publish to the retry tier, wait for the confirm, then ack. This replaces Task 14's branch, which only logged a failed attempt and acked it. The PRD's DeliveryStateMachine (`Delivery.recordAttempt`, states pending, in-flight, succeeded, retrying, dead, and the attempt budget) lands here in `@wdp/domain`, and the job carries its attempt number. Built as `Delivery` (it decides retry or give up from the budget, which is a constructor argument because `@wdp/core` depends on `@wdp/domain`; replay is Task 32) and `IllegalDeliveryTransitionError` in `@wdp/domain`, and `RetryHandler`, `RetryPublisher` and `BrokerRetryPublisher` in `apps/worker`. `RetryPolicy` only picks the tier; if it has none for an attempt the budget allows, the handler throws instead of guessing. A retry is the job with `attemptNo + 1`, published through the default exchange to the tier queue of its delay and confirmed before the ack; the `webhook-id` (the `delivery_id`) is unchanged. A retry that cannot be published throws `RequeueError`, which keeps the original job queued. The worker declares the retry topology from the policy and consumes `retry.ready` with its own prefetch. New settings: `TIME_SCALE` (default 1), `RETRY_MIN_DELAY_MS` (default 0) and `WORKER_RETRY_PREFETCH` (default 5). A failure on the 8th attempt is logged and acked, with no retry: Task 19 added its DLQ entry. An infrastructure error (a failed log write or endpoint lookup) still dead-letters the job, as before.

**Acceptance Criteria:**

- [x] Illegal state transitions are rejected (unit-tested)
- [x] A failing receiver produces the scheduled attempts
- [x] A worker killed mid-delivery loses no job and the receiver sees the same `webhook-id`
- [x] The test fails if the ack happens before the retry publish

### Task 19: Exhausted deliveries land in the DLQ ✅

**Original Story:** 22
**Scope:** `worker`, `messaging`
**Blocked by:** Task 18

**What to build:**
After the 8th failed attempt, publish the job to the DLQ with the failure reason. Built as `RetryPublisher.deadLetter` and `BrokerRetryPublisher` in `apps/worker`: the job, as it was, goes to the dead-letter exchange with `x-failure-kind: delivery-exhausted` (`DELIVERY_EXHAUSTED` in `@wdp/messaging`) and `x-failure-reason` (the failure kind, then any HTTP status and error, e.g. `http_error: HTTP 503`), confirmed before the ack. A dead letter that cannot be published throws `RequeueError`, which keeps the job queued. An exhausted dispatch carries `dispatch-exhausted` instead, and a job the consumer rejected carries no failure kind.

**Acceptance Criteria:**

- [x] A permanently failing endpoint ends with one DLQ entry carrying the reason
- [x] An exhausted delivery can be told apart from a dead-lettered event in the shared DLQ

### Task 20: Poison messages ✅

**Original Story:** Technical
**Scope:** `messaging`
**Blocked by:** None (built in Phase 1)

**What to build:**
Quorum queues with `delivery-limit` 5, dead-lettering to the DLQ. Every working queue already gets these arguments, and `retry.ready` (Task 17) inherits them; the TTL queues of Task 17 do not, since nothing consumes them.

**Acceptance Criteria:**

- [x] A message that keeps killing its consumers ends up in the DLQ after the first delivery plus 5 redeliveries
- [x] A message whose handler throws is dead-lettered once instead of looping

### Task 21: Worker graceful shutdown ✅

**Original Story:** 24
**Scope:** `worker`
**Blocked by:** Task 14

**What to build:**
On SIGTERM, cancel consumers, finish in-flight work within the 30 s grace period, then close the channel. Built by earlier tasks and proven here: `main.ts` enables Nest's shutdown hooks, `WorkerRunner` stops every consumer in `onModuleDestroy` (`Consumer.stop()` cancels, then awaits the handlers in flight, each of which acks or parks its retry) and closes its channels in `beforeApplicationShutdown`, and `@wdp/common` closes the connections in `onApplicationShutdown`, the last phase. There is no worker-side deadline: Compose's `stop_grace_period: 30s` bounds the wait, and a job still running at the SIGKILL is redelivered, not lost. The tests stop the worker with Nest's `close()`, which is what SIGTERM runs; the real signal path is checked by hand (`docker compose stop worker` mid-delivery).

**Acceptance Criteria:**

- [x] An in-flight delivery completes and is acked before exit

### Phase 3: Resilience and fairness

### Task 22: Secrets encrypted at rest ✅

**Original Story:** Security
**Scope:** `core`, `api`, `worker`
**Blocked by:** Task 9

**What to build:**
AES-256-GCM envelope encryption behind a `KeyProvider` port, with the KEK from `SECRETS_KEK_V1` and a 60 s decrypted cache in the worker. Built in `@wdp/core` as `KeyProvider` (async `wrap`/`unwrap`, shaped like a KMS), `EnvKeyProvider` (one KEK, id `v1`; a wrapped DEK is `iv(12) ‖ ciphertext(32) ‖ tag(16)`), `SecretCipher` (`seal`/`open`, a fresh DEK and IV per secret, the DEK zeroed after use), `secretAad(tenantId, endpointId)` and `parseKek` (strict base64 of 32 bytes). The AAD binds each sealed secret to its tenant and endpoint, so a ciphertext copied onto another row does not open; the API therefore chooses the endpoint's UUID before the insert, and `EndpointsRepository.create` takes it. Migration 0007 is the expand step: five nullable sealed columns (`secret_kek_id`, `secret_wrapped_dek`, `secret_iv`, `secret_ciphertext`, `secret_tag`), `signing_secret` made nullable, and checks that keep a sealed secret whole or absent, exactly one form per row, and the sizes the cipher writes. `sealPlaintextSecrets` seals the rows that predate it in place, keeping each `whsec_` so receivers still verify, in batches `FOR UPDATE SKIP LOCKED`; the ops `seal-secrets` command (`db:seal-secrets`) runs it, and Compose's `migrate` one-shot runs it after the migrations, before any service starts. The worker's `KyselyEndpointTargetLookup` opens the sealed columns through `SECRET_OPENER`, a `CachedSecretOpener` that keeps opened secrets 60 s keyed by AAD and IV (a new seal, such as a rotation, is a miss at once), and refuses a row still in plaintext. `SECRETS_KEK_V1` is required by the API, the worker and `seal-secrets`; Compose sets a dev-only key. Not built: the contract migration that drops `signing_secret`, KEK rotation (re-wrapping DEKs under a `v2`, which `secret_kek_id` already allows), and a boot-time KEK check: a wrong KEK makes the worker's lookup reject, which dead-letters the job.

**Acceptance Criteria:**

- [x] No plaintext secret is stored in Postgres
- [x] The worker signs correctly using decrypted secrets

### Task 23: CircuitBreaker module ✅

**Original Story:** 20
**Scope:** `core`, Redis
**Blocked by:** None

**What to build:**
`allow(endpointId)` and `record(endpointId, outcome)`: sliding 60 s window, trip at 50% failures with at least 20 samples, exponential cooldown with jitter, lazy half-open, single probe elected with `SET NX PX`. Built as `CircuitBreaker`, `breakerOutcome` and `DEFAULT_CIRCUIT_BREAKER` in `@wdp/core`: two Lua scripts on the PRD keys, with time from Redis (`TIME`) and the durations as constructor options defaulting to the PRD values. `allow` returns `allow`, `deny` or `probe` with a token, and the probe passes the token back as `record(endpointId, outcome, probeToken?)`, so a late result of a call made before the trip cannot close the circuit; the election is the `SET NX PX` inside the `allow` script. The cap applies before the jitter, so a level-5 cooldown spreads over 8 to 12 min. `breakerOutcome` maps an HTTP result to the PRD's failure list; every other result (a redirect, an oversized response, an invalid URL included) counts as a success. Nothing calls it yet: the worker uses it from Task 24.

**Acceptance Criteria:**

- [x] Against real Redis, the circuit opens, half-opens with one probe, and closes or reopens
- [x] A dead probe worker cannot wedge the circuit

### Task 24: Breaker in the worker ✅

**Original Story:** 20
**Scope:** `worker`
**Blocked by:** Tasks 18, 23

**What to build:**
A denied job is re-parked in the short delay tier without calling the endpoint and without consuming an attempt. Built as a gate in `DeliveryAttempt` (`@wdp/core`), after the endpoint lookup, so a skipped job never wins a probe: `allow()` before signing, and `record(endpointId, breakerOutcome(result), probeToken)` after the POST. A denied call is a new `deferred` outcome (reason `circuit_open`), which is not logged as an attempt; `RetryHandler` parks it as it is, through `RetryPublisher.park(job, delayMs)`, to the delay queue of its endpoint's lane (`LaneRouter.lane`), confirmed before the ack, even on the last attempt. The worker wraps the breaker in `FailOpenCircuitBreaker`: a Redis error lets the call through and a failed `record` is dropped, both logged, and the worker's Redis client rejects commands at once while disconnected, so an outage neither blocks nor slows deliveries. The breaker keeps the PRD timings (not scaled by `TIME_SCALE`) and is provided under `CIRCUIT_BREAKER`, which the tests override with shorter ones. Redis comes from a new `RedisModule` in `@wdp/common`, which the API now uses too; the worker requires `REDIS_URL`.

**Acceptance Criteria:**

- [x] A dead endpoint stops receiving calls once the circuit opens
- [x] Attempt numbers are not consumed while the circuit is open

### Task 25: EndpointLimiter concurrency cap ✅

**Original Story:** 19
**Scope:** `core`, Redis
**Blocked by:** None

**What to build:**
`acquire` and `release` of a 20-slot semaphore per endpoint, with 30 s leases so leaked permits recover.

**Acceptance Criteria:**

- [x] Against real Redis, the 21st concurrent acquire is denied
- [x] A leaked permit expires

### Task 26: Per-endpoint token bucket ✅

**Original Story:** 19
**Scope:** `core`, Redis
**Blocked by:** Task 25

**What to build:**
20 requests/s sustained, burst 40, overridable per endpoint. Built into `EndpointLimiter` in `@wdp/core`: the bucket (`el:{endpointId}:bucket`) and the slots are checked in one Lua script, so a call denied by one limit neither holds a slot nor spends a token, and `acquire` returns `denied` with `concurrency_cap` or `rate_limited`. The override is `acquire(endpointId, rate?)`, a partial `EndpointRate` (`ratePerSecond`, `burst`) merged over the defaults and validated before Redis; where it is stored is Task 27's.

**Acceptance Criteria:**

- [x] Requests over the rate are denied
- [x] A per-endpoint override is honoured

### Task 27: Limiter in the worker ✅

**Original Story:** 19
**Scope:** `worker`
**Blocked by:** Tasks 18, 26

**What to build:**
Over the cap or rate, park the job in the delay tier without consuming an attempt and without nack-requeue. The park path exists since Task 24 (the `deferred` outcome and `RetryPublisher.park`); this task adds the limiter's reasons to it. The limiter exists since Tasks 25 and 26: `EndpointLimiter` in `@wdp/core` (`acquire(endpointId, rate?)`/`release`, keys `el:{endpointId}:slots` and `:bucket`, denial reasons `concurrency_cap` and `rate_limited`). The per-endpoint rate override needs a home: nullable `endpoints` columns read through `EndpointTargetLookup`, with null columns left out of `rate` (a present `undefined` is rejected). Built as migration 0005 (`rate_per_second` and `burst`, both nullable, with checks that hold the values the limiter accepts, NaN and infinity rejected, so a stored override can never fail a delivery), read by `KyselyEndpointTargetLookup` into `EndpointTarget.rate`, and a gate in `DeliveryAttempt` (`@wdp/core`): after the breaker, so a job deferred by an open circuit takes no slot and spends no token, `acquire(endpointId, target.rate)`, then the call and `record`, then `release` in a `finally`, so the slot is held for the call only. A denial is a `deferred` outcome with reason `concurrency_cap` or `rate_limited`, parked by `RetryHandler` as before. The worker wraps the limiter in `FailOpenEndpointLimiter`: an `acquire` error lets the call through and a failed `release` is left to the 30 s lease, both logged. The limiter keeps the PRD values and is provided under `ENDPOINT_LIMITER`. There is no API to set an override yet (Task 40); it is set in Postgres.

**Acceptance Criteria:**

- [x] A hanging endpoint holds at most 20 slots
- [x] Other endpoints on the same worker keep delivering

### Task 28: Fresh versus retry consumer split ✅

**Original Story:** 17
**Scope:** `worker`
**Blocked by:** Task 18

**What to build:**
Fresh-lane consumers use prefetch 20 and the `retry.ready` consumer uses prefetch 5, with fresh traffic prioritised. The split existed since Task 18: `WorkerRunner` consumes each lane on its own channel with `WORKER_PREFETCH` (20) and `retry.ready` on another with `WORKER_RETRY_PREFETCH` (5), and fresh and retry jobs sit in separate queues, so a retry backlog never blocks a lane at the broker. RabbitMQ's consumer priority (`x-priority`) does not apply: it only ranks the consumers of one queue. The gap was a retry deferred by the breaker or the limiter: it was parked to its lane's delay queue and came back on the fresh lane, where it took first-attempt slots outside the retry share. Built as `retryParkQueue(delay)` in `@wdp/messaging` (one quorum queue with the park TTL, dead-lettering to `retry.ready`) and a branch in `BrokerRetryPublisher.park`: a job with `attemptNo > 1` goes there, a first attempt (1 or absent) to its lane's delay queue as before. A deferral never changes the attempt number, so it alone tells the two apart. `worker-fresh-retry-split.int-spec.ts` proves it against real brokers: 40 backed-up retries to a hanging endpoint hold exactly 5 requests while 20 fresh jobs on the same lane each arrive within 1 s, and rate-limited retries all come back through `retry.ready`, none by the fresh lane.

**Acceptance Criteria:**

- [x] With retries backed up, fresh deliveries still meet the first-attempt target

### Task 29: Secret rotation with overlap ✅

**Original Story:** 5
**Scope:** `api`, `worker`
**Blocked by:** Tasks 10, 22

**What to build:**
Rotate an endpoint's secret with a 24 h overlap in which each request carries two signatures. Built as `POST /v1/endpoints/:id/secret-rotations` (a rotation is a resource, so no verb in the path), which returns `201 {secret, previous_secret_expires_at}`, the only time the new secret is shown. Migration 0008 adds one previous-secret slot to `endpoints`: five sealed columns (`previous_secret_kek_id`, `_wrapped_dek`, `_iv`, `_ciphertext`, `_tag`) and `previous_secret_expires_at`, with checks that keep it whole with its expiry or absent, and the sizes the cipher writes. `KyselyEndpointsRepository.rotateSecret` is one `UPDATE`: it moves the current sealed bytes into the previous columns without opening them (the AAD names the endpoint, not the slot), stores the new secret, and sets the expiry from the database clock, `now()` plus `SECRET_ROTATION_OVERLAP_SECONDS` (24 h, `@wdp/core`). It matches only a row with no live previous secret, so a second rotation during the overlap is refused with `409` (`SecretRotationInProgressError` in `@wdp/domain`, code `SECRET_ROTATION_IN_PROGRESS`, naming when the overlap ends) and changes nothing; the row lock makes a concurrent second rotation re-check that and be refused too, so no secret a receiver may rely on is dropped. The overlap cannot be ended early (that could come with Task 40's update route). In the worker, `EndpointTarget.signingSecret` became `signingSecrets` (current first): `KyselyEndpointTargetLookup` adds the previous secret while `previous_secret_expires_at > now()`, decided in SQL on every lookup, so the 60 s cache of opened secrets never stretches an overlap, and a previous secret that fails to open rejects like the current one. `DeliveryAttempt` signs with all of them, so the header is `v1,<new> v1,<old>` during the overlap. Not handled: an endpoint whose secret is still in plaintext cannot be rotated (the `endpoints_secret_one_form` check fails, a 500); Compose seals every row before the services start, and the worker refuses such rows anyway.

**Acceptance Criteria:**

- [x] During the overlap, verification works with either secret
- [x] After the overlap, only the new secret is sent

### Task 30: Isolation load test ✅

**Original Story:** 17
**Scope:** tests, docs
**Blocked by:** Tasks 27, 28 (done); the rerun by Tasks 48, 49 (done)

**What to build:**
Run a flooding tenant and a hanging endpoint while measuring other tenants, and record the results. The per-tenant ingest limit (100/s, burst 200) caps a single tenant, so the 500 events/s target needs at least 5 tenants. Built as the ops `load-test` command (`docker compose run --rm load-test --label <name>`, a `tools`-profile service). It seeds fresh tenants named after the label (6 victims at 90 events/s, spread over enough endpoints that none passes 15/s, under its 20/s token bucket; a noisy tenant trying 400/s whose one endpoint hangs), registers their endpoints through the API, sends every tenant's load at once on an open-loop pacer, waits for each accepted victim delivery's first attempt, then deletes the run's endpoints. Latency is from the event's acceptance, the time in its UUIDv7 `event_id`, to its `attempt_no: 1` document in the attempt log, so jobs carry no new field; victims on the hanging endpoint's lane are summarised apart from the rest. The pacer yields before every send and caps each tenant's unanswered requests at 4 s of its rate, dropping and counting the rest, and a run fails its verdict on any victim drop, `429`, failed send or missing delivery, or a generator more than 250 ms behind schedule. The JSON report goes to stdout and a table to stderr. Results of 2026-11-28 (README, "Measured results"; raw reports in `docs/load-tests/`): with one worker, 641.7 accepted events/s, victim p99 6.3 s on other lanes and 29.2 s on the hanging endpoint's lane; with two workers, worse on every lane and 3,029 victim events dropped at ingest, so the limit is shared (Postgres near 100% CPU). Not met then: the 5 s p99, for the causes Tasks 48 to 50 hold. The rerun of 2026-12-03 after Tasks 48 and 49 (README, Run D; `docs/load-tests/2026-12-03-one-worker-t49.json`) passes with one worker: 641.7 accepted events/s, victim p99 1.9 s on the hanging endpoint's lane and 1.0 s on the others, no victim drop, generator 242 ms behind. Two workers were not rerun; why they were slower is Task 50's.

**Acceptance Criteria:**

- [x] Other tenants' p99 first-attempt latency stays within 5 s
- [x] Sustained ingest of at least 500 events/s is measured and recorded

### Task 48: Fix: a deferred delivery clogs its endpoint's lane forever ✅

**Original Story:** 17, 20
**Scope:** `worker`, `core`, `messaging`
**Blocked by:** None (on a `fix/` branch)

**What to build:**
While an endpoint's circuit is open, every delivery to it is re-parked in its lane's delay queue every 5 s without using an attempt (Task 24), and the circuit of an endpoint that never answers never closes. Its jobs therefore circulate forever, and each return lands on the same fresh lane, so the victims sharing it queue behind an ever-growing pile of deferrals: in Task 30's one-worker run their p99 was 29.2 s against 6.3 s on the other lanes. Bound how long, or how many times, a job may be deferred before the deferral counts as a failed attempt, so a permanently dead endpoint's deliveries move through the retry tiers and end in the DLQ like any other failure. The bound and where it is counted are decided with the user (it touches the PRD's "without consuming an attempt"). Built as a 40 s real-time budget per attempt, `CIRCUIT_DEFERRAL_BUDGET_MS` in `@wdp/core` (and the worker's env var of that name), which `RetryPolicy.maxCircuitDeferrals` turns into a park count: `ceil(budget / parkDelayMs)`, 8 at `TIME_SCALE` 1. The breaker's cooldown is not scaled, so neither is the budget: a demo or a test parks more often within the same 40 s. The count rides on the job as `deferrals` (`deliveryRequestedSchema`, `DeliveryJob`): `RetryHandler` adds one for each park on an open circuit, leaves it alone for a busy endpoint (cap or rate), and drops it on a retry, so each attempt gets the whole budget. `CircuitDeferralBudget` (`@wdp/core`) wraps `DeliveryAttempt`: a `circuit_open` deferral of a job already parked that many times becomes a failed outcome of the new kind `circuit_open` (`AttemptFailureKind`), with no call, status or snippet and `latencyMs: 0`. The existing path then logs it as an attempt (`error: circuit_open: deferred 8 times while the circuit was open`) and retries it, or dead-letters it with that reason. The first rerun showed the bound alone could not unclog the lane: a lap through a backed-up lane takes far longer than its 5 s park, so jobs stayed for minutes. So `RetryPublisher.park` now takes the deferral reason (`DeferralReason`), and `BrokerRetryPublisher` sends a job deferred by an open circuit through the retry delay queue to `retry.ready`, first attempts included; only a first attempt to a busy endpoint goes back to its lane. `worker-circuit-deferral.int-spec.ts` proves both against real brokers: a last attempt behind a circuit that stays open is dead-lettered once with its reason and logged, a first attempt is logged as failed and comes round again as attempt 2, and none of its parks returns to its fresh lane. The rerun of 2026-12-03 (README, "Measured results", Run C; `docs/load-tests/2026-12-03-one-worker-t48.json`): the lane no longer clogs once the circuit is open (from 70 s on no victim first attempt took over 0.6 s, and the lane's p50 fell from 21.9 s to 0.17 s), but its whole-run p99 is still 39.6 s, all of it from the first 60 s, when the hanging endpoint's calls fill the lane before the circuit opens (Task 49). Not measured: how much circuit-open jobs going round through `retry.ready` (prefetch 5) slow other tenants' retries; the victims had none.

**Acceptance Criteria:**

- [x] A delivery to an endpoint whose circuit stays open ends in the DLQ with its reason instead of circulating
- [x] A short outage still costs no attempt
- [x] Rerunning Task 30's one-worker scenario, the hanging endpoint's lane no longer trails the others (met once the circuit is open; the start-up stall was Task 49's, and with it Run D's p99 is 1.9 s on that lane against 1.0 s on the others, both within 5 s)

### Task 49: Lane headroom beside a hanging endpoint ✅

**Original Story:** 17, 19
**Scope:** `worker`, docs
**Blocked by:** None

**What to build:**
The per-endpoint concurrency cap (20) equals the per-lane prefetch (20), so on a single worker one hanging endpoint's permitted calls fill its lane for the whole 10 s timeout and nothing else on that lane moves. `worker-limiter.int-spec.ts` passes only because it sets `WORKER_PREFETCH=25`. Task 48's rerun shows the cost: the whole tail on the hanging endpoint's lane (p99 39.6 s) comes from the first 60 s, before its circuit opens. Choose with the user between a prefetch above the cap, a lower cap, or a documented minimum worker count; each changes a locked parameter or the deployment. Chosen: a prefetch above the cap. `WORKER_PREFETCH` defaults to 40, twice the cap (PRD `v1.13`, the locked "Consumer split" row), so on one worker a hanging endpoint's 20 permitted calls take half its lane; `WORKER_RETRY_PREFETCH` stays 5, so retries hold at most 5 slots per worker rather than 20% of a lane. The worker's env schema refuses a `WORKER_PREFETCH` at or below `DEFAULT_ENDPOINT_LIMITER.maxConcurrent`, the limiter's own default, so the gap cannot come back through config. `worker-limiter.int-spec.ts` now runs on the shipped prefetch and requires a job on the hanging endpoint's lane to get its first attempt within 1 s while the 20 calls hang (8.6 s on the old default, which waited for the timeout); `worker-fresh-retry-split.int-spec.ts` sets 40. The minimum deployment stays one worker. Not handled: two hanging endpoints hashed onto the same lane still fill it on one worker (less likely with the design's 16 lanes than with 4). The rerun of 2026-12-03 (README, Run D) passes Task 30's one-worker scenario, with no victim first attempt over 2.0 s on the hanging endpoint's lane.

**Acceptance Criteria:**

- [x] With the shipped defaults and the documented minimum deployment, a hanging endpoint leaves room on its lane for other endpoints
- [x] An integration test fails if the defaults let one endpoint fill a lane

### Task 50: Profile the shared capacity under load ✅

**Original Story:** 17, 27
**Scope:** `api`, `relay`, `dispatcher`, `worker`, Postgres
**Blocked by:** None

**What to build:**
In Task 30 a second worker made every lane slower, and Postgres stayed near 100% CPU. A per-query profile of one run put about half of Postgres's statement time in ingest (the `events` insert, its tenant key check, and the API-key lookup made even for requests that are then refused), 14% in the dispatcher's subscription lookup and 17% in the worker's endpoint lookups, yet statement time came to only about a third of a core. Profile where the rest goes (a WAL flush per ingest commit is the first suspect), what a refused request costs the API, the relay's poll, and a single worker pinned near 100%, then pick the first fix with the user. Also measure what Task 48 left open: how much deliveries parked on an open circuit, which go round through `retry.ready` (prefetch 5), slow other tenants' retries. Built as the analysis `docs/capacity-profile-v0.1.md`, with its run data and tools in `docs/load-tests/2026-12-03-profile/`. The load test gained `--victim-fail <ratio>` (victim endpoints fail that share of requests, kept under the breaker's trip rate) and a `retries` section in its report (how long after a failed first attempt the retry started, and how far past the tier-1 window), read from attempts 1 and 2 of the attempt log, with a drain that waits for those retries; `TIME_SCALE` and `RETRY_MIN_DELAY_MS` now reach the load test so the window matches the worker's. `docker-compose.profile.yml` is an overlay that instruments the stack (`pg_stat_statements`, I/O and WAL timing, `application_name` per service, V8 CPU profiles of the API and the worker) and runs Postgres under an init, after a first collector's orphaned `psql` was reaped by the postmaster and crash-restarted it at the end of every run, resetting the statistics. Every profile run of 2026-12-03 is invalid by the load test's rules, and so is a plain rerun of Run D's scenario that afternoon (the host was swapping), so the analysis reads attribution, not latency comparisons: Postgres's CPU outside statements is not the WAL flush (with `synchronous_commit` off the WAL waits vanish and its CPU does not move; the flush holds about 2.4 API connections instead), and the remaining ~0.75 core is unattributed; a refused request costs about 3% of statement time (its API-key lookup) and an estimated 7% of the API's CPU; the relay's poll is 11% of statement time, averages 52 events per poll, and holds its transaction open across the broker round trip 36% of the time; the single worker is pinned and was the first bottleneck (per job: Redis round trips ~9%, a new connection and DNS lookup per delivery ~7%, the attempt insert 7.8%, `debug` logging 5.3%); the noisy tenant's circuit-open parks keep a standing backlog of about 3,600 messages in `retry.ready`, while how late that makes other tenants' retries could not be isolated on this rig. Chosen first fix: Task 51.

**Acceptance Criteria:**

- [x] Each of the five costs above is measured, with how it was measured (the remaining Postgres CPU and the retry lateness only as far as the rig allowed; both say so)
- [x] The first fix is chosen and has its own task (Task 51)

### Task 51: Park a circuit-open delivery until its circuit can reopen ⬜

**Original Story:** 17, 20
**Scope:** `worker`, `core`, `messaging`
**Blocked by:** None

**What to build:**
While an endpoint's circuit is open, every delivery to it is parked for 5 s (scaled) and comes back through `retry.ready` to be denied again, for up to 40 s per attempt (Task 48), although the breaker will not let a call through before its `openUntil` (a cooldown of 30 s to 10 min). In Task 50's profile the noisy tenant's parks kept a standing backlog of about 3,600 messages in `retry.ready`, the queue every tenant's retries share at 5 jobs at a time per worker, and each return costs the pinned worker a lookup, a breaker call, a publish and an ack for nothing. Park a job deferred by an open circuit until about when its circuit can half-open instead. The breaker's `deny` must then say when that is (from Redis time, as `openUntil` is stored), and since RabbitMQ expires messages only at the head of a queue, the park needs fixed-TTL queues by delay, like the retry tiers, with a job parked in the longest one that does not overshoot the reopening, so it is back for the probe. How the 40 s deferral budget is counted once a park is longer than 5 s (time spent parked rather than parks), and the park delays, are decided with the user; they change the PRD's locked "Denied delivery" row and §6 "Circuit open". Decided: the budget is time, and an attempt whose circuit reopens past the budget left fails at once; the park delays double from the short park up to the budget (PRD `v1.14`). Built as `deny { retryAfterMs }` from `CircuitBreaker.allow()` (`openUntil` minus Redis `TIME`, 0 while another caller holds the probe), carried on the `deferred` outcome of `DeliveryAttempt` for `circuit_open` only. `RetryPolicy.circuitParkDelays()` lists the rungs (`parkDelayMs × 2^k` within `CIRCUIT_DEFERRAL_BUDGET_MS`: 5, 10, 20 and 40 s at `TIME_SCALE` 1; 20 ms to 20.48 s in tests) and `circuitParkDelay(retryAfterMs)` picks the longest that does not overshoot, the shortest when none is that short. `declareRetryTopology` declares one `retryParkQueue(delay)` per rung (`circuitParkDelaysMs`), each dead-lettering to `retry.ready`, and `BrokerRetryPublisher.park` already sent a circuit-open park there by delay. The job carries `deferredMs` (the time parked on an open circuit) in place of `deferrals`, on `deliveryRequestedSchema` and `DeliveryJob`: `RetryHandler` adds each park's delay for an open circuit, leaves it for a busy endpoint (which still parks 5 s), and drops it on a retry. `CircuitDeferralBudget(inner, budgetMs)` turns a `circuit_open` deferral into a failed `circuit_open` attempt when `retryAfterMs` exceeds the budget left, or once the budget is spent, with an error such as `circuit reopens in 52 s, but this attempt had only 10 s left of its 40 s wait limit, so it counts as failed` (in milliseconds until Task 44's hand check; an attempt that has not waited yet says the reopening is `longer than the 40 s an attempt may wait`, and one whose limit is spent that it `used up its 40 s wait limit while the circuit was open`); `RetryPolicy.maxCircuitDeferrals` is gone. So a 30 s first trip costs about 3 returns instead of 6 to 8, and a cooldown of 60 s or more (level 1 up) costs none: the attempt fails and moves through the retry tiers. `worker-circuit-park.int-spec.ts` proves it against real brokers: a job on a 2 s open circuit comes back from parks at most 10 times (40 on the old code), its call arrives no later than the reopening plus the shortest park, as the probe and still attempt 1, and a 60 s cooldown against a 3 s budget fails the attempt at once with no park. `worker-breaker.int-spec.ts` now waits out a real 3 s cooldown within a 4 s budget instead of ending a 60 s one by hand, which a job parked until the reopening no longer notices. A job queued before the deploy with the old `deferrals` field decodes with none counted (the schema strips unknown keys), once.

**Acceptance Criteria:**

- [x] While a circuit stays open, a deferred delivery returns about once per remaining cooldown instead of every 5 s
- [x] A delivery is back no later than its circuit can half-open, so a recovered endpoint is not kept waiting past its cooldown
- [x] A delivery to an endpoint that never recovers still ends in the DLQ with its reason
- [ ] On a rig where Run D's scenario passes again, rerunning Task 50's P1 shows the noisy tenant's standing backlog in `retry.ready` gone or much smaller (not yet rerun: needs a rested rig)

### Phase 4: Dashboard, observability and demo

### Task 31: Delivery and attempt read API ✅

**Original Story:** 9, 10
**Scope:** `api`, `core`, Mongo
**Blocked by:** Task 15

**What to build:**
Cursor-paginated lists (default 50, max 200) with filters by endpoint, status and event id, and a CursorCodec. Built as `GET /v1/attempts` only (decided with the user): the attempt log holds attempts, and each row carries its `delivery_id`, so a deliveries view (the latest state per delivery, an aggregation the PRD's indexes do not cover) waits until something needs it. The query string is a strict Zod schema: `endpoint_id` and `event_id` (UUIDs), `status` (`success` or `failure`), `cursor`, and `limit` (1 to 200, default 50); anything else, a repeated parameter or a limit over 200 is a `422`. The response is `{data, next_cursor, has_more}`, newest first; each attempt is the PRD's snake_case fields with an `id` (the ObjectId as hex), `ts` as ISO, `null` for a field it does not have, and no `tenant_id`; `next_cursor` is null on the last page. The cursor (`encodeAttemptCursor`/`decodeAttemptCursor` in `@wdp/core`) is base64url JSON `{ts, _id}`, `ts` in epoch ms so the BSON date comes back exactly; it carries no tenant, which always comes from the API key, so a cursor copied from another tenant only pages through the caller's own log. Decoding refuses anything but exactly that shape (Node's base64url decoder skips unknown characters, so the alphabet is checked first) with `InvalidCursorError` (`@wdp/domain`, code `INVALID_CURSOR`), which the problem-details filter maps to `400`; the controller decodes, so a bad cursor is not the pipe's `422`. The read side is the `AttemptHistory` port and `MongoAttemptHistory` in `@wdp/core`, with the stored shape (`AttemptDocument`, `LOG_INDEXES`, `toDocument`, `fromDocument`) now shared with the writer. `attemptLogQuery` builds filter, sort and limit together: the tenant first, each filter given, and after a cursor `ts <= cursor.ts` minus the rows at `cursor.ts` whose `_id` is not lower (a `$nor`, not the textbook `$or`, so the scan stays one index range bounded at the cursor); it fetches `limit + 1` rows to know `has_more`, with no total count. `explain()` shows an index scan with no SORT stage and no collection scan for all eight filter combinations, with and without a cursor. The API now reads `MONGO_URL` and `MONGO_DB` (default `wdp`, the worker's) and gets `MongoModule` from `@wdp/common`; the client connects lazily, and the indexes stay the worker's to create at boot (decided with the user), so the API boots and takes events while MongoDB is down, and only `/v1/attempts` then fails (`500`). Compose gives the `api` service `MONGO_URL` and orders it after `mongo`. The load-test e2e now runs its API at an ingest limit of 50/s with a burst of 100: with one more e2e spec in the parallel run, its noisy tenant's 600 requests were answered slowly enough for the 100/s bucket to refill, and the "noisy tenant gets a `429`" check failed. Not handled: a combined filter (such as endpoint and status) scans one single-field index with the other as a residual filter, still with no sort, and a compound index per combination is the scale-up path; while MongoDB is unreachable `/v1/attempts` takes the driver's 30 s server-selection timeout before its `500`.

**Acceptance Criteria:**

- [x] Keyset pagination returns `hasMore` without a total count
- [x] A malformed cursor returns `400`
- [x] A tampered cursor cannot cross tenants
- [x] Each log query uses an index scan with no sort stage (`explain()`)

### Task 32: Replay API ✅

**Original Story:** 13
**Scope:** `api`, `worker`
**Blocked by:** Tasks 18, 31

**What to build:**
Replay one delivery or a whole event with the same `webhook-id` and a fresh attempt counter. Built as `POST /v1/events/:event_id/replays` (decided with the user: a replay is a resource of its event), with an optional body `{endpoint_id}`: without one the event goes to its current subscribers, with one only its delivery to that endpoint is replayed, whether or not the endpoint is still subscribed. It answers `202 {replay_id}`, a UUIDv7. A replay goes through an outbox like an event (decided with the user, so the API stays off the broker and `202` means durably accepted): migration 0009 adds `replays` (`replay_id`, `tenant_id`, `event_id` deleted with its event so the retention purge takes pending replays along, an optional `endpoint_id` tied to an endpoint of the same tenant and deleted with it, `created_at`, `published_at`, and a partial index on the unpublished ones). `KyselyReplayStore` (`ReplayStore` port, `@wdp/core`) inserts with one `INSERT … SELECT` from the tenant's own event, with an `EXISTS` on the tenant's endpoint when one is named, and answers `created`, `event_not_found` or `endpoint_not_found`; `ReplaysService` in the API maps those to `EventNotFoundError` (new in `@wdp/domain`, code `EVENT_NOT_FOUND`) and `EndpointNotFoundError`, both `404`, so another tenant's event or endpoint looks like a missing one. A malformed `event_id` is a `400` (`ParseUUIDPipe`, as on the endpoint routes) and a bad body a `422`. The route sits under the ingest rate limit: a replay makes deliveries like an event, so it spends the tenant's bucket. The relay runs a third loop, an `OutboxRelay` over `KyselyReplayOutboxStore`, which locks unpublished replays (`FOR UPDATE OF replays SKIP LOCKED`, so event rows are never locked) and hands each out as its event, read by join, with `replay` set on `OutboxEvent`; the relay marks rows by `outboxId` (the replay's id, else the event's), so two replays of one event are marked apart. `BrokerEventPublisher` sends `replayId` and `endpointId` on the event message, under the replay's id as message id so it is not taken for a duplicate of its event; `eventPublishedSchema` refuses an `endpointId` without a `replayId`. The dispatcher publishes exactly the named endpoint's job, with no subscription lookup, or else the current subscribers', each job carrying `replayId`; the `delivery_id` is recomputed from the pair, so it is the original `webhook-id`, and the job has no `attemptNo`, so the worker counts from 1 (the PRD's sketched `Delivery.replay()` is not needed: a replay is a new delivery job). The worker keeps `replayId` through retries, parks and the dead letter, and the attempt log stores it as `replay_id`, which `GET /v1/attempts` returns (`null` for an original attempt). `test/delivery.e2e-spec.ts` proves the three criteria with the real apps. Not handled: a replay is not idempotent (each request is a new replay); one naming a disabled endpoint is accepted and the worker then skips it, as it skips any job for a disabled endpoint; one whose event the retention purge removes before the relay publishes it is dropped with it; the attempt log cannot be filtered by `replay_id` yet.

**Acceptance Criteria:**

- [x] A replayed delivery reaches the receiver with the original `webhook-id`
- [x] The attempt counter restarts, and the replay's attempts stay distinguishable from the original's in the attempt log
- [x] Replaying an event whose dispatch was dead-lettered fans it out to its current subscribers

### Task 33: Circuit status API ✅

**Original Story:** 15
**Scope:** `api`, Redis
**Blocked by:** Task 23

**What to build:**
Expose an endpoint's circuit state (closed, open, half-open). Built as `GET /v1/endpoints/:id/circuit` (decided with the user: a sub-resource, so endpoint reads stay off Redis), answering `200 {state, level, open_until}`: `closed` with level 0 and a null `open_until`, or `open`/`half_open` with the stored cooldown level and `openUntil` as ISO. The read is `CircuitBreaker.status()` in `@wdp/core`, a third Lua script on the PRD keys that reads the state hash and Redis `TIME` in one step and writes nothing, so it never moves an expired `open` to `half_open` nor elects a probe, as `allow()` would. Since half-open is entered lazily, a stored `open` whose `openUntil` has passed is reported as `half_open` (decided with the user): the next delivery is the probe. No state hash, including one that expired after a quiet spell, is `closed`. `EndpointsService.circuit` looks the endpoint up in Postgres first, because the breaker's keys hold the endpoint id alone, so another tenant's endpoint is a `404` and Redis is never asked about it; a malformed id is a `400`. A read that fails is `CircuitStatusUnavailableError` (`@wdp/domain`, code `CIRCUIT_STATUS_UNAVAILABLE`), a `503` problem (decided with the user: the state is unknown, while the worker's breaker fails open). The read goes through the `CircuitStatusReader` port, whose `RedisCircuitStatusReader` gives it a 2 s deadline (`CIRCUIT_STATUS_TIMEOUT_MS`): the API's shared Redis client queues commands while it reconnects, so a read would otherwise wait out about 20 reconnects, and that client's options, which ingest shares, were left as they are. Not handled: there is no list form, so Task 44 asks once per endpoint; a closed circuit always reports level 0, because a successful probe resets it.

**Acceptance Criteria:**

- [x] The state matches the breaker state in Redis

### Task 34: Correlation ids in logs ✅

**Original Story:** 26
**Scope:** all services
**Blocked by:** Task 14

**What to build:**
`event_id`, `delivery_id`, `attempt_no` and `tenant_id` on every log line, in Nest's default Logger. Partly there: the relay and dispatcher log with camelCase keys (`eventId`, `messageId`) and no tenant id, so they need aligning. Built as `eventLogContext`, `deliveryLogContext` and `messageLogContext` in `@wdp/observability` (pure, no Nest), the one source of the snake_case keys: `event_id` and `tenant_id`, plus `replay_id` on a replay only, and for a delivery `delivery_id` and `attempt_no` (1 when the job has none). Nest 12's `ConsoleLogger` prints the trailing data on the message's own line, so `docker compose logs | grep <event_id>` finds the event's every line; the per-event lines of the success path are `debug`, like the existing ones (decided with the user, with no `LOG_LEVEL` setting and text output only). The API logs `event accepted` with `created` (false for a repeated `Idempotency-Key`). `OutboxRelay` gained an `onPublished(events)` option, called once the batch commits with only the confirmed events, so an event whose commit fails is not logged as published and then sent again; the relay logs `event published` per event, and a partial failure as one `warn` per failed event (`PublishFailure` now carries `tenantId`) instead of one line of camelCase arrays. The dispatcher decodes before it dispatches (`EventMessageHandler.decode` and `dispatch`), so `DispatchFailureHandler` returns `{ event, jobs }` and hands the decoded event to `onRetryScheduled` and `onExhausted`, and its lines name the tenant without a second parse. The worker's per-outcome lines use `deliveryLogContext`, adding `replay_id`. A message the dispatcher or the worker could not handle is named from its properties (`messageLogContext`: the message id, and the event id our publishers put in the correlation id), since its body may be what failed. Start-up lines use snake_case keys too. `test/delivery.e2e-spec.ts` proves it with the four real apps: one event's `event accepted`, `event published`, `event dispatched` and `delivery attempt succeeded` lines each carry its `event_id` and `tenant_id`, the last its `delivery_id` and `attempt_no: 1`, and a replay's lines its `replay_id`. Not handled: the worker's fail-open warnings (`circuit breaker unavailable`, `endpoint limiter unavailable`) name only the endpoint, since they come from inside `DeliveryAttempt` and describe a Redis outage rather than one event (decided with the user); lines not about one event (start-up, connection errors, a failed relay run or purge) carry none of these keys.

**Acceptance Criteria:**

- [x] One event can be traced across services by `event_id`

### Task 35: Prometheus metrics ✅

**Original Story:** 27
**Scope:** `observability`, services
**Blocked by:** Tasks 14, 24

**What to build:**
The six PRD metrics, with endpoint ids kept out of the labels. First-attempt latency needs the event's acceptance time, which delivery jobs do not carry yet. Built as the worker's `GET /metrics` on its existing port (3001, no auth and no `/v1` prefix, like `/status`), which serves all six (decided with the user): the worker already holds Postgres, RabbitMQ and Redis, so it computes the three system-wide gauges at each scrape, and the relay and dispatcher need no HTTP server. The library is `@prometheus-io/client` (decided with the user: npm marks `prom-client` deprecated and replaced by it, same API; PRD `v1.15`). `createDeliveryMetrics({ registry, sources, onCollectError })` in `@wdp/observability` (no Nest, no `@wdp/core`) defines the metrics on a registry of the service's own (`createMetricsRegistry`, with the process's default metrics), never the global one. The gauges read their sources in an async `collect()`: `wdp_outbox_unpublished` is `countUnpublished` (`@wdp/core`, unpublished `events` plus unpublished `replays`, each through its partial index); `wdp_queue_depth{queue}` is `readQueueDepths` (`@wdp/messaging`, `checkQueue` per queue, a missing one left out and the channel the broker closed on its 404 reopened) over the dispatch queue, every lane, `retry.ready` and the DLQ, the queues where depth is work waiting; `wdp_breaker_open_endpoints` is `countOpenCircuits` (`@wdp/core`, next to the key layout), the `cb:{*}:state` keys found by `SCAN`, since a circuit has a state hash only while it is open or half-open. A source that fails at scrape time leaves `wdp_queue_depth` with no series and sets an unlabelled gauge to `NaN` (an unlabelled series cannot be made absent, and `NaN` is never read as "nothing pending"), logs `metric source unavailable` at `warn`, and the scrape still answers `200`. `wdp_delivery_attempts_total{outcome}` counts what the attempt log holds: `JobMessageHandler` gained an `onLogged(record, outcome)` hook, called only once the record is written, so a failed write counts nothing and a skipped or deferred job is no attempt; `attemptObservation` (`apps/worker`) makes `outcome` `success` or the failure kind (`http_error` … `circuit_open`, 10 values), never parsed from the error text. `wdp_delivery_latency_seconds` is the HTTP call time (buckets 10 ms to the 10 s timeout), not observed for a `circuit_open` failure, which made no call. `wdp_first_attempt_latency_seconds` needs no new field on the job (decided with the user): it runs from the acceptance time in the `event_id`'s UUIDv7 to the start of the logged attempt 1, the load test's definition, with `uuidV7Millis` moved from `apps/ops` to `@wdp/core` for both; a replay's attempt 1 is left out, a negative value from clock skew counts as 0, and an id that is not a UUIDv7 is not observed. Its buckets (0.1 s to 60 s) have an edge at 5 s, so the share within the SLA is exact. `worker-metrics.int-spec.ts` proves it against real Postgres, RabbitMQ, MongoDB and Redis: after one delivered and one failing job, `/metrics` shows one success, at least one `http_error`, two first attempts, the seeded outbox count, every working queue's depth and one open circuit. No Prometheus server was added to Compose (decided with the user; Task 46). Not handled: with several workers each reports the same gauge values, read with `max()`; `countOpenCircuits` walks the whole Redis keyspace at every scrape (a set of open circuits kept by the breaker's scripts is the scale-up path); a queue that does not exist yet (the dispatch queue before the relay has declared it) is left out but logs a channel error at every scrape; the API, relay and dispatcher expose no metrics of their own.

**Acceptance Criteria:**

- [x] Queue depth, attempt outcomes, and delivery and first-attempt latency are exposed
- [x] `wdp_breaker_open_endpoints` is exposed

### Task 36: Greenfield service setup (gateway) ✅

**Original Story:** Infrastructure
**Scope:** `gateway`
**Blocked by:** None

**What to build:**
A minimal gateway service accessible in the development environment that returns `200 OK` on `GET /status`. Built as a Nest HTTP app in `apps/gateway` (`@wdp/gateway`) and a `gateway` Compose service with a healthcheck, the shape of Task 0's worker. The route has no `/v1` prefix and no auth, and answers `{ "status": "ok" }`. `PORT` defaults to 3003 (decided with the user: the worker's host range is 3001-3002), validated by Zod. It is a liveness check only and the service has no dependency yet (decided with the user: HTTP only); Socket.IO, the broker binding and the token check come with Tasks 37 and 38, on the same port.

**Acceptance Criteria:**

- [x] `GET /status` returns `200 OK` in the development environment

### Task 37: Live attempt feed ✅

**Original Story:** 12
**Scope:** `worker`, `gateway`
**Blocked by:** Tasks 14, 36, 38

**What to build:**
Workers publish attempt summaries to a topic exchange. The gateway binds per connected tenant, batches with `bufferTime(250 ms, max 100)` and pushes over Socket.IO to a `tenant:<id>` room taken from the token. The Socket.IO endpoint, its token check and the room join exist since Task 38 (`DashboardGateway`, `tenantRoom`). Built as follows (decided with the user: the summary is the attempt as `GET /v1/attempts` gives it, `id` included, so the dashboard deduplicates a live attempt against a fetched page by `id`; the worker publishes it best effort; unit, gateway e2e and system e2e tests). `AttemptLog.record()` now resolves with the id the attempt is stored under (`MongoAttemptLog` picks the `ObjectId` itself), and the API's attempt mapping moved to `@wdp/core` as `AttemptView`/`toAttemptView`, shared by the API and the feed. `@wdp/messaging` gained the `${ns}.attempts` topic exchange (`declareAttemptFeedTopology`, declared by the worker and the gateway alike, since a publish to a missing exchange closes the channel), `attemptRoutingKey(tenantId)` = `tenant.<id>.attempt` (it refuses an empty id or one with `.`, `*` or `#`, which could split the key or act as a binding wildcard), and `attemptLoggedSchema` (`{tenantId, attempt}`, the attempt a strict object of the view's fields, null rather than absent for a field it does not have). `JobMessageHandler.onLogged` receives the `StoredAttempt` (the record with its id), and `WorkerRunner` hands it to the metrics and then to `AttemptFeedPublisher`, on a plain channel of its own: no confirm, nothing awaited, not persistent and not mandatory (a tenant with no dashboard open has no queue bound), `messageId` the attempt id and `correlationId` the event id. It never throws: a channel error is logged, and a closed channel is reported once and turns the feed off until the worker restarts. The gateway (`AttemptFeed`) declares one queue of its own, server-named, exclusive, auto-delete and non-durable, capped at 10,000 messages with `drop-head`, and consumes it through `Consumer` (prefetch 200). `TenantBindings` binds a tenant's key on its first socket and unbinds it on its last, one operation at a time per tenant, so a join overlapping the last leave ends bound; a failed bind rejects the join without counting it, and a failed unbind still releases the tenant. A message whose routing key names another tenant than its body is dropped with a `warn`. `batchPerTenant` (pure RxJS, `LIVE_FEED_WINDOW_MS` 250 and `LIVE_FEED_MAX_BATCH` 100) groups by tenant with `bufferTime(250, null, 100)` per group, drops empty windows, and ends a tenant's group when it is released, flushing what it held and stopping its timer. `DashboardGateway` emits each batch as `attempts` (an `AttemptView[]`) to `tenant:<id>`, joins the feed on a connection (a failed bind leaves the socket connected without the live view, logged) and leaves it on a disconnect. The gateway now requires `RABBITMQ_URL` and reads `BROKER_NAMESPACE` (default `wdp`); in Compose it takes the shared environment and waits for RabbitMQ. `apps/gateway/test/live-feed.e2e-spec.ts` proves the criteria against a real broker, and `test/delivery.e2e-spec.ts` with the five real apps: an accepted event's attempt reaches its tenant's dashboard as `GET /v1/attempts` lists it, and another tenant's dashboard gets nothing. Not handled: the worker does not reopen a closed feed channel; a summary lost to the queue cap or a gateway restart is not resent (the dashboard catches up through the cursor API); a batch is in arrival order, not `ts` order. In the full parallel integration and e2e runs, five load-sensitive tests (the worker's crash, shutdown and circuit-park specs, the relay e2e and the Phase 1 pipeline e2e) timed out, and each passed when run alone.

**Acceptance Criteria:**

- [x] A connected tenant receives its own attempts live
- [x] A tenant never receives another tenant's attempts

### Task 38: Dashboard auth ✅

**Original Story:** Security
**Scope:** `api`, `ops`
**Blocked by:** Task 1

**What to build:**
A seeded user per tenant with an `scrypt` password hash and a 1 h JWT, issued by `api`. The API accepts the JWT as well as an API key on the routes the dashboard uses (today every route accepts only API keys), and the gateway verifies the same token. Built as `hashPassword`/`verifyPassword`/`generatePassword` and `DashboardTokens` in `@wdp/core`. A password hash is `scrypt$N$r$p$<salt>$<hash>` (N=16384, r=8, p=1, 16-byte salt, 32-byte key), with the parameters read back from the stored string so they can be raised later; scrypt's `maxmem` is capped at 64 MiB, so a corrupt or planted hash cannot make a login allocate without bound, and a malformed one verifies as false. The token library is `jose` (decided with the user): HS256 with claims `sub` (the user id), `tenant_id`, `iss: wdp-api`, `aud: wdp-dashboard`, `iat` and `exp` = iat + 3600 (`DASHBOARD_TOKEN_TTL_SECONDS`); `verify` pins the algorithm, checks issuer and audience, requires `exp` (jose checks it only when present, so a token without one would never expire), `sub` and a non-empty string `tenant_id`, and answers null for every failure. The secret is `DASHBOARD_JWT_SECRET` (at least 32 characters, no default), required by the API and the gateway; Compose sets one dev-only value for both. Migration 0010 adds `users` (`tenant_id` deleted with its tenant, `email` unique across tenants since the login names no tenant, with a check that keeps it lower case so the one unique index makes the login case-insensitive, `password_hash`). The ops `seed` (decided with the user) also creates the tenant's user, `--email` or by default `admin@<tenant slug>.local`, generates a password and prints it once with the API key; a re-run resets the password. The upsert updates only the tenant's own user, so another tenant's email is refused in the same statement, and the run is one transaction, so a refused run keeps no tenant or key either. The login is `POST /v1/auth/tokens` (a token is a resource, so no verb), `@Public()`, with a strict Zod body `{email, password}`, answering `201 {access_token, token_type: "Bearer", expires_in: 3600}`; a wrong password and an unknown email are one `401` problem (`InvalidCredentialsError` in `@wdp/domain`, code `INVALID_CREDENTIALS`), and an unknown email is still checked against a fixed hash with the default parameters, so its response time does not tell which emails exist. `ApiKeyGuard` became `TenantAuthGuard`: on `Authorization: Bearer`, a value of the API-key shape takes the key path as before, anything else is verified as a dashboard token, and either way `request.tenantId` is the key's or the claim's tenant, so `CurrentTenant` and the ingest limit work unchanged; every refusal is the same `401` (`Invalid or missing credentials`). The token is accepted on every route except `POST /v1/events` (decided with the user: ingestion stays an integration's), which carries `@ApiKeyOnly()`; there is no deliveries route (Task 31 built `GET /v1/attempts`), so the criterion's routes are the endpoint routes (subscriptions, rotations and the circuit included), attempts and replays, and replays with a token still spend the tenant's ingest bucket. The gateway (decided with the user: in this task, not Task 37) serves Socket.IO on its HTTP port (`/socket.io/`) through `DashboardGateway`: connection middleware registered in `afterInit` verifies `handshake.auth.token` before a socket is admitted (a refused client gets `connect_error: unauthorized`), and `handleConnection` joins `tenantRoom(tenantId)`, `tenant:<id>` from the claim; a tenant sent in `auth` or the query is never read. No feed is pushed yet (Task 37). Not handled: no brute-force limit on the login; no refresh token or revocation, so a token lives its hour, and a re-seed or a deleted user does not end tokens already issued; CORS for the dashboard's origin (Task 39); the `DASHBOARD_JWT_SECRET` cannot be rotated without logging every user out.

**Acceptance Criteria:**

- [x] Login returns a token valid for 1 h
- [x] The endpoint, delivery, attempt and replay routes accept the token and scope it to its tenant
- [x] The socket handshake needs the token and takes the tenant from its claim

### Task 39: Greenfield service setup (dashboard) ✅

**Original Story:** Infrastructure
**Scope:** `dashboard`
**Blocked by:** Task 38

**What to build:**
A minimal React app accessible in the development environment where a seeded user can log in. Built as `apps/dashboard` (`@wdp/dashboard`): Vite, React 19, Redux Toolkit for UI state and TanStack Query for server state, with a standalone tsconfig (`moduleResolution: bundler`, DOM libs) and its own jsdom Vitest project, which the root `test`, `typecheck`, `lint` and `format` scripts cover. CORS came first: `DASHBOARD_ORIGIN` (default `http://localhost:5173`, refused at boot unless it is a bare origin as a browser sends it, by `parseOrigin` in `@wdp/core`) is the only origin the API grants (`Authorization`, `Content-Type` and `Idempotency-Key` allowed, `Retry-After` exposed) and the only one the gateway's Socket.IO server grants on its long-polling requests (`DashboardIoAdapter`, installed by `configureGateway`, which `main.ts` and the e2e specs share); both pass it as a list, so another origin gets no `Access-Control-Allow-Origin` at all. The dashboard reads `VITE_API_URL` and `VITE_GATEWAY_URL` (defaults `http://localhost:3000` and `:3003`, http(s) only, validated at startup). The login form posts to `POST /v1/auth/tokens`; a `401` reads "Invalid email or password", anything else "Sign-in failed, try again". The token and its expiry live in an `auth` slice, and a listener middleware saves every sign-in to `sessionStorage` (decided with the user, over memory only) and clears it on every sign-out, so a reload stays signed in; a stored session that has expired or is malformed is removed at startup, and a timer signs out the moment the token expires. The shell shows the tenant read from the token's `tenant_id` claim (display only; the API and the gateway verify) and, decided with the user, opens the gateway's Socket.IO connection with the token in the handshake `auth`, showing connecting, connected, disconnected (the client retrying) or refused (the handshake rejected, which Socket.IO does not retry); signing out or expiry closes it. It does not listen for `attempts` yet (Task 42). `fetch` and the socket factory are `Root` props with the browser's defaults, so tests pass hand-written fakes. In Compose (decided with the user: the Vite dev server for now, a production-like static build once there is a deployment), the `dashboard` service runs the Dockerfile's new `dev` stage, which keeps the sources and dev dependencies (the old pruning moved to a `prune` stage the runtime image copies from), mounts `apps/dashboard/src` for hot reload and serves port 5173, strict, since that is the origin the API and the gateway grant. Checked by hand in Compose: a seeded user signs in, sees the live connection connected, stays signed in across a reload and signs out. Not handled: no production build or static serving; a token in `sessionStorage` is readable by any script injected into the page; no token refresh, so a session ends after its hour; the `/tdd` skill's standards are NestJS-only and say nothing about the frontend.

**Acceptance Criteria:**

- [x] The app loads and a seeded user can log in

### Task 40: Dashboard: endpoint and subscription CRUD ✅

**Original Story:** 3
**Scope:** `dashboard`, `api`
**Blocked by:** Task 39

**What to build:**
Screens to create, list, edit and delete endpoints and subscriptions. Editing needs a new API update route for an endpoint's description and `status` (Task 4 has none), which could also set its rate override (Task 27). Built as `PATCH /v1/endpoints/:id` (decided with the user: `description` and `status` only; the rate override stays set in Postgres, and the URL cannot change, so a new URL is a new endpoint), a strict Zod body that must set at least one field, a `null` description clearing it, answering the endpoint as `GET` gives it, `404` for another tenant's, by one `UPDATE … RETURNING` scoped by tenant (`EndpointsRepository.update`). It takes the dashboard token as well as an API key, and the API's CORS grant now includes `PATCH` (it listed only Task 39's methods, so every browser `PATCH` was refused at the preflight; found in the Compose check). Disabling needed no delivery code: the dispatcher's subscription lookup reads active endpoints only and the worker skips a queued job for a disabled one, and `test/delivery.e2e-spec.ts` proves the two together with the real apps (each alone has its own test). The dashboard (decided with the user: TanStack Router next to TanStack Query, and MUI with the MIT MUI X `DataGrid`) gained an API client (`createApiClient`: the token, a Zod schema per response, problem details as a typed `ApiError` with its field errors, a `401` ending the session), the endpoint calls and their query hooks (every key under `['endpoints']`, invalidated by each change), and code-based routes: `/` redirects to `/endpoints`, the list (URL linking to the endpoint, description, status, created, actions; loading, empty and error states), and `/endpoints/$id` (the description edited in place, the subscriptions as chips, added by the field or Enter and removed by Delete, saved as one `PUT` and shown back as the API keeps them, and "Endpoint not found" for a `404`). Creating opens a form whose refusals show on their field (a host that is not allowed included), then the signing secret, once, with Copy, in a dialog that closes only on "I've stored it". Disable, enable and delete (after a confirm) are row actions; a delete that finds the endpoint gone already counts as done. Signing out clears the query cache, so the next user on the same tab never sees the previous tenant's endpoints. The app bar sits outside the router, so it shows on the first render. `Root` gained `history`, `virtualizeGrids` and `queryClient` props for the tests, which share `src/testing/dashboard-harness.tsx` and its in-memory `FakeEndpointApi`; the dashboard's Vitest project waits up to 15 s per test and 10 s per query, since a file's first MUI render takes seconds under a full parallel run. Not handled: the production bundle is over 500 kB (MUI and the Data Grid), with no code-splitting yet; the subscriptions editor does not check event types itself (the API's `422` does); there is no list form of the circuit status yet (Task 44).

**Acceptance Criteria:**

- [x] A user can manage endpoints and subscriptions without the API directly
- [x] Disabling an endpoint stops new deliveries to it

### Task 41: Dashboard: delivery log ✅

**Original Story:** 10, 11
**Scope:** `dashboard`
**Blocked by:** Tasks 31, 39

**What to build:**
A virtualized, infinite-scroll log with filters by endpoint, status and event id. Built on `GET /v1/attempts` (Task 31) with no API change, as `/attempts` in the dashboard (decided with the user: TanStack Virtual with `useInfiniteQuery`, as the PRD names, rather than the Data Grid, whose server-side infinite loading is in MUI X Pro and which would leave Task 42 no control over prepending and the scroll position; the filters in the address, not in Redux; the `/attempts` route). `listAttempts` (`attempts-api.ts`) sends only the filters set, the cursor and the limit, and maps a page to camelCase with `ts` a `Date`; `has_more` is not kept, since `next_cursor` is null exactly when it is false. `useAttempts(filters)` is an infinite query under `['attempts', filters]`, 100 attempts a page, so a filter change starts from the first page. The route's `validateSearch` is a Zod schema of `endpoint_id`, `event_id` (UUIDs) and `status`, the API's names, each `.catch(undefined)`, so a stale or mistyped link opens the unfiltered log. The list (`attempt-log.tsx`) is `useVirtualizer` over a scroll region with fixed 96 px rows (the error on one line, its full text in the `title`), so no row is measured; one row past the loaded attempts reads "Loading more…" or "End of the delivery log", and its coming into view fetches the next page, as in TanStack's own infinite-scroll example. Each row shows the status, a "Replay" mark for a replay's attempt, the time, the endpoint's URL (its id for one not listed), the attempt number, the HTTP status, the latency, the event id and the error. The filter bar (`attempt-filters.tsx`) has native selects for the endpoint (by URL) and the status, and an event id field that changes the filter only once it is empty or a whole UUID, so editing an applied id keeps the log on that event until it is whole again; each change is a history entry, so Back undoes it, and "Clear filters" removes all three. A filtered log with no match says "No attempts match these filters". The navigation ("Endpoints", "Delivery log") sits in the root route under the app bar, since the app bar is outside the router; an endpoint's page links to its own log. The runtime gained `fixedViewport`, null in the browser, which tests set because jsdom has no layout; the harness gained `FakeAttemptApi` (per-tenant log, the three filters, keyset paging), `combine` to serve it with `FakeEndpointApi`, and `renderAt` returns its history. Checked by hand in Compose (tenant `t41-check`), which found the selects' labels laid over their default choice (MUI takes the empty value for an empty field); they are now always raised. Not handled: the log does not update live (Task 42); the cursor is not in the address, so a reload starts from the newest page; the production bundle is still one chunk (1,359 kB, 415 kB gzipped); the attempt log cannot be filtered by `replay_id`.

**Acceptance Criteria:**

- [x] Large histories scroll without freezing
- [x] Filters narrow the log

### Task 42: Dashboard: live "N new" pill ✅

**Original Story:** 12
**Scope:** `dashboard`
**Blocked by:** Tasks 37, 41

**What to build:**
New attempts appear live as a pill that preserves scroll position and prepends on click. The feed exists since Task 37: the gateway pushes `attempts` events, each an `AttemptView[]` (the items `GET /v1/attempts` returns), deduplicated against fetched pages by `id`. Built as follows (decided with the user: the feed is read through a Redux-saga `eventChannel`, as the PRD names; a click prepends and scrolls to the top; the pill shows at the top of the log too, so nothing moves on its own; after a reconnect a click reloads the log from the API). `connectLive` gained `onAttempts`: each batch is parsed with the schema of `GET /v1/attempts` (`liveBatchSchema`), and one that does not parse is dropped with a warning. `redux-saga` (^1.6.0) now holds the gateway connection: `liveSaga` opens one socket per session with its token and cancels it on `signedOut` (which expiry dispatches too), and the connection's `eventChannel` closes the socket when it closes; `use-live-status.ts` is gone, and the shell reads the status from a `live` slice. The slice keeps the live attempts not yet shown (`pending`, `ts` in epoch ms so the state stays serializable), deduplicated by `id`, at most 1,000 (`MAX_PENDING`, the oldest by `ts` dropped and `overflowed` set), and a `gap` flag set by a connect that follows an earlier one in the same session; signing out resets it all. `NewAttemptsPill` (`attempts/new-attempts-pill.tsx`), above the log under the filter bar, counts the pending attempts that match the address's filters and are not in the loaded pages, and reads "N new", "1000+ new" once the buffer overflowed, or "Check for new attempts" after a gap with none pending; it shows over an empty log too, and arrivals move neither the rows nor the scroll position. A click puts the counted attempts, newest first by `ts` then `id`, at the top of the cached first page (`setQueryData` under `attemptsKey(filters)`; later pages keep their own cursors), removes only those from the buffer (`pendingShown`), and scrolls the log to the top; after a gap or an overflow it resets every cached log to its first page (`resetQueries(['attempts'])`) and empties the buffer (`liveCaughtUp`) instead. The harness gained `FakeLiveSocket` (with `push`), `fakeConnectLive`, `liveAttempt` and a `connectLive` option on `renderAt`. Checked by hand in Compose (tenant `t42-check`, events at 2/s to a receiver failing 30%, then a gateway restart mid-stream). Not handled: the first connect of a session is not a gap, so attempts made between the log's first fetch and that connect show only on a later refetch; a reload of the log drops what is pending for every filter, not just the one shown; the pill is not announced to screen readers as it changes.

**Acceptance Criteria:**

- [x] The pill shows the count and clicking it prepends the new attempts
- [x] The scroll position is kept

### Task 43: Dashboard: replay and cancellable bulk replay ✅

**Original Story:** 13, 14
**Scope:** `dashboard`
**Blocked by:** Tasks 32, 41

**What to build:**
A replay button per delivery or event, and a bulk replay driven by Redux-saga that can be cancelled. Built on `POST /v1/events/:event_id/replays` (Task 32) with no API change, as follows (decided with the user: a bulk replay takes every delivery in the log under the address's endpoint and event filters whose latest attempt failed, a delivery still being retried included, with the confirm saying it may be delivered twice; at most 500 a run; one replay at a time, a `429` waited out for its `Retry-After` and the same delivery sent again, any other refusal ending the run with its reason; a cancel sends no further replay and lets one already sent finish; a "Replay" button on each failed row and "Replay event" while an event filter is set). `replayEvent(client, eventId, endpointId?)` (`attempts/replays-api.ts`) posts `{endpoint_id}` for one delivery and no body for a whole event, which then goes to its current subscribers; `ApiError` gained `retryAfterSeconds`, read from a `Retry-After` of whole seconds. Each failed row of the log has "Replay delivery" (not "Replay", which the chip of a replay's attempt already reads) for its event and endpoint, and "Replay event" shows under the filters while an event filter is set; both go through `useReplay`, whose outcome comes from the mutation's own options (TanStack Query calls `mutate`'s callbacks for the latest call only), into one snackbar the log owns, since a virtualized row is unmounted when it scrolls away: "Replay queued", the API's `detail` on a refusal, "Too many replays, try again in N s" on a `429`. A replay is not idempotent, so its button stays disabled while its own replay is on its way (`useReplayPending`, `useIsMutating` matched on the request, so it holds across a row scrolled out and back). Nothing is refetched: the replay's attempts arrive through the live pill (Task 42), marked "Replay". The bulk replay is a `bulkReplay` slice (`phase` idle, running, done, cancelled or failed, `replayed`, `capped`, `error`; reset on sign-out) and `bulkReplaySaga`, which `createStore` runs next to `liveSaga`, its options now `{ live, api: { fetch, apiUrl, wait? } }`. One run at a time (`takeLeading`), raced against `bulkReplayCancelled` and `signedOut`, so losing the race cancels the walk where it waits. The walk pages through `GET /v1/attempts` 200 at a time under the endpoint and event filters with every status, newest first; the first attempt met for a `delivery_id` is its latest, a replay's included (a replay keeps its delivery's id), and the delivery is replayed only if that attempt failed, so one that later succeeded is left alone. A `401` signs out. `BulkReplayControl`, under the filters, offers "Replay failed deliveries" (disabled under the "Succeeded" filter), confirms with the scope by endpoint URL and event, the limit and the risk to deliveries still retrying, then shows "N of at most 500 replayed" with "Cancel replay", and a summary that closing dismisses: done (and capped, "run it again for the rest"), cancelled after N replays, or stopped after N replays with the reason. The run lives in the store, so it goes on, and shows, across filter changes and pages. The harness gained `FakeReplayApi` (records each replay, `failNext`, `hold`), which `tenantWithLog` combines with the log. Checked by hand in Compose (tenant `t43-check`, one endpoint failing every request and one steady, 300 events). Not handled: a replay is not idempotent, so a bulk replay run twice replays everything twice; the limit is per run, with no resuming a cancelled run; a run's progress counts replays, not a total, which is not known before the walk ends; the mock receiver's behaviour is in its URL, which cannot change, so the hand check's replays failed again.

**Acceptance Criteria:**

- [x] One click replays a failed delivery
- [x] Cancelling a bulk replay stops further replays

### Task 44: Dashboard: circuit status ✅

**Original Story:** 15
**Scope:** `dashboard`
**Blocked by:** Tasks 33, 40

**What to build:**
Show each endpoint's circuit status. Built on `GET /v1/endpoints/:id/circuit` (Task 33) with no API change, as follows (decided with the user: polling with TanStack Query rather than a circuit feed, since nothing pushes circuit changes and a feed would touch the breaker, the worker, the broker and the gateway; the status on the endpoint's page and as a column of the list; every 5 s on the page and every 15 s on the list, which asks once per endpoint; an open circuit counting down to its reopening and then read as half-open; a `503` shown as unknown and a `404` as nothing). `getCircuit(client, id)` (`endpoints-api.ts`) reads it into a `Circuit` that is `closed` alone, or `open`/`half_open` with its `level` and `openUntil` as a `Date`; an open circuit without an `open_until` is refused. `useCircuit(id, intervalMs)` (`endpoint-queries.ts`) polls it under `['endpoints', id, 'circuit']`, so a change to the endpoint reads it again at once, with `refetchInterval` (TanStack Query pauses it in a hidden tab by default) and no retry, since the next poll is the retry and backoff would keep a `503` from showing for seconds. `CircuitChip` (`endpoints/circuit-chip.tsx`) shows "Circuit closed" (green), "Circuit open, reopens in N s" (red, ticking every second, the cooldown level in its `title`), "Circuit half-open" (amber, also once an open circuit's `openUntil` has passed, without waiting for a poll, as the API would then report it) or "Circuit unknown" (grey, while the read fails); an endpoint that is gone shows none. It sits next to the status chip on the endpoint's page (`CIRCUIT_POLL_PAGE_MS`, 5 s) and in a "Circuit" column of the list (`CIRCUIT_POLL_LIST_MS`, 15 s). `FakeEndpointApi` answers the circuit route, closed unless `setCircuit` says otherwise; `circuit-status.spec.tsx` moves Vitest's fake clock itself, since Testing Library's waits would run on it too. The hand check in Compose (tenant `t44-check`) also brought two changes outside the dashboard's circuit (decided with the user): the delivery log (Task 41) names its columns in a header that stays above the scrolled rows (Status, Time, Endpoint, Attempt, HTTP, Latency), each at a fixed width with an empty cell where a row has no value, so the cells show `3`, `503` and `0 ms` rather than "Attempt 3" and "HTTP 503"; and a `circuit_open` failure (Tasks 48 and 51) gives its times in seconds (the reopening rounded up, the time left rounded down, tenths below 10 s) in one of three plain forms, whether the attempt had not waited yet, had waited part of its 40 s limit, or had used it up. Not handled: no push of circuit changes, so a change shows up to one poll late; no list form of the circuit, so the list asks once per endpoint; attempts logged before the change keep their millisecond text until the 30-day TTL; the circuit query's disabled retry is not covered by a test, since the test harness disables retries for every query.

**Acceptance Criteria:**

- [x] The status is visible and updates as the circuit changes

### Task 45: Fault-injection correctness run ✅

**Original Story:** PRD success criterion
**Scope:** tests
**Blocked by:** Tasks 20, 21, 24, 27, 47

**What to build:**
Run at least 10,000 events through fault injection (killed workers and a failing receiver) and assert the counts. Built as follows (decided with the user: only workers are stopped, so the relay and dispatcher run undisturbed; 10 stops, one every 15 s, alternating between two workers, every third a `SIGTERM` and the rest `SIGKILL`; `TIME_SCALE` 1000 so all 8 attempts fit in minutes; the recorded run is the proof, with no toy-scale e2e spec). The ops `fault-run` command (`docker compose run --rm fault-run --label <name>`, a `tools`-profile service) seeds fresh tenants through the load test's `planScenario` and `setUpScenario` with no noisy traffic and every endpoint failing 30% of requests (under the breaker's trip rate), sends 3 tenants at 30 events/s for 150 s at fan-out 2 (13,500 events, 27,000 deliveries), waits until every expected delivery has a success or a failed last attempt (`MAX_ATTEMPTS`) and the stop log says `done`, then judges the run (`buildFaultReport`) and deletes its endpoints. The host script `docs/load-tests/2026-12-17-fault/run.sh <label>` brings the stack up with two workers at test speed, makes the stops by container id (`docker compose kill` would hit both replicas), and writes each to `./.fault-run/stops.log` as `<from> <to> <signal>`, the time it issued the stop and the time the command returned, which the command reads mounted at `/fault`; the container gets no Docker socket. The report keys a delivery by `(event_id, endpoint_id)` and counts as lost an expected delivery with no successful attempt and no dead letter, as unexpected an attempt for a delivery the run never expected, and as a repeat a delivery that logged some attempt number twice, judged by its lowest repeated number (a kill between a retry's confirm and the ack forks a delivery, so later numbers repeat as a consequence). A repeat is documented, the PRD's at-least-once redelivery, only if a `SIGKILL` (never a `SIGTERM`, whose worker finishes and acks what it holds) explains it: during an attempt, when the kill window falls between the two copies no later than 15 s (the HTTP timeout plus slack) after the first started; or between attempts, when it falls between the delivery's last logged attempt before the repeated one (for attempt 1, the event's acceptance, from its UUIDv7) and the second copy, a worker killed after publishing a park and before acking it. The verdict fails on any lost delivery, unexpected attempt or unexplained repeat, on fewer than 10,000 accepted events, and on a send that still fails after 3 tries: each event goes out with an `Idempotency-Key` and a failed send is resent under it, so an event the API took before the connection broke comes back with its `event_id` instead of being an event the run does not know. The attempts are read with `readFaultAttempts` (every attempt number; `called` false only for a `circuit_open` failure) and the shared DLQ with `readDeadLetters`, which fetches every message unacked and requeues them all, so the queue ends as it was; both have int-specs against real MongoDB and RabbitMQ. Receiver hits are reported next to logged calls, not judged: a call cut short by a kill is never logged, and the mock receiver tracks only 1,000 `webhook-id`s. Runs of 2026-12-17 (`docs/load-tests/2026-12-17-fault/`): run 1 failed on 79 repeats that sat 1 to 2 s before each logged `SIGKILL`, because `docker kill` returns seconds after the worker is dead (hence the stop window), and on 29 failed sends with no API error (hence the resends); run 2 failed on one repeat forked by a kill while its retry was being parked for a busy endpoint, 20 s before either copy ran (hence the between-attempts explanation); run 3 passed: 13,500 events accepted with none failed or resent, 27,000 deliveries, 26,998 succeeded and 2 dead-lettered after 8 failures, none lost, none unexpected, and 20 repeats, each from an attempt cut by one of the 7 `SIGKILL`s. Not handled: the stops follow a fixed pattern, not random times; a between-attempts repeat is excused by any kill in its gap, so a real double dispatch in that gap would be too (the report counts the two kinds apart); the relay and dispatcher are not stopped; the run leaves its tenants in the database and the stack at test speed with two workers.

**Acceptance Criteria:**

- [x] Zero lost events
- [x] Zero duplicate dispatches, apart from documented at-least-once repeats

### Task 46: Scripted three-scene demo and results ✅

**Original Story:** PRD success criteria
**Scope:** docs, tests
**Blocked by:** Tasks 30, 35, 42, 43, 44, 45

**What to build:**
The demo script (retries and breaker, killed worker, duplicate `Idempotency-Key`), the README results table, and saved `explain()` outputs. Built as follows (decided with the user: the demo is a TypeScript command whose scenes take ports, not a shell script, so the public deployment of Task 52 can drive the same scenes from the dashboard; the scenes are judged, and the command fails on a failed scene; the GitLab CI and k3s notes stay the next step, one row of the scale-up table). The mock receiver gained an outage switch: `PUT /outages/:key` makes every `/hook/:key/...` answer `503` at once, whatever its query asks, until `DELETE /outages/:key` lifts it, so one endpoint goes down and comes back without a new URL and without stopping a container; it is keyed per path, so one tenant's outage never touches another's, counts each refused webhook as received and failed, and survives a stats reset. The ops `demo` command (`bun run --cwd apps/ops demo -- --api-key <key> [--scene 1|2|3|all]`) runs on the host, since scene 2 kills worker containers, against a Compose stack at `TIME_SCALE=30 RETRY_MIN_DELAY_MS=500`, as the tenant `seed` creates: Postgres and MongoDB are not published to the host, so every observation goes through the public API and the receiver's port. Each scene is a driver over ports (`DemoApi`, `ReceiverControl`, `WorkerKiller`, a clock and a narrator) that hands what it saw to a pure judge (`judgeOutageScene`, `judgeWorkerKillScene`, `judgeIdempotencyScene`), which returns PASS or FAIL with its evidence. Scene 1 sends 30 events at 2 a second to a receiver that is down, waits until `GET /v1/endpoints/:id/circuit` reads open, holds it 10 s for the viewer, lifts the outage, and waits until the circuit is closed and every event delivered. Scene 2 sends one event to a receiver that takes 5 s, kills every worker with `SIGKILL` once the receiver has seen its `webhook-id` (`deliveryId` from `@wdp/domain`), and starts them again (`docker kill` counts as a manual stop, so the restart policy would leave them down); it passes when the receiver saw the `webhook-id` twice and the log holds a success under it alone. Scene 3 sends one event twice under one key and once with another body, and passes on one `event_id`, a `422`, one delivery and one receiver hit. Every run gets its own receiver keys and event types (`sceneEventType`): a second run on the same stack found the first run's scene 3 endpoint still subscribed to a shared type, so its event fanned out twice. The narration goes to stderr with timestamps, saying where to look in the dashboard, and the JSON report to stdout. The run of 2026-12-18 (`docs/demo/`) passed all three scenes from a clean stack in 46 s, and again on the same stack after the event-type fix. `test/delivery.e2e-spec.ts` gained the README's planned end-to-end case, with the worker's breaker at 10 samples and a 2 s cooldown and a 3 s deferral budget: a dead receiver's circuit opens, no call reaches it while a read through the API, sent later, still answers open (a bound on this process's clock alone: the first version compared `open_until`, from Redis's clock in its container, with the test's, and failed once in 13 runs), calls resume after, and every event is delivered with no `circuit_open` failure logged. The ops `explain` command (`docker compose run --rm explain`, a `tools`-profile service) explains the 16 queries `GET /v1/attempts` can send (every filter combination, each with and without a cursor), built by `attemptLogQuery`, against the stack's own log, sampled so every filter walks real rows (the busiest tenant, its busiest endpoint, that endpoint's most retried event, a cursor 10 attempts down), and judges each with `summarizePlan`: an index scan, no sort stage, no `COLLSCAN`; `docs/explain/2026-12-18.json` holds all 16 passing. The PRD's security criterion had no example to check, so `docs/verify-webhook.mjs` is a standalone verifier on `node:crypto` alone, which a spec runs against the real `SignatureService`, rotation, the 5-minute window and a non-numeric timestamp included. The README gained a Demo section, "Results against the PRD" (one row per success criterion with its measured number and source; the worker's metrics and one event's trace are saved in `docs/demo/`), and "Scale-up paths" (one row per simplification). Not handled: the scene drivers have no unit tests (their judges do; the recorded runs exercise them); the explain outputs come from 52 attempts, so they show which index serves a query, not its cost at volume; the worker's counters cover only the time since its last start, which scene 2 resets; a restarted worker can come up on the other port of its range (3002), which `docker compose port worker 3001` tells; the receiver's outage switch has no auth, which Task 52 must add before it is public.

**Acceptance Criteria:**

- [x] All three scenes run from a clean `docker compose up`
- [x] The results table holds measured numbers
- [x] A scale-up path is written for each simplification

### Phase 5: Public demo deployment

### Task 53: Fix: a service that loses its broker connection stays down ✅

**Original Story:** 16, 23 (at-least-once delivery; surviving crashes)
**Scope:** `messaging`, `common`, Compose
**Blocked by:** None (found while building Task 52, on a `fix/` branch)

**What to build:**
Found on the dev stack: Docker killed RabbitMQ for running out of memory during an image build, and nothing it served came back. RabbitMQ had no restart policy. Once it was started again, the relay kept failing every publish (`could not publish on the channel`) and the worker consumed nothing, for good: nothing reconnects, and neither process exits, since the relay's poll loop and the worker's HTTP server keep Node alive. The dispatcher, with nothing else keeping Node alive, ended with code 0, which `restart: on-failure` does not restart. The Postgres pool, the MongoDB driver and ioredis reconnect by themselves; only the AMQP connection does not. Built crash-only, rather than reconnecting (which would mean recreating every channel, consumer and declaration): `BrokerConnection.connect` (`@wdp/messaging`) takes an `onLost` callback, called once when the connection ends without its own `close()`, never at shutdown; `BrokerModule` (`@wdp/common`) logs that at `fatal` and exits with code 1 (an `exit` option, `process.exit` by default, which tests record), so the restart policy starts the service fresh, connected and with its topology declared again; the broker has already requeued what the service held unacked. This covers every broker user: relay, dispatcher, worker and gateway. In Compose, RabbitMQ, Postgres, MongoDB and Redis now restart on failure too, an out-of-memory kill included. The TCP proxy the connection modules' spec cut connections with moved to `@wdp/messaging/testing` (`startTcpProxy`), shared by both specs. Not handled: a service exits rather than waiting out a short broker blip, so it restarts with Docker's backoff.

**Acceptance Criteria:**

- [x] A connection the broker or the network ends is reported once, and a service's own close at shutdown is not
- [x] A service whose broker connection is lost exits with code 1, so its restart policy starts it again
- [x] RabbitMQ and the other data stores restart after a crash in Compose

### Task 52: Public demo deployment ⬜

**Original Story:** Portfolio (no numbered story)
**Scope:** `api`, `ops`, `dashboard`, `mock-receiver`, Compose, CI
**Blocked by:** Task 46

**What to build:**
Deploy the whole stack where anyone with an invite link can run the three demo scenes without being able to abuse it. Decided with the user:

- **Host:** the user's Hostinger VPS (2 vCPU, 7.8 GB RAM), which already runs Coolify and another app, as a Coolify Docker Compose resource behind Coolify's proxy, which handles TLS (no Caddy of our own). GCP's free e2-micro (1 GB) cannot hold the stack, which uses about 930 MB idle. The stack keeps its own Postgres, MongoDB, Redis and RabbitMQ, and does not join Coolify's shared `coolify` network.
- **Hostnames:** the dashboard on `webhook-platform.<domain>`, the API on `api.webhook-platform.<domain>`, the gateway on `ws.webhook-platform.<domain>`, with CORS and the dashboard's `VITE_*` URLs as they work today.
- **Images:** built by GitHub Actions and pushed to GHCR; Coolify only pulls them, so the VPS never compiles.
- **Getting in:** no account to create. The user shares invite links (`/try?invite=<code>`); "Start the demo" creates a fresh guest tenant with its user and a 1 h token. The codes are a list in `DEMO_INVITE_CODES`, one per person or group, so removing a code revokes its link. The API deletes expired guests every minute, their tenant with everything it owns in Postgres and their attempts in MongoDB; no nightly reset is needed on top.
- **Endpoints:** in public mode an endpoint may target only the internal mock receiver, checked at registration and at every connection, so the platform cannot send traffic anywhere else.
- **Scenes:** started from "Run scene N" in the dashboard through a guest-only API route that drives Task 46's scene functions (moved to a library both the API and `ops demo` use), with live narration and the verdict. Scene 2's worker kill is an internal route on the worker that ends its own process with `SIGKILL`, behind a token, so Compose's restart policy brings it back and no container holds the Docker socket (on a shared host that socket is root).
- **Limits, each an env var with this default:** guest lifetime 1 h; at most 10 guests alive at once; 400 events per guest, replays included (every scene run sends up to 30, scene 1 the most); 20 endpoints per guest at once (every scene run registers one; deleting one frees a place), counted in Postgres so registering one never depends on Redis; one scene run at a time across the site (a Redis lock) and 10 runs per guest; per IP, 5 guest sign-ins and 20 scene runs an hour, counted in the API (decided with the user over proxy labels, which would depend on Coolify's proxy and its conventions and could not be tested): the domain is proxied through Cloudflare, so the API trusts two proxies (`TRUSTED_PROXY_HOPS`) for the visitor's address. A guest's bulk replay needs no cap of its own: its replays count against the event quota.
- **Not reachable from outside:** the databases, the broker, the worker, and the receiver's outage switch and statistics; the production Compose file publishes no port, gives every service CPU and memory limits, and serves the dashboard as a static build.
- **CI:** the unit, integration and end-to-end suites in GitHub Actions on every push, the image build, and Coolify's deploy webhook; the README links the badge and the recorded results.

Built on `feat/public-demo-deployment`, slice by slice: public mode, `SSRF_ALLOW_HOSTS_ONLY`, refusing every host but the allowlist by name, before DNS, at registration and at every connection; the worker's `POST /chaos/kills` behind `CHAOS_TOKEN` and `HttpWorkerKiller` (the hand check found Node as PID 1 ignores its own `SIGKILL`, so the worker runs with `init: true`); the scenes, judges and HTTP adapters moved to `@wdp/demo`; `POST /v1/auth/guests` (migration 0011, `tenants.guest_expires_at`, the live-guest cap under an advisory lock) and the API's purge of expired guests, attempts first; `POST /v1/demo/runs` and `GET /v1/demo/runs/:id` under a site-wide Redis lock, with an API key minted per run; the per-guest quotas (events and runs in Redis, endpoints alive in Postgres, after the Redis counter made endpoint registration depend on Redis for every tenant); the dashboard's `/try` page and Demo page; `docker-compose.prod.yml` with a static nginx dashboard image, guarded by `test/compose-prod.int-spec.ts`; the per-IP limits in the API, behind `TRUSTED_PROXY_HOPS`, with the demo's Redis keys under `DEMO_REDIS_PREFIX`; and `.github/workflows/ci.yml`, whose lint now fails on warnings. Found on the way and fixed first on its own branch: Task 53. Checked by hand: every scene through the API on the dev stack, and on the production file run locally (scene 1 in 37 s, scene 2 with a real worker restart, scene 3), public mode refusing another host. The README's "Deployment" is the setup guide. Not handled: a visitor who skips Cloudflare could choose the address the per-IP limits read (locking ports 80 and 443 to Cloudflare's ranges closes it); a run cut short by an API restart reads `running` until it expires, and the dashboard calls it stopped after 10 min; the dashboard was not checked in a browser by me (the extension was not connected).

**Acceptance Criteria:**

- [ ] A visitor can run each scene from the dashboard and see its verdict
- [x] A visitor cannot make the platform call any host but the mock receiver
- [x] Concurrent visitors cannot exceed the run lock, the quotas or the rate limit
- [ ] The receiver's outage switch and statistics and the worker's kill route cannot be reached from outside
- [ ] The suites run in CI on every push
