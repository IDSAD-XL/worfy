#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = {"=", "!=", "<", "<=", ">", ">="}
MISSING = object()


class LogQLError(Exception):
    def __init__(self, etype, message):
        super().__init__(message)
        self.etype = etype
        self.message = message


def fail(etype, message):
    raise LogQLError(etype, message)


# ---------------------------------------------------------------- lexer

def is_ident_start(c):
    return c == "_" or ("a" <= c <= "z") or ("A" <= c <= "Z")


def is_ident_char(c):
    return is_ident_start(c) or ("0" <= c <= "9")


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
                toks.append(("KW", word.upper(), start))
            else:
                toks.append(("IDENT", word, start))
            continue
        if c == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    fail("ParseError", f"unterminated string literal at position {start}")
                ch = q[i]
                if ch == "\\":
                    if i + 1 < n and q[i + 1] in ('"', "\\"):
                        buf.append(q[i + 1])
                        i += 2
                        continue
                    fail("ParseError", f"invalid escape sequence at position {i}")
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            toks.append(("STRING", "".join(buf), start))
            continue
        if c == "-" or ("0" <= c <= "9"):
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not ("0" <= q[j] <= "9"):
                fail("ParseError", f"invalid number at position {start}")
            if q[j] == "0":
                j += 1
            else:
                while j < n and "0" <= q[j] <= "9":
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                j += 1
                if j >= n or not ("0" <= q[j] <= "9"):
                    fail("ParseError", f"invalid number at position {start}")
                while j < n and "0" <= q[j] <= "9":
                    j += 1
                is_float = True
            if j < n and (is_ident_char(q[j]) or q[j] == "."):
                fail("ParseError", f"invalid number at position {start}")
            text = q[start:j]
            toks.append(("NUMBER", float(text) if is_float else int(text), start))
            i = j
            continue
        if c in "<>!=":
            if q.startswith("<=", i) or q.startswith(">=", i) or q.startswith("!=", i):
                toks.append(("OP", q[i:i + 2], start))
                i += 2
                continue
            if c == "!":
                fail("ParseError", f"unexpected character '!' at position {start}")
            toks.append(("OP", c, start))
            i += 1
            continue
        if c in "(),.*":
            toks.append(("PUNCT", c, start))
            i += 1
            continue
        fail("ParseError", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n))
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
        if t[0] == "EOF":
            return "end of query"
        return f"{t[1]!r} at position {t[2]}"

    def expect(self, kind, value=None, what=None):
        t = self.peek()
        if t[0] != kind or (value is not None and t[1] != value):
            fail("ParseError", f"expected {what or value or kind}, got {self.describe(t)}")
        return self.next()

    def is_(self, kind, value=None):
        t = self.peek()
        return t[0] == kind and (value is None or t[1] == value)

    def parse_query(self):
        self.expect("KW", "SELECT")
        if self.is_("PUNCT", "*"):
            self.next()
            fields = None
        else:
            fields = [self.parse_field_ref()]
            while self.is_("PUNCT", ","):
                self.next()
                fields.append(self.parse_field_ref())
            seen = set()
            for f in fields:
                if f in seen:
                    fail("ValidationError", f"duplicate field in select list: {'.'.join(f)}")
                seen.add(f)
        self.expect("KW", "FROM")
        t = self.expect("IDENT", what="table name")
        if t[1] != "logs":
            fail("ValidationError", f"unknown table {t[1]!r}; only 'logs' is supported")
        where = None
        if self.is_("KW", "WHERE"):
            self.next()
            where = self.parse_or()
        if not self.is_("EOF"):
            fail("ParseError", f"unexpected {self.describe(self.peek())}")
        return fields, where

    def parse_field_ref(self):
        parts = [self.expect("IDENT", what="field name")[1]]
        while self.is_("PUNCT", "."):
            self.next()
            parts.append(self.expect("IDENT", what="field name")[1])
        return tuple(parts)

    def parse_or(self):
        left = self.parse_and()
        while self.is_("KW", "OR"):
            self.next()
            left = ("OR", left, self.parse_and())
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.is_("KW", "AND"):
            self.next()
            left = ("AND", left, self.parse_primary())
        return left

    def parse_primary(self):
        if self.is_("PUNCT", "("):
            self.next()
            e = self.parse_or()
            self.expect("PUNCT", ")", what="')'")
            return e
        field = self.parse_field_ref()
        op = self.expect("OP", what="comparison operator")[1]
        t = self.next()
        if t[0] in ("NUMBER", "STRING"):
            lit = t[1]
        elif t[0] == "KW" and t[1] == "TRUE":
            lit = True
        elif t[0] == "KW" and t[1] == "FALSE":
            lit = False
        elif t[0] == "KW" and t[1] == "NULL":
            lit = None
        else:
            fail("ParseError", f"expected literal, got {self.describe(t)}")
        return ("PRED", field, op, lit)


# ---------------------------------------------------------------- evaluation

def resolve(record, path):
    cur = record
    for p in path:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(p, None)
    return cur


def kind(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "string"
    return "complex"


def compare(val, op, lit):
    vk, lk = kind(val), kind(lit)
    if lk == "null":
        if op == "=":
            return vk == "null"
        if op == "!=":
            return vk in ("number", "string", "bool")
        return False
    if vk != lk:
        return False
    if vk == "bool" and op not in ("=", "!="):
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
    return val >= lit


def evaluate(expr, record):
    tag = expr[0]
    if tag == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if tag == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# ---------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def load_records(path):
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        fail("IOError", f"cannot read log file {path!r}: {e.strerror or e}")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        fail("InputError", f"log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except ValueError as e:
            fail("InputError", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            fail("InputError", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


def parse_args(argv):
    opts = {}
    names = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("-h", "--help"):
            sys.stdout.write("usage: logql.py --log-file PATH --query SQL [--output PATH]\n")
            sys.exit(0)
        key, val = a, None
        if a.startswith("--") and "=" in a:
            key, val = a.split("=", 1)
        if key not in names:
            fail("UsageError", f"unknown argument: {a}")
        if val is None:
            if i + 1 >= len(argv):
                fail("UsageError", f"missing value for {key}")
            i += 1
            val = argv[i]
        if names[key] in opts:
            fail("UsageError", f"duplicate argument: {key}")
        opts[names[key]] = val
        i += 1
    for req in ("--log-file", "--query"):
        if names[req] not in opts:
            fail("UsageError", f"missing required argument: {req}")
    return opts


def run(argv):
    opts = parse_args(argv)
    fields, where = Parser(tokenize(opts["query"])).parse_query()
    records = load_records(opts["log_file"])
    out = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if fields is None:
            out.append(rec)
        else:
            out.append({".".join(f): resolve(rec, f) for f in fields})
    payload = json.dumps(out, ensure_ascii=False) + "\n"
    if opts.get("output") is not None:
        try:
            with open(opts["output"], "w", encoding="utf-8") as f:
                f.write(payload)
        except OSError as e:
            fail("IOError", f"cannot write output file {opts['output']!r}: {e.strerror or e}")
    else:
        sys.stdout.buffer.write(payload.encode("utf-8"))
        sys.stdout.flush()


def main():
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        err = {"error": {"type": e.etype, "message": e.message}}
        sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
        sys.exit(2 if e.etype == "UsageError" else 1)
    except Exception as e:  # pragma: no cover - safety net
        err = {"error": {"type": "InternalError", "message": str(e)}}
        sys.stderr.write(json.dumps(err) + "\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
