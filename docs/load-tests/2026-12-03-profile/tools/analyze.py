"""Summarise Task 50 profile run directories (written by run.sh) into summary.json.

Usage: python3 -I analyze.py <run dir> [...]
"""
import collections
import csv
import datetime as dt
import json
import pathlib
import re
import sys

CLK_TCK = 100


def tsv(path):
    p = pathlib.Path(path)
    if not p.exists():
        return []
    return [line.split("\t") for line in p.read_text().splitlines() if line.strip()]


def load_window(d):
    r = json.loads((d / "report.json").read_text())
    start = dt.datetime.fromisoformat(r["run"]["startedAt"].replace("Z", "+00:00"))
    end = start + dt.timedelta(seconds=r["run"]["durationSeconds"])
    return r, start, end


def parse_pg_ts(s):
    s = s.strip()
    s = re.sub(r"\+00$", "+00:00", s)
    return dt.datetime.fromisoformat(s)


def docker_cpu(d, start, end):
    cpu = collections.defaultdict(list)
    for row in tsv(d / "docker-stats.tsv"):
        if len(row) < 3:
            continue
        t = dt.datetime.fromtimestamp(int(row[0]), dt.timezone.utc)
        if not (start <= t <= end):
            continue
        name = re.sub(r"^wdp-|-\d+$", "", row[1])
        if row[1].startswith("wdp-worker-"):
            name = row[1].replace("wdp-", "")
        try:
            cpu[name].append(float(row[2].rstrip("%")))
        except ValueError:
            pass
    return {k: round(sum(v) / len(v), 1) for k, v in sorted(cpu.items()) if v}


def waits(d, start, end):
    """Share of sampled non-idle backend time, by client and by state/wait."""
    by_app = collections.Counter()
    by_wait = collections.Counter()
    by_app_wait = collections.Counter()
    samples = set()
    for row in tsv(d / "waits.tsv"):
        if len(row) < 6:
            continue
        try:
            t = parse_pg_ts(row[0])
        except ValueError:
            continue
        if not (start <= t <= end):
            continue
        samples.add(row[0][:21])  # one \watch pass shares a timestamp to 0.1 s
        btype, app, state, wtype, wevent = row[1], row[2] or row[1], row[3], row[4], row[5]
        if btype == "client backend" and state == "idle in transaction":
            key = "idle in transaction"
        elif wtype == "CPU":
            key = "CPU (no wait)"
        else:
            key = f"{wtype}:{wevent}"
        by_app[app] += 1
        by_wait[key] += 1
        by_app_wait[(app, key)] += 1
    n = max(len(samples), 1)
    # Average number of backends in each state at any instant.
    return {
        "samples": len(samples),
        "by_wait": {k: round(v / n, 2) for k, v in by_wait.most_common(15)},
        "by_app": {k: round(v / n, 2) for k, v in by_app.most_common()},
        "by_app_wait": {f"{a} | {w}": round(v / n, 2) for (a, w), v in by_app_wait.most_common(25)},
    }


def first_row(path):
    rows = tsv(path)
    return rows[0] if rows else None


def wal(d, seconds):
    b, a = first_row(d / "wal-before.tsv"), first_row(d / "wal-after.tsv")
    db_b, db_a = first_row(d / "db-before.tsv"), first_row(d / "db-after.tsv")
    if not (b and a and db_b and db_a):
        return {}
    # pg_stat_wal (17): now, wal_records, wal_fpi, wal_bytes, wal_buffers_full,
    # wal_write, wal_sync, wal_write_time, wal_sync_time, stats_reset
    f = lambda i: float(a[i]) - float(b[i])
    commits = float(db_a[1]) - float(db_b[1])
    span = (parse_pg_ts(a[0]) - parse_pg_ts(b[0])).total_seconds()
    return {
        "span_s": round(span, 1),
        "commits": int(commits),
        "commits_per_s": round(commits / span, 1),
        "wal_mb": round(f(3) / 1e6, 1),
        "wal_writes": int(f(5)),
        "wal_syncs": int(f(6)),
        "syncs_per_commit": round(f(6) / commits, 3) if commits else None,
        "wal_write_ms": round(f(7), 0),
        "wal_sync_ms": round(f(8), 0),
        "sync_ms_per_s": round(f(8) / span, 1),
        "mean_sync_ms": round(f(8) / f(6), 3) if f(6) else None,
        "fpi": int(f(2)),
    }


def pg_proc_cpu(d):
    """CPU seconds per Postgres process kind (client backends by application)."""
    before = {r[0]: int(r[1]) for r in tsv(d / "proc-before.tsv") if len(r) >= 2 and r[1].isdigit()}
    apps = {r[0]: (r[1], r[2]) for r in tsv(d / "activity-after.tsv") if len(r) >= 3}
    out = collections.Counter()
    for r in tsv(d / "proc-after.tsv"):
        if len(r) < 3 or not r[1].isdigit():
            continue
        pid, ticks, cmd = r[0], int(r[1]), r[2]
        delta = ticks - before.get(pid, 0)
        if delta <= 0:
            continue
        if pid in apps:
            btype, app = apps[pid]
            kind = f"client: {app}" if btype == "client backend" else btype
        elif cmd.startswith("postgres: "):
            kind = "gone: " + re.sub(r"\s+", " ", cmd[10:40]).strip()
        else:
            kind = cmd.split(" ")[0] or "?"
        out[kind] += delta / CLK_TCK
    return {k: round(v, 1) for k, v in out.most_common()}


def statements(d, top=15):
    rows = tsv(d / "statements.tsv")
    total = sum(float(r[1]) for r in rows if len(r) >= 6 and r[4] == "t")
    out = []
    for r in rows[:top]:
        if len(r) < 6:
            continue
        out.append({
            "calls": int(r[0]), "total_ms": float(r[1]), "mean_ms": float(r[2]),
            "share": round(float(r[1]) / total, 3) if total else None,
            "top": r[4], "query": r[5][:140],
        })
    return {"toplevel_total_s": round(total / 1000, 1), "top": out}


def queues(d, start, end, pattern):
    series = collections.defaultdict(list)
    path = d / "queues.jsonl"
    if not path.exists():
        return {}
    for line in path.read_text().splitlines():
        ts, _, body = line.partition("\t")
        try:
            t = dt.datetime.fromtimestamp(int(ts), dt.timezone.utc)
            rows = json.loads(body)
        except ValueError:
            continue
        if not (start <= t <= end + dt.timedelta(seconds=60)):
            continue
        for q in rows:
            if re.search(pattern, q["name"]):
                series[q["name"]].append(q.get("messages") or 0)
    return {q: {"max": max(v), "mean": round(sum(v) / len(v), 1)} for q, v in series.items() if v and max(v) > 0}


def cpu_profile(path, top=25):
    prof = json.loads(pathlib.Path(path).read_text())
    nodes = {n["id"]: n for n in prof["nodes"]}
    parent = {}
    for n in prof["nodes"]:
        for c in n.get("children", []):
            parent[c] = n["id"]
    deltas = prof["timeDeltas"]
    self_us = collections.Counter()
    for sid, delta in zip(prof["samples"], deltas):
        self_us[sid] += delta
    total = sum(self_us.values())

    def area(n):
        cf = n["callFrame"]
        url, fn = cf.get("url", ""), cf.get("functionName", "")
        if fn in ("(idle)",):
            return "(idle)"
        if fn in ("(garbage collector)",):
            return "(gc)"
        if fn in ("(program)",):
            return "(program)"
        # Bun stores packages under node_modules/.bun/<pkg>@<ver>/node_modules/<pkg>,
        # so the package is the last node_modules segment.
        m = re.findall(r"node_modules/((?:@[^/]+/)?[^/]+)", url)
        if m:
            return m[-1]
        if "/libs/" in url:
            return "wdp:" + url.split("/libs/")[1].split("/")[0]
        if "/apps/" in url:
            return "wdp:app"
        if url.startswith("node:"):
            return url
        return "(native/other)" if not url else url

    by_area = collections.Counter()
    by_fn = collections.Counter()
    # Inclusive time by our own functions and by notable library entry points.
    incl = collections.Counter()
    for sid, us in self_us.items():
        n = nodes[sid]
        by_area[area(n)] += us
        cf = n["callFrame"]
        by_fn[f'{cf.get("functionName") or "(anon)"} {area(n)}'] += us
        seen = set()
        cur = sid
        while cur is not None:
            cn = nodes[cur]
            a = area(cn)
            name = cn["callFrame"].get("functionName") or "(anon)"
            key = f"{a} :: {name}"
            if a.startswith("wdp:") and key not in seen:
                incl[key] += us
                seen.add(key)
            cur = parent.get(cur)
    busy = total - by_area.get("(idle)", 0)
    pct = lambda us, base: round(100 * us / base, 1) if base else 0
    return {
        "span_s": round(total / 1e6, 1),
        "busy_s": round(busy / 1e6, 1),
        "busy_share": pct(busy, total),
        "self_by_area_pct_of_busy": {k: pct(v, busy) for k, v in by_area.most_common(top) if k != "(idle)"},
        "self_top_functions_pct_of_busy": {k: pct(v, busy) for k, v in by_fn.most_common(top + 5) if not k.startswith("(idle)")},
        "inclusive_wdp_pct_of_busy": {k: pct(v, busy) for k, v in incl.most_common(top)},
    }


def summary(d):
    d = pathlib.Path(d)
    r, start, end = load_window(d)
    out = {
        "label": r["run"]["label"],
        "pg_crashes": (d / "pg-crashes.txt").read_text().strip() if (d / "pg-crashes.txt").exists() else None,
        "verdict": r["verdict"],
        "acceptedPerSecond": r["acceptedPerSecond"],
        "noisyRateLimited": r["noisyRateLimited"],
        "generatorMaxLagMs": r["generatorMaxLagMs"],
        "victimDropped": r["victimDropped"],
        "failed": r["failed"],
        "missing": r["missing"],
        "hangingLane": r["hangingLane"],
        "otherLanes": r["otherLanes"],
        "retries": r.get("retries"),
        "docker_cpu_pct_during_load": docker_cpu(d, start, end),
        "waits": waits(d, start, end),
        "wal": wal(d, r["run"]["durationSeconds"]),
        "pg_cpu_s_by_process": pg_proc_cpu(d),
        "statements": statements(d),
        "queues_retry": queues(d, start, end, r"retry\.ready|retry\.park"),
        "queues_lanes": queues(d, start, end, r"fresh\.shard"),
    }
    for svc in ("api", "worker"):
        p = d / "cpuprofiles" / f"{svc}.cpuprofile"
        if p.exists():
            out[f"cpuprofile_{svc}"] = cpu_profile(p)
    return out


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        s = summary(arg)
        out = pathlib.Path(arg) / "summary.json"
        out.write_text(json.dumps(s, indent=2))
        print(json.dumps(s, indent=2))
