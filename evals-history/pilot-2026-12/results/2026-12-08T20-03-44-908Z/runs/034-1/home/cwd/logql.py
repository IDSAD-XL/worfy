#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (filtering, GROUP BY, aggregates, CONFLATE joins,
GLOSS canonical labels, POCKET subqueries with UPTREE correlation)."""
import argparse
import json
import os
import re
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = ("<=", ">=", "!=", "=", "<", ">")
AGG_FUNCS = {"COUNT", "SUM", "AVG", "MIN", "MAX", "UNIQUE"}


class LogQLError(Exception):
    def __init__(self, code, message, exit_code=1):
        super().__init__(message)
        self.code = code
        self.message = message
        self.exit_code = exit_code


def fail(code, message, exit_code=1):
    raise LogQLError(code, message, exit_code)


# ---------------------------------------------------------------- tokenizer

def tokenize(q):
    toks = []  # (kind, value, pos)
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        start = i
        if c.isascii() and (c.isalpha() or c == "_"):
            j = i + 1
            while j < n and q[j].isascii() and (q[j].isalnum() or q[j] == "_"):
                j += 1
            word = q[i:j]
            if word.upper() in KEYWORDS:
                toks.append(("KW", word.upper(), start, word))
            else:
                toks.append(("IDENT", word, start, word))
            i = j
            continue
        if c == '"':
            j = i + 1
            buf = []
            while True:
                if j >= n:
                    fail("PARSE_ERROR", f"unterminated string literal at position {start}")
                ch = q[j]
                if ch == "\\":
                    if j + 1 >= n:
                        fail("PARSE_ERROR", f"unterminated string literal at position {start}")
                    nx = q[j + 1]
                    if nx not in ('"', "\\"):
                        fail("PARSE_ERROR", f"invalid escape sequence '\\{nx}' at position {j}")
                    buf.append(nx)
                    j += 2
                    continue
                if ch == '"':
                    j += 1
                    break
                buf.append(ch)
                j += 1
            toks.append(("STRING", "".join(buf), start, q[start:j]))
            i = j
            continue
        if c == "-" or c.isdigit():
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not (q[j].isascii() and q[j].isdigit()):
                fail("PARSE_ERROR", f"invalid number at position {start}")
            if q[j] == "0":
                j += 1
            else:
                while j < n and q[j].isascii() and q[j].isdigit():
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not (q[k].isascii() and q[k].isdigit()):
                    fail("PARSE_ERROR", f"invalid number at position {start}")
                while k < n and q[k].isascii() and q[k].isdigit():
                    k += 1
                j = k
                is_float = True
            # A number must not run directly into identifier chars / digits / dots
            if j < n and (q[j].isalnum() or q[j] in "_."):
                fail("PARSE_ERROR", f"invalid number at position {start}")
            text = q[start:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
            continue
        if q.startswith(":=", i):
            toks.append(("ASSIGN", ":=", start, ":="))
            i += 2
            continue
        matched = False
        for op in OPS:
            if q.startswith(op, i):
                toks.append(("OP", op, start, op))
                i += len(op)
                matched = True
                break
        if matched:
            continue
        if c in "(),.*|{}[]":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("PARSE_ERROR", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, ""))
    return toks


# ---------------------------------------------------------------- parser

class OuterRef:
    """UPTREE.<alias>.<path...> as written in the query."""
    __slots__ = ("alias", "path")

    def __init__(self, alias, path):
        self.alias = alias
        self.path = path

    def text(self):
        return "UPTREE." + ".".join([self.alias] + self.path)


def ref_text(ref):
    return ref.text() if isinstance(ref, OuterRef) else ".".join(ref)


class Parser:
    def __init__(self, toks, text):
        self.toks = toks
        self.text = text
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def peek_at(self, k):
        return self.toks[min(self.i + k, len(self.toks) - 1)]

    def next(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def describe(self, t):
        return "end of query" if t[0] == "EOF" else f"{t[3]!r} at position {t[2]}"

    def expect_kw(self, kw):
        t = self.next()
        if t[0] != "KW" or t[1] != kw:
            fail("PARSE_ERROR", f"expected {kw}, got {self.describe(t)}")

    def expect_tok(self, kind):
        t = self.next()
        if t[0] != kind:
            fail("PARSE_ERROR", f"expected {kind!r}, got {self.describe(t)}")
        return t

    def peek_word(self, *words):
        t = self.peek()
        return t[0] == "IDENT" and t[1].upper() in words

    def expect_word(self, word):
        t = self.next()
        if t[0] != "IDENT" or t[1].upper() != word:
            fail("PARSE_ERROR", f"expected {word}, got {self.describe(t)}")

    def at_pocket(self, bracket):
        return self.peek_word("POCKET") and self.peek_at(1)[0] == bracket

    def parse_pocket(self, kind):
        """POCKET '(' query ')' (scalar) or POCKET '[' query ']' (table)."""
        opener, closer = ("(", ")") if kind == "scalar" else ("[", "]")
        self.expect_word("POCKET")
        self.expect_tok(opener)
        start = self.peek()[2]
        q = self.parse_query(nested=True)
        t = self.next()
        if t[0] != closer:
            fail("PARSE_ERROR", f"expected {closer!r}, got {self.describe(t)}")
        q["text"] = self.text[start:t[2]].strip()
        q["kind"] = kind
        return q

    def parse_query(self, nested=False):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.next()
        if t[0] != "IDENT":
            if t[0] == "KW":
                fail("UNKNOWN_TABLE", f"unknown table {t[3]!r}")
            fail("PARSE_ERROR", f"expected source alias, got {self.describe(t)}")
        anchor = t[1]
        where = None
        conflates = []
        group = None
        gloss = None
        while True:
            if self.peek_word("GLOSS"):
                if gloss is not None:
                    fail("E_PARSE", f"unexpected {self.describe(self.peek())}")
                self.next()
                gloss = self.parse_gloss()
                continue
            t = self.peek()
            if t[0] == "KW" and t[1] == "WHERE":
                if where is not None:
                    fail("PARSE_ERROR", f"unexpected {self.describe(t)}")
                self.next()
                where = self.parse_or()
                continue
            if self.peek_word("CONFLATE"):
                self.next()
                conflates.append(self.parse_conflate())
                continue
            break
        if self.peek_word("GROUP"):
            self.next()
            self.expect_word("BY")
            group = []
            while True:
                group.append(self.parse_field_ref())
                if self.peek()[0] == ",":
                    self.next()
                    continue
                break
        if not nested:
            t = self.peek()
            if t[0] != "EOF":
                fail("PARSE_ERROR", f"unexpected {self.describe(t)}")
        return {"select": select, "anchor": anchor, "where": where,
                "conflates": conflates, "group": group, "gloss": gloss,
                "text": self.text.strip(), "kind": "top"}

    def parse_gloss(self):
        try:
            return self._parse_gloss()
        except LogQLError as e:
            if e.code == "PARSE_ERROR":
                e.code = "E_PARSE"
            raise

    def _parse_gloss(self):
        strict = False
        if self.peek_word("STRICT"):
            self.next()
            strict = True
        t = self.next()
        if t[0] != "{":
            fail("E_PARSE", f"expected '{{' after GLOSS, got {self.describe(t)}")
        decls = []
        while True:
            t = self.next()
            if t[0] != "IDENT":
                fail("E_PARSE", f"expected canonical label name, got {self.describe(t)}")
            name = t[1]
            t = self.next()
            if t[0] != "ASSIGN":
                fail("E_PARSE", f"expected ':=', got {self.describe(t)}")
            cands = [self.parse_canon_source()]
            while self.peek()[0] == "|":
                self.next()
                cands.append(self.parse_canon_source())
            has_default, default = False, None
            if self.peek_word("DEFAULT"):
                self.next()
                has_default, default = True, self.parse_literal()
            decls.append((name, cands, has_default, default))
            t = self.next()
            if t[0] == ",":
                continue
            if t[0] == "}":
                break
            fail("E_PARSE", f"expected ',' or '}}' in GLOSS, got {self.describe(t)}")
        return {"strict": strict, "decls": decls}

    def parse_canon_source(self):
        t = self.peek()
        ref = self.parse_field_ref()
        if not isinstance(ref, OuterRef) and len(ref) < 2:
            fail("E_PARSE", f"GLOSS candidate {ref[0]!r} at position {t[2]} must be qualified with a source alias")
        return ref

    def parse_conflate(self):
        flavor = "INNER"
        if self.peek_word("INTERSECTING"):
            self.next()
        elif self.peek_word("PRESERVING"):
            self.next()
            t = self.next()
            side = t[1].upper() if t[0] == "IDENT" else None
            if side not in ("LEFT", "RIGHT", "BOTH"):
                fail("PARSE_ERROR", f"expected LEFT, RIGHT or BOTH, got {self.describe(t)}")
            flavor = side
        t = self.next()
        if t[0] != "IDENT":
            fail("PARSE_ERROR", f"expected source alias, got {self.describe(t)}")
        alias = t[1]
        self.expect_word("UPON")
        conjuncts = []
        while True:
            left = self.parse_field_ref()
            t = self.next()
            if t[0] != "OP" or t[1] != "=":
                fail("PARSE_ERROR", f"expected '=' in UPON predicate, got {self.describe(t)}")
            right = self.parse_field_ref()
            conjuncts.append((left, right))
            t = self.peek()
            if t[0] == "KW" and t[1] == "AND":
                self.next()
                continue
            break
        return (flavor, alias, conjuncts)

    def parse_select_list(self):
        t = self.peek()
        if t[0] == "*":
            self.next()
            if self.peek()[0] != ",":
                return None
            # "*" mixed with other items: only meaningful to reject with aggregates
            self.next()
            items = self.parse_items()
            if any(it[0] == "AGG" for it in items):
                fail("E_SEMANTIC", "SELECT * cannot be combined with aggregate functions")
            fail("PARSE_ERROR", "'*' cannot be combined with other select items")
        return self.parse_items()

    def parse_items(self):
        items = []
        while True:
            items.append(self.parse_select_item())
            if self.peek()[0] == ",":
                self.next()
                continue
            break
        return items

    def is_literal_start(self, t):
        return t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL"))

    def parse_select_item(self):
        t = self.peek()
        nt = self.peek_at(1)
        if t[0] == "IDENT" and nt[0] == "." and self.peek_at(2)[0] == "*":
            self.i += 3
            return ("STAR", t[1])
        if self.at_pocket("["):
            fail("PARSE_ERROR", "table subquery POCKET[...] is only allowed after BEHOLDS, AMONGST, "
                                "EITHERWISE or EVERYWISE")
        if self.at_pocket("("):
            q = self.parse_pocket("scalar")
            item = ["SUB", q["text"], q]
        elif self.is_literal_start(t):
            item = ["LIT", t[3], self.parse_literal()]
        elif t[0] == "IDENT" and nt[0] == "(":
            fname = t[1].upper()
            if fname == "AVERAGE":
                fname = "AVG"
            if fname not in AGG_FUNCS:
                fail("PARSE_ERROR", f"unknown function {t[3]!r} at position {t[2]}")
            self.next()
            self.next()
            if self.peek()[0] == "*":
                if fname != "COUNT":
                    fail("PARSE_ERROR", f"{fname}(*) is not supported; only COUNT(*)")
                self.next()
                ref = None
                arg_text = "*"
            else:
                ref = self.parse_field_ref()
                arg_text = ref_text(ref)
            t = self.next()
            if t[0] != ")":
                fail("PARSE_ERROR", f"expected ')', got {self.describe(t)}")
            item = ["AGG", f"{fname}({arg_text})", fname, ref]
        else:
            ref = self.parse_field_ref()
            item = ["FIELD", ref_text(ref), ref]
        t = self.peek()
        if t[0] == "IDENT" and t[1].upper() == "AS":
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("PARSE_ERROR", f"expected alias after AS, got {self.describe(t)}")
            item[1] = t[1]
        return tuple(item)

    def parse_field_ref(self):
        t = self.next()
        if t[0] != "IDENT":
            fail("PARSE_ERROR", f"expected field name, got {self.describe(t)}")
        if t[1].upper() == "UPTREE" and self.peek()[0] == ".":
            self.next()
            a = self.next()
            if a[0] != "IDENT":
                fail("PARSE_ERROR", f"expected alias after 'UPTREE.', got {self.describe(a)}")
            path = []
            while self.peek()[0] == ".":
                self.next()
                p = self.next()
                if p[0] != "IDENT":
                    fail("PARSE_ERROR", f"expected identifier after '.', got {self.describe(p)}")
                path.append(p[1])
            if not path:
                fail("PARSE_ERROR", f"expected '.<field>' after 'UPTREE.{a[1]}', got {self.describe(self.peek())}")
            return OuterRef(a[1], path)
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("PARSE_ERROR", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(t[1])
        return parts

    def parse_value_expr(self):
        t = self.peek()
        if self.at_pocket("("):
            return ("SUB", self.parse_pocket("scalar"))
        if self.at_pocket("["):
            fail("PARSE_ERROR", "table subquery POCKET[...] is only allowed after BEHOLDS, AMONGST, "
                               "EITHERWISE or EVERYWISE")
        if self.is_literal_start(t):
            return ("LIT", self.parse_literal())
        return ("REF", self.parse_field_ref())

    def parse_table(self, after):
        if not self.at_pocket("["):
            if self.at_pocket("("):
                fail("E_SEMANTIC", f"{after} requires a table subquery POCKET[...]")
            fail("PARSE_ERROR", f"expected POCKET[...] after {after}, got {self.describe(self.peek())}")
        return self.parse_pocket("table")

    def parse_or(self):
        left = self.parse_and()
        while self.peek()[0] == "KW" and self.peek()[1] == "OR":
            self.next()
            right = self.parse_and()
            left = ("OR", left, right)
        return left

    def parse_and(self):
        left = self.parse_primary()
        while self.peek()[0] == "KW" and self.peek()[1] == "AND":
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
                fail("PARSE_ERROR", f"expected ')', got {self.describe(t)}")
            return e
        if self.peek_word("BEHOLDS") and self.peek_at(1)[0] == "IDENT" and self.peek_at(1)[1].upper() == "POCKET":
            self.next()
            return ("EXISTS", self.parse_table("BEHOLDS"))
        left = self.parse_value_expr()
        if self.peek_word("AMONGST"):
            self.next()
            return ("IN", left, self.parse_table("AMONGST"))
        t = self.next()
        if t[0] != "OP":
            fail("PARSE_ERROR", f"expected comparison operator, got {self.describe(t)}")
        op = t[1]
        if (self.peek_word("EITHERWISE", "EVERYWISE") and self.peek_at(1)[0] == "IDENT"
                and self.peek_at(1)[1].upper() == "POCKET"):
            w = self.next()[1].upper()
            return ("ANY" if w == "EITHERWISE" else "ALL", left, op, self.parse_table(w))
        right = self.parse_value_expr()
        return ("CMP", left, op, right)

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
        fail("PARSE_ERROR", f"expected literal, got {self.describe(t)}")


def parse(query):
    return Parser(tokenize(query), query).parse_query()


# ---------------------------------------------------------------- evaluation

def resolve(record, ref):
    cur = record
    for part in ref:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(part, None)
        if cur is None:
            return None
    return cur


CANON_MARK = "\x00CANON"
OUTER_MARK = "\x00OUTER"


class Ctx:
    """Per-execution state: rows of enclosing queries (by depth) and the STRICT flag."""
    __slots__ = ("env", "strict_check")

    def __init__(self, env):
        self.env = env
        self.strict_check = False  # STRICT conflicts are raised only for rows that survive joins and WHERE


def eval_canon(ref, row, ctx):
    name = ref[1][0]
    cands, has_default, default, strict = ref[2]
    first = None
    found = False
    for cand in cands:
        v = get(row, cand, ctx)
        if v is None:
            continue
        if not found:
            first, found = v, True
            if not (strict and ctx.strict_check):
                break
        elif canon(v) != canon(first):
            fail("E_RUNTIME", f"conflict in CANON.{name}")
    if found:
        return first
    return default if has_default else None


def get(row, ref, ctx):
    """Resolve a normalized ref against a joined row {alias: record|None}."""
    if ref[0] == CANON_MARK:
        return eval_canon(ref, row, ctx)
    if ref[0] == OUTER_MARK:
        _, path, alias, depth = ref
        return resolve(ctx.env[depth].get(alias), path)
    rec = row.get(ref[0])
    if rec is None:
        return None
    if len(ref) > 2 and ref[2][0] in rec:
        # single-source: "alias.x" where the record really has a top-level key "alias"
        return resolve(rec, ref[2])
    return resolve(rec, ref[1])


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(val, op, lit):
    """Field-vs-literal comparison (Parts 1-4 semantics)."""
    if lit is None:
        if op == "=":
            return val is None
        if op == "!=":
            return val is not None and not isinstance(val, (dict, list))
        return False
    if val is None or isinstance(val, (dict, list)):
        return False
    if isinstance(lit, bool):
        if not isinstance(val, bool):
            return False
        if op == "=":
            return val == lit
        if op == "!=":
            return val != lit
        return False
    if is_number(lit):
        if not is_number(val):
            return False
    elif isinstance(lit, str):
        if not isinstance(val, str):
            return False
    else:
        return False
    return ordered(val, op, lit)


def ordered(a, op, b):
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
    if op == ">=":
        return a >= b
    return False


def compare_values(a, op, b):
    """General value comparison: deep structural equality (null = null); ordering for numbers/strings."""
    if op == "=":
        return canon(a) == canon(b)
    if op == "!=":
        return canon(a) != canon(b)
    if (is_number(a) and is_number(b)) or (isinstance(a, str) and isinstance(b, str)):
        return ordered(a, op, b)
    return False


FLIP = {"=": "=", "!=": "!=", "<": ">", ">": "<", "<=": ">=", ">=": "<="}


def eval_value(v, row, ctx):
    kind = v[0]
    if kind == "LIT":
        return v[1]
    if kind == "REF":
        return get(row, v[1], ctx)
    plan = v[1]
    out = run_sub(plan, row, ctx)
    if len(out) > 1:
        fail("E_RUNTIME", f"scalar subquery returned {len(out)} rows: {plan['text']}")
    if not out:
        return None
    return next(iter(out[0].values()))


def table_values(plan, row, ctx):
    return [next(iter(o.values())) for o in run_sub(plan, row, ctx)]


def evaluate(expr, row, ctx):
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], row, ctx) and evaluate(expr[2], row, ctx)
    if kind == "OR":
        return evaluate(expr[1], row, ctx) or evaluate(expr[2], row, ctx)
    if kind == "CMP":
        _, left, op, right = expr
        if right[0] == "LIT":
            return compare(eval_value(left, row, ctx), op, right[1])
        if left[0] == "LIT":
            return compare(eval_value(right, row, ctx), FLIP[op], left[1])
        return compare_values(eval_value(left, row, ctx), op, eval_value(right, row, ctx))
    if kind == "EXISTS":
        return bool(run_sub(expr[1], row, ctx))
    if kind == "IN":
        v = canon(eval_value(expr[1], row, ctx))
        return any(canon(x) == v for x in table_values(expr[2], row, ctx))
    if kind == "ANY":
        v = eval_value(expr[1], row, ctx)
        return any(compare_values(v, expr[2], x) for x in table_values(expr[3], row, ctx))
    if kind == "ALL":
        v = eval_value(expr[1], row, ctx)
        return all(compare_values(v, expr[2], x) for x in table_values(expr[3], row, ctx))
    fail("E_RUNTIME", f"unknown expression {kind!r}")


# ---------------------------------------------------------------- I/O

def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def read_records(path):
    try:
        f = open(path, "rb")
    except FileNotFoundError:
        fail("FILE_NOT_FOUND", f"log file not found: {path}", 2)
    except IsADirectoryError:
        fail("FILE_ERROR", f"log file is a directory: {path}", 2)
    except OSError as e:
        fail("FILE_ERROR", f"cannot read log file {path}: {e.strerror or e}", 2)
    with f:
        lineno = 0
        try:
            for raw in f:
                lineno += 1
                try:
                    line = raw.decode("utf-8-sig" if lineno == 1 else "utf-8")
                except UnicodeDecodeError as e:
                    fail("INVALID_UTF8", f"log file is not valid UTF-8: {e}", 2)
                if line.strip() == "":
                    continue
                try:
                    obj = json.loads(line, parse_constant=_reject_constant)
                except ValueError as e:
                    fail("INVALID_JSON", f"invalid JSON on line {lineno}: {e}", 2)
                if not isinstance(obj, dict):
                    fail("INVALID_RECORD", f"line {lineno} is not a JSON object", 2)
                yield obj
        except IsADirectoryError:
            fail("FILE_ERROR", f"log file is a directory: {path}", 2)
        except OSError as e:
            fail("FILE_ERROR", f"cannot read log file {path}: {e.strerror or e}", 2)


def canon(v):
    """Hashable key implementing deep JSON value equality."""
    if v is None:
        return ("z",)
    if isinstance(v, bool):
        return ("b", v)
    if is_number(v):
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    if isinstance(v, list):
        return ("l", tuple(canon(x) for x in v))
    if isinstance(v, dict):
        return ("d", frozenset((k, canon(x)) for k, x in v.items()))
    return ("o", repr(v))


def group_value(v):
    return None if isinstance(v, (dict, list)) else v


class Agg:
    __slots__ = ("fn", "ref", "count", "total", "num", "best_num", "best_str", "seen", "vals")

    def __init__(self, fn, ref):
        self.fn = fn
        self.ref = ref
        self.count = 0
        self.total = None
        self.num = 0
        self.best_num = None
        self.best_str = None
        self.seen = set()
        self.vals = []

    def add(self, rec, ctx):
        fn = self.fn
        if fn == "COUNT":
            if self.ref is None or get(rec, self.ref, ctx) is not None:
                self.count += 1
            return
        v = get(rec, self.ref, ctx)
        if fn in ("SUM", "AVG"):
            if is_number(v):
                self.total = v if self.total is None else self.total + v
                self.num += 1
        elif fn in ("MIN", "MAX"):
            if is_number(v):
                b = self.best_num
                if b is None or (v < b if fn == "MIN" else v > b):
                    self.best_num = v
            elif isinstance(v, str) and self.best_num is None:
                b = self.best_str
                if b is None or (v < b if fn == "MIN" else v > b):
                    self.best_str = v
        elif fn == "UNIQUE":
            k = canon(v)
            if k not in self.seen:
                self.seen.add(k)
                self.vals.append(v)

    def result(self):
        fn = self.fn
        if fn == "COUNT":
            return self.count
        if fn == "SUM":
            return self.total
        if fn == "AVG":
            if not self.num:
                return None
            avg = self.total / self.num
            if isinstance(avg, float) and avg.is_integer() and abs(avg) < 2 ** 53:
                return int(avg)
            return avg
        if fn in ("MIN", "MAX"):
            return self.best_num if self.best_num is not None else self.best_str
        if fn == "UNIQUE":
            return self.vals
        return None


def ref_key(nref):
    if nref[0] == OUTER_MARK:
        return (OUTER_MARK, tuple(nref[1]), nref[2], nref[3])
    return (nref[0], tuple(nref[1]))


def analyze(q, sources, scopes=()):
    """Validate and normalize one (sub)query. `scopes` lists the alias lists of enclosing queries."""
    depth = len(scopes)
    anchor = q["anchor"]
    conflates = q["conflates"]
    multi = bool(conflates)
    aliases = [anchor]
    if anchor not in sources:
        if multi or depth:
            fail("E_SEMANTIC", f"unknown source alias {anchor!r}")
        fail("UNKNOWN_TABLE", f"unknown table {anchor!r}; no --source bound to it")
    for _, alias, _ in conflates:
        if alias not in sources:
            fail("E_SEMANTIC", f"unknown source alias {alias!r}")
        if alias in aliases:
            fail("E_SEMANTIC", f"source alias {alias!r} used more than once")
        aliases.append(alias)

    gloss = q.get("gloss")
    decls = {}         # name -> set of local aliases its candidates read
    canon_decls = {}   # name -> (normalized candidates, has_default, default, strict)
    free = {}          # ref_key -> outer nref read by this query or its subqueries (from enclosing scopes)
    children = []
    inner_scopes = list(scopes) + [aliases]

    def is_canon_ref(ref):
        return ref[0] == "CANON" and len(ref) >= 2 and ref[0] not in aliases

    def norm_outer(ref):
        for d in range(depth - 1, -1, -1):
            if ref.alias in scopes[d]:
                nref = (OUTER_MARK, list(ref.path), ref.alias, d)
                free[ref_key(nref)] = nref
                return nref
        if depth == 0:
            fail("E_SEMANTIC", f"outer reference {ref.text()!r} used outside of a subquery")
        fail("E_SEMANTIC", f"outer reference {ref.text()!r}: alias {ref.alias!r} is not bound in any enclosing query")

    def norm(ref, scope):
        if isinstance(ref, OuterRef):
            return norm_outer(ref)
        text = ".".join(ref)
        if is_canon_ref(ref):
            if len(ref) != 2:
                fail("E_PARSE", f"invalid canonical reference {text!r}; expected CANON.<name>")
            if ref[1] not in decls:
                fail("E_SEMANTIC", f"undeclared canonical label 'CANON.{ref[1]}'")
            return (CANON_MARK, [ref[1]], canon_decls[ref[1]], decls[ref[1]])
        if multi:
            if len(ref) < 2:
                fail("E_SEMANTIC", f"field reference {text!r} must be qualified with a source alias")
            if ref[0] not in scope:
                fail("E_SEMANTIC", f"unknown source alias {ref[0]!r} in {text!r}")
            return (ref[0], list(ref[1:]))
        if len(ref) >= 2 and ref[0] == anchor:
            return (anchor, list(ref[1:]), list(ref))
        return (anchor, list(ref))

    def sub(sq, kind):
        plan = analyze(sq, sources, inner_scopes)
        if plan["items"] is None or len(plan["items"]) != 1 or plan["items"][0][0] == "STAR":
            what = "scalar" if kind == "scalar" else "table"
            fail("E_SEMANTIC", f"{what} subquery must select exactly one column: {sq['text']}")
        for k, nref in plan["free"].items():
            if nref[3] < depth:
                free[k] = nref
        children.append(plan)
        return plan

    def norm_value(v, in_where):
        if v[0] == "LIT":
            return v
        if v[0] == "SUB":
            return ("SUB", sub(v[1], "scalar"))
        nref = norm(v[1], aliases)
        if in_where and nref[0] == CANON_MARK and not nref[3] <= {anchor}:
            fail("E_SEMANTIC",
                 f"CANON.{nref[1][0]} cannot be used in WHERE: not all candidates reference {anchor!r}")
        return ("REF", nref)

    def norm_expr(e):
        if e is None:
            return None
        k = e[0]
        if k in ("AND", "OR"):
            return (k, norm_expr(e[1]), norm_expr(e[2]))
        if k == "CMP":
            return ("CMP", norm_value(e[1], True), e[2], norm_value(e[3], True))
        if k == "EXISTS":
            return ("EXISTS", sub(e[1], "table"))
        if k == "IN":
            return ("IN", norm_value(e[1], True), sub(e[2], "table"))
        return (k, norm_value(e[1], True), e[2], sub(e[3], "table"))

    if gloss is not None:
        for name, cands, has_default, default in gloss["decls"]:
            if name in decls:
                fail("E_SEMANTIC", f"canonical label 'CANON.{name}' declared more than once")
            ncands = []
            srcs = set()
            for ref in cands:
                if isinstance(ref, OuterRef):
                    ncands.append(norm_outer(ref))
                    continue
                if ref[0] not in aliases:
                    fail("E_SEMANTIC", f"unknown source alias {ref[0]!r} in GLOSS candidate {'.'.join(ref)!r}")
                srcs.add(ref[0])
                ncands.append((ref[0], list(ref[1:])) if multi else (anchor, list(ref[1:]), list(ref)))
            decls[name] = srcs
            canon_decls[name] = (ncands, has_default, default, gloss["strict"])

    def ref_aliases(nref):
        if nref[0] == CANON_MARK:
            return nref[3]
        if nref[0] == OUTER_MARK:
            return set()
        return {nref[0]}

    joins = []
    for k, (flavor, alias, conjuncts) in enumerate(conflates):
        scope = aliases[:k + 2]
        nconj = []
        for l, r in conjuncts:
            nl, nr = norm(l, scope), norm(r, scope)
            sl, sr = ref_aliases(nl), ref_aliases(nr)
            if sl and sr and ((nl[0] == nr[0] and nl[0] != CANON_MARK) or (sl == sr and len(sl) == 1)):
                fail("E_SEMANTIC",
                     f"UPON conjunct {ref_text(l)} = {ref_text(r)} must reference two different aliases")
            nconj.append((nl, nr))
        if flavor == "INNER" and any(CANON_MARK in (nl[0], nr[0]) for nl, nr in nconj):
            # Part 4 spec (example 4): an INTERSECTING conflation keyed on a CANON label
            # keeps anchor rows that found no match, with the joined side as null.
            flavor = "LEFT"
        joins.append((flavor, alias, nconj))

    where = norm_expr(q["where"])

    group = None
    if q["group"] is not None:
        group = []
        seen = set()
        for ref in q["group"]:
            nref = norm(ref, aliases)
            if ref_key(nref) in seen:
                fail("E_SEMANTIC", f"duplicate field in GROUP BY: {ref_text(ref)!r}")
            seen.add(ref_key(nref))
            group.append(nref)

    select = q["select"]
    items = None
    if select is None:
        if multi:
            fail("E_SEMANTIC", "SELECT * is not allowed with CONFLATE; use <alias>.*")
    else:
        items = []
        for it in select:
            if it[0] == "STAR":
                if it[1] == "CANON" and it[1] not in aliases:
                    fail("E_PARSE", "wildcard 'CANON.*' is not allowed")
                if it[1] not in aliases:
                    fail("E_SEMANTIC", f"unknown source alias {it[1]!r} in '{it[1]}.*'")
                items.append(it)
            elif it[0] == "FIELD":
                nref = norm(it[2], aliases)
                name = it[1]
                if nref[0] == CANON_MARK and name == ".".join(it[2]):
                    name = f"CANON.{nref[1][0]}"
                items.append(("FIELD", name, nref))
            elif it[0] == "SUB":
                items.append(("VALUE", it[1], ("SUB", sub(it[2], "scalar"))))
            elif it[0] == "LIT":
                items.append(("VALUE", it[1], ("LIT", it[2])))
            else:
                nref = None if it[3] is None else norm(it[3], aliases)
                name = it[1]
                if nref is not None and nref[0] == CANON_MARK and name == f"{it[2]}({'.'.join(it[3])})":
                    name = f"{it[2]}(CANON.{nref[1][0]})"
                items.append(("AGG", name, it[2], nref))
        names = set()
        stars = set()
        for it in items:
            if it[0] == "STAR":
                if it[1] in stars:
                    fail("E_SEMANTIC", f"duplicate output keys from '{it[1]}.*'")
                stars.add(it[1])
                continue
            if it[1] in names:
                fail("E_SEMANTIC", f"duplicate output key {it[1]!r}")
            names.add(it[1])
    has_agg = items is not None and any(it[0] == "AGG" for it in items)
    if has_agg:
        gkeys = {ref_key(r) for r in (group or [])}
        for it in items:
            if it[0] == "STAR":
                fail("E_SEMANTIC", f"'{it[1]}.*' cannot be combined with aggregate functions")
            if it[0] == "FIELD" and ref_key(it[2]) not in gkeys and ref_aliases(it[2]):
                fail("E_SEMANTIC",
                     f"field {it[1]!r} must appear in GROUP BY or be used in an aggregate")
    return {"anchor": anchor, "aliases": aliases, "joins": joins, "where": where,
            "group": group, "items": items, "has_agg": has_agg,
            "strict": gloss is not None and gloss["strict"], "decls": canon_decls,
            "depth": depth, "free": free, "children": children, "text": q["text"],
            "cache": {}, "data": {}}


def ref_side(ref, alias):
    if ref[0] == OUTER_MARK:
        return "const"
    srcs = ref[3] if ref[0] == CANON_MARK else {ref[0]}
    if not srcs:
        return "const"
    if srcs == {alias}:
        return "new"
    if alias not in srcs:
        return "old"
    return "mixed"


def conflate(rows, alias, recs, flavor, conjuncts, ctx):
    cross = []        # (ref on accumulated row, ref on new record)
    filters = []      # both sides on accumulated row
    rec_filters = []  # both sides on new record
    flip = {"old": "new", "new": "old"}
    for l, r in conjuncts:
        sl, sr = ref_side(l, alias), ref_side(r, alias)
        if "const" in (sl, sr):
            other = sr if sl == "const" else sl
            (rec_filters if other == "new" else filters).append((l, r))
            continue
        if sl == "mixed" and sr == "mixed":
            sl, sr = "old", "new"
        elif sl == "mixed":
            sl = flip[sr]
        elif sr == "mixed":
            sr = flip[sl]
        if (sl, sr) == ("old", "new"):
            cross.append((l, r))
        elif (sl, sr) == ("new", "old"):
            cross.append((r, l))
        elif sl == "old":
            filters.append((l, r))
        else:
            rec_filters.append((l, r))
    index = {}
    for j, rec in enumerate(recs):
        view = {alias: rec}
        if not all(canon(get(view, l, ctx)) == canon(get(view, r, ctx)) for l, r in rec_filters):
            continue
        key = tuple(canon(get(view, r, ctx)) for _, r in cross)
        index.setdefault(key, []).append(j)
    matches = []
    for row in rows:
        if all(canon(get(row, l, ctx)) == canon(get(row, r, ctx)) for l, r in filters):
            key = tuple(canon(get(row, l, ctx)) for l, _ in cross)
            matches.append((key, index.get(key, ())))
        else:
            matches.append((None, ()))

    def combine(row, rec):
        new = dict(row)
        new[alias] = rec
        return new

    out = []
    if flavor == "BOTH":
        order = {}
        for i, (key, m) in enumerate(matches):
            if m:
                order.setdefault(key, []).append(i)
        for idxs in order.values():
            for i in idxs:
                for j in matches[i][1]:
                    out.append(combine(rows[i], recs[j]))
    else:
        for i, (key, m) in enumerate(matches):
            for j in m:
                out.append(combine(rows[i], recs[j]))
            if not m and flavor == "LEFT":
                out.append(combine(rows[i], None))
    if flavor == "BOTH":
        for i, (key, m) in enumerate(matches):
            if not m:
                out.append(combine(rows[i], None))
    if flavor in ("RIGHT", "BOTH"):
        used = set()
        for _, m in matches:
            used.update(m)
        for j, rec in enumerate(recs):
            if j not in used:
                out.append({alias: rec})
    return out


def load_data(plan, sources, cache):
    for alias in plan["aliases"]:
        path = sources[alias]
        if path not in cache:
            cache[path] = list(read_records(path))
        plan["data"][alias] = cache[path]
    for child in plan["children"]:
        load_data(child, sources, cache)


def run_sub(plan, row, ctx):
    """Run a subquery for the current row of its parent; memoized on the outer values it reads."""
    env = ctx.env + [row]
    sub_ctx = Ctx(env)
    # exact JSON text (not canon) so 1 / 1.0 / key order stay distinct when the value is output
    key = tuple(json.dumps(get(None, r, sub_ctx)) for r in plan["free"].values())
    out = plan["cache"].get(key)
    if out is None:
        out = plan["cache"][key] = execute(plan, sub_ctx)
    return out


def execute(plan, ctx):
    aliases = plan["aliases"]
    anchor = plan["anchor"]
    where = plan["where"]
    items = plan["items"]
    group = plan["group"]
    data = plan["data"]

    rows = [{anchor: rec} for rec in data[anchor]]
    for flavor, alias, conjuncts in plan["joins"]:
        rows = conflate(rows, alias, data[alias], flavor, conjuncts, ctx)
    if where is not None:
        rows = [row for row in rows if evaluate(where, row, ctx)]
    if plan["strict"]:
        ctx.strict_check = True
        for row in rows:
            for name, decl in plan["decls"].items():
                eval_canon((CANON_MARK, [name], decl), row, ctx)

    if not plan["has_agg"]:
        if items is None:
            return [row[anchor] for row in rows]
        star_keys = {}
        names = set()
        for it in items:
            if it[0] == "STAR":
                keys = {}
                for rec in data[it[1]]:
                    for k in rec:
                        keys.setdefault(k, None)
                star_keys[it[1]] = list(keys)
                outs = [f"{it[1]}.{k}" for k in keys]
            else:
                outs = [it[1]]
            for name in outs:
                if name in names:
                    fail("E_SEMANTIC", f"duplicate output key {name!r}")
                names.add(name)
        out = []
        for row in rows:
            o = {}
            for it in items:
                if it[0] == "STAR":
                    rec = row.get(it[1])
                    for k in star_keys[it[1]]:
                        o[f"{it[1]}.{k}"] = None if rec is None else rec.get(k)
                elif it[0] == "VALUE":
                    o[it[1]] = eval_value(it[2], row, ctx)
                else:
                    o[it[1]] = get(row, it[2], ctx)
            out.append(o)
        return out

    agg_items = [it for it in items if it[0] == "AGG"]
    group = group or []
    gidx = {ref_key(r): i for i, r in enumerate(group)}
    groups = {}  # key -> (values, aggs, first row); dict preserves first-seen order

    def new_aggs():
        return [Agg(it[2], it[3]) for it in agg_items]

    if not group:
        groups[()] = ((), new_aggs(), [None])
    for row in rows:
        if group:
            vals = tuple(group_value(get(row, r, ctx)) for r in group)
            key = tuple(canon(v) for v in vals)
            entry = groups.get(key)
            if entry is None:
                entry = groups[key] = (vals, new_aggs(), [row])
        else:
            entry = groups[()]
            if entry[2][0] is None:
                entry[2][0] = row
        for a in entry[1]:
            a.add(row, ctx)
    if not group and not rows and plan["free"]:
        # Part 5 spec (examples 1 and 4): a correlated aggregate subquery with no matching rows
        # aggregates over one all-null row (outer-join semantics), so COUNT(*) yields 1.
        null_row = {a: None for a in aliases}
        for a in groups[()][1]:
            a.add(null_row, ctx)

    out = []
    for vals, aggs, first in groups.values():
        frow = first[0] if first[0] is not None else {a: None for a in aliases}
        o = {}
        ai = 0
        for it in items:
            if it[0] == "AGG":
                o[it[1]] = aggs[ai].result()
                ai += 1
            elif it[0] == "VALUE":
                o[it[1]] = eval_value(it[2], frow, ctx)
            elif ref_key(it[2]) in gidx:
                o[it[1]] = vals[gidx[ref_key(it[2])]]
            else:
                o[it[1]] = get(frow, it[2], ctx)
        out.append(o)
    return out


def run(sources, query):
    if not isinstance(query, str) or query.strip() == "":
        fail("PARSE_ERROR", "query is empty")
    plan = analyze(parse(query), sources)
    load_data(plan, sources, {})
    return execute(plan, Ctx([]))


ALIAS_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")


def build_sources(log_file, source_args):
    sources = {}
    pairs = []
    if log_file is not None:
        pairs.append(("logs", log_file))
    for s in source_args or []:
        if "=" not in s:
            fail("USAGE_ERROR", f"invalid --source {s!r}; expected <alias>=<path>", 2)
        alias, path = s.split("=", 1)
        if not ALIAS_RE.match(alias) or alias.upper() in KEYWORDS:
            fail("USAGE_ERROR", f"invalid alias in --source {s!r}", 2)
        if path == "":
            fail("USAGE_ERROR", f"missing path in --source {s!r}", 2)
        pairs.append((alias, path))
    for alias, path in pairs:
        if alias in sources and os.path.abspath(sources[alias]) != os.path.abspath(path):
            fail("E_SEMANTIC", f"alias {alias!r} bound to multiple paths")
        sources[alias] = path
    if not sources:
        fail("USAGE_ERROR", "at least one of --log-file or --source is required", 2)
    return sources


class ArgParser(argparse.ArgumentParser):
    def error(self, message):
        fail("USAGE_ERROR", message, 2)


ERROR_CODES = {
    "PARSE_ERROR": "E_PARSE", "USAGE_ERROR": "E_PARSE",
    "UNKNOWN_TABLE": "E_SEMANTIC",
    "FILE_NOT_FOUND": "E_IO", "FILE_ERROR": "E_IO", "INVALID_UTF8": "E_IO", "INVALID_JSON": "E_IO",
    "INVALID_RECORD": "E_IO", "OUTPUT_ERROR": "E_IO",
    "INTERNAL_ERROR": "E_RUNTIME",
}


def emit_error(code, message, exit_code):
    code = ERROR_CODES.get(code, code)
    if not message.startswith("LOGQL_ERROR: "):
        message = "LOGQL_ERROR: " + message
    payload = {"error": message, "code": code}
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()
    return exit_code


def main(argv=None):
    try:
        ap = ArgParser(prog="logql.py", add_help=False)
        ap.add_argument("--log-file")
        ap.add_argument("--source", action="append")
        ap.add_argument("--query", required=True)
        ap.add_argument("--output")
        args = ap.parse_args(argv)
        sources = build_sources(args.log_file, args.source)
        result = run(sources, args.query)
        payload = json.dumps(result, ensure_ascii=False)
        if args.output is not None:
            try:
                with open(args.output, "w", encoding="utf-8") as f:
                    f.write(payload)
                    f.write("\n")
            except OSError as e:
                fail("OUTPUT_ERROR", f"cannot write output file {args.output}: {e.strerror or e}", 2)
        else:
            sys.stdout.buffer.write(payload.encode("utf-8") + b"\n")
            sys.stdout.flush()
        return 0
    except LogQLError as e:
        return emit_error(e.code, e.message, e.exit_code)
    except RecursionError:
        return emit_error("PARSE_ERROR", "query or data nested too deeply", 1)
    except Exception as e:  # pragma: no cover - safety net
        return emit_error("INTERNAL_ERROR", str(e), 3)


if __name__ == "__main__":
    sys.exit(main())
