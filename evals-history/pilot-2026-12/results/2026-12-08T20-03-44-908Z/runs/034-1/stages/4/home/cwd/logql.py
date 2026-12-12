#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (filtering, GROUP BY, aggregates, CONFLATE joins)."""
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
        if c in "(),.*|{}":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("PARSE_ERROR", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, ""))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, toks):
        self.toks = toks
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

    def peek_word(self, *words):
        t = self.peek()
        return t[0] == "IDENT" and t[1].upper() in words

    def expect_word(self, word):
        t = self.next()
        if t[0] != "IDENT" or t[1].upper() != word:
            fail("PARSE_ERROR", f"expected {word}, got {self.describe(t)}")

    def parse_query(self):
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
        t = self.peek()
        if t[0] != "EOF":
            fail("PARSE_ERROR", f"unexpected {self.describe(t)}")
        return {"select": select, "anchor": anchor, "where": where,
                "conflates": conflates, "group": group, "gloss": gloss}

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
        if len(ref) < 2:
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

    def parse_select_item(self):
        t = self.peek()
        nt = self.peek_at(1)
        if t[0] == "IDENT" and nt[0] == "." and self.peek_at(2)[0] == "*":
            self.i += 3
            return ("STAR", t[1])
        if t[0] == "IDENT" and nt[0] == "(":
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
                arg_text = ".".join(ref)
            t = self.next()
            if t[0] != ")":
                fail("PARSE_ERROR", f"expected ')', got {self.describe(t)}")
            item = ["AGG", f"{fname}({arg_text})", fname, ref]
        else:
            ref = self.parse_field_ref()
            item = ["FIELD", ".".join(ref), ref]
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
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("PARSE_ERROR", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(t[1])
        return parts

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
        ref = self.parse_field_ref()
        t = self.next()
        if t[0] != "OP":
            fail("PARSE_ERROR", f"expected comparison operator, got {self.describe(t)}")
        op = t[1]
        lit = self.parse_literal()
        return ("PRED", ref, op, lit)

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
    return Parser(tokenize(query)).parse_query()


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
CANON_DECLS = {}  # name -> (normalized candidates, has_default, default, strict)
STRICT_CHECK = [False]  # STRICT conflicts are raised only for rows that survive joins and WHERE


def eval_canon(name, row):
    cands, has_default, default, strict = CANON_DECLS[name]
    first = None
    found = False
    for cand in cands:
        v = get(row, cand)
        if v is None:
            continue
        if not found:
            first, found = v, True
            if not (strict and STRICT_CHECK[0]):
                break
        elif canon(v) != canon(first):
            fail("E_RUNTIME", f"LOGQL_ERROR: conflict in CANON.{name}")
    if found:
        return first
    return default if has_default else None


def get(row, ref):
    """Resolve a normalized ref (alias, path) against a joined row {alias: record|None}."""
    if ref[0] == CANON_MARK:
        return eval_canon(ref[1][0], row)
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
    kind = expr[0]
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if kind == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, ref, op, lit = expr
    return compare(get(record, ref), op, lit)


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

    def add(self, rec):
        fn = self.fn
        if fn == "COUNT":
            if self.ref is None or get(rec, self.ref) is not None:
                self.count += 1
            return
        v = get(rec, self.ref)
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
    return (nref[0], tuple(nref[1]))


def analyze(q, sources):
    anchor = q["anchor"]
    conflates = q["conflates"]
    multi = bool(conflates)
    aliases = [anchor]
    if anchor not in sources:
        if multi:
            fail("E_SEMANTIC", f"unknown source alias {anchor!r}")
        fail("UNKNOWN_TABLE", f"unknown table {anchor!r}; no --source bound to it")
    for _, alias, _ in conflates:
        if alias not in sources:
            fail("E_SEMANTIC", f"unknown source alias {alias!r}")
        if alias in aliases:
            fail("E_SEMANTIC", f"source alias {alias!r} used more than once")
        aliases.append(alias)

    gloss = q.get("gloss")
    decls = {}

    def is_canon_ref(ref):
        return ref[0] == "CANON" and len(ref) >= 2 and ref[0] not in aliases

    def norm(ref, scope):
        text = ".".join(ref)
        if is_canon_ref(ref):
            if len(ref) != 2:
                fail("E_PARSE", f"invalid canonical reference {text!r}; expected CANON.<name>")
            if ref[1] not in decls:
                fail("E_SEMANTIC", f"undeclared canonical label 'CANON.{ref[1]}'")
            return (CANON_MARK, [ref[1]])
        if multi:
            if len(ref) < 2:
                fail("E_SEMANTIC", f"field reference {text!r} must be qualified with a source alias")
            if ref[0] not in scope:
                fail("E_SEMANTIC", f"unknown source alias {ref[0]!r} in {text!r}")
            return (ref[0], list(ref[1:]))
        if len(ref) >= 2 and ref[0] == anchor:
            return (anchor, list(ref[1:]), list(ref))
        return (anchor, list(ref))

    def norm_expr(e):
        if e is None:
            return None
        if e[0] in ("AND", "OR"):
            return (e[0], norm_expr(e[1]), norm_expr(e[2]))
        nref = norm(e[1], aliases)
        if nref[0] == CANON_MARK and ref_aliases(nref) != {anchor}:
            fail("E_SEMANTIC",
                 f"CANON.{nref[1][0]} cannot be used in WHERE: not all candidates reference {anchor!r}")
        return ("PRED", nref, e[2], e[3])

    CANON_DECLS.clear()
    if gloss is not None:
        for name, cands, has_default, default in gloss["decls"]:
            if name in decls:
                fail("E_SEMANTIC", f"canonical label 'CANON.{name}' declared more than once")
            ncands = []
            srcs = set()
            for ref in cands:
                if ref[0] not in aliases:
                    fail("E_SEMANTIC", f"unknown source alias {ref[0]!r} in GLOSS candidate {'.'.join(ref)!r}")
                srcs.add(ref[0])
                ncands.append((ref[0], list(ref[1:])) if multi else (anchor, list(ref[1:]), list(ref)))
            decls[name] = srcs
            CANON_DECLS[name] = (ncands, has_default, default, gloss["strict"])

    def ref_aliases(nref):
        return decls[nref[1][0]] if nref[0] == CANON_MARK else {nref[0]}

    joins = []
    for k, (flavor, alias, conjuncts) in enumerate(conflates):
        scope = aliases[:k + 2]
        nconj = []
        for l, r in conjuncts:
            nl, nr = norm(l, scope), norm(r, scope)
            sl, sr = ref_aliases(nl), ref_aliases(nr)
            if (nl[0] == nr[0] and nl[0] != CANON_MARK) or (sl == sr and len(sl) == 1):
                fail("E_SEMANTIC",
                     f"UPON conjunct {'.'.join(l)} = {'.'.join(r)} must reference two different aliases")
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
                fail("E_SEMANTIC", f"duplicate field in GROUP BY: {'.'.join(ref)!r}")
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
            if it[0] == "FIELD" and ref_key(it[2]) not in gkeys:
                fail("E_SEMANTIC",
                     f"field {it[1]!r} must appear in GROUP BY or be used in an aggregate")
    return {"anchor": anchor, "aliases": aliases, "joins": joins, "where": where,
            "group": group, "items": items, "has_agg": has_agg,
            "strict": gloss is not None and gloss["strict"], "decls": decls}


def ref_side(ref, alias):
    if ref[0] == CANON_MARK:
        srcs = {c[0] for c in CANON_DECLS[ref[1][0]][0]}
    else:
        srcs = {ref[0]}
    if srcs == {alias}:
        return "new"
    if alias not in srcs:
        return "old"
    return "mixed"


def conflate(rows, alias, recs, flavor, conjuncts):
    cross = []        # (ref on accumulated row, ref on new record)
    filters = []      # both sides on accumulated row
    rec_filters = []  # both sides on new record
    flip = {"old": "new", "new": "old"}
    for l, r in conjuncts:
        sl, sr = ref_side(l, alias), ref_side(r, alias)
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
        if not all(canon(get(view, l)) == canon(get(view, r)) for l, r in rec_filters):
            continue
        key = tuple(canon(get(view, r)) for _, r in cross)
        index.setdefault(key, []).append(j)
    matches = []
    for row in rows:
        if all(canon(get(row, l)) == canon(get(row, r)) for l, r in filters):
            key = tuple(canon(get(row, l)) for l, _ in cross)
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


def run(sources, query):
    if not isinstance(query, str) or query.strip() == "":
        fail("PARSE_ERROR", "query is empty")
    plan = analyze(parse(query), sources)
    aliases = plan["aliases"]
    anchor = plan["anchor"]
    where = plan["where"]
    items = plan["items"]
    group = plan["group"]

    cache = {}
    data = {}
    for alias in aliases:
        path = sources[alias]
        if path not in cache:
            cache[path] = list(read_records(path))
        data[alias] = cache[path]

    rows = [{anchor: rec} for rec in data[anchor]]
    for flavor, alias, conjuncts in plan["joins"]:
        rows = conflate(rows, alias, data[alias], flavor, conjuncts)
    if where is not None:
        rows = [row for row in rows if evaluate(where, row)]
    if plan["strict"]:
        STRICT_CHECK[0] = True
        for row in rows:
            for name in plan["decls"]:
                eval_canon(name, row)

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
                else:
                    o[it[1]] = get(row, it[2])
            out.append(o)
        return out

    agg_items = [it for it in items if it[0] == "AGG"]
    group = group or []
    gidx = {ref_key(r): i for i, r in enumerate(group)}
    groups = {}  # key -> (values, aggs); dict preserves first-seen order

    def new_aggs():
        return [Agg(it[2], it[3]) for it in agg_items]

    if not group:
        groups[()] = ((), new_aggs())
    for row in rows:
        if group:
            vals = tuple(group_value(get(row, r)) for r in group)
            key = tuple(canon(v) for v in vals)
            entry = groups.get(key)
            if entry is None:
                entry = groups[key] = (vals, new_aggs())
        else:
            entry = groups[()]
        for a in entry[1]:
            a.add(row)

    out = []
    for vals, aggs in groups.values():
        o = {}
        ai = 0
        for it in items:
            if it[0] == "AGG":
                o[it[1]] = aggs[ai].result()
                ai += 1
            else:
                o[it[1]] = vals[gidx[ref_key(it[2])]]
        out.append(o)
    return out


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


def emit_error(code, message, exit_code):
    payload = {"error": {"code": code, "message": message}, "code": code}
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
