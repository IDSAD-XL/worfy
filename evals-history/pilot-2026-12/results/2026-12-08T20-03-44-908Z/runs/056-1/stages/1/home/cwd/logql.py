#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import argparse
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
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
        if self.peek()[0] != "EOF":
            self.error("Unexpected token")
        return select, where

    def parse_select_list(self):
        if self.peek()[0] == "*":
            self.advance()
            return None
        fields = []
        seen = set()
        while True:
            t = self.peek()
            ref = self.parse_field_ref()
            key = ".".join(ref)
            if key in seen:
                fail("ParseError", "Duplicate field %r in select list at position %d" % (key, t[2]))
            seen.add(key)
            fields.append(ref)
            if self.peek()[0] == ",":
                self.advance()
                continue
            break
        return fields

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


def run(log_file, query):
    select, where = Parser(query).parse_query()
    records = read_records(log_file)
    out = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if select is None:
            out.append(rec)
        else:
            out.append({".".join(ref): resolve(rec, ref) for ref in select})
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
