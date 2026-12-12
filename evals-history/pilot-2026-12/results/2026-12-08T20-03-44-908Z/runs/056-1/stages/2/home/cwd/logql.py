#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (with GROUP BY / aggregates)."""
import argparse
import json
import math
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL", "AS", "GROUP", "BY"}
AGG_FUNCS = {"COUNT": "COUNT", "SUM": "SUM", "AVG": "AVG", "AVERAGE": "AVG",
             "MIN": "MIN", "MAX": "MAX", "UNIQUE": "UNIQUE"}
OPS = {"=", "!=", "<", "<=", ">", ">="}


class LogQLError(Exception):
    def __init__(self, etype, message):
        super().__init__(message)
        self.etype = etype
        self.message = message


def fail(etype, message):
    raise LogQLError(etype, message)


# ---------------------------------------------------------------- tokenizer

def is_ident_start(c):
    return c == "_" or ("A" <= c <= "Z") or ("a" <= c <= "z")


def is_ident_char(c):
    return is_ident_start(c) or ("0" <= c <= "9")


def is_digit(c):
    return "0" <= c <= "9"


def tokenize(q):
    toks = []  # (kind, value, pos)
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        start = i
        if is_ident_start(c):
            while i < n and is_ident_char(q[i]):
                i += 1
            word = q[start:i]
            if word.upper() in KEYWORDS:
                toks.append(("KW", word.upper(), start, word))
            else:
                toks.append(("IDENT", word, start, word))
            continue
        if c == '"':
            i += 1
            buf = []
            closed = False
            while i < n:
                ch = q[i]
                if ch == "\\":
                    if i + 1 >= n:
                        fail("ParseError", "Unterminated string literal at position %d" % start)
                    nxt = q[i + 1]
                    if nxt in ('"', "\\"):
                        buf.append(nxt)
                        i += 2
                        continue
                    fail("ParseError", "Invalid escape sequence '\\%s' at position %d" % (nxt, i))
                if ch == '"':
                    closed = True
                    i += 1
                    break
                buf.append(ch)
                i += 1
            if not closed:
                fail("ParseError", "Unterminated string literal at position %d" % start)
            toks.append(("STRING", "".join(buf), start, q[start:i]))
            continue
        if c == "-" or is_digit(c):
            if c == "-":
                i += 1
                if i >= n or not is_digit(q[i]):
                    fail("ParseError", "Invalid number at position %d" % start)
            if q[i] == "0":
                i += 1
                if i < n and is_digit(q[i]):
                    fail("ParseError", "Invalid number (leading zero) at position %d" % start)
            else:
                while i < n and is_digit(q[i]):
                    i += 1
            is_float = False
            if i < n and q[i] == ".":
                i += 1
                if i >= n or not is_digit(q[i]):
                    fail("ParseError", "Invalid number at position %d" % start)
                while i < n and is_digit(q[i]):
                    i += 1
                is_float = True
            if i < n and (is_ident_char(q[i]) or q[i] == "."):
                fail("ParseError", "Invalid number at position %d" % start)
            text = q[start:i]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            continue
        if c in "<>!=":
            if i + 1 < n and q[i + 1] == "=" and c != "=":
                toks.append(("OP", c + "=", start, c + "="))
                i += 2
                continue
            if c == "!":
                fail("ParseError", "Unexpected character '!' at position %d" % start)
            toks.append(("OP", c, start, c))
            i += 1
            continue
        if c in "(),.*":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("ParseError", "Unexpected character %r at position %d" % (c, start))
    toks.append(("EOF", None, n, "end of query"))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, q):
        self.toks = tokenize(q)
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def advance(self):
        t = self.toks[self.i]
        if t[0] != "EOF":
            self.i += 1
        return t

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def expect_kw(self, kw):
        t = self.peek()
        if not (t[0] == "KW" and t[1] == kw):
            self.error("Expected %s" % kw)
        return self.advance()

    def error(self, msg):
        t = self.peek()
        fail("ParseError", "%s at position %d, found %s" % (msg, t[2], t[3] if t[0] == "EOF" else repr(t[3])))

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] not in ("IDENT", "KW") or t[3] != "logs":
            if t[0] in ("IDENT", "KW"):
                fail("ParseError", "Unknown table %r at position %d; only 'logs' is supported" % (t[3], t[2]))
            self.error("Expected table name 'logs'")
        self.advance()
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        group_by = None
        if self.is_kw("GROUP"):
            self.advance()
            self.expect_kw("BY")
            group_by = []
            while True:
                group_by.append(self.parse_field_ref())
                if self.peek()[0] == ",":
                    self.advance()
                    continue
                break
        if self.peek()[0] != "EOF":
            self.error("Unexpected token")
        return select, where, group_by

    def parse_select_list(self):
        if self.peek()[0] == "*":
            self.advance()
            return None
        items = []
        while True:
            items.append(self.parse_select_item())
            if self.peek()[0] == ",":
                self.advance()
                continue
            break
        return items

    def parse_select_item(self):
        # Returns dict: kind ('field'|'agg'), name, ref, func
        t = self.peek()
        nxt = self.toks[self.i + 1] if self.i + 1 < len(self.toks) else None
        if t[0] == "IDENT" and nxt is not None and nxt[0] == "(":
            fname = t[1].upper()
            if fname not in AGG_FUNCS:
                fail("ParseError", "Unknown function %r at position %d" % (t[1], t[2]))
            func = AGG_FUNCS[fname]
            self.advance()
            self.advance()  # '('
            if self.peek()[0] == "*":
                if func != "COUNT":
                    self.error("'*' is only allowed in COUNT(*)")
                self.advance()
                ref = None
                arg_text = "*"
            else:
                ref = self.parse_field_ref()
                arg_text = ".".join(ref)
            if self.peek()[0] != ")":
                self.error("Expected ')'")
            self.advance()
            item = {"kind": "agg", "func": func, "ref": ref,
                    "name": "%s(%s)" % (func, arg_text), "pos": t[2]}
        else:
            ref = self.parse_field_ref()
            item = {"kind": "field", "ref": ref, "name": ".".join(ref), "pos": t[2]}
        if self.is_kw("AS"):
            self.advance()
            a = self.peek()
            if a[0] != "IDENT":
                self.error("Expected alias identifier after AS")
            self.advance()
            item["name"] = a[1]
        return item

    def parse_field_ref(self):
        t = self.peek()
        if t[0] != "IDENT":
            self.error("Expected field reference")
        self.advance()
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            # After a dot, allow keyword-looking identifiers (case preserved).
            if t[0] not in ("IDENT", "KW"):
                self.error("Expected identifier after '.'")
            self.advance()
            parts.append(t[3])
        return parts

    def parse_or(self):
        left = self.parse_and()
        while self.is_kw("OR"):
            self.advance()
            right = self.parse_and()
            left = ("OR", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.is_kw("AND"):
            self.advance()
            right = self.parse_primary()
            left = ("AND", left, right)
        return left

    def parse_primary(self):
        if self.peek()[0] == "(":
            self.advance()
            e = self.parse_or()
            if self.peek()[0] != ")":
                self.error("Expected ')'")
            self.advance()
            return e
        ref = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP":
            self.error("Expected comparison operator")
        op = self.advance()[1]
        lit = self.parse_literal()
        return ("CMP", ref, op, lit)

    def parse_literal(self):
        t = self.peek()
        if t[0] == "NUMBER":
            self.advance()
            return ("num", t[1])
        if t[0] == "STRING":
            self.advance()
            return ("str", t[1])
        if t[0] == "KW" and t[1] in ("TRUE", "FALSE"):
            self.advance()
            return ("bool", t[1] == "TRUE")
        if t[0] == "KW" and t[1] == "NULL":
            self.advance()
            return ("null", None)
        self.error("Expected literal")


# ---------------------------------------------------------------- evaluation

_MISSING = object()


def resolve(record, parts):
    cur = record
    for p in parts:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def type_of(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "num"
    if isinstance(v, str):
        return "str"
    return "complex"


def compare(v, op, lit):
    ltype, lval = lit
    vtype = type_of(v)
    if ltype == "null":
        if op == "=":
            return vtype == "null"
        if op == "!=":
            return vtype in ("bool", "num", "str")
        return False
    if vtype != ltype:
        return False
    if vtype == "bool":
        if op == "=":
            return v == lval
        if op == "!=":
            return v != lval
        return False
    if op == "=":
        return v == lval
    if op == "!=":
        return v != lval
    if op == "<":
        return v < lval
    if op == "<=":
        return v <= lval
    if op == ">":
        return v > lval
    if op == ">=":
        return v >= lval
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
    raise ValueError("Invalid JSON constant %s" % name)


def read_records(path):
    try:
        with open(path, "rb") as f:
            data = f.read()
    except FileNotFoundError:
        fail("FileError", "Log file not found: %s" % path)
    except IsADirectoryError:
        fail("FileError", "Log file path is a directory: %s" % path)
    except OSError as e:
        fail("FileError", "Cannot read log file %s: %s" % (path, e.strerror or e))
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        fail("InputError", "Log file is not valid UTF-8: %s" % e)
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except ValueError as e:
            fail("InputError", "Invalid JSON on line %d: %s" % (lineno, e))
        if not isinstance(obj, dict):
            fail("InputError", "Line %d is not a JSON object" % lineno)
        records.append(obj)
    return records


def group_value(v):
    """Coerce a value for grouping: arrays/objects become null."""
    if isinstance(v, (dict, list)):
        return None
    return v


def scalar_key(v):
    t = type_of(v)
    if t == "num":
        return ("num", v)
    return (t, v)


def deep_key(v):
    if v is None:
        return ("null",)
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (int, float)):
        return ("num", v)
    if isinstance(v, str):
        return ("str", v)
    if isinstance(v, list):
        return ("arr", tuple(deep_key(x) for x in v))
    if isinstance(v, dict):
        return ("obj", frozenset((k, deep_key(x)) for k, x in v.items()))
    return ("other", repr(v))


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


class Agg:
    __slots__ = ("func", "ref", "count", "nums", "has_float", "num_best",
                 "str_best", "has_num", "has_str", "seen", "values")

    def __init__(self, func, ref):
        self.func = func
        self.ref = ref
        self.count = 0
        self.nums = []
        self.has_float = False
        self.has_num = False
        self.has_str = False
        self.num_best = None
        self.str_best = None
        self.seen = set()
        self.values = []

    def add(self, rec):
        f = self.func
        if f == "COUNT":
            if self.ref is None:
                self.count += 1
            else:
                cur = rec
                for p in self.ref:
                    if isinstance(cur, dict) and p in cur:
                        cur = cur[p]
                    else:
                        return
                if cur is not None:
                    self.count += 1
            return
        v = resolve(rec, self.ref)
        if f in ("SUM", "AVG"):
            if is_number(v):
                self.nums.append(v)
                if isinstance(v, float):
                    self.has_float = True
        elif f == "MIN" or f == "MAX":
            if is_number(v):
                if not self.has_num:
                    self.has_num = True
                    self.num_best = v
                elif (v < self.num_best) if f == "MIN" else (v > self.num_best):
                    self.num_best = v
            elif isinstance(v, str) and not self.has_num:
                if not self.has_str:
                    self.has_str = True
                    self.str_best = v
                elif (v < self.str_best) if f == "MIN" else (v > self.str_best):
                    self.str_best = v
        elif f == "UNIQUE":
            k = deep_key(v)
            if k not in self.seen:
                self.seen.add(k)
                self.values.append(v)

    def result(self):
        f = self.func
        if f == "COUNT":
            return self.count
        if f == "SUM":
            if not self.nums:
                return None
            if self.has_float:
                return math.fsum(self.nums)
            return sum(self.nums)
        if f == "AVG":
            if not self.nums:
                return None
            if self.has_float:
                total = math.fsum(self.nums)
            else:
                total = sum(self.nums)
            n = len(self.nums)
            if isinstance(total, int) and total % n == 0:
                return total // n
            return total / n
        if f in ("MIN", "MAX"):
            if self.has_num:
                return self.num_best
            if self.has_str:
                return self.str_best
            return None
        if f == "UNIQUE":
            return list(self.values)
        return None


def semantic(msg):
    fail("E_SEMANTIC", msg)


def validate(select, group_by):
    if select is not None:
        names = set()
        for it in select:
            if it["name"] in names:
                semantic("Duplicate output key %r in select list" % it["name"])
            names.add(it["name"])
    has_agg = select is not None and any(it["kind"] == "agg" for it in select)
    if group_by is not None:
        seen = set()
        for ref in group_by:
            key = tuple(ref)
            if key in seen:
                semantic("Duplicate field %r in GROUP BY" % ".".join(ref))
            seen.add(key)
    if not has_agg and group_by is None:
        return False
    if select is None:
        if group_by is not None:
            semantic("SELECT * is not allowed with GROUP BY")
        semantic("SELECT * is not allowed with aggregates")
    gset = set(tuple(r) for r in (group_by or []))
    for it in select:
        if it["kind"] == "field" and tuple(it["ref"]) not in gset:
            if group_by is None:
                semantic("Field %r must appear in GROUP BY or be used in an aggregate"
                         % ".".join(it["ref"]))
            semantic("Field %r is not in GROUP BY" % ".".join(it["ref"]))
    return True


def run(log_file, query):
    select, where, group_by = Parser(query).parse_query()
    grouped = validate(select, group_by)
    records = read_records(log_file)
    if not grouped:
        out = []
        for rec in records:
            if where is not None and not evaluate(where, rec):
                continue
            if select is None:
                out.append(rec)
            else:
                out.append({it["name"]: resolve(rec, it["ref"]) for it in select})
        return out

    grefs = group_by or []
    gindex = {tuple(r): i for i, r in enumerate(grefs)}
    agg_items = [it for it in select if it["kind"] == "agg"]
    groups = {}
    order = []

    def new_group(gvals):
        return (gvals, [Agg(it["func"], it["ref"]) for it in agg_items])

    if not grefs:
        g = new_group(())
        groups[()] = g
        order.append(g)

    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if grefs:
            gvals = tuple(group_value(resolve(rec, r)) for r in grefs)
            key = tuple(scalar_key(v) for v in gvals)
            g = groups.get(key)
            if g is None:
                g = new_group(gvals)
                groups[key] = g
                order.append(g)
        else:
            g = groups[()]
        for a in g[1]:
            a.add(rec)

    out = []
    for gvals, aggs in order:
        row = {}
        ai = 0
        for it in select:
            if it["kind"] == "agg":
                row[it["name"]] = aggs[ai].result()
                ai += 1
            else:
                row[it["name"]] = gvals[gindex[tuple(it["ref"])]]
        out.append(row)
    return out


class ArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message)

    def exit(self, status=0, message=None):
        if status != 0:
            raise LogQLError("UsageError", (message or "").strip() or "invalid arguments")
        sys.exit(status)


def emit_error(etype, message):
    payload = json.dumps({"error": {"type": etype, "message": message}}, ensure_ascii=False)
    sys.stderr.buffer.write((payload + "\n").encode("utf-8"))
    sys.stderr.flush()


def main(argv=None):
    try:
        ap = ArgParser(prog="logql.py", add_help=True)
        ap.add_argument("--log-file", required=True)
        ap.add_argument("--query", required=True)
        ap.add_argument("--output")
        args = ap.parse_args(argv)
        result = run(args.log_file, args.query)
        payload = json.dumps(result, ensure_ascii=False)
        if args.output:
            try:
                with open(args.output, "w", encoding="utf-8") as f:
                    f.write(payload + "\n")
            except OSError as e:
                fail("FileError", "Cannot write output file %s: %s" % (args.output, e.strerror or e))
        else:
            sys.stdout.buffer.write((payload + "\n").encode("utf-8"))
            sys.stdout.flush()
        return 0
    except LogQLError as e:
        emit_error(e.etype, e.message)
        return 1
    except RecursionError:
        emit_error("ParseError", "Query or input nesting too deep")
        return 1
    except Exception as e:  # pragma: no cover
        emit_error("InternalError", str(e))
        return 1


if __name__ == "__main__":
    sys.exit(main())
