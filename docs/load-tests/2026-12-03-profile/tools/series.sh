#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/../../../.."
P="$(cd "$(dirname "$0")" && pwd)"
DC=(docker compose -f docker-compose.yml -f docker-compose.profile.yml)
pg() { "${DC[@]}" exec -T postgres psql -U wdp -d wdp -Atc "$1"; }
echo "start $(date)"
$P/run.sh p1-baseline --cpu-prof
$P/run.sh p2-no-noisy -- --noisy-rate 0
$P/run.sh p3-victim-fail -- --victim-fail 0.2
$P/run.sh p4-victim-fail-no-noisy -- --victim-fail 0.2 --noisy-rate 0
pg "ALTER SYSTEM SET synchronous_commit = off" >/dev/null && pg "SELECT pg_reload_conf()" >/dev/null && echo "synchronous_commit: $(pg 'SHOW synchronous_commit')"
$P/run.sh p6-async-commit
pg "ALTER SYSTEM RESET synchronous_commit" >/dev/null && pg "SELECT pg_reload_conf()" >/dev/null && echo "synchronous_commit: $(pg 'SHOW synchronous_commit')"
"${DC[@]}" up -d --scale worker=2 --wait >/dev/null 2>&1 && echo "workers: $("${DC[@]}" ps -q worker | wc -l | tr -d ' ')"
$P/run.sh p5-two-workers
"${DC[@]}" up -d --scale worker=1 --wait >/dev/null 2>&1 && echo "workers: $("${DC[@]}" ps -q worker | wc -l | tr -d ' ')"
echo "end $(date)"
