#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import json
import sys


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


def fail(kind, message, code=1):
    sys.stderr.write(json.dumps({"error": {"type": kind, "message": message}}, ensure_ascii=False) + "\n")
    sys.exit(code)


# ---------------------------------------------------------------- tokenizer

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = ("<=", ">=", "!=", "=", "<", ">")


def tokenize(q):
    toks = []
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        start = i
        if c == "_" or ("A" <= c <= "Z") or ("a" <= c <= "z"):
            j = i + 1
            while j < n and (q[j] == "_" or q[j].isascii() and q[j].isalnum()):
                j += 1
            word = q[i:j]
            if word.upper() in KEYWORDS:
                toks.append(("KW", word.upper(), start))
            else:
                toks.append(("IDENT", word, start))
            i = j
            continue
        if c == "-" or ("0" <= c <= "9"):
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not ("0" <= q[j] <= "9"):
                raise LogQLError("ParseError", f"invalid number at position {start}")
            if q[j] == "0":
                j += 1
            else:
                while j < n and "0" <= q[j] <= "9":
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not ("0" <= q[k] <= "9"):
                    raise LogQLError("ParseError", f"invalid number at position {start}")
                while k < n and "0" <= q[k] <= "9":
                    k += 1
                j = k
                is_float = True
            # number must not run into identifier chars / digits / exponent
            if j < n and (q[j].isalnum() or q[j] in "_."):
                raise LogQLError("ParseError", f"invalid number at position {start}")
            text = q[i:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUM", val, start))
            i = j
            continue
        if c == '"':
            j = i + 1
            buf = []
            while True:
                if j >= n:
                    raise LogQLError("ParseError", f"unterminated string at position {start}")
                ch = q[j]
                if ch == "\\":
                    if j + 1 < n and q[j + 1] in '"\\':
                        buf.append(q[j + 1])
                        j += 2
                        continue
                    raise LogQLError("ParseError", f"invalid escape in string at position {j}")
                if ch == '"':
                    j += 1
                    break
                buf.append(ch)
                j += 1
            toks.append(("STR", "".join(buf), start))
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
        if c in ",.()*":
            toks.append((c, c, start))
            i += 1
            continue
        raise LogQLError("ParseError", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n))
    return toks


# ------------------------------------------------------------------- parser

class Parser:
    def __init__(self, toks):
        self.toks = toks
        self.pos = 0

    def peek(self):
        return self.toks[self.pos]

    def advance(self):
        t = self.toks[self.pos]
        self.pos += 1
        return t

    def describe(self, t):
        if t[0] == "EOF":
            return "end of query"
        if t[0] == "STR":
            return f"string at position {t[2]}"
        return f"{t[1]!r} at position {t[2]}"

    def expect_kw(self, kw):
        t = self.advance()
        if t[0] != "KW" or t[1] != kw:
            raise LogQLError("ParseError", f"expected {kw}, got {self.describe(t)}")

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.advance()
        if t[0] != "IDENT" or t[1] != "logs":
            raise LogQLError("ParseError", f"expected table 'logs', got {self.describe(t)}")
        where = None
        t = self.peek()
        if t[0] == "KW" and t[1] == "WHERE":
            self.advance()
            where = self.parse_or()
        t = self.peek()
        if t[0] != "EOF":
            raise LogQLError("ParseError", f"unexpected {self.describe(t)}")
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
                raise LogQLError("ParseError", f"duplicate field in select list: {key}")
            seen.add(key)
        return fields

    def parse_field_ref(self):
        t = self.advance()
        if t[0] != "IDENT":
            raise LogQLError("ParseError", f"expected field name, got {self.describe(t)}")
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.advance()
            if t[0] != "IDENT":
                raise LogQLError("ParseError", f"expected field name after '.', got {self.describe(t)}")
            parts.append(t[1])
        return parts

    def parse_or(self):
        left = self.parse_and()
        while self.peek()[0] == "KW" and self.peek()[1] == "OR":
            self.advance()
            right = self.parse_and()
            left = ("OR", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.peek()[0] == "KW" and self.peek()[1] == "AND":
            self.advance()
            right = self.parse_primary()
            left = ("AND", left, right)
        return left

    def parse_primary(self):
        t = self.peek()
        if t[0] == "(":
            self.advance()
            e = self.parse_or()
            t = self.advance()
            if t[0] != ")":
                raise LogQLError("ParseError", f"expected ')', got {self.describe(t)}")
            return e
        field = self.parse_field_ref()
        t = self.advance()
        if t[0] != "OP":
            raise LogQLError("ParseError", f"expected comparison operator, got {self.describe(t)}")
        op = t[1]
        lit = self.parse_literal()
        return ("CMP", field, op, lit)

    def parse_literal(self):
        t = self.advance()
        if t[0] in ("NUM", "STR"):
            return t[1]
        if t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL"):
            return {"TRUE": True, "FALSE": False, "NULL": None}[t[1]]
        raise LogQLError("ParseError", f"expected literal, got {self.describe(t)}")


def parse(query):
    return Parser(tokenize(query)).parse_query()


# ---------------------------------------------------------------- evaluator



def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def kind(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "num"
    if isinstance(v, str):
        return "str"
    return "complex"


def compare(val, op, lit):
    vk, lk = kind(val), kind(lit)
    if lk == "null":
        if op == "=":
            return vk == "null"
        if op == "!=":
            return vk in ("bool", "num", "str")
        return False
    if vk != lk:
        return False
    if vk == "bool":
        if op == "=":
            return val == lit
        if op == "!=":
            return val != lit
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
    tag = expr[0]
    if tag == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if tag == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# ---------------------------------------------------------------------- CLI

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
            raise LogQLError("ArgumentError", f"unknown argument: {a}")
        if val is None:
            if i + 1 >= len(argv):
                raise LogQLError("ArgumentError", f"missing value for {key}")
            val = argv[i + 1]
            i += 2
        else:
            i += 1
        if names[key] in opts:
            raise LogQLError("ArgumentError", f"duplicate argument: {key}")
        opts[names[key]] = val
    for req in ("--log-file", "--query"):
        if names[req] not in opts:
            raise LogQLError("ArgumentError", f"missing required argument: {req}")
    return opts


def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def load_records(path):
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except OSError as e:
        raise LogQLError("IOError", f"cannot read log file {path}: {e.strerror or e}")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise LogQLError("InputError", f"log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if not line.strip():
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except ValueError as e:
            raise LogQLError("InputError", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            raise LogQLError("InputError", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


def run(argv):
    opts = parse_args(argv)
    select, where = parse(opts["query"])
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
    if opts.get("output"):
        try:
            with open(opts["output"], "w", encoding="utf-8") as f:
                f.write(data + "\n")
        except OSError as e:
            raise LogQLError("IOError", f"cannot write output file {opts['output']}: {e.strerror or e}")
    else:
        sys.stdout.write(data + "\n")
        sys.stdout.flush()


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        fail(e.kind, e.message, 2 if e.kind == "ArgumentError" else 1)
    except RecursionError:
        fail("ParseError", "query is nested too deeply")
    except Exception as e:  # pragma: no cover - safety net
        fail("InternalError", str(e))


if __name__ == "__main__":
    main()
