#!/usr/bin/env python3
"""Single-run, CLI-driven backup scheduler (simulation only).

Parses a YAML schedule, decides which jobs are due within a window starting at
``--now``, simulates running them (applying exclusion rules over the files
under ``--mount``), and writes the event history as JSON Lines to stdout.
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

MOUNT_PREFIX = "mount://"
VALID_KINDS = ("daily", "weekly", "once")
DAY_NAMES = {
    "mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6,
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4,
    "saturday": 5, "sunday": 6,
}
UTC = dt.timezone.utc


class ScheduleError(Exception):
    pass


# --------------------------------------------------------------------------- #
# Output
# --------------------------------------------------------------------------- #

def emit(event: dict) -> None:
    sys.stdout.write(json.dumps(event, separators=(",", ":"), ensure_ascii=False) + "\n")


def format_local(t: dt.datetime) -> str:
    """ISO 8601 with seconds and `Z` / `±HH:MM` offset."""
    t = t.replace(second=0, microsecond=0)
    off = t.utcoffset() or dt.timedelta(0)
    base = t.strftime("%Y-%m-%dT%H:%M:%S")
    if off == dt.timedelta(0):
        return base + "Z"
    total = int(off.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    return f"{base}{sign}{total // 3600:02d}:{(total % 3600) // 60:02d}"


# --------------------------------------------------------------------------- #
# Time parsing
# --------------------------------------------------------------------------- #

def floor_minute(t: dt.datetime) -> dt.datetime:
    return t.replace(second=0, microsecond=0)


def parse_iso(value, tz: dt.tzinfo) -> dt.datetime:
    """Parse an ISO-8601 timestamp. Naive values are interpreted in ``tz``."""
    if isinstance(value, dt.datetime):
        t = value
    elif isinstance(value, dt.date):
        t = dt.datetime(value.year, value.month, value.day)
    else:
        s = str(value).strip()
        if s.endswith(("z", "Z")):
            s = s[:-1] + "+00:00"
        try:
            t = dt.datetime.fromisoformat(s)
        except ValueError:
            raise ScheduleError(f"invalid ISO-8601 timestamp: {value!r}")
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return t


def parse_hhmm(value) -> tuple[int, int]:
    # PyYAML (YAML 1.1) parses unquoted 03:30 as sexagesimal int 210.
    if isinstance(value, bool):
        raise ScheduleError(f"invalid time of day: {value!r}")
    if isinstance(value, int):
        h, m = divmod(value, 60)
    elif isinstance(value, dt.time):
        h, m = value.hour, value.minute
    else:
        mt = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*", str(value))
        if not mt:
            raise ScheduleError(f"invalid time of day: {value!r}")
        h, m = int(mt.group(1)), int(mt.group(2))
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ScheduleError(f"invalid time of day: {value!r}")
    return h, m


# --------------------------------------------------------------------------- #
# Scheduling
# --------------------------------------------------------------------------- #

def local_to_utc(naive: dt.datetime, tz: dt.tzinfo) -> dt.datetime:
    return naive.replace(tzinfo=tz).astimezone(UTC)


def trigger_times(job: dict, tz: dt.tzinfo, start: dt.datetime, end: dt.datetime) -> list[dt.datetime]:
    """Return all trigger instants (UTC, minute precision) in [start, end]."""
    when = job["when"]
    kind = when["kind"]
    results: set[dt.datetime] = set()

    if kind == "once":
        t = floor_minute(parse_iso(when["at"], tz)).astimezone(UTC)
        if start <= t <= end:
            results.add(t)
        return sorted(results)

    h, m = parse_hhmm(when["at"])
    days = None
    if kind == "weekly":
        days = when["_days"]
    # Iterate over local calendar dates spanning the window (with margin).
    d = start.astimezone(tz).date() - dt.timedelta(days=1)
    last = end.astimezone(tz).date() + dt.timedelta(days=1)
    while d <= last:
        if days is None or d.weekday() in days:
            t = floor_minute(local_to_utc(dt.datetime(d.year, d.month, d.day, h, m), tz))
            if start <= t <= end:
                results.add(t)
        d += dt.timedelta(days=1)
    return sorted(results)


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
                # Collapse runs of '*'
                j = i
                while j < n and pattern[j] == "*":
                    j += 1
                at_seg_start = i == 0 or pattern[i - 1] == "/"
                if at_seg_start and j < n and pattern[j] == "/":
                    # '**/' -> zero or more directories
                    out.append("(?:.*/)?")
                    i = j + 1
                else:
                    out.append(".*")
                    i = j
                continue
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
            negate = False
            if body and body[0] in "!^":
                negate = True
                body = body[1:]
            body = body.replace("\\", "\\\\").replace("^", "\\^").replace("[", "\\[")
            # Preserve ']' as first literal char
            if body.startswith("]"):
                body = "\\]" + body[1:]
            if negate:
                out.append(f"[^/{body}]")
            else:
                out.append(f"(?:(?!/)[{body}])")
            i = j + 1
        elif c == "\\" and i + 1 < n:
            out.append(re.escape(pattern[i + 1]))
            i += 2
        else:
            out.append(re.escape(c))
            i += 1
    return re.compile("".join(out), re.DOTALL)


def normalize_pattern(p: str) -> str:
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")


def first_match(path: str, patterns: list[str]) -> str | None:
    for p in patterns:
        if glob_to_regex(normalize_pattern(p)).fullmatch(path):
            return p
    return None


# --------------------------------------------------------------------------- #
# Filesystem
# --------------------------------------------------------------------------- #

def resolve_source(source, mount: str) -> str:
    s = "" if source is None else str(source)
    if s.startswith(MOUNT_PREFIX):
        rel = s[len(MOUNT_PREFIX):]
    else:
        rel = s
    rel = rel.strip("/")
    return os.path.join(mount, rel) if rel else mount


def list_files(root: str) -> list[str]:
    files = []
    if not os.path.isdir(root):
        return files
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            files.append(rel)
    files.sort()
    return files


# --------------------------------------------------------------------------- #
# Schedule loading / validation
# --------------------------------------------------------------------------- #

def load_schedule(path: str) -> tuple[str, dt.tzinfo, list[dict]]:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh)
    except OSError as e:
        raise ScheduleError(f"cannot read schedule: {e}")
    except yaml.YAMLError as e:
        raise ScheduleError(f"invalid YAML: {e}")
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ScheduleError("schedule must be a mapping")

    tz_name = data.get("timezone")
    if tz_name is None:
        tz_name = "UTC"
    tz_name = str(tz_name)
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as e:
        raise ScheduleError(f"unknown timezone: {tz_name!r}") from e

    jobs = data.get("jobs") or []
    if not isinstance(jobs, list):
        raise ScheduleError("'jobs' must be a list")

    for idx, job in enumerate(jobs):
        if not isinstance(job, dict):
            raise ScheduleError(f"job #{idx} must be a mapping")
        if "id" not in job or job["id"] is None:
            raise ScheduleError(f"job #{idx} is missing 'id'")
        job["id"] = str(job["id"])
        when = job.get("when")
        if not isinstance(when, dict):
            raise ScheduleError(f"job {job['id']!r}: 'when' must be a mapping")
        kind = str(when.get("kind", "")).lower()
        if kind not in VALID_KINDS:
            raise ScheduleError(f"job {job['id']!r}: invalid kind {when.get('kind')!r}")
        when["kind"] = kind
        if "at" not in when or when["at"] is None:
            raise ScheduleError(f"job {job['id']!r}: missing 'at'")
        if kind == "weekly":
            raw_days = when.get("days") or []
            if isinstance(raw_days, str):
                raw_days = [raw_days]
            days = set()
            for d in raw_days:
                key = str(d).strip().lower()
                if key not in DAY_NAMES:
                    raise ScheduleError(f"job {job['id']!r}: invalid day {d!r}")
                days.add(DAY_NAMES[key])
            when["_days"] = days
        excl = job.get("exclude") or []
        if isinstance(excl, str):
            excl = [excl]
        job["exclude"] = [str(p) for p in excl]
        enabled = job.get("enabled", True)
        if isinstance(enabled, str):
            enabled = enabled.strip().lower() not in ("false", "no", "off", "0", "")
        job["enabled"] = True if enabled is None else bool(enabled)
    return tz_name, tz, jobs


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #

def run_job(job: dict, mount: str) -> None:
    jid = job["id"]
    patterns = job["exclude"]
    emit({"event": "JOB_STARTED", "job_id": jid, "exclude_count": len(patterns)})
    selected = excluded = 0
    for path in list_files(resolve_source(job.get("source"), mount)):
        pat = first_match(path, patterns)
        if pat is None:
            selected += 1
            emit({"event": "FILE_SELECTED", "job_id": jid, "path": path})
        else:
            excluded += 1
            emit({"event": "FILE_EXCLUDED", "job_id": jid, "path": path, "pattern": pat})
    emit({"event": "JOB_COMPLETED", "job_id": jid, "selected": selected, "excluded": excluded})


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Simulated backup scheduler")
    ap.add_argument("--schedule", required=True, help="Path to YAML schedule file")
    ap.add_argument("--now", required=True, help="ISO-8601 wall clock, e.g. 2025-09-10T13:45:00Z")
    ap.add_argument("--duration", type=float, default=24.0, help="Window length in hours (inclusive)")
    ap.add_argument("--mount", default=".", help="Path treated as mount:// root")
    args = ap.parse_args(argv)

    try:
        if args.duration < 0 or args.duration != args.duration:
            raise ScheduleError("--duration must be a non-negative number")
        tz_name, tz, jobs = load_schedule(args.schedule)
        start = floor_minute(parse_iso(args.now, tz).astimezone(UTC))
        end = floor_minute(start + dt.timedelta(hours=args.duration))

        plan = []
        for job in jobs:
            if not job["enabled"]:
                continue
            times = trigger_times(job, tz, start, end)
            if times:
                plan.append((job, times))
    except ScheduleError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2

    emit({"event": "SCHEDULE_PARSED", "timezone": tz_name, "jobs_total": len(jobs)})
    plan.sort(key=lambda p: p[0]["id"])
    for job, times in plan:
        for t in times:
            emit({
                "event": "JOB_ELIGIBLE",
                "job_id": job["id"],
                "kind": job["when"]["kind"],
                "now_local": format_local(t.astimezone(tz)),
            })
            run_job(job, args.mount)
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
