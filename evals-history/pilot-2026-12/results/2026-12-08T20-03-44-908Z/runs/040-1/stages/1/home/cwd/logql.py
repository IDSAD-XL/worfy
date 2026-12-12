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
                        fail("SyntaxError", f"unterminated string at position {start}")
                    nx = q[i + 1]
                    if nx in ('"', "\\"):
                        buf.append(nx)
                        i += 2
                        continue
                    fail("SyntaxError", f"invalid escape sequence '\\{nx}' at position {i}")
                if ch == '"':
                    closed = True
                    i += 1
                    break
                buf.append(ch)
                i += 1
            if not closed:
                fail("SyntaxError", f"unterminated string at position {start}")
            toks.append(("STRING", "".join(buf), start, q[start:i]))
            continue
        if c == "-" or is_digit(c):
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not is_digit(q[j]):
                fail("SyntaxError", f"invalid number at position {start}")
            if q[j] == "0":
                j += 1
            else:
                while j < n and is_digit(q[j]):
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not is_digit(q[k]):
                    fail("SyntaxError", f"invalid number at position {start}")
                while k < n and is_digit(q[k]):
                    k += 1
                j = k
                is_float = True
            # Reject things like 01, 1e5, 1abc, 1.2.3
            if j < n and (is_ident_char(q[j]) or q[j] == "."):
                fail("SyntaxError", f"invalid number at position {start}")
            text = q[i:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
            continue
        if c in "<>!":
            if i + 1 < n and q[i + 1] == "=":
                toks.append(("OP", c + "=", start, c + "="))
                i += 2
                continue
            if c == "!":
                fail("SyntaxError", f"unexpected character '!' at position {start}")
            toks.append(("OP", c, start, c))
            i += 1
            continue
        if c == "=":
            toks.append(("OP", "=", start, "="))
            i += 1
            continue
        if c in "(),.*":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("SyntaxError", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, "end of query"))
    return toks


# ------------------------------------------------------------------- parser

class Parser:
    def __init__(self, q):
        self.toks = tokenize(q)
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def next(self):
        t = self.toks[self.i]
        if t[0] != "EOF":
            self.i += 1
        return t

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def expect_kw(self, kw):
        t = self.next()
        if t[0] != "KW" or t[1] != kw:
            fail("SyntaxError", f"expected {kw} at position {t[2]}, found {t[3]!r}")

    def expect(self, typ):
        t = self.next()
        if t[0] != typ:
            fail("SyntaxError", f"expected {typ!r} at position {t[2]}, found {t[3]!r}")
        return t

    def parse_query(self):
        self.expect_kw("SELECT")
        fields = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.next()
        if t[0] not in ("IDENT", "KW") or t[3] != "logs":
            fail("SyntaxError" if t[0] not in ("IDENT", "KW") else "UnknownTable",
                 f"expected table 'logs' at position {t[2]}, found {t[3]!r}")
        where = None
        if self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
        t = self.peek()
        if t[0] != "EOF":
            fail("SyntaxError", f"unexpected token {t[3]!r} at position {t[2]}")
        return fields, where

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
                fail("SemanticError", f"duplicate field in select list: {'.'.join(f)}")
            seen.add(f)
        return fields

    def parse_field_ref(self):
        t = self.next()
        if t[0] != "IDENT":
            fail("SyntaxError", f"expected field name at position {t[2]}, found {t[3]!r}")
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            # after a dot, any identifier-shaped word (even keyword-like) is a name
            if t[0] not in ("IDENT", "KW"):
                fail("SyntaxError", f"expected field name at position {t[2]}, found {t[3]!r}")
            parts.append(t[3])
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
        if self.peek()[0] == "(":
            self.next()
            e = self.parse_or()
            self.expect(")")
            return e
        field = self.parse_field_ref()
        t = self.next()
        if t[0] != "OP":
            fail("SyntaxError", f"expected comparison operator at position {t[2]}, found {t[3]!r}")
        op = t[1]
        lit = self.parse_literal()
        return ("CMP", field, op, lit)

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
        fail("SyntaxError", f"expected literal at position {t[2]}, found {t[3]!r}")


# ---------------------------------------------------------------- evaluator



def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(value, op, lit):
    if lit is None:
        if op == "=":
            return value is None
        if op == "!=":
            return value is not None and not isinstance(value, (dict, list))
        return False
    if value is None or isinstance(value, (dict, list)):
        return False
    if isinstance(lit, bool):
        if not isinstance(value, bool):
            return False
        if op == "=":
            return value == lit
        if op == "!=":
            return value != lit
        return False
    if is_number(lit):
        if not is_number(value):
            return False
    elif isinstance(lit, str):
        if not isinstance(value, str):
            return False
    else:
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
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if kind == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# ---------------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def read_records(path):
    try:
        with open(path, "rb") as fh:
            raw = fh.read()
    except FileNotFoundError:
        fail("FileError", f"log file not found: {path}")
    except IsADirectoryError:
        fail("FileError", f"log file is a directory: {path}")
    except OSError as e:
        fail("FileError", f"cannot read log file {path}: {e.strerror or e}")
    try:
        text = raw.decode("utf-8")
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
        except (ValueError, RecursionError) as e:
            fail("InputError", f"invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            fail("InputError", f"line {lineno} is not a JSON object")
        records.append(obj)
    return records


def run(log_file, query, output):
    fields, where = Parser(query).parse_query()
    records = read_records(log_file)
    result = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        if fields is None:
            result.append(rec)
        else:
            result.append({".".join(f): resolve(rec, f) for f in fields})
    data = json.dumps(result, ensure_ascii=False)
    if output is not None:
        try:
            with open(output, "w", encoding="utf-8") as fh:
                fh.write(data)
                fh.write("\n")
        except OSError as e:
            fail("FileError", f"cannot write output file {output}: {e.strerror or e}")
    else:
        sys.stdout.write(data)
        sys.stdout.write("\n")
        sys.stdout.flush()


def parse_args(argv):
    opts = {}
    names = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if "=" in a and a.split("=", 1)[0] in names:
            k, v = a.split("=", 1)
            key = names[k]
            i += 1
        elif a in names:
            key = names[a]
            if i + 1 >= len(argv):
                fail("UsageError", f"missing value for {a}")
            v = argv[i + 1]
            i += 2
        else:
            fail("UsageError", f"unrecognized argument: {a}")
        if key in opts:
            fail("UsageError", f"duplicate argument: --{key.replace('_', '-')}")
        opts[key] = v
    for req in ("log_file", "query"):
        if req not in opts:
            fail("UsageError", f"missing required argument --{req.replace('_', '-')}")
    return opts["log_file"], opts["query"], opts.get("output")


def main(argv=None):
    if argv is None:
        argv = sys.argv[1:]
    try:
        log_file, query, output = parse_args(argv)
        run(log_file, query, output)
        return 0
    except LogQLError as e:
        err = {"error": {"type": e.kind, "message": e.message}}
    except RecursionError:
        err = {"error": {"type": "SyntaxError", "message": "query nesting too deep"}}
    except Exception as e:  # defensive: never emit a traceback
        err = {"error": {"type": "InternalError", "message": str(e)}}
    sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
    sys.stderr.flush()
    return 1


if __name__ == "__main__":
    sys.exit(main())
