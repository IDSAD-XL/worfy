#!/usr/bin/env python3
"""CSV Merger and Sorter.

Ingests multiple CSV files, aligns their schemas, casts values and produces a
single CSV sorted globally by one or more key columns.  Sorting is an external
merge sort, so inputs larger than --memory-limit-mb are handled by spilling
sorted runs to temporary files.
"""
import argparse
import csv
import datetime as _dt
import heapq
import json
import os
import pickle
import re
import shutil
import signal
import struct
import sys
import tempfile

csv.field_size_limit(min(sys.maxsize, 2 ** 31 - 1))

TYPES = ("string", "int", "float", "bool", "date", "timestamp")
# Highest priority first.
PRIORITY = ("timestamp", "date", "bool", "int", "float", "string")

TRUE_VALUES = {"true", "t", "yes", "y", "1"}
FALSE_VALUES = {"false", "f", "no", "n", "0"}

_INT_RE = re.compile(r"^[+-]?\d+$", re.ASCII)
_FLOAT_RE = re.compile(
    r"^[+-]?((\d+(\.\d*)?)|(\.\d+))([eE][+-]?\d+)?$", re.ASCII
)
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$", re.ASCII)
_TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}", re.ASCII)


_LEN = struct.Struct("<I")


class CastError(Exception):
    pass


class UsageError(Exception):
    pass


# --------------------------------------------------------------------------
# Parsing / casting
# --------------------------------------------------------------------------

def parse_int(s):
    t = s.strip()
    if not _INT_RE.match(t):
        raise CastError("not an int")
    return int(t)


def parse_float(s):
    t = s.strip()
    if not _FLOAT_RE.match(t):
        low = t.lower().lstrip("+-")
        if low in ("inf", "infinity", "nan"):
            return float(t)
        raise CastError("not a float")
    return float(t)


def parse_bool(s):
    t = s.strip().lower()
    if t in TRUE_VALUES:
        return True
    if t in FALSE_VALUES:
        return False
    raise CastError("not a bool")


def parse_date(s):
    t = s.strip()
    if not _DATE_RE.match(t):
        raise CastError("not a date")
    try:
        return _dt.date.fromisoformat(t)
    except ValueError:
        raise CastError("not a date")


def parse_timestamp(s, require_time=False):
    t = s.strip()
    if require_time and not _TS_RE.match(t):
        raise CastError("not a timestamp")
    if not t or not t[:4].isdigit():
        raise CastError("not a timestamp")
    u = t
    if u.endswith(("z", "Z")):
        u = u[:-1] + "+00:00"
    try:
        d = _dt.datetime.fromisoformat(u)
        if d.tzinfo is None:
            d = d.replace(tzinfo=_dt.timezone.utc)
        else:
            d = d.astimezone(_dt.timezone.utc)
    except (ValueError, OverflowError):
        raise CastError("not a timestamp")
    return d.replace(tzinfo=None)  # naive UTC for comparisons


def parse_value(typ, s):
    if typ == "string":
        return s
    if typ == "int":
        return parse_int(s)
    if typ == "float":
        return parse_float(s)
    if typ == "bool":
        return parse_bool(s)
    if typ == "date":
        return parse_date(s)
    if typ == "timestamp":
        return parse_timestamp(s)
    raise CastError("unknown type")


def format_value(typ, v):
    if typ == "string":
        return v
    if typ == "int":
        return str(v)
    if typ == "float":
        if v != v:
            return "nan"
        if v in (float("inf"), float("-inf")):
            return "inf" if v > 0 else "-inf"
        return repr(v)
    if typ == "bool":
        return "true" if v else "false"
    if typ == "date":
        return v.isoformat()
    if typ == "timestamp":
        out = "%04d-%02d-%02dT%02d:%02d:%02d" % (
            v.year, v.month, v.day, v.hour, v.minute, v.second)
        if v.microsecond:
            out += ("." + "%06d" % v.microsecond).rstrip("0")
        return out + "Z"
    return str(v)


def candidate_types(s):
    """Set of non-string types that value s parses as (for inference)."""
    out = set()
    t = s.strip()
    if not t:
        return out
    try:
        parse_timestamp(t, require_time=True)
        out.add("timestamp")
    except CastError:
        pass
    try:
        parse_date(t)
        out.add("date")
    except CastError:
        pass
    if t.lower() in TRUE_VALUES or t.lower() in FALSE_VALUES:
        out.add("bool")
    if _INT_RE.match(t):
        out.add("int")
    if _FLOAT_RE.match(t):
        out.add("float")
    return out


def pick_type(cands):
    if cands is None:
        return "string"
    for t in PRIORITY:
        if t in cands:
            return t
    return "string"


# --------------------------------------------------------------------------
# CSV I/O
# --------------------------------------------------------------------------

def make_reader(fh, args):
    kw = dict(delimiter=",", quotechar=args.csv_quotechar, doublequote=True,
              strict=False)
    if args.csv_escapechar:
        kw["escapechar"] = args.csv_escapechar
    return csv.reader(fh, **kw)


def open_input(path):
    return open(path, "r", encoding="utf-8-sig", newline="")


def read_header(reader):
    for row in reader:
        if not row:
            continue
        return row
    return None


def is_null(cell, null_literal):
    return cell == "" or cell == null_literal


# --------------------------------------------------------------------------
# Schema resolution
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
    out = []
    seen = set()
    for c in cols:
        if not isinstance(c, dict) or "name" not in c:
            raise UsageError("invalid schema column entry: %r" % (c,))
        name = str(c["name"])
        typ = str(c.get("type", "string")).lower()
        if typ not in TYPES:
            raise UsageError("invalid type %r for column %r" % (typ, name))
        if name in seen:
            raise UsageError("duplicate column %r in schema" % name)
        seen.add(name)
        out.append((name, typ))
    return out


def infer_schema(paths, args):
    loose = args.infer == "loose"
    # strict: per-file inference; files whose candidate types are disjoint
    #         conflict and the column falls back to string.
    # loose:  all non-null values across all files are pooled.
    null_lit = args.csv_null_literal
    names = set()
    # global candidate sets: None = no observation yet
    global_cands = {}
    picked = {}
    for path in paths:
        with open_input(path) as fh:
            reader = make_reader(fh, args)
            header = read_header(reader)
            if header is None:
                continue
            idx = {}
            for i, h in enumerate(header):
                if h not in idx:
                    idx[h] = i
            names.update(idx.keys())
            file_cands = {h: None for h in idx}
            items = list(idx.items())
            for row in reader:
                if not row:
                    continue
                n = len(row)
                for h, i in items:
                    if i >= n:
                        continue  # missing field -> null
                    cell = row[i]
                    if cell == null_lit and cell != "":
                        continue
                    if cell == "":
                        continue  # empty = null, never affects inference
                    cur = file_cands[h]
                    if cur is not None and not cur:
                        continue  # already string
                    c = candidate_types(cell)
                    file_cands[h] = c if cur is None else (cur & c)
            for h, c in file_cands.items():
                if c is None:
                    continue
                g = global_cands.get(h)
                global_cands[h] = c if g is None else (g & c)
                picked.setdefault(h, set()).add(pick_type(c))
    schema = []
    for n in sorted(names):
        g = global_cands.get(n)
        if loose or g is None:
            t = pick_type(g)
        else:
            kinds = picked[n]
            if len(kinds) == 1:
                t = next(iter(kinds))
            elif kinds == {"bool", "int"} and pick_type(g) == "int":
                # a file holding only 0/1 is ambiguous, not a conflict
                t = "int"
            else:
                t = "string"
        schema.append((n, t))
    return schema


# --------------------------------------------------------------------------
# External sort
# --------------------------------------------------------------------------

def make_key_part(typ, raw_null, value, kept_string):
    if raw_null:
        return (0,)
    if kept_string:
        return (1, 2, value)
    if isinstance(value, float) and value != value:
        return (1, 1, 0)  # NaN: grouped after all numbers
    return (1, 0, value)


def write_run(tmpdir, records, run_no):
    path = os.path.join(tmpdir, "run_%06d.bin" % run_no)
    dumps = pickle.dumps
    proto = pickle.HIGHEST_PROTOCOL
    pack = _LEN.pack
    with open(path, "wb", buffering=1 << 16) as fh:
        write = fh.write
        for rec in records:
            data = dumps(rec, proto)
            write(pack(len(data)))
            write(data)
    return path


def iter_run(path):
    loads = pickle.loads
    unpack = _LEN.unpack
    size = _LEN.size
    with open(path, "rb", buffering=1 << 16) as fh:
        read = fh.read
        while True:
            head = read(size)
            if len(head) < size:
                return
            (n,) = unpack(head)
            yield loads(read(n))


def _rec_key(rec):
    return rec[0]


def merge_runs(run_paths, tmpdir, reverse, fan_in, counter):
    """Reduce the number of runs to <= fan_in, preserving run order."""
    while len(run_paths) > fan_in:
        new_paths = []
        for i in range(0, len(run_paths), fan_in):
            group = run_paths[i:i + fan_in]
            if len(group) == 1:
                new_paths.append(group[0])
                continue
            counter[0] += 1
            merged = heapq.merge(*[iter_run(p) for p in group],
                                 key=_rec_key, reverse=reverse)
            new_paths.append(write_run(tmpdir, merged, counter[0]))
            for p in group:
                try:
                    os.remove(p)
                except OSError:
                    pass
        run_paths = new_paths
    return run_paths


def run(args):
    for p in args.inputs:
        if not os.path.exists(p) or os.path.isdir(p):
            raise UsageError("input file not found: %s" % p)
    base_tmp = args.temp_dir
    if base_tmp:
        os.makedirs(base_tmp, exist_ok=True)
    tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=base_tmp)
    try:
        # Inputs are read twice (inference, then sorting); spool pipes/FIFOs
        # to disk so they can be re-read.
        paths = []
        for i, p in enumerate(args.inputs):
            if os.path.isfile(p):
                paths.append(p)
                continue
            spool = os.path.join(tmpdir, "input_%06d.csv" % i)
            with open(p, "rb") as src, open(spool, "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)
            paths.append(spool)
        _run(args, paths, tmpdir)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def _run(args, paths, tmpdir):

    keys = [k.strip() for k in args.key.split(",")]
    if not keys or any(k == "" for k in keys):
        raise UsageError("--key must list one or more column names")

    if args.schema:
        schema = load_schema(args.schema)
    else:
        schema = infer_schema(paths, args)

    col_names = [n for n, _ in schema]
    col_index = {n: i for i, n in enumerate(col_names)}
    for k in keys:
        if k not in col_index:
            raise UsageError("key column %r is not present in resolved schema" % k)
    key_idx = [col_index[k] for k in keys]
    col_types = [t for _, t in schema]

    null_lit = args.csv_null_literal
    on_err = args.on_type_error
    reverse = args.desc

    mem_bytes = max(1, args.memory_limit_mb) * 1024 * 1024
    # Python objects are far larger than raw text; keep a wide margin.
    chunk_budget = max(64 * 1024, mem_bytes // 10)

    try:
        run_paths = []
        counter = [0]
        buf = []
        buf_bytes = 0
        seq = 0
        ncols = len(col_names)

        def flush():
            nonlocal buf, buf_bytes
            if not buf:
                return
            buf.sort(key=_rec_key, reverse=reverse)
            counter[0] += 1
            run_paths.append(write_run(tmpdir, buf, counter[0]))
            buf = []
            buf_bytes = 0

        for path in paths:
            with open_input(path) as fh:
                reader = make_reader(fh, args)
                header = read_header(reader)
                if header is None:
                    continue
                src = {}
                for i, h in enumerate(header):
                    if h not in src:
                        src[h] = i
                mapping = [src.get(n) for n in col_names]
                line_no = 1
                for row in reader:
                    line_no += 1
                    if not row:
                        continue
                    n = len(row)
                    out = [null_lit] * ncols
                    keyparts = []
                    kinfo = {}
                    for ci in range(ncols):
                        si = mapping[ci]
                        typ = col_types[ci]
                        cell = row[si] if (si is not None and si < n) else None
                        if cell is None or is_null(cell, null_lit):
                            kinfo[ci] = (True, None, False)
                            continue
                        try:
                            v = parse_value(typ, cell)
                            out[ci] = format_value(typ, v)
                            kinfo[ci] = (False, v, False)
                        except CastError:
                            if on_err == "fail":
                                raise UsageError(
                                    "type error in %s line %d: column %r value %r "
                                    "cannot be cast to %s"
                                    % (path, line_no, col_names[ci], cell, typ))
                            if on_err == "keep-string":
                                out[ci] = cell
                                kinfo[ci] = (False, cell, True)
                            else:
                                kinfo[ci] = (True, None, False)
                    for ki in key_idx:
                        isnull, v, kept = kinfo[ki]
                        keyparts.append(make_key_part(col_types[ki], isnull, v, kept))
                    seq += 1
                    buf.append(((tuple(keyparts), seq if not reverse else -seq), out))
                    buf_bytes += 200 + sum(len(x) for x in out) * 2 + 64 * ncols
                    if buf_bytes >= chunk_budget:
                        flush()
        # Final in-memory buffer.
        if run_paths:
            flush()

        # Stability: tie-breaker on sequence number. In ascending mode the key
        # is +seq; in descending (reverse) mode it is -seq so that earlier rows
        # still come first after reversal.
        if run_paths:
            run_paths = merge_runs(run_paths, tmpdir, reverse, 64, counter)
            stream = heapq.merge(*[iter_run(p) for p in run_paths],
                                 key=_rec_key, reverse=reverse)
        else:
            buf.sort(key=_rec_key, reverse=reverse)
            stream = iter(buf)

        if args.output == "-":
            out_fh = sys.stdout
            close_out = False
            try:
                out_fh.reconfigure(newline="")  # type: ignore[attr-defined]
            except Exception:
                pass
        else:
            out_dir = os.path.dirname(os.path.abspath(args.output))
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            out_fh = open(args.output, "w", encoding="utf-8", newline="")
            close_out = True
        try:
            w = csv.writer(out_fh, delimiter=",", quotechar='"', doublequote=True,
                           lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
            w.writerow(col_names)
            for rec in stream:
                w.writerow(rec[1])
            out_fh.flush()
        finally:
            if close_out:
                out_fh.close()
    finally:
        pass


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
    p.add_argument("--on-type-error", dest="on_type_error",
                   choices=["coerce-null", "fail", "keep-string"],
                   default="coerce-null")
    p.add_argument("--memory-limit-mb", dest="memory_limit_mb", type=int, default=256)
    p.add_argument("--temp-dir", dest="temp_dir")
    p.add_argument("--csv-quotechar", dest="csv_quotechar",
                   type=single_char("--csv-quotechar"), default='"')
    p.add_argument("--csv-escapechar", dest="csv_escapechar",
                   type=single_char("--csv-escapechar"), default=None)
    p.add_argument("--csv-null-literal", dest="csv_null_literal", default="")
    p.add_argument("inputs", nargs="+")
    return p


def _on_signal(signum, frame):
    raise SystemExit(128 + signum)


def main(argv=None):
    for sig in (signal.SIGTERM, getattr(signal, "SIGHUP", None)):
        if sig is not None:
            try:
                signal.signal(sig, _on_signal)
            except (ValueError, OSError):
                pass
    args = build_parser().parse_args(argv)
    if args.memory_limit_mb <= 0:
        print("error: --memory-limit-mb must be positive", file=sys.stderr)
        return 2
    try:
        run(args)
    except UsageError as e:
        print("error: %s" % e, file=sys.stderr)
        return 1
    except BrokenPipeError:
        try:
            sys.stdout = None
        except Exception:
            pass
        return 1
    except KeyboardInterrupt:
        print("error: interrupted", file=sys.stderr)
        return 130
    except (OSError, UnicodeDecodeError, csv.Error) as e:
        print("error: %s" % e, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
