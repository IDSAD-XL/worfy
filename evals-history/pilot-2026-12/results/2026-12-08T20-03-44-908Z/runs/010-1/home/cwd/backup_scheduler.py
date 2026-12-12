#!/usr/bin/env python3
"""Single-run backup scheduler (simulation only).

Reads a YAML schedule, determines which jobs are due in the window
[--now, --now + --duration] (inclusive, minute resolution), simulates running
them by walking the source tree and applying exclusion globs, and writes an
event history as JSON Lines to stdout.
"""

import argparse
import datetime as dt
import json
import os
import re
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

WEEKDAYS = {
    "mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6,
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
    "friday": 4, "saturday": 5, "sunday": 6,
}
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


def load_tz(name):
    try:
        return ZoneInfo(str(name))
    except (ZoneInfoNotFoundError, ValueError, TypeError) as exc:
        raise ScheduleError(f"unknown timezone: {name!r}") from exc


def parse_now(value, tz):
    s = value.strip()
    if s.endswith(("z", "Z")):
        s = s[:-1] + "+00:00"
    try:
        t = dt.datetime.fromisoformat(s)
    except ValueError as exc:
        raise ScheduleError(f"invalid --now timestamp: {value!r}") from exc
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return floor_minute(t.astimezone(dt.timezone.utc))


def format_local(t_utc, tz):
    local = t_utc.astimezone(tz)
    s = local.isoformat(timespec="seconds")
    if s.endswith("+00:00"):
        s = s[:-6] + "Z"
    return s


def parse_hhmm(value):
    """Parse an HH:MM time. Handles PyYAML's sexagesimal int parsing of 03:30."""
    if isinstance(value, bool):
        raise ScheduleError(f"invalid 'at' time: {value!r}")
    if isinstance(value, int):
        # YAML 1.1 sexagesimal: 03:30 -> 210 (minutes)
        h, m = divmod(value, 60)
        if not (0 <= h <= 23):
            raise ScheduleError(f"invalid 'at' time: {value!r}")
        return dt.time(h, m)
    if isinstance(value, dt.time):
        return value.replace(second=0, microsecond=0, tzinfo=None)
    if not isinstance(value, str):
        raise ScheduleError(f"invalid 'at' time: {value!r}")
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*", value)
    if not m:
        raise ScheduleError(f"invalid 'at' time: {value!r}")
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 23 or mi > 59:
        raise ScheduleError(f"invalid 'at' time: {value!r}")
    return dt.time(h, mi)


def local_to_utc(naive_local, tz):
    return naive_local.replace(tzinfo=tz).astimezone(dt.timezone.utc)


def parse_once(value, tz):
    if isinstance(value, dt.datetime):
        t = value
    elif isinstance(value, dt.date):
        t = dt.datetime(value.year, value.month, value.day)
    elif isinstance(value, str):
        s = value.strip()
        if s.endswith(("z", "Z")):
            s = s[:-1] + "+00:00"
        try:
            t = dt.datetime.fromisoformat(s)
        except ValueError as exc:
            raise ScheduleError(f"invalid 'once' timestamp: {value!r}") from exc
    else:
        raise ScheduleError(f"invalid 'once' timestamp: {value!r}")
    t = t.replace(second=0, microsecond=0)
    if t.tzinfo is None:
        return local_to_utc(t, tz)
    return t.astimezone(dt.timezone.utc)


def parse_days(days):
    if days is None:
        raise ScheduleError("weekly job requires 'days'")
    if isinstance(days, str):
        days = [d for d in re.split(r"[,\s]+", days) if d]
    if not isinstance(days, list):
        raise ScheduleError(f"invalid 'days': {days!r}")
    out = set()
    for d in days:
        key = str(d).strip().lower()
        if key not in WEEKDAYS:
            raise ScheduleError(f"invalid day name: {d!r}")
        out.add(WEEKDAYS[key])
    return out


def trigger_times(when, tz, start_utc, end_utc):
    """Return sorted list of UTC trigger datetimes within [start, end]."""
    if not isinstance(when, dict):
        raise ScheduleError("job 'when' must be a mapping")
    kind = str(when.get("kind", "")).strip().lower()
    at = when.get("at")
    if at is None:
        raise ScheduleError("job 'when.at' is required")

    if kind == "once":
        t = parse_once(at, tz)
        return [t] if start_utc <= t <= end_utc else []

    if kind not in ("daily", "weekly"):
        raise ScheduleError(f"invalid job kind: {when.get('kind')!r}")

    at_time = parse_hhmm(at)
    days = parse_days(when.get("days")) if kind == "weekly" else None

    first = start_utc.astimezone(tz).date() - dt.timedelta(days=1)
    last = end_utc.astimezone(tz).date() + dt.timedelta(days=1)
    found = set()
    d = first
    while d <= last:
        if days is None or d.weekday() in days:
            t = local_to_utc(dt.datetime.combine(d, at_time), tz)
            if start_utc <= t <= end_utc:
                found.add(t)
        d += dt.timedelta(days=1)
    return sorted(found)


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
                # collapse runs of '*'
                j = i
                while j < n and pattern[j] == "*":
                    j += 1
                at_start = i == 0 or pattern[i - 1] == "/"
                if at_start and j < n and pattern[j] == "/":
                    out.append("(?:.*/)?")  # zero or more directories
                    i = j + 1
                elif at_start and j == n:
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
            body = body.replace("\\", "\\\\").replace("^", "\\^")
            # keep ranges ('-') as-is; escape '[' to avoid nested-set warnings
            body = body.replace("[", "\\[")
            if negate:
                out.append(f"[^/{body}]")
            else:
                out.append(f"(?!/)[{body}]")
            i = j + 1
        elif c == "\\" and i + 1 < n:
            out.append(re.escape(pattern[i + 1]))
            i += 2
        else:
            out.append(re.escape(c))
            i += 1
    return re.compile("".join(out) + r"\Z", re.DOTALL)


def compile_patterns(patterns):
    compiled = []
    for p in patterns:
        try:
            compiled.append((p, glob_to_regex(p)))
        except re.error as exc:
            raise ScheduleError(f"invalid exclude pattern: {p!r}") from exc
    return compiled


def first_match(path, compiled):
    for raw, rx in compiled:
        if rx.match(path):
            return raw
    return None


# --------------------------------------------------------------------------- #
# Filesystem
# --------------------------------------------------------------------------- #
def resolve_source(source, mount):
    if source is None:
        source = MOUNT_PREFIX
    source = str(source)
    if source.startswith(MOUNT_PREFIX):
        rel = source[len(MOUNT_PREFIX):].strip("/")
        return os.path.join(mount, rel) if rel else mount
    # Fall back: treat as path relative to mount (or absolute path)
    return os.path.join(mount, source) if not os.path.isabs(source) else source


def list_files(root):
    files = []
    if not os.path.isdir(root):
        return files
    for dirpath, dirnames, filenames in os.walk(root):
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            files.append(rel)
        # directory symlinks appear in dirnames but are not followed; skip them
    files.sort()
    return files


# --------------------------------------------------------------------------- #
# Main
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
        raise ScheduleError("schedule must be a mapping")
    jobs = data.get("jobs") or []
    if not isinstance(jobs, list):
        raise ScheduleError("'jobs' must be a list")
    for j in jobs:
        if not isinstance(j, dict) or "id" not in j:
            raise ScheduleError("each job must be a mapping with an 'id'")
    return data, jobs


def is_enabled(job):
    v = job.get("enabled", True)
    if v is None:
        return True
    if isinstance(v, str):
        return v.strip().lower() not in ("false", "no", "off", "0")
    return bool(v)


def run(args):
    data, jobs = load_schedule(args.schedule)
    tz_name = data.get("timezone") or "UTC"
    tz = load_tz(tz_name)

    try:
        duration = float(args.duration)
    except ValueError as exc:
        raise ScheduleError(f"invalid --duration: {args.duration!r}") from exc
    if duration < 0:
        raise ScheduleError("--duration must be non-negative")

    start = parse_now(args.now, tz)
    end = floor_minute(start + dt.timedelta(hours=duration))

    # Validate & compute everything before emitting anything.
    due = []
    for job in jobs:
        if not is_enabled(job):
            continue
        when = job.get("when") or {}
        times = trigger_times(when, tz, start, end)
        if times:
            exclude = job.get("exclude") or []
            if isinstance(exclude, str):
                exclude = [exclude]
            exclude = [str(p) for p in exclude]
            due.append((str(job["id"]), job, times, exclude, compile_patterns(exclude)))

    due.sort(key=lambda x: x[0])

    emit({"event": "SCHEDULE_PARSED", "timezone": str(tz_name), "jobs_total": len(jobs)})

    mount = args.mount if args.mount is not None else "."
    for job_id, job, times, exclude, compiled in due:
        kind = str(job["when"].get("kind")).strip().lower()
        root = resolve_source(job.get("source"), mount)
        files = list_files(root)
        for t in times:
            emit({"event": "JOB_ELIGIBLE", "job_id": job_id, "kind": kind,
                  "now_local": format_local(t, tz)})
            emit({"event": "JOB_STARTED", "job_id": job_id, "exclude_count": len(exclude)})
            selected = excluded = 0
            for rel in files:
                pat = first_match(rel, compiled)
                if pat is None:
                    selected += 1
                    emit({"event": "FILE_SELECTED", "job_id": job_id, "path": rel})
                else:
                    excluded += 1
                    emit({"event": "FILE_EXCLUDED", "job_id": job_id, "path": rel,
                          "pattern": pat})
            emit({"event": "JOB_COMPLETED", "job_id": job_id, "selected": selected,
                  "excluded": excluded})


def main(argv=None):
    parser = argparse.ArgumentParser(description="Simulated backup scheduler")
    parser.add_argument("--schedule", required=True, help="Path to YAML schedule")
    parser.add_argument("--now", required=True, help="ISO-8601 wall clock")
    parser.add_argument("--duration", default="24", help="Window length in hours (default 24)")
    parser.add_argument("--mount", default=".", help="Path treated as mount:// root")
    args = parser.parse_args(argv)
    try:
        run(args)
    except ScheduleError as exc:
        sys.stderr.write(f"error: {exc}\n")
        return 2
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
