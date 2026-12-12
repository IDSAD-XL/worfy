#!/usr/bin/env python3
"""Single-run, CLI-driven backup scheduler (simulation only).

Reads a YAML schedule, determines which jobs are due within the window
[--now, --now + --duration] (inclusive, minute resolution), simulates running
them (applying exclusion globs to the source tree) and writes an event history
as JSON Lines to stdout.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
from functools import lru_cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

MOUNT_SCHEME = "mount://"
DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


class ScheduleError(Exception):
    pass


# --------------------------------------------------------------------------- #
# Output
# --------------------------------------------------------------------------- #

def emit(out, event: dict) -> None:
    out.write(json.dumps(event, separators=(",", ":"), ensure_ascii=False))
    out.write("\n")


# --------------------------------------------------------------------------- #
# Time helpers
# --------------------------------------------------------------------------- #

def floor_minute(t: dt.datetime) -> dt.datetime:
    return t.replace(second=0, microsecond=0)


def format_local(t: dt.datetime) -> str:
    """ISO-8601 with seconds and a `Z` or `±HH:MM` offset."""
    off = t.utcoffset() or dt.timedelta(0)
    base = t.replace(tzinfo=None, microsecond=0).isoformat(timespec="seconds")
    if off == dt.timedelta(0):
        return base + "Z"
    total = int(off.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    hh, rem = divmod(total, 3600)
    mm = rem // 60
    return f"{base}{sign}{hh:02d}:{mm:02d}"


def parse_iso(value: str, tz: dt.tzinfo) -> dt.datetime:
    s = value.strip()
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    try:
        t = dt.datetime.fromisoformat(s)
    except ValueError as e:
        raise ScheduleError(f"invalid ISO-8601 timestamp: {value!r}") from e
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return t


def parse_hhmm(value) -> tuple[int, int]:
    # PyYAML (YAML 1.1) parses unquoted 03:30 as a base-60 integer (210).
    if isinstance(value, bool):
        raise ScheduleError(f"invalid time: {value!r}")
    if isinstance(value, int):
        h, m = divmod(value, 60)
    elif isinstance(value, dt.time):
        h, m = value.hour, value.minute
    elif isinstance(value, str):
        mt = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*", value)
        if not mt:
            raise ScheduleError(f"invalid time (expected HH:MM): {value!r}")
        h, m = int(mt.group(1)), int(mt.group(2))
    else:
        raise ScheduleError(f"invalid time: {value!r}")
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ScheduleError(f"time out of range: {value!r}")
    return h, m


def local_at(day: dt.date, h: int, m: int, tz: dt.tzinfo) -> dt.datetime:
    return dt.datetime(day.year, day.month, day.day, h, m, tzinfo=tz)


# --------------------------------------------------------------------------- #
# Scheduling
# --------------------------------------------------------------------------- #

def parse_days(days) -> set[int]:
    if days is None:
        return set()
    if isinstance(days, str):
        days = [days]
    result = set()
    for d in days:
        key = str(d).strip().lower()[:3]
        if key not in DAY_NAMES:
            raise ScheduleError(f"invalid day name: {d!r}")
        result.add(DAY_NAMES.index(key))
    return result


def first_trigger(when: dict, tz: dt.tzinfo, start: dt.datetime,
                  end: dt.datetime) -> dt.datetime | None:
    """Return the earliest trigger (aware, local tz) within [start, end]."""
    kind = str(when.get("kind", "")).strip().lower()
    at = when.get("at")

    if kind == "once":
        if isinstance(at, dt.datetime):
            t = at if at.tzinfo else at.replace(tzinfo=tz)
        elif isinstance(at, dt.date):
            t = dt.datetime(at.year, at.month, at.day, tzinfo=tz)
        elif isinstance(at, str):
            t = parse_iso(at, tz)
        else:
            raise ScheduleError(f"invalid 'at' for once job: {at!r}")
        t = floor_minute(t).astimezone(tz)
        return t if start <= t <= end else None

    if kind not in ("daily", "weekly"):
        raise ScheduleError(f"unknown schedule kind: {kind!r}")

    h, m = parse_hhmm(at)
    allowed = parse_days(when.get("days")) if kind == "weekly" else set(range(7))

    day = start.astimezone(tz).date() - dt.timedelta(days=1)
    last = end.astimezone(tz).date() + dt.timedelta(days=1)
    while day <= last:
        if day.weekday() in allowed:
            t = local_at(day, h, m, tz)
            # Normalise (handles non-existent DST times) via UTC round-trip.
            t = t.astimezone(dt.timezone.utc).astimezone(tz)
            if start <= t <= end:
                return t
        day += dt.timedelta(days=1)
    return None


# --------------------------------------------------------------------------- #
# Glob matching
# --------------------------------------------------------------------------- #

@lru_cache(maxsize=None)
def glob_to_regex(pattern: str) -> re.Pattern:
    i, n = 0, len(pattern)
    out = []
    while i < n:
        c = pattern[i]
        if c == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                j = i
                while j < n and pattern[j] == "*":
                    j += 1
                at_seg_start = i == 0 or pattern[i - 1] == "/"
                if at_seg_start and j < n and pattern[j] == "/":
                    out.append("(?:.*/)?")      # "**/" -> zero or more dirs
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
            neg = False
            if body and body[0] in "!^":
                neg = True
                body = body[1:]
            body = body.replace("\\", "\\\\").replace("^", "\\^")
            body = body.replace("[", "\\[")
            if neg:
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
    return re.compile("".join(out), re.DOTALL)


def first_matching(path: str, patterns: list[str]) -> str | None:
    for p in patterns:
        if glob_to_regex(p).fullmatch(path):
            return p
    return None


# --------------------------------------------------------------------------- #
# Filesystem
# --------------------------------------------------------------------------- #

def resolve_source(source, mount: str) -> str:
    src = "" if source is None else str(source)
    if src.startswith(MOUNT_SCHEME):
        rel = src[len(MOUNT_SCHEME):].strip("/")
        return os.path.join(mount, rel) if rel else mount
    if os.path.isabs(src):
        return src
    return os.path.join(mount, src) if src else mount


def list_files(root: str) -> list[str]:
    if not os.path.isdir(root):
        return []
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root)
        for name in filenames:
            rel = name if rel_dir == "." else os.path.join(rel_dir, name)
            files.append(rel.replace(os.sep, "/"))
        # Symlinked directories are listed in dirnames but not descended into.
        for name in dirnames:
            full = os.path.join(dirpath, name)
            if os.path.islink(full):
                rel = name if rel_dir == "." else os.path.join(rel_dir, name)
                files.append(rel.replace(os.sep, "/"))
    files.sort()
    return files


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #

def is_enabled(job: dict) -> bool:
    v = job.get("enabled", True)
    if isinstance(v, str):
        return v.strip().lower() not in ("false", "no", "off", "0")
    return v is None or bool(v)


def run(args, out) -> int:
    try:
        with open(args.schedule, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh) or {}
    except (OSError, yaml.YAMLError) as e:
        print(f"error: cannot read schedule: {e}", file=sys.stderr)
        return 2
    if not isinstance(data, dict):
        print("error: schedule must be a mapping", file=sys.stderr)
        return 2

    tz_name = data.get("timezone") or "UTC"
    tz_name = str(tz_name)
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as e:
        print(f"error: unknown timezone {tz_name!r}: {e}", file=sys.stderr)
        return 2

    jobs = data.get("jobs") or []
    if not isinstance(jobs, list):
        print("error: 'jobs' must be a list", file=sys.stderr)
        return 2

    try:
        now = floor_minute(parse_iso(args.now, tz))
        duration = float(args.duration)
    except (ScheduleError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    if duration < 0:
        print("error: --duration must be >= 0", file=sys.stderr)
        return 2
    start = now
    end = floor_minute(now + dt.timedelta(hours=duration))

    emit(out, {"event": "SCHEDULE_PARSED", "timezone": tz_name,
               "jobs_total": len(jobs)})

    due = []
    for job in jobs:
        if not isinstance(job, dict) or not is_enabled(job):
            continue
        when = job.get("when") or {}
        try:
            trig = first_trigger(when, tz, start, end)
        except ScheduleError as e:
            print(f"warning: job {job.get('id')!r}: {e}", file=sys.stderr)
            continue
        if trig is not None:
            due.append((str(job.get("id", "")), job, trig))

    due.sort(key=lambda x: x[0])

    for job_id, job, trig in due:
        kind = str(job["when"].get("kind", "")).strip().lower()
        excludes = job.get("exclude") or []
        if isinstance(excludes, str):
            excludes = [excludes]
        excludes = [str(p) for p in excludes]

        emit(out, {"event": "JOB_ELIGIBLE", "job_id": job_id, "kind": kind,
                   "now_local": format_local(trig.astimezone(tz))})
        emit(out, {"event": "JOB_STARTED", "job_id": job_id,
                   "exclude_count": len(excludes)})

        selected = excluded = 0
        for path in list_files(resolve_source(job.get("source"), args.mount)):
            pat = first_matching(path, excludes)
            if pat is not None:
                excluded += 1
                emit(out, {"event": "FILE_EXCLUDED", "job_id": job_id,
                           "path": path, "pattern": pat})
            else:
                selected += 1
                emit(out, {"event": "FILE_SELECTED", "job_id": job_id,
                           "path": path})

        emit(out, {"event": "JOB_COMPLETED", "job_id": job_id,
                   "selected": selected, "excluded": excluded})
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Simulated backup scheduler")
    ap.add_argument("--schedule", required=True, help="Path to YAML schedule")
    ap.add_argument("--now", required=True, help="ISO-8601 wall clock")
    ap.add_argument("--duration", default="24",
                    help="Hours to simulate (inclusive). Default 24")
    ap.add_argument("--mount", default=".", help="Root for mount:// paths")
    args = ap.parse_args(argv)
    out = sys.stdout
    try:
        out.reconfigure(encoding="utf-8", newline="\n")
    except (AttributeError, ValueError):
        pass
    rc = run(args, out)
    out.flush()
    return rc


if __name__ == "__main__":
    sys.exit(main())
