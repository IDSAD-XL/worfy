#!/usr/bin/env python3
"""Single-run backup scheduler (simulation only).

Parses a YAML schedule, finds jobs whose trigger time falls inside
[--now, --now + --duration] (inclusive, minute resolution), simulates running
them against the files under --mount, and writes JSON Lines events to stdout.
"""

import argparse
import datetime as dt
import json
import math
import os
import re
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
MOUNT_PREFIX = "mount://"


class ScheduleError(Exception):
    pass


# --------------------------------------------------------------------------- #
# Output
# --------------------------------------------------------------------------- #

def emit(event):
    sys.stdout.write(json.dumps(event, separators=(",", ":"), ensure_ascii=False) + "\n")


# --------------------------------------------------------------------------- #
# Time helpers
# --------------------------------------------------------------------------- #

def floor_minute(t):
    return t.replace(second=0, microsecond=0)


def parse_iso(value):
    s = str(value).strip()
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    try:
        return dt.datetime.fromisoformat(s)
    except ValueError as exc:
        raise ScheduleError(f"invalid ISO-8601 timestamp: {value!r}") from exc


def format_local(t):
    """ISO-8601 with 'Z' for zero offset, otherwise ±HH:MM."""
    off = t.utcoffset()
    base = t.replace(tzinfo=None).isoformat(timespec="seconds")
    if off is None or off == dt.timedelta(0):
        return base + "Z"
    total = int(off.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    return f"{base}{sign}{total // 3600:02d}:{(total % 3600) // 60:02d}"


def parse_hhmm(value, job_id):
    # PyYAML (YAML 1.1) parses unquoted 03:30 as the sexagesimal int 210.
    if isinstance(value, bool):
        raise ScheduleError(f"job {job_id!r}: invalid 'at' time {value!r}")
    if isinstance(value, int):
        h, m = divmod(value, 60)
    elif isinstance(value, dt.time):
        h, m = value.hour, value.minute
    else:
        mt = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*", str(value))
        if not mt:
            raise ScheduleError(f"job {job_id!r}: invalid 'at' time {value!r}")
        h, m = int(mt.group(1)), int(mt.group(2))
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ScheduleError(f"job {job_id!r}: invalid 'at' time {value!r}")
    return h, m


def local_to_utc(naive, tz):
    return naive.replace(tzinfo=tz).astimezone(dt.timezone.utc)


# --------------------------------------------------------------------------- #
# Glob matching
# --------------------------------------------------------------------------- #

def glob_to_regex(pattern):
    i, n = 0, len(pattern)
    out = []
    while i < n:
        c = pattern[i]
        if c == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                # '**'
                j = i + 2
                at_seg_start = i == 0 or pattern[i - 1] == "/"
                if at_seg_start and j < n and pattern[j] == "/":
                    out.append("(?:.*/)?")  # zero or more directories
                    i = j + 1
                elif at_seg_start and j == n and i > 0:
                    # trailing '/**': everything below (the '/' was already emitted)
                    out.append(".*")
                    i = j
                else:
                    out.append(".*")
                    i = j
            else:
                out.append("[^/]*")
                i += 1
        elif c == "?":
            out.append("[^/]")
            i += 1
        elif c == "[":
            j = i + 1
            if j < n and pattern[j] in "!^":
                j += 1
            if j < n and pattern[j] == "]":
                j += 1
            while j < n and pattern[j] != "]":
                j += 1
            if j >= n:
                out.append(re.escape(c))
                i += 1
                continue
            body = pattern[i + 1:j]
            negate = body[:1] in ("!", "^")
            if negate:
                body = body[1:]
            body = body.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
            if negate:
                out.append(f"[^/{body}]")
            else:
                out.append(f"(?!/)[{body}]")
            i = j + 1
        else:
            out.append(re.escape(c))
            i += 1
    return re.compile("".join(out), re.DOTALL)


# --------------------------------------------------------------------------- #
# Schedule parsing
# --------------------------------------------------------------------------- #

def load_schedule(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh)
    except OSError as exc:
        raise ScheduleError(f"cannot read schedule: {exc}") from exc
    except yaml.YAMLError as exc:
        raise ScheduleError(f"invalid YAML: {exc}") from exc
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ScheduleError("schedule root must be a mapping")

    tz_name = data.get("timezone")
    if tz_name is None:
        tz_name = "UTC"
    tz_name = str(tz_name)
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ScheduleError(f"unknown timezone: {tz_name!r}") from exc

    jobs = data.get("jobs") or []
    if not isinstance(jobs, list):
        raise ScheduleError("'jobs' must be a list")
    for job in jobs:
        if not isinstance(job, dict):
            raise ScheduleError("each job must be a mapping")
        if job.get("id") is None:
            raise ScheduleError("each job needs an 'id'")
    return tz_name, tz, jobs


def is_enabled(job):
    val = job.get("enabled", True)
    if val is None:
        return True
    if isinstance(val, str):
        return val.strip().lower() not in ("false", "no", "off", "0")
    return bool(val)


def job_triggers(job, tz, start_utc, end_utc):
    """Return all trigger datetimes (UTC, minute-floored) inside [start, end]."""
    job_id = str(job["id"])
    when = job.get("when") or {}
    if not isinstance(when, dict):
        raise ScheduleError(f"job {job_id!r}: 'when' must be a mapping")
    kind = str(when.get("kind", "")).strip().lower()
    at = when.get("at")
    if at is None:
        raise ScheduleError(f"job {job_id!r}: missing 'when.at'")

    triggers = []
    if kind == "once":
        if isinstance(at, dt.datetime):
            t = at
        elif isinstance(at, dt.date):
            t = dt.datetime(at.year, at.month, at.day)
        else:
            t = parse_iso(at)
        if t.tzinfo is None:
            t = t.replace(tzinfo=tz)
        t = floor_minute(t.astimezone(dt.timezone.utc))
        if start_utc <= t <= end_utc:
            triggers.append(t)
        return kind, triggers

    if kind not in ("daily", "weekly"):
        raise ScheduleError(f"job {job_id!r}: unknown kind {kind!r}")

    h, m = parse_hhmm(at, job_id)
    allowed = None
    if kind == "weekly":
        days = when.get("days") or []
        if isinstance(days, str):
            days = [days]
        allowed = set()
        for d in days:
            key = str(d).strip().lower()[:3]
            if key not in DAY_NAMES:
                raise ScheduleError(f"job {job_id!r}: invalid day {d!r}")
            allowed.add(DAY_NAMES.index(key))

    day = start_utc.astimezone(tz).date() - dt.timedelta(days=1)
    last = end_utc.astimezone(tz).date() + dt.timedelta(days=1)
    seen = set()
    while day <= last:
        if allowed is None or day.weekday() in allowed:
            t = local_to_utc(dt.datetime(day.year, day.month, day.day, h, m), tz)
            if start_utc <= t <= end_utc and t not in seen:
                seen.add(t)
                triggers.append(t)
        day += dt.timedelta(days=1)
    return kind, triggers


# --------------------------------------------------------------------------- #
# File walking
# --------------------------------------------------------------------------- #

def resolve_source(source, mount):
    src = "" if source is None else str(source)
    if src.startswith(MOUNT_PREFIX):
        rel = src[len(MOUNT_PREFIX):].strip("/")
        return os.path.join(mount, rel) if rel else mount
    if src == "":
        return mount
    return src


def list_files(root):
    files = []
    if not os.path.isdir(root):
        return files
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            files.append(rel)
    files.sort()
    return files


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #

def compile_excludes(job):
    patterns = job.get("exclude") or []
    if isinstance(patterns, str):
        patterns = [patterns]
    out = []
    for p in patterns:
        p = str(p)
        try:
            out.append((p, glob_to_regex(p)))
        except re.error as exc:
            raise ScheduleError(f"job {job['id']!r}: invalid exclude pattern {p!r}: {exc}") from exc
    return out


def run_job(job, mount):
    job_id = str(job["id"])
    compiled = compile_excludes(job)
    patterns = [p for p, _ in compiled]

    emit({"event": "JOB_STARTED", "job_id": job_id, "exclude_count": len(patterns)})
    selected = excluded = 0
    for rel in list_files(resolve_source(job.get("source", MOUNT_PREFIX), mount)):
        match = next((p for p, rx in compiled if rx.fullmatch(rel)), None)
        if match is not None:
            excluded += 1
            emit({"event": "FILE_EXCLUDED", "job_id": job_id, "path": rel, "pattern": match})
        else:
            selected += 1
            emit({"event": "FILE_SELECTED", "job_id": job_id, "path": rel})
    emit({"event": "JOB_COMPLETED", "job_id": job_id,
          "selected": selected, "excluded": excluded})


def main(argv=None):
    ap = argparse.ArgumentParser(description="Simulated backup scheduler")
    ap.add_argument("--schedule", required=True, help="Path to YAML schedule file")
    ap.add_argument("--now", required=True, help="Wall clock, ISO-8601 / RFC 3339")
    ap.add_argument("--duration", type=float, default=24.0,
                    help="Hours to simulate (inclusive), default 24")
    ap.add_argument("--mount", default=".", help="Directory treated as mount:// root")
    args = ap.parse_args(argv)

    try:
        if not math.isfinite(args.duration) or args.duration < 0:
            raise ScheduleError("--duration must be a non-negative number")
        tz_name, tz, jobs = load_schedule(args.schedule)

        now = parse_iso(args.now)
        if now.tzinfo is None:
            now = now.replace(tzinfo=tz)
        start_utc = floor_minute(now.astimezone(dt.timezone.utc))
        end_utc = floor_minute(start_utc + dt.timedelta(hours=args.duration))

        due = []  # (trigger_utc, job_id, kind, job)
        for job in jobs:
            if not is_enabled(job):
                continue
            kind, triggers = job_triggers(job, tz, start_utc, end_utc)
            compile_excludes(job)  # validate patterns before any output
            if triggers:
                due.append((min(triggers), str(job["id"]), kind, job))
    except ScheduleError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    emit({"event": "SCHEDULE_PARSED", "timezone": tz_name, "jobs_total": len(jobs)})

    due.sort(key=lambda d: (d[1], d[0]))
    for t, job_id, kind, job in due:
        emit({"event": "JOB_ELIGIBLE", "job_id": job_id, "kind": kind,
              "now_local": format_local(t.astimezone(tz))})
        run_job(job, args.mount)
    return 0


if __name__ == "__main__":
    sys.exit(main())
