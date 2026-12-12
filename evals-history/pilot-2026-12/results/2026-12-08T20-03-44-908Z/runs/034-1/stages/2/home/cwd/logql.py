#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (filtering, GROUP BY, aggregates)."""
import argparse
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = ("<=", ">=", "!=", "=", "<", ">")
AGG_FUNCS = {"COUNT", "SUM", "AVG", "MIN", "MAX", "UNIQUE"}


class LogQLError(Exception):
    def __init__(self, code, message, exit_code=1):
        super().__init__(message)
        self.code = code
        self.message = message
        self.exit_code = exit_code


def fail(code, message, exit_code=1):
    raise LogQLError(code, message, exit_code)


# ---------------------------------------------------------------- tokenizer

def tokenize(q):
    toks = []  # (kind, value, pos)
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        start = i
        if c.isascii() and (c.isalpha() or c == "_"):
            j = i + 1
            while j < n and q[j].isascii() and (q[j].isalnum() or q[j] == "_"):
                j += 1
            word = q[i:j]
            if word.upper() in KEYWORDS:
                toks.append(("KW", word.upper(), start, word))
            else:
                toks.append(("IDENT", word, start, word))
            i = j
            continue
        if c == '"':
            j = i + 1
            buf = []
            while True:
                if j >= n:
                    fail("PARSE_ERROR", f"unterminated string literal at position {start}")
                ch = q[j]
                if ch == "\\":
                    if j + 1 >= n:
                        fail("PARSE_ERROR", f"unterminated string literal at position {start}")
                    nx = q[j + 1]
                    if nx not in ('"', "\\"):
                        fail("PARSE_ERROR", f"invalid escape sequence '\\{nx}' at position {j}")
                    buf.append(nx)
                    j += 2
                    continue
                if ch == '"':
                    j += 1
                    break
                buf.append(ch)
                j += 1
            toks.append(("STRING", "".join(buf), start, q[start:j]))
            i = j
            continue
        if c == "-" or c.isdigit():
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not (q[j].isascii() and q[j].isdigit()):
                fail("PARSE_ERROR", f"invalid number at position {start}")
            if q[j] == "0":
                j += 1
            else:
                while j < n and q[j].isascii() and q[j].isdigit():
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not (q[k].isascii() and q[k].isdigit()):
                    fail("PARSE_ERROR", f"invalid number at position {start}")
                while k < n and q[k].isascii() and q[k].isdigit():
                    k += 1
                j = k
                is_float = True
            # A number must not run directly into identifier chars / digits / dots
            if j < n and (q[j].isalnum() or q[j] in "_."):
                fail("PARSE_ERROR", f"invalid number at position {start}")
            text = q[start:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
            continue
        matched = False
        for op in OPS:
            if q.startswith(op, i):
                toks.append(("OP", op, start, op))
                i += len(op)
                matched = True
                break
        if matched:
            continue
        if c in "(),.*":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("PARSE_ERROR", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, ""))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, toks):
        self.toks = toks
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def next(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def describe(self, t):
        return "end of query" if t[0] == "EOF" else f"{t[3]!r} at position {t[2]}"

    def expect_kw(self, kw):
        t = self.next()
        if t[0] != "KW" or t[1] != kw:
            fail("PARSE_ERROR", f"expected {kw}, got {self.describe(t)}")

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.next()
        if t[0] != "IDENT" or t[1] != "logs":
            if t[0] in ("IDENT", "KW"):
                fail("UNKNOWN_TABLE", f"unknown table {t[3]!r}; only 'logs' is supported")
            fail("PARSE_ERROR", f"expected table name 'logs', got {self.describe(t)}")
        where = None
        t = self.peek()
        if t[0] == "KW" and t[1] == "WHERE":
            self.next()
            where = self.parse_or()
        group = None
        t = self.peek()
        if t[0] == "IDENT" and t[1].upper() == "GROUP":
            self.next()
            t = self.next()
            if t[0] != "IDENT" or t[1].upper() != "BY":
                fail("PARSE_ERROR", f"expected BY, got {self.describe(t)}")
            group = []
            while True:
                group.append(self.parse_field_ref())
                if self.peek()[0] == ",":
                    self.next()
                    continue
                break
        t = self.peek()
        if t[0] != "EOF":
            fail("PARSE_ERROR", f"unexpected {self.describe(t)}")
        return select, where, group

    def parse_select_list(self):
        t = self.peek()
        if t[0] == "*":
            self.next()
            if self.peek()[0] != ",":
                return None
            # "*" mixed with other items: only meaningful to reject with aggregates
            self.next()
            items = self.parse_items()
            if any(it[0] == "AGG" for it in items):
                fail("E_SEMANTIC", "SELECT * cannot be combined with aggregate functions")
            fail("PARSE_ERROR", "'*' cannot be combined with other select items")
        return self.parse_items()

    def parse_items(self):
        items = []
        while True:
            items.append(self.parse_select_item())
            if self.peek()[0] == ",":
                self.next()
                continue
            break
        return items

    def parse_select_item(self):
        t = self.peek()
        nt = self.toks[self.i + 1]
        if t[0] == "IDENT" and nt[0] == "(":
            fname = t[1].upper()
            if fname == "AVERAGE":
                fname = "AVG"
            if fname not in AGG_FUNCS:
                fail("PARSE_ERROR", f"unknown function {t[3]!r} at position {t[2]}")
            self.next()
            self.next()
            if self.peek()[0] == "*":
                if fname != "COUNT":
                    fail("PARSE_ERROR", f"{fname}(*) is not supported; only COUNT(*)")
                self.next()
                ref = None
                arg_text = "*"
            else:
                ref = self.parse_field_ref()
                arg_text = ".".join(ref)
            t = self.next()
            if t[0] != ")":
                fail("PARSE_ERROR", f"expected ')', got {self.describe(t)}")
            item = ["AGG", f"{fname}({arg_text})", fname, ref]
        else:
            ref = self.parse_field_ref()
            item = ["FIELD", ".".join(ref), ref]
        t = self.peek()
        if t[0] == "IDENT" and t[1].upper() == "AS":
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("PARSE_ERROR", f"expected alias after AS, got {self.describe(t)}")
            item[1] = t[1]
        return tuple(item)

    def parse_field_ref(self):
        t = self.next()
        if t[0] != "IDENT":
            fail("PARSE_ERROR", f"expected field name, got {self.describe(t)}")
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("PARSE_ERROR", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(t[1])
        return parts

    def parse_or(self):
        left = self.parse_and()
        while self.peek()[0] == "KW" and self.peek()[1] == "OR":
            self.next()
            right = self.parse_and()
            left = ("OR", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.peek()[0] == "KW" and self.peek()[1] == "AND":
            self.next()
            right = self.parse_primary()
            left = ("AND", left, right)
        return left

    def parse_primary(self):
        t = self.peek()
        if t[0] == "(":
            self.next()
            e = self.parse_or()
            t = self.next()
            if t[0] != ")":
                fail("PARSE_ERROR", f"expected ')', got {self.describe(t)}")
            return e
        ref = self.parse_field_ref()
        t = self.next()
        if t[0] != "OP":
            fail("PARSE_ERROR", f"expected comparison operator, got {self.describe(t)}")
        op = t[1]
        lit = self.parse_literal()
        return ("PRED", ref, op, lit)

    def parse_literal(self):
        t = self.next()
        if t[0] == "NUMBER":
            return t[1]
        if t[0] == "STRING":
            return t[1]
        if t[0] == "KW" and t[1] == "TRUE":
            return True
        if t[0] == "KW" and t[1] == "FALSE":
            return False
        if t[0] == "KW" and t[1] == "NULL":
            return None
        fail("PARSE_ERROR", f"expected literal, got {self.describe(t)}")


def parse(query):
    return Parser(tokenize(query)).parse_query()


# ---------------------------------------------------------------- evaluation

def resolve(record, ref):
    cur = record
    for part in ref:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(part, None)
        if cur is None:
            return None
    return cur


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(val, op, lit):
    if lit is None:
        if op == "=":
            return val is None
        if op == "!=":
            return val is not None and not isinstance(val, (dict, list))
        return False
    if val is None or isinstance(val, (dict, list)):
        return False
    if isinstance(lit, bool):
        if not isinstance(val, bool):
            return False
        if op == "=":
            return val == lit
        if op == "!=":
            return val != lit
        return False
    if is_number(lit):
        if not is_number(val):
            return False
    elif isinstance(lit, str):
        if not isinstance(val, str):
            return False
    else:
        return False
    if op == "=":
        return val == lit
    if op == "!=":
        return val != lit
    if op == "<":
        return val < lit
    if op == "<=":
        return val <= lit
    if op == ">":
        return val > lit
    if op == ">=":
        return val >= lit
    return False


def evaluate(expr, record):
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if kind == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, ref, op, lit = expr
    return compare(resolve(record, ref), op, lit)


# ---------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def read_records(path):
    try:
        f = open(path, "rb")
    except FileNotFoundError:
        fail("FILE_NOT_FOUND", f"log file not found: {path}", 2)
    except IsADirectoryError:
        fail("FILE_ERROR", f"log file is a directory: {path}", 2)
    except OSError as e:
        fail("FILE_ERROR", f"cannot read log file {path}: {e.strerror or e}", 2)
    with f:
        lineno = 0
        try:
            for raw in f:
                lineno += 1
                try:
                    line = raw.decode("utf-8-sig" if lineno == 1 else "utf-8")
                except UnicodeDecodeError as e:
                    fail("INVALID_UTF8", f"log file is not valid UTF-8: {e}", 2)
                if line.strip() == "":
                    continue
                try:
                    obj = json.loads(line, parse_constant=_reject_constant)
                except ValueError as e:
                    fail("INVALID_JSON", f"invalid JSON on line {lineno}: {e}", 2)
                if not isinstance(obj, dict):
                    fail("INVALID_RECORD", f"line {lineno} is not a JSON object", 2)
                yield obj
        except IsADirectoryError:
            fail("FILE_ERROR", f"log file is a directory: {path}", 2)
        except OSError as e:
            fail("FILE_ERROR", f"cannot read log file {path}: {e.strerror or e}", 2)


def canon(v):
    """Hashable key implementing deep JSON value equality."""
    if v is None:
        return ("z",)
    if isinstance(v, bool):
        return ("b", v)
    if is_number(v):
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    if isinstance(v, list):
        return ("l", tuple(canon(x) for x in v))
    if isinstance(v, dict):
        return ("d", frozenset((k, canon(x)) for k, x in v.items()))
    return ("o", repr(v))


def group_value(v):
    return None if isinstance(v, (dict, list)) else v


class Agg:
    __slots__ = ("fn", "ref", "count", "total", "num", "best_num", "best_str", "seen", "vals")

    def __init__(self, fn, ref):
        self.fn = fn
        self.ref = ref
        self.count = 0
        self.total = None
        self.num = 0
        self.best_num = None
        self.best_str = None
        self.seen = set()
        self.vals = []

    def add(self, rec):
        fn = self.fn
        if fn == "COUNT":
            if self.ref is None or resolve(rec, self.ref) is not None:
                self.count += 1
            return
        v = resolve(rec, self.ref)
        if fn in ("SUM", "AVG"):
            if is_number(v):
                self.total = v if self.total is None else self.total + v
                self.num += 1
        elif fn in ("MIN", "MAX"):
            if is_number(v):
                b = self.best_num
                if b is None or (v < b if fn == "MIN" else v > b):
                    self.best_num = v
            elif isinstance(v, str) and self.best_num is None:
                b = self.best_str
                if b is None or (v < b if fn == "MIN" else v > b):
                    self.best_str = v
        elif fn == "UNIQUE":
            k = canon(v)
            if k not in self.seen:
                self.seen.add(k)
                self.vals.append(v)

    def result(self):
        fn = self.fn
        if fn == "COUNT":
            return self.count
        if fn == "SUM":
            return self.total
        if fn == "AVG":
            if not self.num:
                return None
            avg = self.total / self.num
            if isinstance(avg, float) and avg.is_integer() and abs(avg) < 2 ** 53:
                return int(avg)
            return avg
        if fn in ("MIN", "MAX"):
            return self.best_num if self.best_num is not None else self.best_str
        if fn == "UNIQUE":
            return self.vals
        return None


def validate(select, group):
    if group is not None:
        seen = set()
        for ref in group:
            key = ".".join(ref)
            if key in seen:
                fail("E_SEMANTIC", f"duplicate field in GROUP BY: {key!r}")
            seen.add(key)
    if select is None:
        return False
    names = set()
    for it in select:
        if it[1] in names:
            fail("E_SEMANTIC", f"duplicate output key in select list: {it[1]!r}")
        names.add(it[1])
    has_agg = any(it[0] == "AGG" for it in select)
    if has_agg:
        gkeys = {".".join(r) for r in (group or [])}
        for it in select:
            if it[0] == "FIELD" and ".".join(it[2]) not in gkeys:
                fail("E_SEMANTIC",
                     f"field {'.'.join(it[2])!r} must appear in GROUP BY or be used in an aggregate")
    return has_agg


def run(log_file, query):
    if not isinstance(query, str) or query.strip() == "":
        fail("PARSE_ERROR", "query is empty")
    select, where, group = parse(query)
    has_agg = validate(select, group)
    records = read_records(log_file)

    if not has_agg:
        out = []
        for rec in records:
            if where is not None and not evaluate(where, rec):
                continue
            if select is None:
                out.append(rec)
            else:
                out.append({it[1]: resolve(rec, it[2]) for it in select})
        return out

    agg_items = [it for it in select if it[0] == "AGG"]
    group = group or []
    gidx = {".".join(r): i for i, r in enumerate(group)}
    groups = {}  # key -> (values, aggs); dict preserves first-seen order

    def new_aggs():
        return [Agg(it[2], it[3]) for it in agg_items]

    if not group:
        groups[()] = ((), new_aggs())
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if group:
            vals = tuple(group_value(resolve(rec, r)) for r in group)
            key = tuple(canon(v) for v in vals)
            entry = groups.get(key)
            if entry is None:
                entry = groups[key] = (vals, new_aggs())
        else:
            entry = groups[()]
        for a in entry[1]:
            a.add(rec)

    out = []
    for vals, aggs in groups.values():
        row = {}
        ai = 0
        for it in select:
            if it[0] == "AGG":
                row[it[1]] = aggs[ai].result()
                ai += 1
            else:
                row[it[1]] = vals[gidx[".".join(it[2])]]
        out.append(row)
    return out


class ArgParser(argparse.ArgumentParser):
    def error(self, message):
        fail("USAGE_ERROR", message, 2)


def emit_error(code, message, exit_code):
    payload = {"error": {"code": code, "message": message}}
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()
    return exit_code


def main(argv=None):
    try:
        ap = ArgParser(prog="logql.py", add_help=False)
        ap.add_argument("--log-file", required=True)
        ap.add_argument("--query", required=True)
        ap.add_argument("--output")
        args = ap.parse_args(argv)
        result = run(args.log_file, args.query)
        payload = json.dumps(result, ensure_ascii=False)
        if args.output is not None:
            try:
                with open(args.output, "w", encoding="utf-8") as f:
                    f.write(payload)
                    f.write("\n")
            except OSError as e:
                fail("OUTPUT_ERROR", f"cannot write output file {args.output}: {e.strerror or e}", 2)
        else:
            sys.stdout.buffer.write(payload.encode("utf-8") + b"\n")
            sys.stdout.flush()
        return 0
    except LogQLError as e:
        return emit_error(e.code, e.message, e.exit_code)
    except RecursionError:
        return emit_error("PARSE_ERROR", "query or data nested too deeply", 1)
    except Exception as e:  # pragma: no cover - safety net
        return emit_error("INTERNAL_ERROR", str(e), 3)


if __name__ == "__main__":
    sys.exit(main())
