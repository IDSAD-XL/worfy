#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = {"=", "!=", "<", "<=", ">", ">="}


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


def fail(kind, message):
    raise LogQLError(kind, message)


# ---------------------------------------------------------------- tokenizer

def tokenize(src):
    tokens = []  # (type, value, pos)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c.isspace():
            i += 1
            continue
        start = i
        if c.isascii() and (c.isalpha() or c == "_"):
            while i < n and src[i].isascii() and (src[i].isalnum() or src[i] == "_"):
                i += 1
            word = src[start:i]
            if word.upper() in KEYWORDS:
                tokens.append(("KW", word.upper(), start))
            else:
                tokens.append(("IDENT", word, start))
            continue
        if c == "-" or c.isdigit() and c.isascii():
            j = i
            if src[j] == "-":
                j += 1
            ds = j
            while j < n and src[j].isascii() and src[j].isdigit():
                j += 1
            int_part = src[ds:j]
            if not int_part:
                fail("syntax_error", f"invalid number at position {start}")
            if len(int_part) > 1 and int_part[0] == "0":
                fail("syntax_error", f"invalid number (leading zero) at position {start}")
            is_float = False
            if j < n and src[j] == ".":
                j += 1
                fs = j
                while j < n and src[j].isascii() and src[j].isdigit():
                    j += 1
                if j == fs:
                    fail("syntax_error", f"invalid number at position {start}")
                is_float = True
            if j < n and (src[j].isalnum() or src[j] in "_."):
                fail("syntax_error", f"invalid number at position {start}")
            text = src[start:j]
            value = float(text) if is_float else int(text)
            tokens.append(("NUMBER", value, start))
            i = j
            continue
        if c == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    fail("syntax_error", f"unterminated string starting at position {start}")
                ch = src[i]
                if ch == "\\":
                    if i + 1 >= n:
                        fail("syntax_error", f"unterminated string starting at position {start}")
                    nxt = src[i + 1]
                    if nxt not in ('"', "\\"):
                        fail("syntax_error", f"invalid escape sequence '\\{nxt}' at position {i}")
                    buf.append(nxt)
                    i += 2
                    continue
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            tokens.append(("STRING", "".join(buf), start))
            continue
        two = src[i:i + 2]
        if two in ("!=", "<=", ">="):
            tokens.append(("OP", two, start))
            i += 2
            continue
        if c in "=<>":
            tokens.append(("OP", c, start))
            i += 1
            continue
        if c in ",.()*":
            tokens.append((c, c, start))
            i += 1
            continue
        fail("syntax_error", f"unexpected character {c!r} at position {start}")
    tokens.append(("EOF", None, n))
    return tokens


# ------------------------------------------------------------------ parser

class Parser:
    def __init__(self, tokens):
        self.toks = tokens
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def advance(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def describe(self, tok):
        if tok[0] == "EOF":
            return "end of query"
        return f"{tok[1]!r} at position {tok[2]}"

    def expect_kw(self, kw):
        t = self.peek()
        if t[0] == "KW" and t[1] == kw:
            return self.advance()
        fail("syntax_error", f"expected {kw}, got {self.describe(t)}")

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected table name, got {self.describe(t)}")
        self.advance()
        if t[1] != "logs":
            fail("unknown_table", f"unknown table {t[1]!r}; only 'logs' is supported")
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        t = self.peek()
        if t[0] != "EOF":
            fail("syntax_error", f"unexpected {self.describe(t)}")
        return select, where

    def parse_select_list(self):
        if self.peek()[0] == "*":
            self.advance()
            return None
        fields = [self.parse_field_ref()]
        while self.peek()[0] == ",":
            self.advance()
            fields.append(self.parse_field_ref())
        seen = set()
        for f in fields:
            key = ".".join(f)
            if key in seen:
                fail("duplicate_field", f"duplicate field in select list: {key!r}")
            seen.add(key)
        return fields

    def parse_field_ref(self):
        t = self.peek()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected field name, got {self.describe(t)}")
        parts = [self.advance()[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            if t[0] != "IDENT":
                fail("syntax_error", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(self.advance()[1])
        return tuple(parts)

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
            t = self.peek()
            if t[0] != ")":
                fail("syntax_error", f"expected ')', got {self.describe(t)}")
            self.advance()
            return e
        field = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP":
            fail("syntax_error", f"expected comparison operator, got {self.describe(t)}")
        op = self.advance()[1]
        lit = self.parse_literal()
        return ("CMP", field, op, lit)

    def parse_literal(self):
        t = self.peek()
        if t[0] in ("NUMBER", "STRING"):
            self.advance()
            return t[1]
        if t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL"):
            self.advance()
            return {"TRUE": True, "FALSE": False, "NULL": None}[t[1]]
        fail("syntax_error", f"expected literal, got {self.describe(t)}")


# --------------------------------------------------------------- evaluator

_MISSING = object()


def resolve(record, path):
    cur = record
    for part in path:
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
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


def compare(value, op, lit):
    vk, lk = kind(value), kind(lit)
    if lk == "null":
        if op == "=":
            return vk == "null"
        if op == "!=":
            return vk in ("bool", "number", "string")
        return False
    if vk != lk:
        return False
    if vk == "bool":
        if op == "=":
            return value == lit
        if op == "!=":
            return value != lit
        return False
    if op == "=":
        return value == lit
    if op == "!=":
        return value != lit
    if op == "<":
        return value < lit
    if op == "<=":
        return value <= lit
    if op == ">":
        return value > lit
    if op == ">=":
        return value >= lit
    return False


def evaluate(expr, record):
    tag = expr[0]
    if tag == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if tag == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# --------------------------------------------------------------------- CLI

def parse_args(argv):
    opts = {}
    allowed = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if "=" in a and a.startswith("--") and a.split("=", 1)[0] in allowed:
            name, val = a.split("=", 1)
        elif a in allowed:
            if i + 1 >= len(argv):
                fail("usage_error", f"missing value for {a}")
            name, val = a, argv[i + 1]
            i += 1
        else:
            fail("usage_error", f"unrecognized argument: {a}")
        key = allowed[name]
        if key in opts:
            fail("usage_error", f"duplicate argument: {name}")
        opts[key] = val
        i += 1
    for req in ("--log-file", "--query"):
        if allowed[req] not in opts:
            fail("usage_error", f"missing required argument: {req}")
    return opts


def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def load_records(path):
    try:
        with open(path, "rb") as fh:
            raw = fh.read()
    except OSError as e:
        fail("io_error", f"cannot read log file {path!r}: {e.strerror or e}")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        fail("invalid_log", f"log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.endswith("\r"):
            line = line[:-1]
        if not line.strip():
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except (ValueError, RecursionError) as e:
            fail("invalid_log", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            fail("invalid_log", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


def run(argv):
    opts = parse_args(argv)
    select, where = Parser(tokenize(opts["query"])).parse_query()
    records = load_records(opts["log_file"])
    out = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if select is None:
            out.append(rec)
        else:
            out.append({".".join(f): resolve(rec, f) for f in select})
    data = json.dumps(out, ensure_ascii=False)
    if "output" in opts:
        try:
            with open(opts["output"], "w", encoding="utf-8") as fh:
                fh.write(data)
                fh.write("\n")
        except OSError as e:
            fail("io_error", f"cannot write output file {opts['output']!r}: {e.strerror or e}")
    else:
        sys.stdout.buffer.write(data.encode("utf-8") + b"\n")
        sys.stdout.flush()


def main():
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        err = {"error": {"type": e.kind, "message": e.message}}
        sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
        sys.exit(1 if e.kind != "usage_error" else 2)
    except RecursionError:
        err = {"error": {"type": "syntax_error", "message": "query nesting too deep"}}
        sys.stderr.write(json.dumps(err) + "\n")
        sys.exit(1)
    except Exception as e:  # pragma: no cover - last-resort safety net
        err = {"error": {"type": "internal_error", "message": str(e)}}
        sys.stderr.write(json.dumps(err) + "\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
