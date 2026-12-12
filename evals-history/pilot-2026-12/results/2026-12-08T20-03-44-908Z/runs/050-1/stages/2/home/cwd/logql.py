#!/usr/bin/env python3
"""LogQL Part 2: query NDJSON logs with a tiny SQL-like language (with GROUP BY and aggregates)."""
import argparse
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
AGG_FUNCS = {"COUNT", "SUM", "AVG", "MIN", "MAX", "UNIQUE"}
OPS = ("<=", ">=", "!=", "=", "<", ">")


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


def fail(kind, message):
    raise LogQLError(kind, message)


# ---------------------------------------------------------------- lexer

def is_ident_start(c):
    return c == "_" or ("A" <= c <= "Z") or ("a" <= c <= "z")


def is_ident_char(c):
    return is_ident_start(c) or ("0" <= c <= "9")


def is_digit(c):
    return "0" <= c <= "9"


def tokenize(src):
    toks = []  # (type, value, pos)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        start = i
        if is_ident_start(c):
            while i < n and is_ident_char(src[i]):
                i += 1
            word = src[start:i]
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
                    fail("ParseError", f"Unterminated string literal at position {start}")
                ch = src[i]
                if ch == "\\":
                    if i + 1 >= n:
                        fail("ParseError", f"Unterminated string literal at position {start}")
                    nxt = src[i + 1]
                    if nxt in ('"', "\\"):
                        buf.append(nxt)
                        i += 2
                        continue
                    fail("ParseError", f"Invalid escape sequence '\\{nxt}' at position {i}")
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            toks.append(("STRING", "".join(buf), start, src[start:i]))
            continue
        if c == "-" or is_digit(c):
            j = i
            if src[j] == "-":
                j += 1
            if j >= n or not is_digit(src[j]):
                fail("ParseError", f"Invalid number at position {start}")
            if src[j] == "0":
                j += 1
                if j < n and is_digit(src[j]):
                    fail("ParseError", f"Invalid number (leading zero) at position {start}")
            else:
                while j < n and is_digit(src[j]):
                    j += 1
            is_float = False
            if j < n and src[j] == ".":
                j += 1
                if j >= n or not is_digit(src[j]):
                    fail("ParseError", f"Invalid number at position {start}")
                while j < n and is_digit(src[j]):
                    j += 1
                is_float = True
            if j < n and (is_ident_char(src[j]) or src[j] == "."):
                fail("ParseError", f"Invalid number at position {start}")
            text = src[start:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
            continue
        matched = False
        for op in OPS:
            if src.startswith(op, i):
                toks.append(("OP", op, start, op))
                i += len(op)
                matched = True
                break
        if matched:
            continue
        if c in "(),.*":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("ParseError", f"Unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, "<end of query>"))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, src):
        self.toks = tokenize(src)
        self.pos = 0

    def peek(self):
        return self.toks[self.pos]

    def advance(self):
        t = self.toks[self.pos]
        self.pos += 1
        return t

    def error(self, expected):
        t = self.peek()
        fail("ParseError", f"Expected {expected} but found '{t[3]}' at position {t[2]}")

    def expect_kw(self, kw):
        t = self.peek()
        if t[0] == "KW" and t[1] == kw:
            return self.advance()
        self.error(kw)

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] not in ("IDENT", "KW"):
            self.error("table name 'logs'")
        if t[3] != "logs":
            fail("ParseError", f"Unknown table '{t[3]}': only 'logs' is supported")
        self.advance()
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        group = None
        if self.is_word("GROUP"):
            self.advance()
            if not self.is_word("BY"):
                self.error("BY")
            self.advance()
            group = [self.parse_field_ref()]
            while self.peek()[0] == ",":
                self.advance()
                group.append(self.parse_field_ref())
        if self.peek()[0] != "EOF":
            self.error("end of query")
        return select, where, group

    def is_word(self, word):
        t = self.peek()
        return t[0] == "IDENT" and t[1].upper() == word

    def parse_select_list(self):
        # Returns a list of items; "*" is represented by the item ("STAR",).
        items = [self.parse_select_item()]
        while self.peek()[0] == ",":
            self.advance()
            items.append(self.parse_select_item())
        return items

    def parse_select_item(self):
        t = self.peek()
        if t[0] == "*":
            self.advance()
            return ("STAR",)
        if t[0] == "IDENT" and self.toks[self.pos + 1][0] == "(":
            item = self.parse_agg_call()
        else:
            parts = self.parse_field_ref()
            item = ("FIELD", parts, ".".join(parts))
        if self.is_word("AS"):
            self.advance()
            a = self.peek()
            if a[0] != "IDENT":
                self.error("alias name")
            self.advance()
            item = item[:-1] + (a[1],)
        return item

    def parse_agg_call(self):
        t = self.advance()
        name = t[1].upper()
        if name == "AVERAGE":
            name = "AVG"
        if name not in AGG_FUNCS:
            fail("ParseError", f"Unknown function '{t[1]}' at position {t[2]}")
        self.advance()  # '('
        if self.peek()[0] == "*":
            if name != "COUNT":
                fail("ParseError", f"'*' is only allowed in COUNT(*), at position {self.peek()[2]}")
            self.advance()
            parts = None
            arg_text = "*"
        else:
            parts = self.parse_field_ref()
            arg_text = ".".join(parts)
        if self.peek()[0] != ")":
            self.error("')'")
        self.advance()
        return ("AGG", name, parts, f"{name}({arg_text})")

    def parse_field_ref(self):
        t = self.peek()
        if t[0] != "IDENT":
            self.error("field name")
        self.advance()
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            # After a dot, keyword-looking words are just identifiers.
            if t[0] not in ("IDENT", "KW"):
                self.error("field name after '.'")
            self.advance()
            parts.append(t[3])
        return parts

    def parse_or(self):
        node = self.parse_and()
        while self.is_kw("OR"):
            self.advance()
            node = ("OR", node, self.parse_and())
        return node

    def parse_and(self):
        node = self.parse_primary()
        while self.is_kw("AND"):
            self.advance()
            node = ("AND", node, self.parse_primary())
        return node

    def parse_primary(self):
        if self.peek()[0] == "(":
            self.advance()
            node = self.parse_or()
            if self.peek()[0] != ")":
                self.error("')'")
            self.advance()
            return node
        field = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP":
            self.error("comparison operator")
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
        self.error("literal")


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


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(value, op, lit):
    if lit is None:
        if op == "=":
            return value is None
        if op == "!=":
            return value is not None and isinstance(value, (str, bool, int, float))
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
    if isinstance(lit, str):
        if not isinstance(value, str):
            return False
    elif is_number(lit):
        if not is_number(value):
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


def evaluate(node, record):
    kind = node[0]
    if kind == "AND":
        return evaluate(node[1], record) and evaluate(node[2], record)
    if kind == "OR":
        return evaluate(node[1], record) or evaluate(node[2], record)
    _, field, op, lit = node
    return compare(resolve(record, field), op, lit)


# ---------------------------------------------------------------- IO

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def load_records(path):
    try:
        with open(path, "rb") as fh:
            raw = fh.read()
    except FileNotFoundError:
        fail("FileError", f"Log file not found: {path}")
    except OSError as e:
        fail("FileError", f"Cannot read log file {path}: {e.strerror or e}")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        fail("FileError", f"Log file is not valid UTF-8: {e}")
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), start=1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_reject_constant)
        except ValueError as e:
            fail("JSONError", f"Invalid JSON on line {lineno}: {e}")
        if not isinstance(obj, dict):
            fail("JSONError", f"Line {lineno} is not a JSON object")
        records.append(obj)
    return records


def analyze(select, group):
    """Validate the query semantically; returns (mode, select) where mode is
    'star', 'plain' or 'agg'."""
    has_star = any(it[0] == "STAR" for it in select)
    has_agg = any(it[0] == "AGG" for it in select)
    if group is not None:
        seen = set()
        for g in group:
            key = ".".join(g)
            if key in seen:
                fail("E_SEMANTIC", f"Duplicate field in GROUP BY: '{key}'")
            seen.add(key)
    if has_star:
        if has_agg:
            fail("E_SEMANTIC", "SELECT * cannot be combined with aggregate functions")
        if len(select) > 1:
            fail("ParseError", "'*' cannot be combined with other select items")
        return "star"
    keys = set()
    for it in select:
        key = it[-1]
        if key in keys:
            fail("E_SEMANTIC", f"Duplicate output key in select list: '{key}'")
        keys.add(key)
    if not has_agg:
        return "plain"
    group_keys = {tuple(g) for g in (group or [])}
    for it in select:
        if it[0] == "FIELD" and tuple(it[1]) not in group_keys:
            fail("E_SEMANTIC",
                 f"Field '{'.'.join(it[1])}' must appear in GROUP BY or be used in an aggregate function")
    return "agg"


def norm_key(v):
    """Hashable key implementing deep JSON value equality (types distinct)."""
    if v is None:
        return ("z",)
    if isinstance(v, bool):
        return ("b", v)
    if isinstance(v, (int, float)):
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    if isinstance(v, list):
        return ("l", tuple(norm_key(x) for x in v))
    if isinstance(v, dict):
        return ("d", frozenset((k, norm_key(x)) for k, x in v.items()))
    return ("o", repr(v))


class Agg:
    __slots__ = ("func", "parts", "count", "total", "best_num", "best_str", "seen", "values")

    def __init__(self, func, parts):
        self.func = func
        self.parts = parts
        self.count = 0
        self.total = None
        self.best_num = None
        self.best_str = None
        self.seen = None
        self.values = None
        if func == "UNIQUE":
            self.seen = set()
            self.values = []

    def add(self, rec):
        f = self.func
        if f == "COUNT":
            if self.parts is None or resolve(rec, self.parts) is not None:
                self.count += 1
            return
        v = resolve(rec, self.parts)
        if f == "SUM" or f == "AVG":
            if is_number(v):
                self.total = v if self.total is None else self.total + v
                self.count += 1
        elif f == "MIN" or f == "MAX":
            if is_number(v):
                b = self.best_num
                if b is None or (v < b if f == "MIN" else v > b):
                    self.best_num = v
            elif isinstance(v, str):
                b = self.best_str
                if b is None or (v < b if f == "MIN" else v > b):
                    self.best_str = v
        else:  # UNIQUE
            k = norm_key(v)
            if k not in self.seen:
                self.seen.add(k)
                self.values.append(v)

    def result(self):
        f = self.func
        if f == "COUNT":
            return self.count
        if f == "SUM":
            return self.total
        if f == "AVG":
            return None if self.count == 0 else self.total / self.count
        if f == "MIN" or f == "MAX":
            return self.best_num if self.best_num is not None else self.best_str
        return self.values


def group_value(v):
    return None if isinstance(v, (dict, list)) else v


def run(log_file, query):
    select, where, group = Parser(query).parse_query()
    mode = analyze(select, group)
    records = load_records(log_file)
    if mode != "agg":
        out = []
        for rec in records:
            if where is not None and not evaluate(where, rec):
                continue
            if mode == "star":
                out.append(rec)
            else:
                out.append({it[2]: resolve(rec, it[1]) for it in select})
        return out

    agg_items = [it for it in select if it[0] == "AGG"]
    group = group or []
    groups = {}  # key tuple -> (group values, [Agg...])
    order = []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        vals = [group_value(resolve(rec, g)) for g in group]
        key = tuple(norm_key(v) for v in vals)
        entry = groups.get(key)
        if entry is None:
            entry = (vals, [Agg(it[1], it[2]) for it in agg_items])
            groups[key] = entry
            order.append(key)
        for a in entry[1]:
            a.add(rec)
    if not group and not order:
        # Global aggregation over empty input still yields one row.
        groups[()] = ([], [Agg(it[1], it[2]) for it in agg_items])
        order.append(())
    gindex = {tuple(g): i for i, g in enumerate(group)}
    out = []
    for key in order:
        vals, aggs = groups[key]
        row = {}
        ai = 0
        for it in select:
            if it[0] == "AGG":
                row[it[3]] = aggs[ai].result()
                ai += 1
            else:
                row[it[2]] = vals[gindex[tuple(it[1])]]
        out.append(row)
    return out


class _ArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message)


def emit_error(kind, message):
    sys.stderr.write(json.dumps({"error": {"type": kind, "code": kind, "message": message}}, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def main(argv=None):
    ap = _ArgParser(prog="logql.py", add_help=False)
    ap.add_argument("--log-file", required=True)
    ap.add_argument("--query", required=True)
    ap.add_argument("--output")
    try:
        args = ap.parse_args(argv)
        result = run(args.log_file, args.query)
        payload = json.dumps(result, ensure_ascii=False)
        if args.output:
            try:
                with open(args.output, "w", encoding="utf-8") as fh:
                    fh.write(payload + "\n")
            except OSError as e:
                fail("FileError", f"Cannot write output file {args.output}: {e.strerror or e}")
        else:
            sys.stdout.buffer.write((payload + "\n").encode("utf-8"))
            sys.stdout.flush()
        return 0
    except LogQLError as e:
        emit_error(e.kind, e.message)
        return 1 if e.kind != "UsageError" else 2
    except RecursionError:
        emit_error("ParseError", "Query is too deeply nested")
        return 1
    except Exception as e:  # pragma: no cover
        emit_error("InternalError", str(e))
        return 1


if __name__ == "__main__":
    sys.exit(main())
