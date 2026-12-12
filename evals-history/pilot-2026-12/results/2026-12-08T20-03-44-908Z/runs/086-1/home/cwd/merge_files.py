#!/usr/bin/env python3
"""CSV Merger and Sorter.

Ingests multiple CSV files, aligns their schemas (given or inferred), casts
values, and writes one globally sorted CSV. Sorting is an external merge sort
bounded by --memory-limit-mb, so inputs larger than memory are supported.
"""

import argparse
import csv
import datetime as dt
import heapq
import json
import os
import pickle
import re
import shutil
import signal
import sys
import tempfile

csv.field_size_limit(min(sys.maxsize, 2**31 - 1))

TYPES = ("string", "int", "float", "bool", "date", "timestamp")
# Highest priority first.
PRIORITY = ("timestamp", "date", "bool", "int", "float", "string")

INT_RE = re.compile(r"^[+-]?\d+$")
FLOAT_RE = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")

BOOL_TRUE = {"true", "t", "yes", "y", "1"}
BOOL_FALSE = {"false", "f", "no", "n", "0"}

MAX_OPEN_RUNS = 64
BLOCK_ROWS = 256


class CastError(Exception):
    pass


class UsageError(Exception):
    pass


# --------------------------------------------------------------------------
# Parsing / casting
# --------------------------------------------------------------------------

def parse_int(s):
    t = s.strip()
    if not INT_RE.match(t):
        raise CastError
    return int(t)


def parse_float(s):
    t = s.strip()
    if not FLOAT_RE.match(t):
        raise CastError
    return float(t)


def parse_bool(s):
    t = s.strip().lower()
    if t in BOOL_TRUE:
        return True
    if t in BOOL_FALSE:
        return False
    raise CastError


def parse_date(s):
    t = s.strip()
    if not DATE_RE.match(t):
        raise CastError
    try:
        return dt.date.fromisoformat(t)
    except ValueError:
        raise CastError


def parse_timestamp(s, allow_date=True):
    t = s.strip()
    if TS_RE.match(t):
        if t[-1] in "zZ":
            t = t[:-1] + "+00:00"
        try:
            v = dt.datetime.fromisoformat(t)
        except ValueError:
            raise CastError
    elif allow_date and DATE_RE.match(t):
        try:
            d = dt.date.fromisoformat(t)
        except ValueError:
            raise CastError
        v = dt.datetime(d.year, d.month, d.day)
    else:
        raise CastError
    if v.tzinfo is None:
        v = v.replace(tzinfo=dt.timezone.utc)
    else:
        v = v.astimezone(dt.timezone.utc)
    return v


PARSERS = {
    "string": lambda s: s,
    "int": parse_int,
    "float": parse_float,
    "bool": parse_bool,
    "date": parse_date,
    "timestamp": parse_timestamp,
}


def fmt_float(v):
    r = repr(v)
    return r


def fmt_timestamp(v):
    base = v.strftime("%Y-%m-%dT%H:%M:%S")
    if v.microsecond:
        base += ("." + "%06d" % v.microsecond).rstrip("0")
    return base + "Z"


FORMATTERS = {
    "string": lambda v: v,
    "int": str,
    "float": fmt_float,
    "bool": lambda v: "true" if v else "false",
    "date": lambda v: v.isoformat(),
    "timestamp": fmt_timestamp,
}


def value_types(s):
    """Set of non-string types that a raw (non-null) value parses as."""
    out = set()
    t = s.strip()
    if not t:
        return out
    if t.lower() in BOOL_TRUE or t.lower() in BOOL_FALSE:
        out.add("bool")
    if INT_RE.match(t):
        out.add("int")
        out.add("float")
    elif FLOAT_RE.match(t):
        out.add("float")
    if DATE_RE.match(t):
        try:
            parse_date(t)
            out.add("date")
        except CastError:
            pass
    elif TS_RE.match(t):
        try:
            parse_timestamp(t, allow_date=False)
            out.add("timestamp")
        except CastError:
            pass
    return out


def best_type(candidates):
    if candidates is None:
        return "string"
    for t in PRIORITY:
        if t in candidates:
            return t
    return "string"


# --------------------------------------------------------------------------
# CSV I/O
# --------------------------------------------------------------------------

def make_reader(fh, args):
    kw = {"delimiter": ",", "quotechar": args.csv_quotechar, "strict": False}
    kw["doublequote"] = True
    if args.csv_escapechar and args.csv_escapechar != args.csv_quotechar:
        kw["escapechar"] = args.csv_escapechar
    return csv.reader(fh, **kw)


def iter_file(path, args):
    """Yield (header, row_iterator) for a CSV file."""
    fh = open(path, "r", encoding="utf-8-sig", newline="")
    try:
        reader = make_reader(fh, args)
        try:
            header = next(reader)
        except StopIteration:
            header = []
        yield header, reader
    finally:
        fh.close()


def is_null(raw, null_literal, ctype):
    if raw is None:
        return True
    if raw == null_literal:
        return True
    if ctype != "string" and raw.strip() == "":
        return True
    return False


# --------------------------------------------------------------------------
# Schema
# --------------------------------------------------------------------------

def load_schema(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError) as e:
        raise UsageError("cannot read schema %s: %s" % (path, e))
    cols = data.get("columns") if isinstance(data, dict) else None
    if not isinstance(cols, list) or not cols:
        raise UsageError("schema must contain a non-empty 'columns' list")
    names, types = [], []
    for c in cols:
        if not isinstance(c, dict) or "name" not in c:
            raise UsageError("each schema column needs a 'name'")
        name = str(c["name"])
        ctype = str(c.get("type", "string")).lower()
        if ctype not in TYPES:
            raise UsageError("invalid type %r for column %r" % (ctype, name))
        if name in names:
            raise UsageError("duplicate column %r in schema" % name)
        names.append(name)
        types.append(ctype)
    return names, types


def infer_schema(paths, args):
    null_literal = args.csv_null_literal
    all_cols = set()
    # strict: per-file inferred type per column; loose: global candidates
    global_cand = {}
    per_file_types = {}
    for path in paths:
        for header, reader in iter_file(path, args):
            all_cols.update(header)
            idx = {}
            for i, h in enumerate(header):
                idx.setdefault(h, i)
            cand = {h: None for h in idx}
            nonempty = {h: False for h in idx}
            items = list(idx.items())
            for row in reader:
                n = len(row)
                for h, i in items:
                    if i >= n:
                        continue
                    raw = row[i]
                    if raw == null_literal or raw.strip() == "":
                        continue
                    nonempty[h] = True
                    c = cand[h]
                    if c is not None and not c:
                        continue
                    vt = value_types(raw)
                    cand[h] = vt if c is None else (c & vt)
            for h in idx:
                if not nonempty[h]:
                    continue
                c = cand[h] or set()
                if args.infer == "strict":
                    per_file_types.setdefault(h, set()).add(best_type(c))
                else:
                    g = global_cand.get(h)
                    global_cand[h] = set(c) if g is None else (g & c)
    names = sorted(all_cols)
    types = []
    for n in names:
        if args.infer == "strict":
            ts = per_file_types.get(n)
            types.append(ts.pop() if ts and len(ts) == 1 else "string")
        else:
            types.append(best_type(global_cand.get(n)))
    return names, types


# --------------------------------------------------------------------------
# Sort keys
# --------------------------------------------------------------------------

NULL_COMP = (0,)


class SortItem(object):
    __slots__ = ("key", "seq", "row")
    desc = False

    def __init__(self, key, seq, row):
        self.key = key
        self.seq = seq
        self.row = row

    def __lt__(self, other):
        a, b = self.key, other.key
        if a != b:
            if SortItem.desc:
                return a > b
            return a < b
        return self.seq < other.seq


# --------------------------------------------------------------------------
# External sort
# --------------------------------------------------------------------------

def write_run(items, tmpdir, run_id):
    items.sort()
    path = os.path.join(tmpdir, "run_%06d.bin" % run_id)
    with open(path, "wb") as fh:
        dump_items(items, fh)
    return path


def dump_items(iterable, fh):
    """Write records in independently pickled blocks of BLOCK_ROWS."""
    block = []
    for it in iterable:
        block.append((it.key, it.seq, it.row))
        if len(block) >= BLOCK_ROWS:
            pickle.dump(block, fh, protocol=pickle.HIGHEST_PROTOCOL)
            block = []
    if block:
        pickle.dump(block, fh, protocol=pickle.HIGHEST_PROTOCOL)


def read_run(path):
    with open(path, "rb") as fh:
        while True:
            try:
                block = pickle.load(fh)
            except EOFError:
                return
            for k, s, r in block:
                yield SortItem(k, s, r)


def merge_runs(paths, tmpdir, counter):
    """Reduce number of runs to <= MAX_OPEN_RUNS by multi-level merging."""
    while len(paths) > MAX_OPEN_RUNS:
        new_paths = []
        for i in range(0, len(paths), MAX_OPEN_RUNS):
            group = paths[i:i + MAX_OPEN_RUNS]
            if len(group) == 1:
                new_paths.append(group[0])
                continue
            counter[0] += 1
            out = os.path.join(tmpdir, "run_%06d.bin" % counter[0])
            with open(out, "wb") as fh:
                dump_items(heapq.merge(*[read_run(g) for g in group]), fh)
            for g in group:
                os.remove(g)
            new_paths.append(out)
        paths = new_paths
    return paths


def run(args):
    if args.memory_limit_mb is not None and args.memory_limit_mb <= 0:
        raise UsageError("--memory-limit-mb must be positive")
    if len(args.csv_quotechar) != 1:
        raise UsageError("--csv-quotechar must be a single character")
    if args.csv_escapechar is not None and len(args.csv_escapechar) != 1:
        raise UsageError("--csv-escapechar must be a single character")
    for p in args.inputs:
        if not os.path.isfile(p):
            raise UsageError("input file not found: %s" % p)

    keys = [k.strip() for k in args.key.split(",")]
    if not keys or any(not k for k in keys):
        raise UsageError("invalid --key")

    if args.schema:
        names, types = load_schema(args.schema)
    else:
        names, types = infer_schema(args.inputs, args)

    col_index = {n: i for i, n in enumerate(names)}
    for k in keys:
        if k not in col_index:
            raise UsageError("key column %r not present in resolved schema" % k)
    key_idx = [col_index[k] for k in keys]

    SortItem.desc = args.desc
    null_literal = args.csv_null_literal
    on_err = args.on_type_error
    parsers = [PARSERS[t] for t in types]
    formatters = [FORMATTERS[t] for t in types]
    ncols = len(names)

    mem_limit = (args.memory_limit_mb or 256) * 1024 * 1024
    budget = max(256 * 1024, mem_limit // 4)

    base_tmp = args.temp_dir
    if base_tmp:
        os.makedirs(base_tmp, exist_ok=True)
    tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=base_tmp)
    try:
        runs = []
        buf = []
        buf_bytes = 0
        seq = 0
        counter = [0]
        for path in args.inputs:
            for header, reader in iter_file(path, args):
                mapping = []
                seen = set()
                for i, h in enumerate(header):
                    if h in col_index and h not in seen:
                        seen.add(h)
                        mapping.append((col_index[h], i))
                for lineno, row in enumerate(reader, start=2):
                    if not row:
                        continue
                    n = len(row)
                    out = [null_literal] * ncols
                    kcomp = [NULL_COMP] * ncols  # only key slots used
                    for ci, fi in mapping:
                        if fi >= n:
                            continue
                        raw = row[fi]
                        ctype = types[ci]
                        if is_null(raw, null_literal, ctype):
                            continue
                        try:
                            v = parsers[ci](raw)
                        except CastError:
                            if on_err == "fail":
                                raise CastError(
                                    "%s:%d: cannot cast value %r in column %r to %s"
                                    % (path, lineno, raw, names[ci], ctype))
                            if on_err == "keep-string":
                                out[ci] = raw
                                kcomp[ci] = (1, 1, raw)
                            continue
                        out[ci] = formatters[ci](v)
                        kcomp[ci] = (1, 0, v)
                    key = tuple(kcomp[i] for i in key_idx)
                    buf.append(SortItem(key, seq, out))
                    seq += 1
                    buf_bytes += 200 + 120 * ncols + sum(len(x) for x in out) * 2
                    if buf_bytes >= budget:
                        counter[0] += 1
                        runs.append(write_run(buf, tmpdir, counter[0]))
                        buf = []
                        buf_bytes = 0

        if runs:
            if buf:
                counter[0] += 1
                runs.append(write_run(buf, tmpdir, counter[0]))
                buf = []
            runs = merge_runs(runs, tmpdir, counter)
            stream = heapq.merge(*[read_run(r) for r in runs])
        else:
            buf.sort()
            stream = iter(buf)

        if args.output == "-":
            out_fh = sys.stdout
            close = False
            try:
                out_fh.reconfigure(newline="", encoding="utf-8")
            except Exception:
                pass
        else:
            out_dir = os.path.dirname(os.path.abspath(args.output))
            if not os.path.isdir(out_dir):
                os.makedirs(out_dir, exist_ok=True)
            out_fh = open(args.output, "w", encoding="utf-8", newline="")
            close = True
        try:
            w = csv.writer(out_fh, delimiter=",", quotechar='"', doublequote=True,
                           lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
            w.writerow(names)
            for it in stream:
                w.writerow(it.row)
            out_fh.flush()
        finally:
            if close:
                out_fh.close()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def parse_args(argv):
    ap = argparse.ArgumentParser(description="Merge and sort CSV files.")
    ap.add_argument("--output", required=True)
    ap.add_argument("--key", required=True)
    ap.add_argument("--desc", action="store_true")
    ap.add_argument("--schema")
    ap.add_argument("--infer", choices=["strict", "loose"], default="strict")
    ap.add_argument("--on-type-error", choices=["coerce-null", "fail", "keep-string"],
                    default="coerce-null")
    ap.add_argument("--memory-limit-mb", type=int, default=None)
    ap.add_argument("--temp-dir")
    ap.add_argument("--csv-quotechar", default='"')
    ap.add_argument("--csv-escapechar", default=None)
    ap.add_argument("--csv-null-literal", default="")
    ap.add_argument("inputs", nargs="+")
    return ap.parse_args(argv)


def _on_signal(signum, frame):
    raise SystemExit(128 + signum)


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    for sig in (signal.SIGTERM, getattr(signal, "SIGHUP", None)):
        if sig is not None:
            try:
                signal.signal(sig, _on_signal)
            except (ValueError, OSError):
                pass
    try:
        run(args)
    except UsageError as e:
        sys.stderr.write("error: %s\n" % e)
        return 2
    except CastError as e:
        sys.stderr.write("error: type cast failed: %s\n" % e)
        return 1
    except (OSError, csv.Error, UnicodeDecodeError) as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except BrokenPipeError:
        return 1
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
