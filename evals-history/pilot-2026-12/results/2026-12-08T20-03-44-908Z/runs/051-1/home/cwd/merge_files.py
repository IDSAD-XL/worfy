#!/usr/bin/env python3
"""CSV Merger and Sorter.

Ingests multiple CSV files, aligns their schemas (explicit or inferred),
casts values, and writes one globally sorted CSV using an external merge
sort that respects a memory limit.
"""
import argparse
import csv
import heapq
import json
import math
import os
import pickle
import re
import shutil
import signal
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone

csv.field_size_limit(min(sys.maxsize, 2**31 - 1))

TYPES = ("timestamp", "date", "bool", "int", "float", "string")  # priority order
VALID_TYPES = set(TYPES)


class CastError(Exception):
    pass


class FatalError(Exception):
    pass


# --------------------------------------------------------------------------
# Parsing helpers
# --------------------------------------------------------------------------
INT_RE = re.compile(r"^[+-]?\d+$")
FLOAT_RE = re.compile(
    r"^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf|infinity|nan)$", re.I
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?"
    r"\s*(Z|z|UTC|[+-]\d{2}(?::?\d{2})?)?$"
)
BOOL_TRUE = {"true", "t", "yes", "y", "1"}
BOOL_FALSE = {"false", "f", "no", "n", "0"}


def parse_int(s):
    s = s.strip()
    if not INT_RE.match(s):
        raise CastError
    return int(s)


def parse_float(s):
    s = s.strip()
    if not FLOAT_RE.match(s):
        raise CastError
    return float(s)


def parse_bool(s):
    v = s.strip().lower()
    if v in BOOL_TRUE:
        return True
    if v in BOOL_FALSE:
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


def parse_timestamp(s, require_time=False):
    s = s.strip()
    m = TS_RE.match(s)
    if not m:
        raise CastError
    y, mo, d, hh, mi, ss, frac, tz = m.groups()
    if hh is None:
        if require_time:
            raise CastError
        hh = mi = "0"
    try:
        micro = 0
        if frac:
            micro = int((frac + "000000")[:6])
        dt = datetime(int(y), int(mo), int(d), int(hh), int(mi),
                      int(ss) if ss else 0, micro, tzinfo=timezone.utc)
    except ValueError:
        raise CastError
    if tz and tz not in ("Z", "z", "UTC"):
        sign = 1 if tz[0] == "+" else -1
        digits = tz[1:].replace(":", "")
        oh = int(digits[:2])
        om = int(digits[2:4]) if len(digits) >= 4 else 0
        if oh > 23 or om > 59:
            raise CastError
        try:
            dt = dt - sign * timedelta(hours=oh, minutes=om)
        except OverflowError:
            raise CastError
    return dt


PARSERS = {
    "int": parse_int,
    "float": parse_float,
    "bool": parse_bool,
    "date": parse_date,
    "timestamp": parse_timestamp,
}


def fmt_value(typ, v):
    if typ == "int":
        return str(v)
    if typ == "float":
        if math.isnan(v):
            return "nan"
        if math.isinf(v):
            return "inf" if v > 0 else "-inf"
        return repr(v)
    if typ == "bool":
        return "true" if v else "false"
    if typ == "date":
        return v.isoformat()
    if typ == "timestamp":
        base = v.strftime("%Y-%m-%dT%H:%M:%S")
        if v.year < 1000:
            base = "%04d-%02d-%02dT%02d:%02d:%02d" % (
                v.year, v.month, v.day, v.hour, v.minute, v.second)
        if v.microsecond:
            base += ("." + "%06d" % v.microsecond).rstrip("0")
        return base + "Z"
    return v


def key_elem(typ, v):
    """Sort key element for a typed (non-null) value."""
    if typ == "float" and math.isnan(v):
        return (2,)
    if typ == "timestamp":
        return (1, (v.toordinal(), v.hour, v.minute, v.second, v.microsecond))
    if typ == "date":
        return (1, v.toordinal())
    return (1, v)


NULL_KEY = (0,)


# --------------------------------------------------------------------------
# Input reading
# --------------------------------------------------------------------------
def open_reader(path, args):
    f = open(path, "r", encoding="utf-8-sig", newline="")
    kw = {"delimiter": ",", "quotechar": args.csv_quotechar, "doublequote": True,
          "strict": False}
    if args.csv_escapechar:
        kw["escapechar"] = args.csv_escapechar
    return f, csv.reader(f, **kw)


def read_header(reader):
    for row in reader:
        if row == []:
            continue
        return row
    return None


def iter_rows(path, args):
    """Yield (header, rows-iterator) for a file."""
    f, reader = open_reader(path, args)
    try:
        header = read_header(reader)
        if header is None:
            return None, f, iter(())
        return header, f, reader
    except Exception:
        f.close()
        raise


# --------------------------------------------------------------------------
# Schema
# --------------------------------------------------------------------------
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
        if not isinstance(c, dict) or "name" not in c:
            raise FatalError("invalid schema column entry: %r" % (c,))
        name = str(c["name"])
        typ = str(c.get("type", "string")).lower()
        if typ not in VALID_TYPES:
            raise FatalError("invalid type %r for column %r" % (typ, name))
        if name in seen:
            raise FatalError("duplicate column %r in schema" % name)
        seen.add(name)
        out.append((name, typ))
    return out


INFER_TYPES = ("timestamp", "date", "bool", "int", "float")


def _can_parse(typ, s):
    try:
        if typ == "timestamp":
            parse_timestamp(s, require_time=True)
        else:
            PARSERS[typ](s)
        return True
    except CastError:
        return False


def infer_schema(paths, args):
    null_lit = args.csv_null_literal
    all_cols = set()
    # per file: {col: set of candidate types} ; None candidate = unobserved
    per_file = []
    for path in paths:
        header, f, reader = iter_rows(path, args)
        try:
            if header is None:
                continue
            idx = {}
            for i, h in enumerate(header):
                if h not in idx:
                    idx[h] = i
            all_cols.update(idx)
            cand = {c: set(INFER_TYPES) for c in idx}
            seen = {c: False for c in idx}
            items = list(idx.items())
            for row in reader:
                if not row:
                    continue
                n = len(row)
                for c, i in items:
                    if i >= n:
                        continue
                    v = row[i]
                    if v == "" or v == null_lit:
                        continue
                    seen[c] = True
                    cs = cand[c]
                    if not cs:
                        continue
                    for t in list(cs):
                        if not _can_parse(t, v):
                            cs.discard(t)
            per_file.append({c: (cand[c] if seen[c] else None) for c in idx})
        finally:
            f.close()

    schema = []
    for col in sorted(all_cols):
        if args.infer == "loose":
            cs = set(INFER_TYPES)
            observed = False
            for pf in per_file:
                if col in pf and pf[col] is not None:
                    observed = True
                    cs &= pf[col]
            typ = _pick(cs) if observed else "string"
        else:
            types = set()
            for pf in per_file:
                if col in pf and pf[col] is not None:
                    types.add(_pick(pf[col]))
            typ = types.pop() if len(types) == 1 else "string"
        schema.append((col, typ))
    return schema


def _pick(cands):
    for t in TYPES:
        if t in cands:
            return t
    return "string"


# --------------------------------------------------------------------------
# External sort
# --------------------------------------------------------------------------
class Sorter:
    def __init__(self, tmpdir, mem_bytes, reverse):
        self.tmpdir = tmpdir
        self.budget = max(256 * 1024, mem_bytes // 4)
        self.reverse = reverse
        self.buf = []
        self.buf_size = 0
        self.runs = []
        self.counter = 0

    def add(self, key, row, approx):
        self.buf.append((key, row))
        self.buf_size += approx
        if self.buf_size >= self.budget:
            self.flush()

    def _new_path(self):
        self.counter += 1
        return os.path.join(self.tmpdir, "run%06d.bin" % self.counter)

    def flush(self):
        if not self.buf:
            return
        self.buf.sort(key=lambda r: r[0], reverse=self.reverse)
        path = self._new_path()
        with open(path, "wb") as f:
            p = pickle.Pickler(f, protocol=pickle.HIGHEST_PROTOCOL)
            for rec in self.buf:
                p.dump(rec)
                p.clear_memo()
        self.runs.append(path)
        self.buf = []
        self.buf_size = 0

    @staticmethod
    def _read_run(path):
        with open(path, "rb", buffering=64 * 1024) as f:
            up = pickle.Unpickler(f)
            while True:
                try:
                    yield up.load()
                except EOFError:
                    break

    def _merge_iter(self, paths):
        return heapq.merge(*[self._read_run(p) for p in paths],
                           key=lambda r: r[0], reverse=self.reverse)

    def results(self, fan_in=64):
        if not self.runs:
            self.buf.sort(key=lambda r: r[0], reverse=self.reverse)
            buf, self.buf = self.buf, []
            return iter(buf)
        self.flush()
        runs = self.runs
        while len(runs) > fan_in:
            new_runs = []
            for i in range(0, len(runs), fan_in):
                group = runs[i:i + fan_in]
                if len(group) == 1:
                    new_runs.append(group[0])
                    continue
                path = self._new_path()
                with open(path, "wb") as f:
                    p = pickle.Pickler(f, protocol=pickle.HIGHEST_PROTOCOL)
                    for rec in self._merge_iter(group):
                        p.dump(rec)
                        p.clear_memo()
                for g in group:
                    os.remove(g)
                new_runs.append(path)
            runs = new_runs
        self.runs = runs
        return self._merge_iter(runs)


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------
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
            raise FatalError("input file not found: %s" % path)
    if args.memory_limit_mb is not None and args.memory_limit_mb <= 0:
        raise FatalError("--memory-limit-mb must be positive")

    keys = [k.strip() for k in args.key.split(",")]
    if not keys or any(k == "" for k in keys):
        raise FatalError("invalid --key specification")

    if args.schema:
        schema = load_schema(args.schema)
    else:
        schema = infer_schema(args.inputs, args)

    names = [c for c, _ in schema]
    types = [t for _, t in schema]
    pos = {c: i for i, c in enumerate(names)}
    for k in keys:
        if k not in pos:
            raise FatalError("key column %r not present in schema" % k)
    key_idx = [pos[k] for k in keys]

    null_lit = args.csv_null_literal
    policy = args.on_type_error
    ncols = len(names)
    sorter = Sorter(tmpdir, args.memory_limit_mb * 1024 * 1024, args.desc)

    for path in args.inputs:
        header, f, reader = iter_rows(path, args)
        try:
            if header is None:
                continue
            idx = {}
            for i, h in enumerate(header):
                if h not in idx:
                    idx[h] = i
            mapping = [idx.get(c) for c in names]
            lineno = 1
            for row in reader:
                lineno += 1
                if not row:
                    continue
                n = len(row)
                out = [null_lit] * ncols
                kel = {}
                approx = 120
                for j in range(ncols):
                    i = mapping[j]
                    if i is None or i >= n:
                        continue
                    raw = row[i]
                    if raw == "" or raw == null_lit:
                        continue
                    typ = types[j]
                    approx += len(raw) * 2 + 60
                    if typ == "string":
                        out[j] = raw
                        kel[j] = (1, raw)
                        continue
                    try:
                        v = PARSERS[typ](raw)
                    except CastError:
                        if policy == "fail":
                            raise FatalError(
                                "%s:%d: cannot cast value %r in column %r to %s"
                                % (path, lineno, raw, names[j], typ))
                        if policy == "keep-string":
                            out[j] = raw
                            kel[j] = (3, raw)
                        continue
                    out[j] = fmt_value(typ, v)
                    kel[j] = key_elem(typ, v)
                key = tuple(kel.get(j, NULL_KEY) for j in key_idx)
                sorter.add(key, out, approx)
        finally:
            f.close()

    results = sorter.results()

    if args.output == "-":
        out_f = sys.stdout
        final_path = tmp_out = None
    else:
        final_path = args.output
        d = os.path.dirname(os.path.abspath(final_path))
        fd, tmp_out = tempfile.mkstemp(prefix=".merge_out_", dir=d)
        out_f = os.fdopen(fd, "w", encoding="utf-8", newline="")
    try:
        w = csv.writer(out_f, delimiter=",", quotechar='"', doublequote=True,
                       lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
        w.writerow(names)
        for _, row in results:
            w.writerow(row)
        out_f.flush()
    except BaseException:
        if tmp_out:
            out_f.close()
            try:
                os.remove(tmp_out)
            except OSError:
                pass
        raise
    if tmp_out:
        out_f.close()
        os.replace(tmp_out, final_path)


def _sig_handler(signum, frame):
    raise SystemExit(128 + signum)


def main(argv=None):
    args = build_parser().parse_args(argv)
    for s in (signal.SIGTERM, getattr(signal, "SIGHUP", None)):
        if s is not None:
            try:
                signal.signal(s, _sig_handler)
            except (ValueError, OSError):
                pass
    try:
        tmpdir = tempfile.mkdtemp(prefix="merge_files_", dir=args.temp_dir)
    except OSError as e:
        sys.stderr.write("error: cannot create temp dir: %s\n" % e)
        return 1
    try:
        run(args, tmpdir)
    except FatalError as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except BrokenPipeError:
        try:
            sys.stdout = None
        except Exception:
            pass
        return 1
    except (OSError, UnicodeDecodeError, csv.Error) as e:
        sys.stderr.write("error: %s\n" % e)
        return 1
    except KeyboardInterrupt:
        sys.stderr.write("interrupted\n")
        return 130
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
