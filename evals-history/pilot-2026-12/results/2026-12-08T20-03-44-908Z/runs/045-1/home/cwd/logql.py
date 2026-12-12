#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import json
import math
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = ("<=", ">=", "!=", "=", "<", ">")


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


def err(kind, msg):
    raise LogQLError(kind, msg)


# ---------------- Lexer ----------------
def is_ident_start(c):
    return c == "_" or ("A" <= c <= "Z") or ("a" <= c <= "z")


def is_ident_char(c):
    return is_ident_start(c) or ("0" <= c <= "9")


def is_digit(c):
    return "0" <= c <= "9"


def tokenize(q):
    toks = []  # (type, value, pos)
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
                toks.append(("KW", word.upper(), start))
            else:
                toks.append(("IDENT", word, start))
            continue
        if c == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    err("ParseError", "unterminated string literal at position %d" % start)
                ch = q[i]
                if ch == "\\":
                    if i + 1 >= n:
                        err("ParseError", "unterminated string literal at position %d" % start)
                    nx = q[i + 1]
                    if nx in ('"', "\\"):
                        buf.append(nx)
                        i += 2
                        continue
                    err("ParseError", "invalid escape sequence '\\%s' at position %d" % (nx, i))
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            toks.append(("STRING", "".join(buf), start))
            continue
        if c == "-" or is_digit(c):
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not is_digit(q[j]):
                err("ParseError", "invalid number at position %d" % start)
            if q[j] == "0":
                j += 1
            else:
                while j < n and is_digit(q[j]):
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                j += 1
                if j >= n or not is_digit(q[j]):
                    err("ParseError", "invalid number at position %d" % start)
                while j < n and is_digit(q[j]):
                    j += 1
                is_float = True
            if j < n and (is_ident_char(q[j]) or q[j] == "."):
                err("ParseError", "invalid number at position %d" % start)
            text = q[start:j]
            toks.append(("NUMBER", float(text) if is_float else int(text), start))
            i = j
            continue
        matched = False
        for op in OPS:
            if q.startswith(op, i):
                toks.append(("OP", op, start))
                i += len(op)
                matched = True
                break
        if matched:
            continue
        if c in "(),.*":
            toks.append((c, c, start))
            i += 1
            continue
        err("ParseError", "unexpected character %r at position %d" % (c, start))
    toks.append(("EOF", None, n))
    return toks


# ---------------- Parser ----------------
class Parser:
    def __init__(self, q):
        self.toks = tokenize(q)
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def next(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def describe(self, t):
        if t[0] == "EOF":
            return "end of query"
        if t[0] == "STRING":
            return "string %s" % json.dumps(t[1])
        return "%r" % (t[1],)

    def expect_kw(self, kw):
        t = self.next()
        if t[0] != "KW" or t[1] != kw:
            err("ParseError", "expected %s but found %s at position %d" % (kw, self.describe(t), t[2]))

    def ident(self):
        t = self.next()
        if t[0] != "IDENT":
            err("ParseError", "expected identifier but found %s at position %d" % (self.describe(t), t[2]))
        return t[1]

    def field_ref(self):
        parts = [self.ident()]
        while self.peek()[0] == ".":
            self.next()
            parts.append(self.ident())
        return tuple(parts)

    def parse(self):
        self.expect_kw("SELECT")
        if self.peek()[0] == "*":
            self.next()
            fields = None
        else:
            fields = [self.field_ref()]
            while self.peek()[0] == ",":
                self.next()
                fields.append(self.field_ref())
            seen = set()
            for f in fields:
                if f in seen:
                    err("ValidationError", "duplicate field in select list: %s" % ".".join(f))
                seen.add(f)
        self.expect_kw("FROM")
        t = self.next()
        if t[0] != "IDENT" or t[1] != "logs":
            err("ValidationError" if t[0] == "IDENT" else "ParseError",
                "expected table 'logs' but found %s at position %d" % (self.describe(t), t[2]))
        where = None
        t = self.peek()
        if t[0] == "KW" and t[1] == "WHERE":
            self.next()
            where = self.or_expr()
        t = self.peek()
        if t[0] != "EOF":
            err("ParseError", "unexpected %s at position %d" % (self.describe(t), t[2]))
        return fields, where

    def or_expr(self):
        left = self.and_expr()
        while self.peek()[0] == "KW" and self.peek()[1] == "OR":
            self.next()
            left = ("OR", left, self.and_expr())
        return left

    def and_expr(self):
        left = self.primary()
        while self.peek()[0] == "KW" and self.peek()[1] == "AND":
            self.next()
            left = ("AND", left, self.primary())
        return left

    def primary(self):
        t = self.peek()
        if t[0] == "(":
            self.next()
            e = self.or_expr()
            t2 = self.next()
            if t2[0] != ")":
                err("ParseError", "expected ')' but found %s at position %d" % (self.describe(t2), t2[2]))
            return e
        field = self.field_ref()
        t = self.next()
        if t[0] != "OP":
            err("ParseError", "expected comparison operator but found %s at position %d" % (self.describe(t), t[2]))
        op = t[1]
        lt = self.next()
        if lt[0] == "NUMBER":
            lit = ("num", lt[1])
        elif lt[0] == "STRING":
            lit = ("str", lt[1])
        elif lt[0] == "KW" and lt[1] in ("TRUE", "FALSE"):
            lit = ("bool", lt[1] == "TRUE")
        elif lt[0] == "KW" and lt[1] == "NULL":
            lit = ("null", None)
        else:
            err("ParseError", "expected literal but found %s at position %d" % (self.describe(lt), lt[2]))
        return ("PRED", field, op, lit)


# ---------------- Evaluation ----------------
MISSING = object()


def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def kind_of(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "num"
    if isinstance(v, str):
        return "str"
    return "complex"


def compare(op, a, b):
    if op == "=":
        return a == b
    if op == "!=":
        return a != b
    if op == "<":
        return a < b
    if op == "<=":
        return a <= b
    if op == ">":
        return a > b
    return a >= b


def eval_pred(record, field, op, lit):
    v = resolve(record, field)
    vk = kind_of(v)
    lk, lv = lit
    if lk == "null":
        if op == "=":
            return vk == "null"
        if op == "!=":
            return vk in ("num", "str", "bool")
        return False
    if vk != lk:
        return False
    if lk == "bool" and op not in ("=", "!="):
        return False
    return compare(op, v, lv)


def evaluate(record, expr):
    tag = expr[0]
    if tag == "AND":
        return evaluate(record, expr[1]) and evaluate(record, expr[2])
    if tag == "OR":
        return evaluate(record, expr[1]) or evaluate(record, expr[2])
    return eval_pred(record, expr[1], expr[2], expr[3])


# ---------------- I/O ----------------
def bad_constant(name):
    raise ValueError("invalid JSON constant %s" % name)


def load_records(path):
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        err("IOError", "cannot read log file %r: %s" % (path, e.strerror or str(e)))
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        err("InputError", "log file is not valid UTF-8: %s" % e)
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=bad_constant)
        except ValueError as e:
            err("InputError", "invalid JSON on line %d: %s" % (lineno, e))
        if not isinstance(obj, dict):
            err("InputError", "line %d is not a JSON object" % lineno)
        records.append(obj)
    return records


def parse_args(argv):
    opts = {}
    i = 0
    names = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    while i < len(argv):
        a = argv[i]
        key, val = a, None
        if a.startswith("--") and "=" in a:
            key, val = a.split("=", 1)
        if key not in names:
            err("UsageError", "unknown argument: %s" % a)
        if val is None:
            if i + 1 >= len(argv):
                err("UsageError", "missing value for %s" % key)
            val = argv[i + 1]
            i += 2
        else:
            i += 1
        if names[key] in opts:
            err("UsageError", "duplicate argument: %s" % key)
        opts[names[key]] = val
    for req in ("--log-file", "--query"):
        if names[req] not in opts:
            err("UsageError", "missing required argument: %s" % req)
    return opts


def run(argv):
    opts = parse_args(argv)
    fields, where = Parser(opts["query"]).parse()
    records = load_records(opts["log_file"])
    out = []
    for r in records:
        if where is not None and not evaluate(r, where):
            continue
        if fields is None:
            out.append(r)
        else:
            out.append({".".join(f): resolve(r, f) for f in fields})
    text = json.dumps(out, ensure_ascii=False)
    if opts.get("output") is not None:
        try:
            with open(opts["output"], "w", encoding="utf-8") as f:
                f.write(text)
                f.write("\n")
        except OSError as e:
            err("IOError", "cannot write output file %r: %s" % (opts["output"], e.strerror or str(e)))
    else:
        sys.stdout.buffer.write((text + "\n").encode("utf-8"))
        sys.stdout.flush()


def main():
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        payload = {"error": {"type": e.kind, "message": e.message}}
        sys.stderr.buffer.write((json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8"))
        return 1 if e.kind != "UsageError" else 2
    except RecursionError:
        sys.stderr.write(json.dumps({"error": {"type": "ParseError", "message": "query nested too deeply"}}) + "\n")
        return 1
    except Exception as e:  # pragma: no cover
        sys.stderr.write(json.dumps({"error": {"type": "InternalError", "message": str(e)}}) + "\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
