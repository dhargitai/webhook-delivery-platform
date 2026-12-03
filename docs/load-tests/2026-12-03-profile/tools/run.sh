#!/usr/bin/env bash
# Task 50 profile runs, second collector. Usage (from anywhere; the stack must be up with docker-compose.profile.yml):
#   run.sh <label> [--cpu-prof] [-- load-test flags...]
# Writes everything to $OUT/<label>/. Needs the stack up with the overlay.
set -euo pipefail
cd "$(dirname "$0")/../../../.."

# Results go outside the repository unless OUT says otherwise.
OUT=${OUT:-${TMPDIR:-/tmp}/wdp-profile}
DC=(docker compose -f docker-compose.yml -f docker-compose.profile.yml)
label=$1; shift
cpu_prof=0
if [[ "${1:-}" == "--cpu-prof" ]]; then cpu_prof=1; shift; fi
[[ "${1:-}" == "--" ]] && shift
dir=$OUT/$label
mkdir -p "$dir"
sampler=wdp-sampler-$label

psql_() { "${DC[@]}" exec -T postgres psql -U wdp -d wdp -At -F $'\t' "$@"; }

# The management API answers without starting an Erlang VM, unlike rabbitmqctl.
queue_depths() {
  curl -s -u guest:guest 'http://localhost:15672/api/queues?columns=name,messages'
}

settle() {
  for _ in $(seq 1 60); do
    local n
    n=$(queue_depths | python3 -I -c 'import json,sys; print(sum(q.get("messages") or 0 for q in json.load(sys.stdin) if "fresh.shard" in q["name"] or "retry.ready" in q["name"]))')
    [[ "$n" == "0" ]] && return 0
    sleep 2
  done
  echo "warning: queues not empty before $label" >&2
}

snapshot() { # $1 = before|after
  psql_ -c "SELECT now(), * FROM pg_stat_wal" >"$dir/wal-$1.tsv"
  psql_ -c "SELECT now(), xact_commit, xact_rollback, blks_read, blks_hit, tup_inserted, tup_updated, tup_deleted, tup_returned, tup_fetched FROM pg_stat_database WHERE datname = 'wdp'" >"$dir/db-$1.tsv"
  psql_ -c "SELECT now(), * FROM pg_stat_checkpointer" >"$dir/checkpointer-$1.tsv"
  psql_ -c "SELECT backend_type, object, context, reads, read_time, writes, write_time, extends, fsyncs, fsync_time FROM pg_stat_io" >"$dir/io-$1.tsv"
  "${DC[@]}" exec -T postgres sh -c 'for p in /proc/[0-9]*; do s=$(cat $p/stat 2>/dev/null) || continue; set -- $(echo "$s" | sed "s/^.*) //"); echo "${p#/proc/}	$(( ${12} + ${13} ))	$(tr "\0" " " < $p/cmdline)"; done' >"$dir/proc-$1.tsv"
  psql_ -c "SELECT pid, backend_type, application_name FROM pg_stat_activity" >"$dir/activity-$1.tsv"
}

settle
if (( cpu_prof )); then
  "${DC[@]}" restart api worker >/dev/null 2>&1
  "${DC[@]}" up -d --wait api worker >/dev/null 2>&1
fi

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
psql_ -c "SELECT pg_stat_statements_reset()" >/dev/null
snapshot before

# The wait sampler runs in its own container on the Compose network, so it is
# never a child of anything in the Postgres container. 2400 passes at 10 Hz
# cover setup, 120 s of load and the drain; it is removed at the end anyway.
docker run --rm -i --name "$sampler" --network wdp_default -e PGPASSWORD=wdp \
  postgres:17-alpine psql -h postgres -U wdp -d wdp -At -F $'\t' >"$dir/waits.tsv" 2>"$dir/waits.err" <<'SQL' &
SET application_name = 'sampler';
SELECT clock_timestamp(), backend_type, application_name, state, coalesce(wait_event_type, 'CPU'), coalesce(wait_event, '')
FROM pg_stat_activity
WHERE pid <> pg_backend_pid() AND (state IS NULL OR state <> 'idle')
  AND backend_type NOT IN ('archiver', 'logical replication launcher')
\watch i=0.1 c=2400
SQL
waits_pid=$!
( while true; do
    docker stats --no-stream --format '{{.Name}}	{{.CPUPerc}}	{{.MemUsage}}' | sed "s/^/$(date +%s)	/"
    sleep 10
  done ) >"$dir/docker-stats.tsv" 2>/dev/null &
stats_pid=$!
( while true; do
    printf '%s\t%s\n' "$(date +%s)" "$(queue_depths)"
    sleep 5
  done ) >"$dir/queues.jsonl" 2>/dev/null &
queues_pid=$!

set +e
"${DC[@]}" run --rm load-test --label "$label" "$@" >"$dir/report.json" 2>"$dir/report.txt"
status=$?
set -e

kill "$stats_pid" "$queues_pid" 2>/dev/null || true
docker rm -f "$sampler" >/dev/null 2>&1 || true
wait 2>/dev/null || true

snapshot after
psql_ -c "SELECT calls, round(total_exec_time::numeric, 1), round(mean_exec_time::numeric, 3), rows, toplevel, regexp_replace(left(query, 300), '\s+', ' ', 'g') FROM pg_stat_statements ORDER BY total_exec_time DESC" >"$dir/statements.tsv"
# A crash-restart would reset the statistics; the run is void if one happened.
"${DC[@]}" logs postgres --since "$started" 2>&1 | grep -E "terminated by signal|reinitializing" >"$dir/pg-crashes.txt" || true

if (( cpu_prof )); then
  "${DC[@]}" stop api worker >/dev/null 2>&1
  mkdir -p "$dir/cpuprofiles"
  for svc in api worker; do
    latest=$(ls -t .profiles/$svc/*.cpuprofile | head -1)
    cp "$latest" "$dir/cpuprofiles/$svc.cpuprofile"
  done
  "${DC[@]}" up -d --wait api worker >/dev/null 2>&1
fi

echo "$label done (load-test exit $status, postgres crashes: $(wc -l <"$dir/pg-crashes.txt" | tr -d ' '))"
