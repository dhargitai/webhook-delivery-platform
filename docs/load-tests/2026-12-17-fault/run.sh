#!/usr/bin/env bash
# Task 45's fault-injection run: loads the Compose stack with the fault-run
# command while stopping one of two workers every 15 s, then lets the command
# judge every delivery. Usage, from anywhere:
#   docs/load-tests/2026-12-17-fault/run.sh <label>
# Writes <label>.json (the report) and <label>.log (progress) next to itself,
# and exits with the run's code (1 on a failed verdict).
set -euo pipefail

label=${1:?usage: run.sh <label>}
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
cd "$root"

STOPS=10
INTERVAL_S=15
FIRST_STOP_AFTER_S=20

now() { node -e 'process.stdout.write(new Date().toISOString())'; }
say() { echo "[run.sh $(now)] $*" >&2; }

# Retries at 1000x (the whole 17.6 h schedule in about a minute), two workers.
export TIME_SCALE=1000 RETRY_MIN_DELAY_MS=20
docker compose up -d --build --scale worker=2 --wait
workers=()
while IFS= read -r id; do workers+=("$id"); done < <(docker compose ps -q worker)
if [ "${#workers[@]}" -ne 2 ]; then
  say "expected 2 workers, found ${#workers[@]}"
  exit 1
fi

# The stop times are taken on this host and the attempt times in the workers,
# so record how far apart the two clocks are.
host_ms=$(node -e 'process.stdout.write(String(Date.now()))')
worker_ms=$(docker exec "${workers[0]}" node -e 'process.stdout.write(String(Date.now()))')
say "worker clock minus host clock: $((worker_ms - host_ms)) ms (includes the exec's own delay)"

# A fresh stop log, so a "done" from an earlier run cannot end this one.
rm -rf .fault-run
mkdir .fault-run
stops=.fault-run/stops.log
: > "$stops"

# --no-deps: the stack is up, and `run` must not touch the worker scale.
docker compose run --rm --no-deps fault-run --label "$label" \
  > "$here/$label.json" 2> >(tee "$here/$label.log" >&2) &
run=$!

wait_healthy() {
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$1")" = healthy ] && return 0
    sleep 1
  done
  say "worker $1 did not come back healthy"
  return 1
}

sleep "$FIRST_STOP_AFTER_S"
for i in $(seq 1 "$STOPS"); do
  worker=${workers[$(((i - 1) % 2))]}
  # Each stop is logged as the window from issuing it to its command
  # returning: the signal lands somewhere in it, and `docker kill` can return
  # seconds after the worker is already dead.
  from=$(now)
  if [ $((i % 3)) -eq 0 ]; then
    # Graceful: the worker finishes and acks what it holds.
    signal=SIGTERM
    docker stop -t 30 "$worker" > /dev/null
  else
    # A crash: every job it held unacked is redelivered.
    signal=SIGKILL
    docker kill -s KILL "$worker" > /dev/null
  fi
  to=$(now)
  echo "$from $to $signal" >> "$stops"
  say "stop $i: $signal ${worker:0:12} ($from to $to)"
  docker start "$worker" > /dev/null
  wait_healthy "$worker"
  [ "$i" -lt "$STOPS" ] && sleep "$INTERVAL_S"
done
echo done >> "$stops"
say "all $STOPS stops made; waiting for the run's verdict"

wait "$run"
