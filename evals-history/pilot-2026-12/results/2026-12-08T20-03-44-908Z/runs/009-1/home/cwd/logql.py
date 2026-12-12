#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
import json
import re
import sys


class LogQLError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
NUM_RE = re.compile(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?")
OPS = ["<=", ">=", "!=", "=", "<", ">"]


def tokenize(q):
    toks = []
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c.isspace():
            i += 1
            continue
        if c in ",.()*":
            toks.append((c, c, i))
            i += 1
            continue
        op = next((o for o in OPS if q.startswith(o, i)), None)
        if op:
            toks.append(("OP", op, i))
            i += len(op)
            continue
        if c == '"':
            j = i + 1
            buf = []
            while True:
                if j >= n:
                    raise LogQLError("parse_error", f"unterminated string literal at position {i}")
                ch = q[j]
                if ch == "\\":
                    if j + 1 < n and q[j + 1] in '"\\':
                        buf.append(q[j + 1])
                        j += 2
                        continue
                    raise LogQLError("parse_error", f"invalid escape sequence at position {j}")
                if ch == '"':
                    j += 1
                    break
                buf.append(ch)
                j += 1
            toks.append(("STRING", "".join(buf), i))
            i = j
            continue
        if c == "-" or c.isdigit():
            m = NUM_RE.match(q, i)
            if not m:
                raise LogQLError("parse_error", f"invalid number at position {i}")
            end = m.end()
            if end < n and (q[end].isalnum() or q[end] in "_."):
                raise LogQLError("parse_error", f"invalid number at position {i}")
            text = m.group(0)
            val = float(text) if m.group(2) else int(text)
            toks.append(("NUMBER", val, i))
            i = end
            continue
        m = IDENT_RE.match(q, i)
        if m:
            word = m.group(0)
            if word.upper() in KEYWORDS:
                toks.append(("KW", word.upper(), i, word))
            else:
                toks.append(("IDENT", word, i))
            i = m.end()
            continue
        raise LogQLError("parse_error", f"unexpected character {c!r} at position {i}")
    toks.append(("EOF", None, n))
    return toks


class Parser:
    def __init__(self, q):
        self.toks = tokenize(q)
        self.pos = 0

    def peek(self):
        return self.toks[self.pos]

    def next(self):
        t = self.toks[self.pos]
        self.pos += 1
        return t

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def expect_kw(self, kw):
        t = self.next()
        if not (t[0] == "KW" and t[1] == kw):
            raise LogQLError("parse_error", f"expected {kw} at position {t[2]}, got {self.desc(t)}")

    @staticmethod
    def desc(t):
        if t[0] == "EOF":
            return "end of query"
        if t[0] == "KW":
            return repr(t[3])
        return repr(t[1])

    def parse(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.next()
        if t[0] == "IDENT" or t[0] == "KW":
            name = t[1] if t[0] == "IDENT" else t[3]
            if name != "logs":
                raise LogQLError("unknown_table", f"unknown table {name!r}; only 'logs' is supported")
        else:
            raise LogQLError("parse_error", f"expected table name at position {t[2]}, got {self.desc(t)}")
        where = None
        if self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
        t = self.peek()
        if t[0] != "EOF":
            raise LogQLError("parse_error", f"unexpected token {self.desc(t)} at position {t[2]}")
        return select, where

    def parse_select_list(self):
        if self.peek()[0] == "*":
            self.next()
            return None
        fields = [self.parse_field_ref()]
        while self.peek()[0] == ",":
            self.next()
            fields.append(self.parse_field_ref())
        seen = set()
        for f in fields:
            if f in seen:
                raise LogQLError("duplicate_field", f"duplicate field in select list: {'.'.join(f)}")
            seen.add(f)
        return fields

    def parse_field_ref(self):
        t = self.next()
        if t[0] != "IDENT":
            raise LogQLError("parse_error", f"expected field reference at position {t[2]}, got {self.desc(t)}")
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            if t[0] == "IDENT":
                parts.append(t[1])
            elif t[0] == "KW":
                parts.append(t[3])
            else:
                raise LogQLError("parse_error", f"expected identifier after '.' at position {t[2]}, got {self.desc(t)}")
        return tuple(parts)

    def parse_or(self):
        left = self.parse_and()
        while self.is_kw("OR"):
            self.next()
            right = self.parse_and()
            left = ("OR", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.is_kw("AND"):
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
                raise LogQLError("parse_error", f"expected ')' at position {t[2]}, got {self.desc(t)}")
            return e
        field = self.parse_field_ref()
        t = self.next()
        if t[0] != "OP":
            raise LogQLError("parse_error", f"expected comparison operator at position {t[2]}, got {self.desc(t)}")
        op = t[1]
        t = self.next()
        if t[0] in ("NUMBER", "STRING"):
            lit = t[1]
        elif t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL"):
            lit = {"TRUE": True, "FALSE": False, "NULL": None}[t[1]]
        else:
            raise LogQLError("parse_error", f"expected literal at position {t[2]}, got {self.desc(t)}")
        return ("CMP", field, op, lit)


MISSING = object()


def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(v, op, lit):
    if lit is None:
        if op == "=":
            return v is None
        if op == "!=":
            return v is not None and (isinstance(v, (str, bool)) or is_num(v))
        return False
    if v is None or isinstance(v, (dict, list)):
        return False
    if isinstance(lit, bool):
        if not isinstance(v, bool):
            return False
        if op == "=":
            return v == lit
        if op == "!=":
            return v != lit
        return False
    if is_num(lit):
        if not is_num(v):
            return False
    elif isinstance(lit, str):
        if not isinstance(v, str):
            return False
    else:
        return False
    if op == "=":
        return v == lit
    if op == "!=":
        return v != lit
    if op == "<":
        return v < lit
    if op == "<=":
        return v <= lit
    if op == ">":
        return v > lit
    if op == ">=":
        return v >= lit
    return False


def evaluate(expr, record):
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if kind == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


def _bad_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def read_records(path):
    try:
        with open(path, "rb") as f:
            data = f.read()
    except FileNotFoundError:
        raise LogQLError("file_not_found", f"log file not found: {path}")
    except OSError as e:
        raise LogQLError("io_error", f"cannot read log file {path}: {e.strerror or e}")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise LogQLError("invalid_utf8", f"log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_bad_constant)
        except ValueError as e:
            raise LogQLError("invalid_json", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            raise LogQLError("invalid_record", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


def parse_args(argv):
    opts = {}
    names = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    i = 0
    while i < len(argv):
        a = argv[i]
        key, val = a, None
        if a.startswith("--") and "=" in a:
            key, val = a.split("=", 1)
        if key not in names:
            raise LogQLError("usage_error", f"unknown argument: {a}")
        if val is None:
            if i + 1 >= len(argv):
                raise LogQLError("usage_error", f"missing value for {key}")
            val = argv[i + 1]
            i += 2
        else:
            i += 1
        if names[key] in opts:
            raise LogQLError("usage_error", f"duplicate argument: {key}")
        opts[names[key]] = val
    for req in ("--log-file", "--query"):
        if names[req] not in opts:
            raise LogQLError("usage_error", f"missing required argument: {req}")
    return opts


def run(argv):
    opts = parse_args(argv)
    select, where = Parser(opts["query"]).parse()
    records = read_records(opts["log_file"])
    out = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if select is None:
            out.append(rec)
        else:
            out.append({".".join(f): resolve(rec, f) for f in select})
    text = json.dumps(out, ensure_ascii=False)
    if opts.get("output"):
        try:
            with open(opts["output"], "w", encoding="utf-8") as f:
                f.write(text)
                f.write("\n")
        except OSError as e:
            raise LogQLError("io_error", f"cannot write output file {opts['output']}: {e.strerror or e}")
    else:
        sys.stdout.buffer.write(text.encode("utf-8") + b"\n")
        sys.stdout.flush()


def main():
    try:
        run(sys.argv[1:])
        return 0
    except LogQLError as e:
        err = {"error": {"code": e.code, "message": e.message}}
        sys.stderr.buffer.write(json.dumps(err, ensure_ascii=False).encode("utf-8") + b"\n")
        return 1
    except Exception as e:  # pragma: no cover
        err = {"error": {"code": "internal_error", "message": str(e)}}
        sys.stderr.buffer.write(json.dumps(err, ensure_ascii=False).encode("utf-8") + b"\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
