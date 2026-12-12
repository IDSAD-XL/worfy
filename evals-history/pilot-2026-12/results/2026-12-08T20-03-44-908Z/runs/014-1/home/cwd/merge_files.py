#!/usr/bin/env python3
"""CSV Merger and Sorter.

Ingests multiple CSV files, aligns their schemas (explicit or inferred), casts
values to typed columns, and writes one globally sorted CSV using an external
merge sort bounded by --memory-limit-mb.
"""

import argparse
import csv
import heapq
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
# Inference priority: highest first.
PRIORITY = ("timestamp", "date", "bool", "int", "float")

BIT = {t: 1 << i for i, t in enumerate(PRIORITY)}
ALL_BITS = sum(BIT.values())

BOOL_TRUE = {"true", "t", "yes", "y", "1"}
BOOL_FALSE = {"false", "f", "no", "n", "0"}

INT_RE = re.compile(r"^[+-]?\d+$")
FLOAT_RE = re.compile(
    r"^[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)$"
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")

# Fan-in limit for merge passes (bounded number of open files).
MAX_FANIN = 64


class CastError(Exception):
    pass


class UsageError(Exception):
    pass


# ----------------------------------------------------------------------------
# Parsing / casting
# ----------------------------------------------------------------------------

def parse_int(s):
    t = s.strip()
    if not INT_RE.match(t):
        raise CastError
    return int(t)


def parse_float(s):
    t = s.strip()
    try:
        v = float(t)
    except ValueError:
        raise CastError
    if v != v:  # NaN not orderable
        raise CastError
    return v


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
        return date.fromisoformat(t)
    except ValueError:
        raise CastError


def parse_timestamp(s):
    t = s.strip()
    if DATE_RE.match(t):
        try:
            d = date.fromisoformat(t)
        except ValueError:
            raise CastError
        return datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
    if not TS_RE.match(t):
        raise CastError
    try:
        dt = datetime.fromisoformat(t)
    except ValueError:
        raise CastError
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt


def fmt_timestamp(dt):
    base = dt.strftime("%Y-%m-%dT%H:%M:%S")
    if dt.microsecond:
        frac = ("%06d" % dt.microsecond).rstrip("0")
        base += "." + frac
    return base + "Z"


def fmt_value(typ, v):
    if typ == "int":
        return str(v)
    if typ == "float":
        return repr(v)
    if typ == "bool":
        return "true" if v else "false"
    if typ == "date":
        return v.isoformat()
    if typ == "timestamp":
        return fmt_timestamp(v)
    return v


PARSERS = {
    "int": parse_int,
    "float": parse_float,
    "bool": parse_bool,
    "date": parse_date,
    "timestamp": parse_timestamp,
}


def value_mask(s):
    """Bitmask of inferable types that value `s` matches."""
    m = 0
    t = s.strip()
    if TS_RE.match(t):
        try:
            parse_timestamp(t)
            m |= BIT["timestamp"]
        except CastError:
            pass
        return m
    if DATE_RE.match(t):
        try:
            parse_date(t)
            m |= BIT["date"]
        except CastError:
            pass
        return m
    low = t.lower()
    if low in BOOL_TRUE or low in BOOL_FALSE:
        m |= BIT["bool"]
    if INT_RE.match(t):
        m |= BIT["int"] | BIT["float"]
    elif FLOAT_RE.match(t):
        m |= BIT["float"]
    return m


def mask_to_type(mask):
    for t in PRIORITY:
        if mask & BIT[t]:
            return t
    return "string"


# ----------------------------------------------------------------------------
# Sorting helpers
# ----------------------------------------------------------------------------

class Rev(object):
    """Inverts ordering of the wrapped (ascending) key."""
    __slots__ = ("k",)

    def __init__(self, k):
        self.k = k

    def __lt__(self, other):
        return other.k < self.k

    def __gt__(self, other):
        return other.k > self.k

    def __eq__(self, other):
        return self.k == other.k

    def __le__(self, other):
        return other.k <= self.k

    def __ge__(self, other):
        return other.k >= self.k

    def __getstate__(self):
        return self.k

    def __setstate__(self, state):
        self.k = state


# ----------------------------------------------------------------------------
# Input handling
# ----------------------------------------------------------------------------

def open_reader(path, args):
    f = open(path, "r", encoding="utf-8-sig", newline="")
    kw = {"delimiter": ",", "quotechar": args.csv_quotechar, "doublequote": True}
    if args.csv_escapechar:
        kw["escapechar"] = args.csv_escapechar
    return f, csv.reader(f, **kw)


def read_header(reader):
    for row in reader:
        if row:
            return row
    return None


def header_index(header):
    idx = {}
    for i, name in enumerate(header):
        if name not in idx:
            idx[name] = i
    return idx


def is_null_for_inference(s, null_literal, loose):
    if s == null_literal:
        return True
    if loose and s.strip() == "":
        return True
    return False


def infer_schema(paths, args):
    loose = args.infer == "loose"
    null_literal = args.csv_null_literal
    all_cols = set()
    global_mask = {}
    global_seen = {}
    file_types = {}  # col -> set of per-file inferred types
    for path in paths:
        f, reader = open_reader(path, args)
        with f:
            header = read_header(reader)
            if header is None:
                continue
            idx = header_index(header)
            all_cols.update(idx.keys())
            cols = list(idx.items())
            masks = {c: ALL_BITS for c, _ in cols}
            seen = {c: False for c, _ in cols}
            for row in reader:
                if not row:
                    continue
                n = len(row)
                for c, i in cols:
                    if i >= n:
                        continue
                    s = row[i]
                    if is_null_for_inference(s, null_literal, loose):
                        continue
                    m = masks[c]
                    if m:
                        masks[c] = m & value_mask(s)
                    seen[c] = True
            for c, _ in cols:
                if not seen[c]:
                    continue
                if loose:
                    global_mask[c] = global_mask.get(c, ALL_BITS) & masks[c]
                    global_seen[c] = True
                else:
                    file_types.setdefault(c, set()).add(mask_to_type(masks[c]))
    schema = []
    for c in sorted(all_cols):
        if loose:
            t = mask_to_type(global_mask[c]) if global_seen.get(c) else "string"
        else:
            ts = file_types.get(c)
            if not ts or len(ts) != 1:
                t = "string"
            else:
                t = next(iter(ts))
        schema.append((c, t))
    return schema


def load_schema(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise UsageError("cannot read schema %s: %s" % (path, e))
    cols = data.get("columns") if isinstance(data, dict) else None
    if not isinstance(cols, list) or not cols:
        raise UsageError("schema must contain a non-empty 'columns' list")
    schema = []
    names = set()
    for c in cols:
        if not isinstance(c, dict) or "name" not in c:
            raise UsageError("invalid schema column entry: %r" % (c,))
        name = str(c["name"])
        typ = str(c.get("type", "string")).lower()
        if typ not in VALID_TYPES:
            raise UsageError("invalid type %r for column %r" % (typ, name))
        if name in names:
            raise UsageError("duplicate column %r in schema" % name)
        names.add(name)
        schema.append((name, typ))
    return schema


# ----------------------------------------------------------------------------
# Main processing
# ----------------------------------------------------------------------------

class Spiller(object):
    def __init__(self, tmpdir):
        self.tmpdir = tmpdir
        self.files = []
        self.counter = 0

    def new_path(self):
        self.counter += 1
        return os.path.join(self.tmpdir, "run_%06d.bin" % self.counter)

    def write_run(self, records):
        path = self.new_path()
        write_records(path, records)
        self.files.append(path)


BLOCK_SIZE = 512


def write_records(path, records):
    """Write records as a sequence of independent pickled blocks."""
    with open(path, "wb") as f:
        block = []
        for r in records:
            block.append(r)
            if len(block) >= BLOCK_SIZE:
                pickle.dump(block, f, protocol=pickle.HIGHEST_PROTOCOL)
                block = []
        if block:
            pickle.dump(block, f, protocol=pickle.HIGHEST_PROTOCOL)


def iter_run(path):
    with open(path, "rb") as f:
        while True:
            try:
                block = pickle.load(f)
            except EOFError:
                return
            for r in block:
                yield r


def merge_runs(paths):
    return heapq.merge(*[iter_run(p) for p in paths])


def process(args, paths, schema, key_cols, out_stream_factory):
    null_literal = args.csv_null_literal
    on_err = args.on_type_error
    desc = args.desc
    ncols = len(schema)
    col_names = [c for c, _ in schema]
    col_types = [t for _, t in schema]
    col_pos = {c: i for i, c in enumerate(col_names)}
    key_pos = [col_pos[k] for k in key_cols]

    budget = max(1, args.memory_limit_mb) * 1024 * 1024
    # Keep the in-memory run buffer well below the limit (Python overhead).
    buffer_budget = max(256 * 1024, budget // 4)

    tmp_parent = args.temp_dir
    if tmp_parent:
        os.makedirs(tmp_parent, exist_ok=True)
    tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=tmp_parent)
    try:
        spiller = Spiller(tmpdir)
        buf = []
        buf_bytes = 0
        seq = 0
        for path in paths:
            f, reader = open_reader(path, args)
            with f:
                header = read_header(reader)
                if header is None:
                    continue
                idx = header_index(header)
                src = [idx.get(c, -1) for c in col_names]
                line_no = 1
                for row in reader:
                    line_no += 1
                    if not row:
                        continue
                    n = len(row)
                    out = [null_literal] * ncols
                    keyvals = [None] * ncols
                    for j in range(ncols):
                        i = src[j]
                        if i < 0 or i >= n:
                            continue
                        s = row[i]
                        if s == null_literal:
                            continue
                        typ = col_types[j]
                        if typ == "string":
                            out[j] = s
                            keyvals[j] = (1, 0, s)
                            continue
                        if s.strip() == "":
                            continue
                        try:
                            v = PARSERS[typ](s)
                        except CastError:
                            if on_err == "fail":
                                raise CastError(
                                    "%s:%d: cannot cast value %r in column %r to %s"
                                    % (path, line_no, s, col_names[j], typ))
                            if on_err == "keep-string":
                                out[j] = s
                                keyvals[j] = (1, 1, s)
                            continue
                        out[j] = fmt_value(typ, v)
                        keyvals[j] = (1, 0, v)
                    k = tuple(keyvals[p] if keyvals[p] is not None else (0,)
                              for p in key_pos)
                    if desc:
                        k = Rev(k)
                    buf.append((k, seq, out))
                    seq += 1
                    buf_bytes += 200 + sum(len(x) + 90 for x in out) + 120 * len(key_pos)
                    if buf_bytes >= buffer_budget:
                        buf.sort()
                        spiller.write_run(buf)
                        buf = []
                        buf_bytes = 0

        buf.sort()
        if spiller.files:
            if buf:
                spiller.write_run(buf)
            buf = None
            runs = spiller.files
            # Reduce to a bounded number of runs via intermediate passes.
            while len(runs) > MAX_FANIN:
                new_runs = []
                for i in range(0, len(runs), MAX_FANIN):
                    group = runs[i:i + MAX_FANIN]
                    if len(group) == 1:
                        new_runs.append(group[0])
                        continue
                    path = spiller.new_path()
                    write_records(path, merge_runs(group))
                    for g in group:
                        os.remove(g)
                    new_runs.append(path)
                runs = new_runs
            source = merge_runs(runs)
        else:
            source = iter(buf)

        out_f, close = out_stream_factory()
        try:
            w = csv.writer(out_f, delimiter=",", quotechar='"', doublequote=True,
                           quoting=csv.QUOTE_MINIMAL, lineterminator="\n")
            w.writerow(col_names)
            for rec in source:
                w.writerow(rec[2])
            out_f.flush()
        finally:
            close()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def single_char(name):
    def conv(s):
        if len(s) != 1:
            raise argparse.ArgumentTypeError("%s must be a single character" % name)
        return s
    return conv


def build_parser():
    p = argparse.ArgumentParser(description="Merge and sort CSV files.")
    p.add_argument("--output", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--desc", action="store_true")
    p.add_argument("--schema")
    p.add_argument("--infer", choices=["strict", "loose"], default="strict")
    p.add_argument("--on-type-error", choices=["coerce-null", "fail", "keep-string"],
                   default="coerce-null")
    p.add_argument("--memory-limit-mb", type=int, default=256)
    p.add_argument("--temp-dir")
    p.add_argument("--csv-quotechar", type=single_char("--csv-quotechar"), default='"')
    p.add_argument("--csv-escapechar", type=single_char("--csv-escapechar"), default=None)
    p.add_argument("--csv-null-literal", default="")
    p.add_argument("inputs", nargs="+")
    return p


def _term_handler(signum, frame):
    raise SystemExit(128 + signum)


def main(argv=None):
    for sig in (signal.SIGTERM, getattr(signal, "SIGHUP", None)):
        if sig is not None:
            try:
                signal.signal(sig, _term_handler)
            except (ValueError, OSError):
                pass
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.memory_limit_mb <= 0:
            raise UsageError("--memory-limit-mb must be positive")
        keys = [k.strip() for k in args.key.split(",")]
        if not keys or any(k == "" for k in keys):
            raise UsageError("invalid --key specification")
        for pth in args.inputs:
            if not os.path.isfile(pth):
                raise UsageError("input file not found: %s" % pth)
        if args.schema:
            schema = load_schema(args.schema)
        else:
            schema = infer_schema(args.inputs, args)
        names = {c for c, _ in schema}
        missing = [k for k in keys if k not in names]
        if missing:
            raise UsageError("key column(s) not in schema: %s" % ", ".join(missing))

        def out_factory():
            if args.output == "-":
                sys.stdout.reconfigure(newline="")
                return sys.stdout, lambda: None
            f = open(args.output, "w", encoding="utf-8", newline="")
            return f, f.close

        process(args, args.inputs, schema, keys, out_factory)
    except UsageError as e:
        sys.stderr.write("error: %s\n" % e)
        return 2
    except CastError as e:
        sys.stderr.write("error: type cast failed: %s\n" % e)
        return 1
    except (OSError, csv.Error, UnicodeDecodeError) as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except KeyboardInterrupt:
        sys.stderr.write("interrupted\n")
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
