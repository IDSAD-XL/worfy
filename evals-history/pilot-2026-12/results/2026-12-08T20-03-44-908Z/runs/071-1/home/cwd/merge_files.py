#!/usr/bin/env python3
"""CSV Merger and Sorter: merge multiple CSVs, align schemas, external-sort output."""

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
# Inference priority (highest first)
PRIORITY = ("timestamp", "date", "bool", "int", "float", "string")

INT_RE = re.compile(r"^[+-]?\d+$")
FLOAT_RE = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}([.,]\d+)?)?"
    r"(Z|z|[+-]\d{2}(:?\d{2})?)?$"
)
BOOL_TRUE = {"true", "t", "yes", "y", "1"}
BOOL_FALSE = {"false", "f", "no", "n", "0"}


class CastError(Exception):
    pass


class UserError(Exception):
    pass


# ---------------------------------------------------------------- parsing

def parse_int(s):
    s = s.strip()
    if not INT_RE.match(s):
        raise CastError
    return int(s)


def parse_float(s):
    s = s.strip()
    if not FLOAT_RE.match(s):
        low = s.lower().lstrip("+-")
        if low in ("inf", "infinity", "nan"):
            return float(s)
        raise CastError
    return float(s)


def parse_bool(s):
    low = s.strip().lower()
    if low in BOOL_TRUE:
        return True
    if low in BOOL_FALSE:
        return False
    raise CastError


def parse_date(s):
    s = s.strip()
    if not DATE_RE.match(s):
        raise CastError
    try:
        return date.fromisoformat(s)
    except ValueError:
        raise CastError


def parse_timestamp(s, allow_date=True):
    s = s.strip()
    if TS_RE.match(s):
        t = s
        if t[-1] in "Zz":
            t = t[:-1] + "+00:00"
        t = t.replace(",", ".")
        try:
            dt = datetime.fromisoformat(t)
        except ValueError:
            raise CastError
    elif allow_date and DATE_RE.match(s):
        try:
            d = date.fromisoformat(s)
        except ValueError:
            raise CastError
        dt = datetime(d.year, d.month, d.day)
    else:
        raise CastError
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt


PARSERS = {
    "int": parse_int,
    "float": parse_float,
    "bool": parse_bool,
    "date": parse_date,
    "timestamp": parse_timestamp,
}


def format_value(typ, v):
    if typ == "bool":
        return "true" if v else "false"
    if typ == "int":
        return str(v)
    if typ == "float":
        return repr(v)
    if typ == "date":
        return v.isoformat()
    if typ == "timestamp":
        out = v.strftime("%Y-%m-%dT%H:%M:%S")
        if v.microsecond:
            out += (".%06d" % v.microsecond).rstrip("0")
        return out + "Z"
    return v


def candidate_types(s):
    """Set of types a non-null value can be parsed as (for inference)."""
    c = {"string"}
    st = s.strip()
    if not st:
        return c
    try:
        parse_timestamp(st, allow_date=False)
        c.add("timestamp")
    except CastError:
        pass
    if DATE_RE.match(st):
        try:
            parse_date(st)
            c.add("date")
        except CastError:
            pass
    low = st.lower()
    if low in BOOL_TRUE or low in BOOL_FALSE:
        c.add("bool")
    if INT_RE.match(st):
        c.add("int")
        c.add("float")
    elif FLOAT_RE.match(st):
        c.add("float")
    return c


def best_type(cands):
    for t in PRIORITY:
        if t in cands:
            return t
    return "string"


# ---------------------------------------------------------------- CSV io

def open_reader(path, args):
    f = open(path, "r", encoding="utf-8-sig", newline="")
    kw = dict(delimiter=",", quotechar=args.csv_quotechar, doublequote=True,
              strict=False)
    if args.csv_escapechar:
        kw["escapechar"] = args.csv_escapechar
    return f, csv.reader(f, **kw)


def read_header(reader):
    try:
        header = next(reader)
    except StopIteration:
        return []
    return header


def header_index(header):
    idx = {}
    for i, h in enumerate(header):
        if h not in idx:
            idx[h] = i
    return idx


# ---------------------------------------------------------------- schema

def load_schema(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise UserError("cannot read schema %s: %s" % (path, e))
    cols = data.get("columns") if isinstance(data, dict) else None
    if not isinstance(cols, list) or not cols:
        raise UserError("schema must contain a non-empty 'columns' list")
    out = []
    seen = set()
    for c in cols:
        if not isinstance(c, dict) or "name" not in c:
            raise UserError("invalid schema column entry: %r" % (c,))
        name = str(c["name"])
        typ = str(c.get("type", "string")).lower()
        if typ not in VALID_TYPES:
            raise UserError("invalid type %r for column %r" % (typ, name))
        if name in seen:
            raise UserError("duplicate column %r in schema" % name)
        seen.add(name)
        out.append((name, typ))
    return out


def is_null_for_inference(v, args):
    if v == args.csv_null_literal:
        return True
    if args.infer == "loose" and v.strip() == "":
        return True
    return False


def infer_schema(inputs, args):
    names = set()
    per_file = []  # list of dict col -> candidate set (None = no values seen)
    for path in inputs:
        f, reader = open_reader(path, args)
        try:
            header = read_header(reader)
            idx = header_index(header)
            names.update(idx.keys())
            cands = {name: None for name in idx}
            cache = {}
            for row in reader:
                if not row:
                    continue
                for name, i in idx.items():
                    if i >= len(row):
                        continue
                    v = row[i]
                    if is_null_for_inference(v, args):
                        continue
                    cur = cands[name]
                    if cur is not None and len(cur) == 1:
                        continue  # already only string
                    c = cache.get(v)
                    if c is None:
                        c = frozenset(candidate_types(v))
                        if len(cache) < 10000:
                            cache[v] = c
                    cands[name] = set(c) if cur is None else (cur & c)
        finally:
            f.close()
        per_file.append(cands)

    schema = []
    for name in sorted(names):
        if args.infer == "loose":
            total = None
            for cands in per_file:
                c = cands.get(name)
                if c is None:
                    continue
                total = set(c) if total is None else (total & c)
            typ = best_type(total) if total else "string"
        else:
            types = set()
            for cands in per_file:
                c = cands.get(name)
                if c is None:
                    continue
                types.add(best_type(c))
            typ = types.pop() if len(types) == 1 else "string"
        schema.append((name, typ))
    return schema


# ---------------------------------------------------------------- sorting

def make_converter(schema, key_idx, args):
    null = args.csv_null_literal
    mode = args.on_type_error
    types = [t for _, t in schema]

    def convert(raw_vals, path, lineno):
        """raw_vals: list of str or None (missing). Returns (key, out_row)."""
        out = []
        keyparts = {}
        for ci, (v, typ) in enumerate(zip(raw_vals, types)):
            kp = None
            if v is None or v == null:
                o = null
                kp = (0,)
            elif typ == "string":
                o = v
                kp = (1, v)
            elif v.strip() == "":
                o = null
                kp = (0,)
            else:
                try:
                    pv = PARSERS[typ](v)
                    o = format_value(typ, pv)
                    if typ == "float" and pv != pv:
                        kp = (3, o)  # NaN sorts after numbers
                    else:
                        kp = (1, pv)
                except CastError:
                    if mode == "fail":
                        raise UserError(
                            "%s:%d: cannot cast %r to %s for column %r"
                            % (path, lineno, v, typ, schema[ci][0]))
                    if mode == "keep-string":
                        o = v
                        kp = (2, v)
                    else:
                        o = null
                        kp = (0,)
            out.append(o)
            keyparts[ci] = kp
        key = tuple(keyparts[i] for i in key_idx)
        return key, out

    return convert


def iter_records(inputs, schema, key_idx, args):
    convert = make_converter(schema, key_idx, args)
    names = [n for n, _ in schema]
    for path in inputs:
        f, reader = open_reader(path, args)
        try:
            header = read_header(reader)
            idx = header_index(header)
            mapping = [idx.get(n) for n in names]
            lineno = 1
            for row in reader:
                lineno += 1
                if not row:
                    continue
                n = len(row)
                raw = [row[i] if (i is not None and i < n) else None
                       for i in mapping]
                yield convert(raw, path, lineno)
        finally:
            f.close()


def est_size(rec):
    key, out = rec
    s = 200 + 64 * len(key)
    for v in out:
        s += 56 + len(v)
    return s


def write_run(records, tmpdir, counter):
    path = os.path.join(tmpdir, "run_%06d.pkl" % counter)
    with open(path, "wb") as f:
        dump = pickle.dump
        proto = pickle.HIGHEST_PROTOCOL
        for r in records:
            dump(r, f, proto)
    return path


def read_run(path):
    with open(path, "rb", buffering=65536) as f:
        load = pickle.load
        while True:
            try:
                yield load(f)
            except EOFError:
                return


def keyfn(rec):
    return rec[0]


MAX_FANIN = 64


def external_sort(records, tmpdir, budget, reverse):
    """Return iterator of records in sorted order (stable)."""
    runs = []
    buf = []
    size = 0
    counter = 0
    for rec in records:
        buf.append(rec)
        size += est_size(rec)
        if size >= budget:
            buf.sort(key=keyfn, reverse=reverse)
            runs.append(write_run(buf, tmpdir, counter))
            counter += 1
            buf = []
            size = 0
    if not runs:
        buf.sort(key=keyfn, reverse=reverse)
        return iter(buf)
    if buf:
        buf.sort(key=keyfn, reverse=reverse)
        runs.append(write_run(buf, tmpdir, counter))
        counter += 1
        buf = []
    # multi-level merge preserving run order (stability)
    while len(runs) > MAX_FANIN:
        new_runs = []
        for i in range(0, len(runs), MAX_FANIN):
            group = runs[i:i + MAX_FANIN]
            if len(group) == 1:
                new_runs.append(group[0])
                continue
            merged = heapq.merge(*[read_run(p) for p in group],
                                 key=keyfn, reverse=reverse)
            new_runs.append(write_run(merged, tmpdir, counter))
            counter += 1
            for p in group:
                try:
                    os.remove(p)
                except OSError:
                    pass
        runs = new_runs
    return heapq.merge(*[read_run(p) for p in runs], key=keyfn, reverse=reverse)


# ---------------------------------------------------------------- main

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
    p.add_argument("--csv-quotechar", type=single_char("quotechar"), default='"')
    p.add_argument("--csv-escapechar", type=single_char("escapechar"), default=None)
    p.add_argument("--csv-null-literal", default="")
    p.add_argument("inputs", nargs="+")
    return p


def run(args, tmpdir):
    for path in args.inputs:
        if not os.path.isfile(path):
            raise UserError("input file not found: %s" % path)
    if args.memory_limit_mb <= 0:
        raise UserError("--memory-limit-mb must be positive")

    keys = [k.strip() for k in args.key.split(",")]
    if not keys or any(k == "" for k in keys):
        raise UserError("invalid --key specification")

    if args.schema:
        schema = load_schema(args.schema)
    else:
        schema = infer_schema(args.inputs, args)

    names = [n for n, _ in schema]
    pos = {n: i for i, n in enumerate(names)}
    key_idx = []
    for k in keys:
        if k not in pos:
            raise UserError("key column %r not present in resolved schema" % k)
        key_idx.append(pos[k])

    # Use a fraction of the limit for in-memory buffers (Python overhead is large).
    budget = max(256 * 1024, int(args.memory_limit_mb * 1024 * 1024 * 0.25))
    records = iter_records(args.inputs, schema, key_idx, args)
    sorted_iter = external_sort(records, tmpdir, budget, args.desc)

    # All casting happens during run generation, so errors surface before output.
    if args.output == "-":
        out_f = sys.stdout
        close = False
    else:
        out_dir = os.path.dirname(os.path.abspath(args.output))
        tmp_out = tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", newline="", dir=out_dir,
            prefix=".merge_tmp_", suffix=".csv", delete=False)
        out_f = tmp_out
        close = True
    try:
        w = csv.writer(out_f, delimiter=",", quotechar='"', doublequote=True,
                       lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
        w.writerow(names)
        for _, row in sorted_iter:
            w.writerow(row)
        out_f.flush()
    except BaseException:
        if close:
            out_f.close()
            try:
                os.remove(out_f.name)
            except OSError:
                pass
        raise
    if close:
        out_f.close()
        os.replace(out_f.name, args.output)


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    def on_signal(signum, frame):
        raise SystemExit(128 + signum)

    for sig in (signal.SIGTERM, signal.SIGHUP):
        try:
            signal.signal(sig, on_signal)
        except (ValueError, OSError, AttributeError):
            pass

    try:
        if args.temp_dir:
            os.makedirs(args.temp_dir, exist_ok=True)
        tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=args.temp_dir)
    except OSError as e:
        sys.stderr.write("error: cannot create temp dir: %s\n" % e)
        return 2
    try:
        run(args, tmpdir)
        return 0
    except UserError as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except (OSError, csv.Error, UnicodeDecodeError) as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except KeyboardInterrupt:
        return 130
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


if __name__ == "__main__":
    try:
        rc = main()
        sys.stdout.flush()
    except BrokenPipeError:
        try:
            sys.stdout = open(os.devnull, "w")
        except OSError:
            pass
        rc = 1
    sys.exit(rc)
