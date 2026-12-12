#!/usr/bin/env python3
"""CSV Merger and Sorter: merge multiple CSVs, align schemas, external-sort output."""

import argparse
import csv
import heapq
import io
import json
import os
import pickle
import re
import shutil
import signal
import sys
import tempfile
from datetime import date, datetime, timezone

VALID_TYPES = ("string", "int", "float", "bool", "date", "timestamp")
# Inference priority (highest first); string is the fallback.
PRIORITY = ("timestamp", "date", "ts_from_date", "bool", "int", "float")

INT_RE = re.compile(r"^[+-]?\d+$")
FLOAT_RE = re.compile(
    r"^[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|inf|infinity)$",
    re.IGNORECASE,
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d{1,9})?)?)?"
    r"(?:[Zz]|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?$"
)
TS_TIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")
BOOL_TRUE = {"true", "t", "yes", "y", "1"}
BOOL_FALSE = {"false", "f", "no", "n", "0"}


class CastError(Exception):
    pass


class FatalError(Exception):
    pass


# ---------------------------------------------------------------- casting

def cast_int(s):
    t = s.strip()
    if not INT_RE.match(t):
        raise CastError
    return int(t)


def cast_float(s):
    t = s.strip()
    if not FLOAT_RE.match(t):
        raise CastError
    v = float(t)
    if v != v:  # NaN
        raise CastError
    return v


def cast_bool(s):
    t = s.strip().lower()
    if t in BOOL_TRUE:
        return True
    if t in BOOL_FALSE:
        return False
    raise CastError


def cast_date(s):
    t = s.strip()
    if not DATE_RE.match(t):
        raise CastError
    try:
        return date.fromisoformat(t)
    except ValueError:
        raise CastError


def cast_timestamp(s):
    t = s.strip()
    if not TS_RE.match(t):
        raise CastError
    if t[-1] in "Zz":
        t = t[:-1] + "+00:00"
    t = t.replace(",", ".")
    # Truncate fractional seconds beyond microseconds.
    m = re.match(r"^(.*?\.\d{6})\d+(.*)$", t)
    if m:
        t = m.group(1) + m.group(2)
    try:
        dt = datetime.fromisoformat(t)
    except ValueError:
        raise CastError
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt


def cast_string(s):
    return s


CASTERS = {
    "string": cast_string,
    "int": cast_int,
    "float": cast_float,
    "bool": cast_bool,
    "date": cast_date,
    "timestamp": cast_timestamp,
}


def fmt_value(typ, v):
    if typ == "string":
        return v
    if typ == "int":
        return str(v)
    if typ == "float":
        return repr(v)
    if typ == "bool":
        return "true" if v else "false"
    if typ == "date":
        return v.isoformat()
    if typ == "timestamp":
        if v.microsecond:
            return v.strftime("%Y-%m-%dT%H:%M:%S.%f") + "Z"
        return v.strftime("%Y-%m-%dT%H:%M:%S") + "Z"
    return str(v)


def candidate_types(s):
    """Set of inferable types the (non-null) value parses as."""
    out = set()
    t = s.strip()
    if TS_TIME_RE.match(t):
        try:
            cast_timestamp(t)
            out.add("timestamp")
            out.add("ts_from_date")
        except CastError:
            pass
        return out
    if DATE_RE.match(t):
        try:
            cast_date(t)
            out.add("date")
            out.add("ts_from_date")
        except CastError:
            pass
        return out
    if t.lower() in BOOL_TRUE or t.lower() in BOOL_FALSE:
        out.add("bool")
    if INT_RE.match(t):
        out.add("int")
        out.add("float")
    elif FLOAT_RE.match(t) and t.lower().lstrip("+-") not in ("inf", "infinity"):
        out.add("float")
    return out


def pick_type(cands):
    if cands is None:
        return None
    for t in PRIORITY:
        if t in cands:
            return "timestamp" if t == "ts_from_date" else t
    return "string"


# ---------------------------------------------------------------- input

def open_reader(path, args):
    f = open(path, "r", encoding="utf-8-sig", newline="")
    kwargs = dict(delimiter=",", quotechar=args.csv_quotechar, doublequote=True,
                  strict=False)
    if args.csv_escapechar:
        kwargs["escapechar"] = args.csv_escapechar
    return f, csv.reader(f, **kwargs)


def read_header(reader):
    try:
        header = next(reader)
    except StopIteration:
        return []
    return [h.strip() if isinstance(h, str) else h for h in header]


def is_null(s, null_literal):
    return s == "" or (null_literal != "" and s == null_literal)


def infer_schema(paths, args):
    names = set()
    per_file = []  # list of dict col -> candidate set (None = no observations)
    global_c = {}
    for path in paths:
        f, reader = open_reader(path, args)
        with f:
            header = read_header(reader)
            idx = {}
            for i, h in enumerate(header):
                if h not in idx:
                    idx[h] = i
            names.update(idx.keys())
            cands = {h: None for h in idx}
            items = list(idx.items())
            for row in reader:
                if not row:
                    continue
                n = len(row)
                for h, i in items:
                    if i >= n:
                        continue
                    v = row[i]
                    if is_null(v, args.csv_null_literal):
                        continue
                    c = candidate_types(v)
                    prev = cands[h]
                    cands[h] = c if prev is None else (prev & c)
            per_file.append(cands)
    columns = []
    for name in sorted(names):
        if args.infer == "loose":
            acc = None
            for cands in per_file:
                c = cands.get(name)
                if c is None:
                    continue
                acc = set(c) if acc is None else (acc & c)
            typ = pick_type(acc) or "string"
        else:
            types = set()
            for cands in per_file:
                c = cands.get(name)
                if c is None:
                    continue
                types.add(pick_type(c))
            typ = types.pop() if len(types) == 1 else "string"
        columns.append((name, typ))
    return columns


def load_schema(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise FatalError("cannot read schema %s: %s" % (path, e))
    cols = data.get("columns") if isinstance(data, dict) else None
    if not isinstance(cols, list) or not cols:
        raise FatalError("schema must contain a non-empty 'columns' list")
    out = []
    seen = set()
    for c in cols:
        if not isinstance(c, dict) or not isinstance(c.get("name"), str):
            raise FatalError("invalid schema column entry: %r" % (c,))
        name = c["name"]
        typ = c.get("type", "string")
        if typ not in VALID_TYPES:
            raise FatalError("invalid type %r for column %r" % (typ, name))
        if name in seen:
            raise FatalError("duplicate column %r in schema" % name)
        seen.add(name)
        out.append((name, typ))
    return out


# ---------------------------------------------------------------- sorting

class Rec(object):
    __slots__ = ("k", "seq", "row")
    desc = False

    def __init__(self, k, seq, row):
        self.k = k
        self.seq = seq
        self.row = row

    def __lt__(self, other):
        a, b = self.k, other.k
        if a != b:
            return a > b if Rec.desc else a < b
        return self.seq < other.seq


BATCH = 512


def write_run(records, tmpdir, counter):
    path = os.path.join(tmpdir, "run_%06d.bin" % counter)
    with open(path, "wb") as f:
        batch = []
        for r in records:
            batch.append((r.k, r.seq, r.row))
            if len(batch) >= BATCH:
                pickle.dump(batch, f, protocol=pickle.HIGHEST_PROTOCOL)
                batch = []
        if batch:
            pickle.dump(batch, f, protocol=pickle.HIGHEST_PROTOCOL)
    return path


def iter_run(path):
    with open(path, "rb") as f:
        while True:
            try:
                batch = pickle.load(f)
            except EOFError:
                return
            for k, seq, row in batch:
                yield Rec(k, seq, row)


MAX_FANIN = 64


def merge_runs(runs, tmpdir, counter):
    while len(runs) > MAX_FANIN:
        new_runs = []
        for i in range(0, len(runs), MAX_FANIN):
            group = runs[i:i + MAX_FANIN]
            if len(group) == 1:
                new_runs.append(group[0])
                continue
            counter += 1
            path = write_run(heapq.merge(*[iter_run(p) for p in group]),
                             tmpdir, counter)
            for p in group:
                os.remove(p)
            new_runs.append(path)
        runs = new_runs
    return heapq.merge(*[iter_run(p) for p in runs])


# ---------------------------------------------------------------- main

def parse_args(argv):
    p = argparse.ArgumentParser(description="Merge and sort CSV files.")
    p.add_argument("--output", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--desc", action="store_true")
    p.add_argument("--schema")
    p.add_argument("--infer", choices=("strict", "loose"), default="strict")
    p.add_argument("--on-type-error", choices=("coerce-null", "fail", "keep-string"),
                   default="coerce-null")
    p.add_argument("--memory-limit-mb", type=int, default=256)
    p.add_argument("--temp-dir")
    p.add_argument("--csv-quotechar", default='"')
    p.add_argument("--csv-escapechar", default=None)
    p.add_argument("--csv-null-literal", default="")
    p.add_argument("inputs", nargs="+")
    args = p.parse_args(argv)
    if len(args.csv_quotechar) != 1:
        p.error("--csv-quotechar must be a single character")
    if args.csv_escapechar is not None and len(args.csv_escapechar) > 1:
        p.error("--csv-escapechar must be a single character")
    if args.memory_limit_mb <= 0:
        p.error("--memory-limit-mb must be positive")
    return args


def run(args, state):
    for path in args.inputs:
        if not os.path.isfile(path):
            raise FatalError("input file not found: %s" % path)

    if args.schema:
        columns = load_schema(args.schema)
    else:
        columns = infer_schema(args.inputs, args)

    col_names = [c[0] for c in columns]
    col_types = [c[1] for c in columns]
    col_index = {n: i for i, n in enumerate(col_names)}
    keys = [k.strip() for k in args.key.split(",")]
    if not keys or any(k == "" for k in keys):
        raise FatalError("invalid --key specification")
    for k in keys:
        if k not in col_index:
            raise FatalError("key column %r not present in resolved schema" % k)
    key_idx = [col_index[k] for k in keys]
    Rec.desc = args.desc

    null_lit = args.csv_null_literal
    on_err = args.on_type_error
    casters = [CASTERS[t] for t in col_types]
    ncols = len(columns)

    budget = max(512 * 1024, args.memory_limit_mb * 1024 * 1024 // 4)
    records = []
    used = 0
    runs = []
    counter = 0
    seq = 0
    tmpdir = None

    for path in args.inputs:
        f, reader = open_reader(path, args)
        with f:
            header = read_header(reader)
            hidx = {}
            for i, h in enumerate(header):
                if h not in hidx:
                    hidx[h] = i
            mapping = [hidx.get(n) for n in col_names]
            line_no = 1
            for row in reader:
                line_no += 1
                if not row:
                    continue
                n = len(row)
                out = [None] * ncols
                kvals = [None] * ncols
                size = 200
                for j in range(ncols):
                    src = mapping[j]
                    if src is None or src >= n:
                        out[j] = null_lit
                        continue
                    s = row[src]
                    if is_null(s, null_lit):
                        out[j] = null_lit
                        continue
                    typ = col_types[j]
                    try:
                        v = casters[j](s)
                    except CastError:
                        if on_err == "fail":
                            raise FatalError(
                                "%s:%d: cannot cast value %r in column %r to %s"
                                % (path, line_no, s, col_names[j], typ))
                        if on_err == "keep-string":
                            out[j] = s
                            kvals[j] = (2, s)
                        else:
                            out[j] = null_lit
                        size += 60 + len(s)
                        continue
                    out[j] = fmt_value(typ, v)
                    kvals[j] = (1, v)
                    size += 60 + len(out[j])
                k = tuple((0,) if kvals[i] is None else kvals[i] for i in key_idx)
                size += 120 * len(key_idx)
                records.append(Rec(k, seq, out))
                seq += 1
                used += size
                if used >= budget:
                    records.sort()
                    if tmpdir is None:
                        base = args.temp_dir
                        if base:
                            os.makedirs(base, exist_ok=True)
                        tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=base)
                        state["tmpdir"] = tmpdir
                    counter += 1
                    runs.append(write_run(records, tmpdir, counter))
                    records = []
                    used = 0

    records.sort()
    if runs:
        if records:
            counter += 1
            runs.append(write_run(records, tmpdir, counter))
            records = []
        stream = merge_runs(runs, tmpdir, counter)
    else:
        stream = records

    if args.output == "-":
        out_f = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="",
                                 write_through=False)
        final_path = None
    elif os.path.exists(args.output) and not os.path.isfile(args.output):
        out_f = open(args.output, "w", encoding="utf-8", newline="")
        final_path = None
    else:
        out_dir = os.path.dirname(os.path.abspath(args.output))
        fd, tmp_out = tempfile.mkstemp(prefix=".merge_out_", dir=out_dir)
        state["tmp_out"] = tmp_out
        out_f = os.fdopen(fd, "w", encoding="utf-8", newline="")
        final_path = args.output
    try:
        w = csv.writer(out_f, delimiter=",", quotechar='"', doublequote=True,
                       lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
        w.writerow(col_names)
        for r in stream:
            w.writerow(r.row)
        out_f.flush()
    finally:
        if args.output == "-":
            out_f.detach()
        elif final_path is None:
            out_f.close()
        else:
            out_f.close()
    if final_path is not None:
        os.replace(state["tmp_out"], final_path)
        state["tmp_out"] = None


def cleanup(state):
    t = state.get("tmp_out")
    if t and os.path.exists(t):
        try:
            os.remove(t)
        except OSError:
            pass
    d = state.get("tmpdir")
    if d:
        shutil.rmtree(d, ignore_errors=True)


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    state = {}

    def on_signal(signum, frame):
        raise SystemExit(128 + signum)

    for sig in (signal.SIGTERM, signal.SIGINT, getattr(signal, "SIGHUP", None)):
        if sig is not None:
            try:
                signal.signal(sig, on_signal)
            except (ValueError, OSError):
                pass
    try:
        run(args, state)
    except FatalError as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except BrokenPipeError:
        try:
            sys.stdout = None
        except Exception:
            pass
        return 1
    except OSError as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except csv.Error as e:
        sys.stderr.write("error: CSV parse error: %s\n" % e)
        return 1
    finally:
        cleanup(state)
    return 0


if __name__ == "__main__":
    sys.exit(main())
