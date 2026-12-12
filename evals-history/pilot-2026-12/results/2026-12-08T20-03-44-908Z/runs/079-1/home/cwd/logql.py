#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import argparse
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}


class LogQLError(Exception):
    def __init__(self, etype, message):
        super().__init__(message)
        self.etype = etype
        self.message = message


def fail(etype, message, code=1):
    sys.stderr.write(json.dumps({"error": {"type": etype, "message": message}}) + "\n")
    sys.stderr.flush()
    sys.exit(code)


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
            up = word.upper()
            if up in KEYWORDS:
                toks.append(("KW", up, start, word))
            else:
                toks.append(("IDENT", word, start, word))
            continue
        if c == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    raise LogQLError("ParseError", f"Unterminated string literal at position {start}")
                ch = q[i]
                if ch == "\\":
                    if i + 1 >= n:
                        raise LogQLError("ParseError", f"Unterminated string literal at position {start}")
                    nx = q[i + 1]
                    if nx in ('"', "\\"):
                        buf.append(nx)
                        i += 2
                        continue
                    raise LogQLError("ParseError", f"Invalid escape sequence '\\{nx}' at position {i}")
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            toks.append(("STRING", "".join(buf), start, q[start:i]))
            continue
        if c == "-" or is_digit(c):
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not is_digit(q[j]):
                raise LogQLError("ParseError", f"Invalid number at position {start}")
            if q[j] == "0":
                j += 1
                if j < n and is_digit(q[j]):
                    raise LogQLError("ParseError", f"Invalid number (leading zero) at position {start}")
            else:
                while j < n and is_digit(q[j]):
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not is_digit(q[k]):
                    raise LogQLError("ParseError", f"Invalid number at position {start}")
                while k < n and is_digit(q[k]):
                    k += 1
                j = k
                is_float = True
            if j < n and (is_ident_char(q[j]) or q[j] == "."):
                raise LogQLError("ParseError", f"Invalid number at position {start}")
            text = q[start:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
            continue
        if c in "<>!=":
            if c in "<>!" and i + 1 < n and q[i + 1] == "=":
                toks.append(("OP", c + "=", start, c + "="))
                i += 2
                continue
            if c == "!":
                raise LogQLError("ParseError", f"Unexpected character '!' at position {start}")
            toks.append(("OP", c, start, c))
            i += 1
            continue
        if c in "(),.*":
            toks.append((c, c, start, c))
            i += 1
            continue
        raise LogQLError("ParseError", f"Unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, "<end of query>"))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, query):
        self.toks = tokenize(query)
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def advance(self):
        t = self.toks[self.i]
        if t[0] != "EOF":
            self.i += 1
        return t

    def error(self, expected):
        t = self.peek()
        raise LogQLError("ParseError", f"Expected {expected} but found {t[3]!r} at position {t[2]}")

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def expect_kw(self, kw):
        if not self.is_kw(kw):
            self.error(kw)
        return self.advance()

    def expect(self, kind, desc):
        if self.peek()[0] != kind:
            self.error(desc)
        return self.advance()

    def parse_query(self):
        self.expect_kw("SELECT")
        if self.peek()[0] == "*":
            self.advance()
            select = None
        else:
            select = [self.parse_field_ref()]
            while self.peek()[0] == ",":
                self.advance()
                select.append(self.parse_field_ref())
            seen = set()
            for f in select:
                key = ".".join(f)
                if key in seen:
                    raise LogQLError("ValidationError", f"Duplicate field in select list: {key}")
                seen.add(key)
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] not in ("IDENT", "KW"):
            self.error("table name 'logs'")
        if t[3] != "logs":
            raise LogQLError("ValidationError", f"Unknown table {t[3]!r}; only 'logs' is supported")
        self.advance()
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        if self.peek()[0] != "EOF":
            self.error("end of query")
        return select, where

    def parse_field_ref(self):
        t = self.expect("IDENT", "field reference")
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            if t[0] == "IDENT":
                parts.append(t[1])
            elif t[0] == "KW":
                parts.append(t[3])  # keywords allowed as path segments after '.'
            else:
                self.error("identifier after '.'")
            self.advance()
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
            self.expect(")", "')'")
            return e
        field = self.parse_field_ref()
        op = self.expect("OP", "comparison operator")[1]
        lit = self.parse_literal()
        return ("PRED", field, op, lit)

    def parse_literal(self):
        t = self.peek()
        if t[0] == "NUMBER":
            self.advance()
            return ("number", t[1])
        if t[0] == "STRING":
            self.advance()
            return ("string", t[1])
        if t[0] == "KW" and t[1] in ("TRUE", "FALSE"):
            self.advance()
            return ("boolean", t[1] == "TRUE")
        if t[0] == "KW" and t[1] == "NULL":
            self.advance()
            return ("null", None)
        self.error("literal")


# ---------------------------------------------------------------- evaluation

_MISSING = object()


def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def type_of(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "string"
    return "complex"


def compare(value, op, lit):
    ltype, lval = lit
    vtype = type_of(value)
    if ltype == "null":
        if op == "=":
            return vtype == "null"
        if op == "!=":
            return vtype in ("number", "string", "boolean")
        return False
    if vtype != ltype:
        return False
    if vtype == "boolean":
        if op == "=":
            return value == lval
        if op == "!=":
            return value != lval
        return False
    if op == "=":
        return value == lval
    if op == "!=":
        return value != lval
    if op == "<":
        return value < lval
    if op == "<=":
        return value <= lval
    if op == ">":
        return value > lval
    if op == ">=":
        return value >= lval
    return False


def evaluate(expr, record):
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if kind == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# ---------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def load_records(path):
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except FileNotFoundError:
        raise LogQLError("FileError", f"Log file not found: {path}")
    except OSError as e:
        raise LogQLError("FileError", f"Cannot read log file {path}: {e.strerror or e}")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise LogQLError("InputError", f"Log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except ValueError as e:
            raise LogQLError("InputError", f"Invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            raise LogQLError("InputError", f"Line {lineno} is not a JSON object")
        records.append(obj)
    return records


class ArgParser(argparse.ArgumentParser):
    def error(self, message):
        fail("UsageError", message, 2)

    def exit(self, status=0, message=None):
        if status:
            fail("UsageError", (message or "").strip() or "invalid arguments", status)
        sys.exit(status)


def main(argv=None):
    ap = ArgParser(prog="logql.py", description="Query NDJSON logs with LogQL.")
    ap.add_argument("--log-file", required=True)
    ap.add_argument("--query", required=True)
    ap.add_argument("--output")
    args = ap.parse_args(argv)

    try:
        select, where = Parser(args.query).parse_query()
        records = load_records(args.log_file)
        result = []
        for rec in records:
            if where is not None and not evaluate(where, rec):
                continue
            if select is None:
                result.append(rec)
            else:
                result.append({".".join(f): resolve(rec, f) for f in select})
        out = json.dumps(result, ensure_ascii=False)
        if args.output:
            try:
                with open(args.output, "w", encoding="utf-8") as f:
                    f.write(out + "\n")
            except OSError as e:
                raise LogQLError("FileError", f"Cannot write output file {args.output}: {e.strerror or e}")
        else:
            sys.stdout.write(out + "\n")
            sys.stdout.flush()
    except LogQLError as e:
        fail(e.etype, e.message)
    except RecursionError:
        fail("ParseError", "Query or input nesting too deep")


if __name__ == "__main__":
    main()
