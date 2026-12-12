#!/usr/bin/env python3
"""Single-run backup scheduler (simulation only).

Parses a YAML schedule, finds jobs whose trigger time falls inside the window
[--now, --now + --duration] (inclusive, minute resolution), simulates running
them against the files under --mount and prints JSON Lines events to stdout.
"""

import argparse
import datetime as dt
import json
import os
import re
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

DAY_NAMES = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
MOUNT_PREFIX = "mount://"


class ScheduleError(Exception):
    pass


# --------------------------------------------------------------------------- output

def emit(event):
    sys.stdout.write(json.dumps(event, separators=(",", ":"), ensure_ascii=False) + "\n")


def format_local(t):
    """ISO 8601 with seconds and a `Z` or `±HH:MM` offset."""
    offset = t.utcoffset()
    base = t.replace(tzinfo=None, microsecond=0).isoformat(timespec="seconds")
    if offset is None or offset == dt.timedelta(0):
        return base + "Z"
    total = int(offset.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    return "%s%s%02d:%02d" % (base, sign, total // 3600, (total % 3600) // 60)


# --------------------------------------------------------------------------- time parsing

def floor_minute(t):
    return t.replace(second=0, microsecond=0)


def parse_now(value):
    text = value.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        t = dt.datetime.fromisoformat(text)
    except ValueError as exc:
        raise ScheduleError("invalid --now value: %r" % value) from exc
    if t.tzinfo is None:
        t = t.replace(tzinfo=dt.timezone.utc)
    return floor_minute(t)


def parse_hhmm(value, job_id):
    if isinstance(value, bool):
        raise ScheduleError("job %r: invalid 'at' value %r" % (job_id, value))
    if isinstance(value, int):
        # YAML 1.1 parses unquoted 03:30 as a base-60 integer (210).
        hour, minute = divmod(value, 60)
    elif isinstance(value, dt.time):
        hour, minute = value.hour, value.minute
    else:
        m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*", str(value))
        if not m:
            raise ScheduleError("job %r: invalid 'at' time %r" % (job_id, value))
        hour, minute = int(m.group(1)), int(m.group(2))
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ScheduleError("job %r: invalid 'at' time %r" % (job_id, value))
    return hour, minute


def parse_once(value, tz, job_id):
    if isinstance(value, dt.datetime):
        t = value
    elif isinstance(value, dt.date):
        t = dt.datetime(value.year, value.month, value.day)
    else:
        text = str(value).strip()
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        try:
            t = dt.datetime.fromisoformat(text)
        except ValueError as exc:
            raise ScheduleError("job %r: invalid 'once' timestamp %r" % (job_id, value)) from exc
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return floor_minute(t)


# --------------------------------------------------------------------------- scheduling

def local_at(day, hour, minute, tz):
    return dt.datetime(day.year, day.month, day.day, hour, minute, tzinfo=tz)


def trigger_times(job, tz, start, end):
    """All trigger instants of `job` inside [start, end] (aware datetimes), ascending."""
    when = job.get("when") or {}
    if not isinstance(when, dict):
        raise ScheduleError("job %r: 'when' must be a mapping" % job["id"])
    kind = str(when.get("kind", "")).strip().lower()
    job_id = job["id"]
    results = []

    if kind == "once":
        if "at" not in when:
            raise ScheduleError("job %r: 'at' is required" % job_id)
        t = parse_once(when["at"], tz, job_id)
        if start <= t <= end:
            results.append(t)
        return kind, results

    if kind not in ("daily", "weekly"):
        raise ScheduleError("job %r: unknown kind %r" % (job_id, when.get("kind")))
    if "at" not in when:
        raise ScheduleError("job %r: 'at' is required" % job_id)
    hour, minute = parse_hhmm(when["at"], job_id)

    allowed = None
    if kind == "weekly":
        days = when.get("days") or []
        if isinstance(days, str):
            days = [days]
        allowed = set()
        for d in days:
            key = str(d).strip().lower()[:3]
            if key not in DAY_NAMES:
                raise ScheduleError("job %r: invalid day %r" % (job_id, d))
            allowed.add(DAY_NAMES[key])

    first = start.astimezone(tz).date() - dt.timedelta(days=1)
    last = end.astimezone(tz).date() + dt.timedelta(days=1)
    seen = set()
    day = first
    while day <= last:
        if allowed is None or day.weekday() in allowed:
            t = local_at(day, hour, minute, tz)
            key = t.astimezone(dt.timezone.utc)
            if start <= t <= end and key not in seen:
                seen.add(key)
                results.append(t)
        day += dt.timedelta(days=1)
    results.sort()
    return kind, results


# --------------------------------------------------------------------------- globbing

def glob_to_regex(pattern):
    i, n = 0, len(pattern)
    out = []
    while i < n:
        c = pattern[i]
        if c == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                j = i
                while j < n and pattern[j] == "*":
                    j += 1
                at_segment_start = i == 0 or pattern[i - 1] == "/"
                if at_segment_start and j < n and pattern[j] == "/":
                    out.append("(?:.*/)?")  # `**/` : zero or more directories
                    i = j + 1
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
            body = body.replace("\\", "\\\\")
            if body.startswith("^"):
                body = "\\" + body
            if negate:
                out.append("(?!/)[^" + body + "]")
            else:
                out.append("(?=[^/])[" + body + "]")
            i = j + 1
        else:
            out.append(re.escape(c))
            i += 1
    return re.compile("".join(out) + r"\Z", re.DOTALL)


def compile_patterns(patterns):
    return [(p, glob_to_regex(p)) for p in patterns]


def first_match(compiled, path):
    for raw, rx in compiled:
        if rx.match(path):
            return raw
    return None


# --------------------------------------------------------------------------- files

def resolve_source(source, mount):
    source = "" if source is None else str(source)
    if source.startswith(MOUNT_PREFIX):
        rel = source[len(MOUNT_PREFIX):]
    else:
        rel = source
    rel = rel.strip("/")
    return os.path.join(mount, rel) if rel else mount


def list_files(root):
    files = []
    if not os.path.isdir(root):
        return files
    for dirpath, dirnames, filenames in os.walk(root):
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            files.append(rel)
    files.sort()
    return files


# --------------------------------------------------------------------------- main

def load_schedule(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh)
    except OSError as exc:
        raise ScheduleError("cannot read schedule: %s" % exc) from exc
    except yaml.YAMLError as exc:
        raise ScheduleError("invalid YAML: %s" % exc) from exc
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ScheduleError("schedule must be a mapping")
    jobs = data.get("jobs") or []
    if not isinstance(jobs, list):
        raise ScheduleError("'jobs' must be a list")
    for idx, job in enumerate(jobs):
        if not isinstance(job, dict):
            raise ScheduleError("job #%d must be a mapping" % idx)
        if "id" not in job or job["id"] is None:
            raise ScheduleError("job #%d has no id" % idx)
        job["id"] = str(job["id"])
    return data, jobs


def is_enabled(job):
    value = job.get("enabled", True)
    if value is None:
        return True
    if isinstance(value, str):
        return value.strip().lower() not in ("false", "no", "off", "0")
    return bool(value)


def run(args):
    data, jobs = load_schedule(args.schedule)
    tz_name = data.get("timezone") or "UTC"
    tz_name = str(tz_name)
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ScheduleError("unknown timezone %r" % tz_name) from exc

    start = parse_now(args.now)
    if args.duration < 0:
        raise ScheduleError("--duration must be >= 0")
    end = floor_minute(start + dt.timedelta(hours=args.duration))

    # Validate and compute triggers before emitting anything.
    due = []
    for job in jobs:
        if not is_enabled(job):
            continue
        kind, times = trigger_times(job, tz, start, end)
        for t in times:
            due.append((job["id"], t, kind, job))
    due.sort(key=lambda item: (item[0], item[1]))

    emit({"event": "SCHEDULE_PARSED", "timezone": tz_name, "jobs_total": len(jobs)})

    for job_id, t, kind, job in due:
        excludes = job.get("exclude") or []
        if isinstance(excludes, str):
            excludes = [excludes]
        excludes = [str(p) for p in excludes]
        compiled = compile_patterns(excludes)

        emit({"event": "JOB_ELIGIBLE", "job_id": job_id, "kind": kind,
              "now_local": format_local(t.astimezone(tz))})
        emit({"event": "JOB_STARTED", "job_id": job_id, "exclude_count": len(excludes)})
        selected = excluded = 0
        for rel in list_files(resolve_source(job.get("source"), args.mount)):
            pattern = first_match(compiled, rel)
            if pattern is None:
                selected += 1
                emit({"event": "FILE_SELECTED", "job_id": job_id, "path": rel})
            else:
                excluded += 1
                emit({"event": "FILE_EXCLUDED", "job_id": job_id, "path": rel,
                      "pattern": pattern})
        emit({"event": "JOB_COMPLETED", "job_id": job_id, "selected": selected,
              "excluded": excluded})


def main(argv=None):
    parser = argparse.ArgumentParser(description="Simulated backup scheduler")
    parser.add_argument("--schedule", required=True, help="Path to YAML schedule file")
    parser.add_argument("--now", required=True, help="ISO-8601 wall clock, e.g. 2025-09-10T13:45:00Z")
    parser.add_argument("--duration", type=float, default=24.0,
                        help="Hours to simulate (inclusive). Default 24")
    parser.add_argument("--mount", default=".", help="Directory treated as mount:// root")
    args = parser.parse_args(argv)
    try:
        run(args)
    except ScheduleError as exc:
        sys.stderr.write("error: %s\n" % exc)
        return 2
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
