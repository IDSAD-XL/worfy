#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import argparse
import json
import re
import sys


class LogQLError(Exception):
    def __init__(self, kind, message, exit_code=1):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.exit_code = exit_code


def fail(kind, message, exit_code=1):
    raise LogQLError(kind, message, exit_code)


# ---------------------------------------------------------------- tokenizer

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
NUMBER_RE = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?")
OPS = ["<=", ">=", "!=", "=", "<", ">"]


class Token:
    __slots__ = ("type", "value", "pos")

    def __init__(self, type_, value, pos):
        self.type = type_  # KW, IDENT, NUMBER, STRING, OP, PUNCT, EOF
        self.value = value
        self.pos = pos

    def __repr__(self):
        return f"Token({self.type},{self.value!r},{self.pos})"


def tokenize(q):
    tokens = []
    i = 0
    n = len(q)
    while i < n:
        c = q[i]
        if c.isspace():
            i += 1
            continue
        if c in "(),.*":
            tokens.append(Token("PUNCT", c, i))
            i += 1
            continue
        matched_op = None
        for op in OPS:
            if q.startswith(op, i):
                matched_op = op
                break
        if matched_op:
            tokens.append(Token("OP", matched_op, i))
            i += len(matched_op)
            continue
        if c == '"':
            start = i
            i += 1
            buf = []
            while True:
                if i >= n:
                    fail("ParseError", f"unterminated string literal at position {start}")
                ch = q[i]
                if ch == "\\":
                    if i + 1 >= n:
                        fail("ParseError", f"unterminated string literal at position {start}")
                    nxt = q[i + 1]
                    if nxt in ('"', "\\"):
                        buf.append(nxt)
                        i += 2
                        continue
                    fail("ParseError", f"invalid escape sequence '\\{nxt}' at position {i}")
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            tokens.append(Token("STRING", "".join(buf), start))
            continue
        if c == "-" or c.isdigit():
            m = NUMBER_RE.match(q, i)
            if not m:
                fail("ParseError", f"invalid number at position {i}")
            end = m.end()
            # Reject things like 01, 1e5, 1.2.3, 12abc
            if end < n and (q[end].isalnum() or q[end] in "_."):
                fail("ParseError", f"invalid number at position {i}")
            text = m.group(0)
            if "." in text:
                val = float(text)
            else:
                val = int(text)
            tokens.append(Token("NUMBER", val, i))
            i = end
            continue
        m = IDENT_RE.match(q, i)
        if m:
            word = m.group(0)
            if word.upper() in KEYWORDS:
                tokens.append(_kw(word, i))
            else:
                tokens.append(Token("IDENT", word, i))
            i = m.end()
            continue
        fail("ParseError", f"unexpected character {c!r} at position {i}")
    tokens.append(Token("EOF", None, n))
    return tokens


class KwToken(Token):
    __slots__ = ("raw",)


def _kw(word, pos):
    t = KwToken("KW", word.upper(), pos)
    t.raw = word
    return t


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, query):
        self.tokens = tokenize(query)
        self.i = 0

    def peek(self):
        return self.tokens[self.i]

    def advance(self):
        t = self.tokens[self.i]
        self.i += 1
        return t

    def describe(self, t):
        if t.type == "EOF":
            return "end of query"
        if t.type == "STRING":
            return f'string "{t.value}"'
        if t.type == "KW":
            return f"keyword {t.value}"
        return f"{t.value!r}"

    def error(self, expected):
        t = self.peek()
        fail("ParseError", f"expected {expected} but found {self.describe(t)} at position {t.pos}")

    def expect_kw(self, kw):
        t = self.peek()
        if t.type == "KW" and t.value == kw:
            return self.advance()
        self.error(kw)

    def is_kw(self, kw):
        t = self.peek()
        return t.type == "KW" and t.value == kw

    def is_punct(self, p):
        t = self.peek()
        return t.type == "PUNCT" and t.value == p

    def parse(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t.type != "IDENT" or t.value != "logs":
            if t.type in ("IDENT", "KW"):
                name = t.raw if t.type == "KW" else t.value
                fail("ParseError", f"unknown table '{name}'; only 'logs' is supported")
            self.error("table name 'logs'")
        self.advance()
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        if self.peek().type != "EOF":
            self.error("end of query")
        return select, where

    def parse_select_list(self):
        if self.is_punct("*"):
            self.advance()
            return None
        fields = []
        seen = set()
        while True:
            ref = self.parse_field_ref()
            key = ".".join(ref)
            if key in seen:
                fail("ParseError", f"duplicate field in select list: '{key}'")
            seen.add(key)
            fields.append(ref)
            if self.is_punct(","):
                self.advance()
                continue
            break
        return fields

    def parse_field_ref(self):
        t = self.peek()
        if t.type != "IDENT":
            self.error("field name")
        parts = [self.advance().value]
        while self.is_punct("."):
            self.advance()
            t = self.peek()
            if t.type == "IDENT":
                parts.append(self.advance().value)
            elif t.type == "KW":
                # keywords are allowed as nested identifiers after a dot
                parts.append(self.advance().raw)
            else:
                self.error("identifier after '.'")
        return parts

    def parse_or(self):
        left = self.parse_and()
        while self.is_kw("OR"):
            self.advance()
            right = self.parse_and()
            left = ("or", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.is_kw("AND"):
            self.advance()
            right = self.parse_primary()
            left = ("and", left, right)
        return left

    def parse_primary(self):
        if self.is_punct("("):
            self.advance()
            expr = self.parse_or()
            if not self.is_punct(")"):
                self.error("')'")
            self.advance()
            return expr
        ref = self.parse_field_ref()
        t = self.peek()
        if t.type != "OP":
            self.error("comparison operator")
        op = self.advance().value
        lit = self.parse_literal()
        return ("pred", ref, op, lit)

    def parse_literal(self):
        t = self.peek()
        if t.type == "NUMBER":
            self.advance()
            return ("number", t.value)
        if t.type == "STRING":
            self.advance()
            return ("string", t.value)
        if t.type == "KW" and t.value in ("TRUE", "FALSE"):
            self.advance()
            return ("bool", t.value == "TRUE")
        if t.type == "KW" and t.value == "NULL":
            self.advance()
            return ("null", None)
        self.error("literal")


# ---------------------------------------------------------------- evaluation

MISSING = object()


def resolve(record, path):
    cur = record
    for part in path:
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def kind_of(v):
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
    lkind, lval = lit
    vkind = kind_of(value)
    if lkind == "null":
        if op == "=":
            return vkind == "null"
        if op == "!=":
            return vkind in ("bool", "number", "string")
        return False
    if vkind != lkind:
        return False
    if vkind == "bool":
        if op == "=":
            return value == lval
        if op == "!=":
            return value != lval
        return False
    # number or string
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
    tag = expr[0]
    if tag == "and":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if tag == "or":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, ref, op, lit = expr
    return compare(resolve(record, ref), op, lit)


# ---------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def read_records(path):
    try:
        with open(path, "rb") as f:
            data = f.read()
    except FileNotFoundError:
        fail("FileError", f"log file not found: {path}")
    except IsADirectoryError:
        fail("FileError", f"log file is a directory: {path}")
    except OSError as e:
        fail("FileError", f"cannot read log file {path}: {e.strerror or e}")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        fail("FileError", f"log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), start=1):
        if line.endswith("\r"):
            line = line[:-1]
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except (ValueError, RecursionError) as e:
            fail("InvalidLogLine", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            fail("InvalidLogLine", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


class JsonArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message, 2)


def emit_error(err):
    payload = {"error": {"type": err.kind, "message": err.message}}
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def run(argv):
    parser = JsonArgParser(prog="logql.py", add_help=True)
    parser.add_argument("--log-file", required=True)
    parser.add_argument("--query", required=True)
    parser.add_argument("--output")
    args = parser.parse_args(argv)

    select, where = Parser(args.query).parse()
    records = read_records(args.log_file)

    results = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if select is None:
            results.append(rec)
        else:
            results.append({".".join(ref): resolve(rec, ref) for ref in select})

    out = json.dumps(results, ensure_ascii=False, allow_nan=False)
    if args.output:
        try:
            with open(args.output, "w", encoding="utf-8") as f:
                f.write(out + "\n")
        except OSError as e:
            fail("FileError", f"cannot write output file {args.output}: {e.strerror or e}")
    else:
        sys.stdout.buffer.write((out + "\n").encode("utf-8"))
        sys.stdout.flush()
    return 0


def main():
    try:
        return run(sys.argv[1:])
    except LogQLError as e:
        emit_error(e)
        return e.exit_code
    except RecursionError:
        emit_error(LogQLError("ParseError", "query is too deeply nested"))
        return 1
    except Exception as e:  # pragma: no cover - last resort
        emit_error(LogQLError("InternalError", str(e)))
        return 1


if __name__ == "__main__":
    sys.exit(main())
