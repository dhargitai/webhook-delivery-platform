**Status:** Draft
**Date:** 2026-12-03
**Author:** David Hargitai
**Version:** 0.1

# Capacity profile under load (Task 50)

## 1. Context

In Task 30 a second worker made every lane slower while Postgres stayed near 100% CPU, yet `pg_stat_statements` put only about a third of a core in statement execution. Task 50 asks where the shared capacity goes, measured five ways:

1. Postgres's time outside statement execution (the first suspect: one WAL flush per ingest commit).
2. What a refused (`429`) ingest request costs.
3. The relay's poll.
4. The single worker, pinned near 100%.
5. How much deliveries parked on an open circuit, which go round through `retry.ready` (prefetch 5), slow other tenants' retries (left open by Task 48).

Then the first fix is chosen; it is Task 51.

## 2. Validity: read the attribution, not the latencies

Every profile run is **invalid** by the load test's own rules (the generator fell 0.9 to 1.9 s behind its schedule, against 250 ms allowed, and dropped victim sends), and so is a plain run of the same scenario on the same day:

| Run | Stack | Accepted/s | Generator lag | Victim drops | p99 other lanes | p99 hanging lane |
| --- | ----- | ---------- | ------------- | ------------ | --------------- | ---------------- |
| Run D (morning, README) | plain | 641.7 | 242 ms | 0 | 1.0 s | 1.9 s |
| R0 (afternoon) | plain, fresh volumes | 635 | 526 ms | 310 | 14.5 s | 39.3 s |
| P1 | instrumented | 570.6 | 952 ms | 8,906 | 44.5 s | 101.7 s |

The code under test was the same as Run D's. The host was not: during the afternoon the laptop (8 GB, Docker given 8 CPUs and about 4 GB) had 6.7 GB of its 7 GB swap in use, a load average near 8 with the stack idle, and `kernel_task` at about 60% of a core. The instrumentation added its own cost on top (section 4).

So the latency differences between runs are noise from the rig: P2, without the noisy tenant, was slower than P1. What the runs still show is **where time and CPU went** within each run: shares, wait states, call counts and queue occupancy. The conclusions below rest only on those.

## 3. Rig and runs

Apple M2, 8 GB; Docker Desktop with 8 CPUs and 3.8 GiB; the whole Compose stack, brokers, databases and generator on one machine. Each run is the Task 30 scenario (6 victims at 90 events/s, a noisy tenant trying 400/s at an endpoint that never answers, 120 s), started after `docker compose down -v` and with the queues drained between runs.

| Run | Workers | Change from the scenario | Measures |
| --- | ------- | ------------------------ | -------- |
| R0 | 1 | none, plain stack | the rig itself |
| P1 | 1 | none; CPU profiles of the API and the worker | costs 1, 3, 4 |
| P2 | 1 | `--noisy-rate 0` | cost 2 (against P1) |
| P3 | 1 | `--victim-fail 0.2` | cost 5 |
| P4 | 1 | `--victim-fail 0.2 --noisy-rate 0` | cost 5 (control) |
| P5 | 2 | none | the two-worker question |
| P6 | 1 | Postgres `synchronous_commit = off` (diagnostic, reset after the run) | cost 1 |

Raw data per run (load-test report, summary, statement totals) and the tools are in [`load-tests/2026-12-03-profile/`](load-tests/2026-12-03-profile/).

## 4. Method

- **Overlay.** `docker-compose.profile.yml` loads `pg_stat_statements`, turns on `track_io_timing` and `track_wal_io_timing`, names every client (`application_name`), and has the API and the worker write V8 CPU profiles. It runs Postgres under Docker's init.
- **Collector** (`tools/run.sh`), per run:
  - resets `pg_stat_statements`, then snapshots `pg_stat_wal`, `pg_stat_database`, `pg_stat_io`, `pg_stat_checkpointer` and per-process CPU ticks before and after;
  - samples `pg_stat_activity` at 10 Hz from a throwaway `postgres:17-alpine` container on the Compose network;
  - samples `docker stats` every 10 s, and queue depths every 5 s through the RabbitMQ management API.
- **Analysis.** `tools/analyze.py` writes `summary.json`. Wait samples are averaged into "backends in this state at any instant" over the load window. CPU profile time is grouped by package (the last `node_modules` segment) and by our own functions, inclusive.
- **A first series was discarded.** Its collector ran the sampler through `docker exec … sh -c psql` and stopped it by killing the shell. The orphaned `psql` was re-parented to the postmaster (PID 1 in the container), and when it died of SIGPIPE the postmaster took it for a crashed backend and reinitialised: every connection was dropped and every statistic reset, at the end of each run. Fixed by running Postgres under an init in the overlay (`ca6f07c`, reproduced before and after) and by sampling from a separate container. Every run of the second series checks the Postgres log for a crash-restart; none had one.
- **Instrumentation cost.** The sampler's own query took 5.1 s of P1's 66.8 s of statement time (8%). V8 profiling, `track_io_timing` and the collectors also cost CPU that was not measured apart; R0 against P1 bounds them together, on a degraded rig.
- **Unreliable, not used.** Per-process Postgres CPU: `pg.Pool` closes connections idle for 10 s, so the API's backends exited before the after-snapshot and took their CPU totals with them. Postgres's container CPU from `docker stats` is used instead.

## 5. Findings

Container CPU during P1's load, in % of one core: Postgres 112, worker 94, RabbitMQ 94, API 88, Mongo 56, load generator 45, dispatcher 42, mock receiver 34, Redis 24, relay 17. About 605% of 800%, before Docker's own overhead: the machine as a whole was saturated, and the two single-threaded Node services that matter most, the worker and the API, were each near one full core.

### 5.1 Postgres outside statements: not the WAL flush

| P1 (195 s window) | Value |
| ----------------- | ----- |
| Postgres CPU | about 1.1 cores |
| Statement execution | 66.8 s, 0.34 core (the sampler's 5.1 s included) |
| Commits | 1,598/s |
| WAL fsyncs | 156/s, 0.098 per commit (group commit about 10 per fsync), 2.0 ms each, 31% of wall time |
| API backends, on average at any instant | 1.96 in `LWLock:WALWrite`, 0.46 in `IO:WalSync`, 0.42 on CPU |

With `synchronous_commit = off` (P6) the fsyncs fell to 609 in the run and the WAL waits vanished (the API's backends averaged 0.7 active instead of 3.3), but **Postgres CPU stayed at 111%**. So the per-commit WAL flush costs ingest latency and holds API connections (2.4 of a 10-connection pool, on average), not Postgres CPU. Turning it off is not an option (an accepted event must be durable before the `202`); `commit_delay` is the knob if the wait itself matters.

The remaining ~0.75 core is **not attributed**. It is not statement execution and not the WAL; the likely cause is per-statement work outside the executor (every Kysely query is parsed and planned again, plus the wire protocol and transaction overhead, at about 1,600 top-level statements/s), but measuring it needs `pg_stat_statements.track_planning` or `perf`, which were not run.

Statement time in P1, by statement: `events` insert 56%, its tenant foreign-key check 12%, the dispatcher's subscription lookup 10%, the API-key lookup 10%, the sampler 8%, the worker's endpoint lookup 5%, the relay's poll 5%.

### 5.2 A refused request

- **Postgres:** every request, refused or not, looks up its API key first (`ApiKeyGuard` runs before the rate limit). P1 had 97,361 lookups for 68,470 inserts; the 28,891 extra match its 28,780 `429`s. At 0.067 ms each they cost 1.9 s, **about 3% of statement time**.
- **API CPU:** of the API's busy CPU, the two guards take 13.5% inclusive (the key lookup 4.7%, its hash check 1.6%, the Redis rate limiter 5.4%), and the exception filter, which every `429` goes through, 3.3%. With refused requests 30% of all requests, a refused request costs **an estimated 7% of the API's CPU**.
- The direct comparison (P1 against P2) was meant to measure this; the rig noise is larger than the effect.

### 5.3 The relay's poll

- 1,966 statements, 7.5 s: **11% of statement time** (the poll `SELECT` 2.4 ms on average, each `UPDATE … published_at` 10 to 25 ms).
- **52 events per poll on average**, against a batch of 200, so it polls at its interval rather than in full batches.
- It sits **idle in transaction 36% of the time**: the transaction, and its row locks on the batch, stay open across the broker publish and the wait for confirms (`KyselyOutboxStore.processBatch`).
- 17% of a core.

### 5.4 The single worker: pinned, and today's first bottleneck

The worker ran at 93 to 107% of a core in every run, and it was the first thing to give way: even without the noisy tenant (P2) every fresh lane backed up by thousands of jobs. Its busy CPU in P1 (179.6 s), inclusive and overlapping:

| Share | Where |
| ----- | ----- |
| 23.8% | `DeliveryAttempt.attempt` as a whole |
| ~9% | Redis: four round trips per job (breaker `allow` and `record`, limiter `acquire` and `release`) |
| ~9% | AMQP frame handling and dispatch |
| 9.8% | The HTTP `post`, of which a **new TCP connection and DNS lookup per delivery** about 7% |
| 7.8% | Mongo `insertOne` of the attempt |
| 7.8% | Garbage collection |
| ~7% | The Postgres endpoint lookup (Kysely and `pg`) |
| 5.3% | **Nest `debug` logging of every successful attempt**: the default logger has debug enabled |
| 2.1% | Signing |

### 5.5 `retry.ready` contention

| Run | Victims retry? | Noisy tenant? | `retry.ready` depth, mean (max) |
| --- | -------------- | ------------- | ------------------------------- |
| P1 | no | yes | 3,639 (6,766) |
| P3 | 20% of first attempts fail | yes | 6,511 (16,608) |
| P4 | 20% of first attempts fail | no | 2,679 (6,752) |

The noisy tenant's deliveries, parked every 5 s while its circuit is open, keep **a standing backlog of about 3,600 to 3,800 messages** in the shared `retry.ready` queue, which every tenant's retries pass through at 5 jobs at a time per worker. How late that makes other tenants' retries could not be isolated: with the worker pinned, first retries came round about 90 s late even in the control (P4), and thousands were still missing when the drain ended.

### 5.6 Two workers

P5 was no better than P1 (461 accepted/s, the generator 1.6 s behind): with the whole machine CPU-bound, a second worker container competes for the same cores. Whether the shared limit is Postgres, the API or the host could not be told apart on this rig.

## 6. Candidate fixes, ranked

1. **Park until the circuit reopens (chosen: Task 51).** Park a job deferred by an open circuit until the breaker's `openUntil`, rather than every 5 s. It removes most of the standing `retry.ready` backlog (5.5), the worker CPU spent re-parking the same jobs, and their broker traffic, and it targets isolation directly. It changes the locked "Denied delivery" parameter and the 40 s deferral budget.
2. **Less CPU per job in the worker.** Production log levels without `debug` (5.3%), one Redis script for the breaker and the limiter instead of four round trips (~9%), batched attempt inserts (7.8%), and a connection reused per pinned address rather than a new one per delivery (~7%, careful with the SSRF pinning).
3. **Cache API keys in the API.** A short-TTL in-memory cache: about 10% of statement time and 5% of the API's CPU, and a refused request becomes nearly free.
4. **Shorten the relay's transaction.** Mark rows published without holding the batch's locks across the broker round trip (needs care: a crash between publish and mark must still republish).
5. **Attribute Postgres's remaining ~0.75 core.** `track_planning` and `perf`; if it is planning, prepared statements in the hot queries.

Not measured, and why: the retry lateness other tenants pay (5.5) and the two-worker limit (5.6), both swamped by today's rig; a clean rerun of R0 is the precondition for either.
