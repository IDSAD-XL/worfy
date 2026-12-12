#!/usr/bin/env python3
"""Single-run, CLI-driven backup scheduler (simulation only).

Parses a YAML schedule, determines which jobs are due within the window
[--now, --now + --duration] (inclusive, minute resolution), simulates running
them (applying exclusion globs over the job's source tree) and writes the
event history to stdout as JSON Lines.
"""

import argparse
import json
import os
import re
import sys
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
VALID_KINDS = ("daily", "weekly", "once")


class ScheduleError(Exception):
    pass


# --------------------------------------------------------------------------
# Output helpers
# --------------------------------------------------------------------------

def emit(out, obj):
    out.write(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n")


def format_local(dt):
    """ISO-8601 with 'Z' for zero offset, otherwise ±HH:MM."""
    dt = dt.replace(second=0, microsecond=0)
    off = dt.utcoffset() or timedelta(0)
    base = dt.strftime("%Y-%m-%dT%H:%M:%S")
    if off == timedelta(0):
        return base + "Z"
    total = int(off.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    hh, rem = divmod(total, 3600)
    mm = rem // 60
    return f"{base}{sign}{hh:02d}:{mm:02d}"


# --------------------------------------------------------------------------
# Time parsing
# --------------------------------------------------------------------------

def parse_iso(value):
    s = str(value).strip()
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(s)
    except ValueError as exc:
        raise ScheduleError(f"invalid ISO-8601 timestamp: {value!r}") from exc


def floor_minute(dt):
    return dt.replace(second=0, microsecond=0)


def parse_hhmm(value):
    if isinstance(value, int) and not isinstance(value, bool):
        # YAML 1.1 may parse unquoted 03:30 as sexagesimal (210).
        h, m = divmod(value, 60)
        if 0 <= h < 24:
            return time(h, m)
        raise ScheduleError(f"invalid time: {value!r}")
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*", str(value))
    if not m:
        raise ScheduleError(f"invalid time (expected HH:MM): {value!r}")
    h, mi = int(m.group(1)), int(m.group(2))
    if not (0 <= h < 24 and 0 <= mi < 60):
        raise ScheduleError(f"invalid time (expected HH:MM): {value!r}")
    return time(h, mi)


def local_to_utc(naive_local, tz):
    """Convert a naive local wall time to an aware UTC datetime."""
    return naive_local.replace(tzinfo=tz).astimezone(timezone.utc)


# --------------------------------------------------------------------------
# Glob matching
# --------------------------------------------------------------------------

_glob_cache = {}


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
                at_seg_start = i == 0 or pattern[i - 1] == "/"
                if j < n and pattern[j] == "/" and at_seg_start:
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
            body = body.replace("\\", "\\\\")
            # escape regex-special chars inside class except '-'
            body = "".join("\\" + ch if ch in "[]^" else ch for ch in body)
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


def glob_match(pattern, path):
    rx = _glob_cache.get(pattern)
    if rx is None:
        rx = glob_to_regex(pattern)
        _glob_cache[pattern] = rx
    return rx.match(path) is not None


# --------------------------------------------------------------------------
# Schedule parsing
# --------------------------------------------------------------------------

class Job:
    def __init__(self, raw, index):
        if not isinstance(raw, dict):
            raise ScheduleError(f"job #{index} must be a mapping")
        if "id" not in raw or raw["id"] is None:
            raise ScheduleError(f"job #{index} missing 'id'")
        self.id = str(raw["id"])
        enabled = raw.get("enabled", True)
        self.enabled = True if enabled is None else bool(enabled)
        when = raw.get("when")
        if not isinstance(when, dict):
            raise ScheduleError(f"job {self.id!r}: missing or invalid 'when'")
        kind = str(when.get("kind", "")).strip().lower()
        if kind not in VALID_KINDS:
            raise ScheduleError(f"job {self.id!r}: invalid kind {when.get('kind')!r}")
        self.kind = kind
        at = when.get("at")
        if at is None:
            raise ScheduleError(f"job {self.id!r}: missing 'when.at'")
        self.at_time = None
        self.at_once = None
        self.days = None
        if kind == "once":
            if isinstance(at, datetime):
                self.at_once = at
            elif isinstance(at, date):
                self.at_once = datetime.combine(at, time(0, 0))
            else:
                self.at_once = parse_iso(at)
        else:
            self.at_time = parse_hhmm(at)
        if kind == "weekly":
            days = when.get("days")
            if isinstance(days, str):
                days = [days]
            if not days:
                raise ScheduleError(f"job {self.id!r}: weekly job requires 'days'")
            idx = set()
            for d in days:
                key = str(d).strip().lower()[:3]
                if key not in DAY_NAMES or len(str(d).strip()) < 3:
                    raise ScheduleError(f"job {self.id!r}: invalid day {d!r}")
                idx.add(DAY_NAMES.index(key))
            self.days = idx
        self.source = str(raw.get("source", "mount://") or "mount://")
        exclude = raw.get("exclude") or []
        if isinstance(exclude, str):
            exclude = [exclude]
        self.exclude = [str(p) for p in exclude]
        self.tags = raw.get("tags") or []

    def occurrences(self, start_utc, end_utc, tz):
        """Yield trigger times (aware, UTC) within [start_utc, end_utc]."""
        if not self.enabled:
            return []
        result = []
        if self.kind == "once":
            at = self.at_once
            if at.tzinfo is None:
                trig = local_to_utc(floor_minute(at), tz)
            else:
                trig = floor_minute(at.astimezone(timezone.utc))
            if start_utc <= trig <= end_utc:
                result.append(trig)
            return result
        d = start_utc.astimezone(tz).date() - timedelta(days=1)
        last = end_utc.astimezone(tz).date() + timedelta(days=1)
        seen = set()
        while d <= last:
            if self.kind == "daily" or d.weekday() in self.days:
                trig = local_to_utc(datetime.combine(d, self.at_time), tz)
                if start_utc <= trig <= end_utc and trig not in seen:
                    seen.add(trig)
                    result.append(trig)
            d += timedelta(days=1)
        return result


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
    tz_name = data.get("timezone") or "UTC"
    tz_name = str(tz_name)
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ScheduleError(f"unknown timezone: {tz_name!r}") from exc
    jobs_raw = data.get("jobs") or []
    if not isinstance(jobs_raw, list):
        raise ScheduleError("'jobs' must be a list")
    jobs = [Job(j, i) for i, j in enumerate(jobs_raw)]
    return tz_name, tz, jobs


# --------------------------------------------------------------------------
# File tree
# --------------------------------------------------------------------------

def resolve_source(source, mount):
    if source.startswith("mount://"):
        rel = source[len("mount://"):]
    else:
        rel = source
    rel = rel.strip("/")
    return os.path.join(mount, rel) if rel else mount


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


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def run(args, out):
    tz_name, tz, jobs = load_schedule(args.schedule)

    now = parse_iso(args.now)
    if now.tzinfo is None:
        now = now.replace(tzinfo=tz)
    start_utc = floor_minute(now.astimezone(timezone.utc))
    if args.duration < 0:
        raise ScheduleError("--duration must be >= 0")
    end_utc = start_utc + timedelta(hours=args.duration)

    emit(out, {"event": "SCHEDULE_PARSED", "timezone": tz_name, "jobs_total": len(jobs)})

    runs = []
    for job in jobs:
        for trig in job.occurrences(start_utc, end_utc, tz):
            runs.append((trig, job.id, job))
    runs.sort(key=lambda r: (r[0], r[1]))

    file_cache = {}
    for trig, _, job in runs:
        emit(out, {
            "event": "JOB_ELIGIBLE",
            "job_id": job.id,
            "kind": job.kind,
            "now_local": format_local(trig.astimezone(tz)),
        })
        emit(out, {"event": "JOB_STARTED", "job_id": job.id, "exclude_count": len(job.exclude)})
        root = resolve_source(job.source, args.mount)
        if root not in file_cache:
            file_cache[root] = list_files(root)
        selected = excluded = 0
        for path in file_cache[root]:
            pat = next((p for p in job.exclude if glob_match(p, path)), None)
            if pat is not None:
                excluded += 1
                emit(out, {"event": "FILE_EXCLUDED", "job_id": job.id, "path": path, "pattern": pat})
            else:
                selected += 1
                emit(out, {"event": "FILE_SELECTED", "job_id": job.id, "path": path})
        emit(out, {"event": "JOB_COMPLETED", "job_id": job.id, "selected": selected, "excluded": excluded})


def main(argv=None):
    parser = argparse.ArgumentParser(description="Simulated backup scheduler")
    parser.add_argument("--schedule", required=True, help="Path to YAML schedule")
    parser.add_argument("--now", required=True, help="ISO-8601 wall clock")
    parser.add_argument("--duration", type=float, default=24.0, help="Hours to simulate (inclusive)")
    parser.add_argument("--mount", default=".", help="Path treated as mount:// root")
    args = parser.parse_args(argv)
    try:
        run(args, sys.stdout)
    except ScheduleError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
