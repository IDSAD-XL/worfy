#!/usr/bin/env python3
"""LogQL Part 4: query NDJSON logs with a tiny SQL-like language (GROUP BY, aggregates,
multi-source CONFLATE, GLOSS canonical labels)."""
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
        if src.startswith(":=", i):
            toks.append((":=", ":=", start, ":="))
            i += 2
            continue
        if c in "(),.*|{}":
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
        if t[0] != "IDENT":
            self.error("source alias")
        self.advance()
        from_alias = t[1]
        where = None
        self.gloss = None
        for _ in range(2):
            if where is None and self.is_kw("WHERE"):
                self.advance()
                where = self.parse_or()
            elif self.gloss is None and self.is_word("GLOSS"):
                self.parse_gloss()
        conflates = []
        while self.is_word("CONFLATE"):
            self.advance()
            flavor = "INNER"
            if self.is_word("INTERSECTING"):
                self.advance()
            elif self.is_word("PRESERVING"):
                self.advance()
                for w in ("LEFT", "RIGHT", "BOTH"):
                    if self.is_word(w):
                        self.advance()
                        flavor = w
                        break
                else:
                    self.error("LEFT, RIGHT or BOTH")
            a = self.peek()
            if a[0] != "IDENT":
                self.error("source alias")
            self.advance()
            if not self.is_word("UPON"):
                self.error("UPON")
            self.advance()
            pred = [self.parse_conjunct()]
            while self.is_kw("AND"):
                self.advance()
                pred.append(self.parse_conjunct())
            conflates.append((flavor, a[1], pred))
        for _ in range(2):
            if where is None and conflates and self.is_kw("WHERE"):
                self.advance()
                where = self.parse_or()
            elif self.gloss is None and conflates and self.is_word("GLOSS"):
                self.parse_gloss()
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
        return select, from_alias, where, conflates, group, self.gloss

    def parse_gloss(self):
        self.advance()  # GLOSS
        strict = False
        if self.is_word("STRICT"):
            self.advance()
            strict = True
        if self.peek()[0] != "{":
            self.error("'{'")
        self.advance()
        decls = []
        while True:
            t = self.peek()
            if t[0] != "IDENT":
                self.error("canonical label name")
            self.advance()
            if self.peek()[0] != ":=":
                self.error("':='")
            self.advance()
            cands = [self.parse_field_ref()]
            while self.peek()[0] == "|":
                self.advance()
                cands.append(self.parse_field_ref())
            default = None
            if self.is_word("DEFAULT"):
                self.advance()
                default = self.parse_literal()
            decls.append((t[1], cands, default))
            if self.peek()[0] == ",":
                self.advance()
                continue
            break
        if self.peek()[0] != "}":
            self.error("'}'")
        self.advance()
        self.gloss = (strict, decls)

    def parse_conjunct(self):
        left = self.parse_field_ref()
        t = self.peek()
        if not (t[0] == "OP" and t[1] == "="):
            self.error("'='")
        self.advance()
        right = self.parse_field_ref()
        return (left, right)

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
        if (t[0] == "IDENT" and self.toks[self.pos + 1][0] == "."
                and self.toks[self.pos + 2][0] == "*"):
            if t[1] == CANON:
                fail("ParseError", f"Wildcard 'CANON.*' is not allowed, at position {t[2]}")
            self.pos += 3
            return ("ASTAR", t[1])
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
        if parts[0] == CANON and len(parts) != 2:
            fail("ParseError", f"Invalid canonical reference '{'.'.join(parts)}': expected CANON.<name>")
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
CANON = "CANON"
CANON_TAG = "\0CANON"


def canon_value(row, ref):
    """ref = (CANON_TAG, name, candidates, default, strict)."""
    _, name, cands, default, strict = ref
    found = None
    fkey = None
    for c in cands:
        v = getv(row, c)
        if v is None:
            continue
        if found is None:
            found, fkey = v, norm_key(v)
            if not strict:
                return v
        elif norm_key(v) != fkey:
            fail("E_RUNTIME", f"LOGQL_ERROR: conflict in CANON.{name}")
    return default if found is None else found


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


class Ctx:
    """Name-resolution context: which aliases are visible and whether
    qualification is mandatory (it is whenever CONFLATE is present)."""

    def __init__(self, from_alias, conflating):
        self.from_alias = from_alias
        self.conflating = conflating
        self.scope = [from_alias]
        self.gloss = {}

    def ref(self, parts, scope=None):
        """Turn raw field-ref parts into (alias, path tuple)."""
        scope = self.scope if scope is None else scope
        text = ".".join(parts)
        if parts[0] == CANON and len(parts) == 2:
            ref = self.gloss.get(parts[1])
            if ref is None:
                fail("E_SEMANTIC", f"Undeclared canonical label '{text}'")
            return ref
        if self.conflating:
            if len(parts) < 2:
                fail("E_SEMANTIC", f"Field reference '{text}' must be qualified with a source alias")
            if parts[0] not in scope:
                fail("E_SEMANTIC", f"Unknown or out-of-scope alias '{parts[0]}' in '{text}'")
            return (parts[0], tuple(parts[1:]))
        if len(parts) > 1 and parts[0] == self.from_alias:
            return (parts[0], tuple(parts[1:]))
        return (self.from_alias, tuple(parts))


def getv(row, ref):
    if ref[0] == CANON_TAG:
        return canon_value(row, ref)
    rec = row.get(ref[0])
    if rec is None:
        return None
    return resolve(rec, ref[1])


def resolve_where(node, ctx):
    if node is None:
        return None
    if node[0] in ("AND", "OR"):
        return (node[0], resolve_where(node[1], ctx), resolve_where(node[2], ctx))
    _, field, op, lit = node
    ref = ctx.ref(field)
    if ref[0] == CANON_TAG and any(c[0] != ctx.from_alias for c in ref[2]):
        fail("E_SEMANTIC",
             f"CANON.{ref[1]} cannot be used in WHERE: not all candidates reference '{ctx.from_alias}'")
    return ("CMP", ref, op, lit)


def evaluate_row(node, row):
    kind = node[0]
    if kind == "AND":
        return evaluate_row(node[1], row) and evaluate_row(node[2], row)
    if kind == "OR":
        return evaluate_row(node[1], row) or evaluate_row(node[2], row)
    _, ref, op, lit = node
    return compare(getv(row, ref), op, lit)


def analyze(select, from_alias, where, conflates, group, sources, gloss=None):
    """Validate the query semantically. Returns a plan dict."""
    if from_alias not in sources:
        fail("E_SEMANTIC", f"Unknown source alias '{from_alias}' (bind it with --source)")
    ctx = Ctx(from_alias, bool(conflates))
    all_aliases = [from_alias]
    for _, alias, _ in conflates:
        if alias not in sources:
            fail("E_SEMANTIC", f"Unknown source alias '{alias}' (bind it with --source)")
        if alias in all_aliases:
            fail("E_SEMANTIC", f"Alias '{alias}' is used more than once")
        all_aliases.append(alias)
    strict = False
    if gloss is not None:
        strict, decls = gloss
        for name, cands, default in decls:
            if name in ctx.gloss:
                fail("E_SEMANTIC", f"Canonical label 'CANON.{name}' is declared more than once")
            refs = []
            for parts in cands:
                text = ".".join(parts)
                if parts[0] == CANON:
                    fail("E_SEMANTIC", f"Candidate '{text}' must be a source field, not a canonical label")
                if len(parts) < 2:
                    fail("E_SEMANTIC", f"Candidate '{text}' must be qualified with a source alias")
                if parts[0] not in all_aliases:
                    fail("E_SEMANTIC", f"Unknown or out-of-scope alias '{parts[0]}' in '{text}'")
                refs.append((parts[0], tuple(parts[1:])))
            ctx.gloss[name] = (CANON_TAG, name, tuple(refs), default, strict)
    joins = []
    for flavor, alias, pred in conflates:
        prior = list(ctx.scope)
        ctx.scope.append(alias)
        conj = []
        uses_canon = False
        for l, r in pred:
            lr, rr = ctx.ref(l), ctx.ref(r)
            sides = [join_side(lr, alias, prior), join_side(rr, alias, prior)]
            if lr[0] == CANON_TAG or rr[0] == CANON_TAG:
                uses_canon = True
                if sides == ["mixed", "mixed"]:
                    sides = ["old", "new"]
                elif sides[0] == "mixed":
                    sides[0] = "new" if sides[1] == "old" else "old"
                elif sides[1] == "mixed":
                    sides[1] = "new" if sides[0] == "old" else "old"
            elif lr[0] == rr[0]:
                fail("E_SEMANTIC",
                     f"UPON conjunct '{'.'.join(l)} = {'.'.join(r)}' must reference two different aliases")
            if sides == ["new", "new"]:
                fail("E_SEMANTIC",
                     f"UPON conjunct '{'.'.join(l)} = {'.'.join(r)}' must reference two different aliases")
            conj.append((lr, rr, sides))
        if uses_canon and flavor == "INNER":
            # Canonical labels in UPON keep the anchor rows (left-anchored resolution).
            flavor = "LEFT"
        joins.append((flavor, alias, conj))

    items = []
    for it in select:
        if it[0] == "STAR":
            if conflates:
                fail("E_SEMANTIC", "SELECT * is not allowed with CONFLATE; use <alias>.*")
            items.append(it)
        elif it[0] == "ASTAR":
            if it[1] not in ctx.scope:
                fail("E_SEMANTIC", f"Unknown alias '{it[1]}' in '{it[1]}.*'")
            items.append(it)
        elif it[0] == "FIELD":
            items.append(("FIELD", ctx.ref(it[1]), it[2]))
        else:
            _, func, parts, key = it
            items.append(("AGG", func, None if parts is None else ctx.ref(parts), key))

    grefs = None
    if group is not None:
        gtexts = set()
        gseen = set()
        gtexts_list = []
        gref_list = []
        for g in group:
            key = ".".join(g)
            r = ctx.ref(g)
            if key in gtexts or r in gseen:
                fail("E_SEMANTIC", f"Duplicate field in GROUP BY: '{key}'")
            gtexts.add(key)
            gseen.add(r)
            gtexts_list.append(key)
            gref_list.append(r)
        grefs = gref_list

    has_star = any(it[0] == "STAR" for it in items)
    has_astar = any(it[0] == "ASTAR" for it in items)
    has_agg = any(it[0] == "AGG" for it in items)
    if has_star:
        if has_agg:
            fail("E_SEMANTIC", "SELECT * cannot be combined with aggregate functions")
        if len(items) > 1:
            fail("ParseError", "'*' cannot be combined with other select items")
        mode = "star"
    else:
        keys = set()
        for it in items:
            if it[0] == "ASTAR":
                continue
            key = it[-1]
            if key in keys:
                fail("E_SEMANTIC", f"duplicate output key '{key}'")
            keys.add(key)
        if not has_agg:
            mode = "plain"
        else:
            if has_astar:
                fail("E_SEMANTIC", "<alias>.* cannot be combined with aggregate functions")
            gset = set(grefs or [])
            for it in items:
                if it[0] == "FIELD" and it[1] not in gset:
                    fail("E_SEMANTIC",
                         f"Field '{it[2]}' must appear in GROUP BY or be used in an aggregate function")
            mode = "agg"
    return {
        "mode": mode,
        "items": items,
        "from": from_alias,
        "joins": joins,
        "where": resolve_where(where, ctx),
        "group": grefs or [],
        "aliases": list(ctx.scope),
        "strict": [ref for ref in ctx.gloss.values()] if strict else [],
    }


def join_side(ref, alias, prior):
    """Which side of a CONFLATE a reference belongs to: 'old', 'new' or 'mixed'."""
    if ref[0] == CANON_TAG:
        names = {c[0] for c in ref[2]}
        if names == {alias}:
            return "new"
        if alias not in names and names <= set(prior):
            return "old"
        return "mixed"
    return "new" if ref[0] == alias else "old"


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
    __slots__ = ("func", "ref", "count", "total", "best_num", "best_str", "seen", "values")

    def __init__(self, func, ref):
        self.func = func
        self.ref = ref
        self.count = 0
        self.total = None
        self.best_num = None
        self.best_str = None
        self.seen = None
        self.values = None
        if func == "UNIQUE":
            self.seen = set()
            self.values = []

    def add(self, row):
        f = self.func
        if f == "COUNT":
            if self.ref is None or getv(row, self.ref) is not None:
                self.count += 1
            return
        v = getv(row, self.ref)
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


def conflate(rows, prior_aliases, flavor, alias, records, conj):
    """Join the current rows with one more source.

    Ordering (as fixed by the specification's examples):
      INNER / LEFT / RIGHT: anchor-row order, matches in conflate file order;
        LEFT emits an unmatched anchor row in place (null-extended);
        RIGHT appends unmatched conflate rows afterwards.
      BOTH: matched pairs in conflate file order (anchors in anchor order),
        then unmatched anchor rows, then unmatched conflate rows.
    Equality is structural and same-typed; null (or missing) = null holds.
    """
    # Split conjuncts: those tying the new alias to an earlier one are hashed;
    # any conjunct between two earlier aliases filters the anchor rows.
    new_side, old_side, residual = [], [], []
    for lr, rr, sides in conj:
        if sides[1] == "new":
            old_side.append(lr)
            new_side.append(rr)
        elif sides[0] == "new":
            old_side.append(rr)
            new_side.append(lr)
        else:
            residual.append((lr, rr))

    def left_ok(row):
        return all(norm_key(getv(row, l)) == norm_key(getv(row, r)) for l, r in residual)

    index = {}
    for ri, rec in enumerate(records):
        probe = {alias: rec}
        key = tuple(norm_key(getv(probe, ref)) for ref in new_side)
        index.setdefault(key, []).append(ri)

    matches = []  # per anchor row: list of conflate indices (file order)
    for row in rows:
        if not left_ok(row):
            matches.append([])
            continue
        key = tuple(norm_key(getv(row, ref)) for ref in old_side)
        matches.append(index.get(key, []))

    def joined(row, rec):
        cand = dict(row)
        cand[alias] = rec
        return cand

    out = []
    right_matched = [False] * len(records)
    if flavor == "BOTH":
        by_right = [[] for _ in records]
        for li, ris in enumerate(matches):
            for ri in ris:
                by_right[ri].append(li)
        for ri, lis in enumerate(by_right):
            for li in lis:
                out.append(joined(rows[li], records[ri]))
                right_matched[ri] = True
        for li, ris in enumerate(matches):
            if not ris:
                out.append(joined(rows[li], None))
    else:
        for li, ris in enumerate(matches):
            for ri in ris:
                out.append(joined(rows[li], records[ri]))
                right_matched[ri] = True
            if not ris and flavor == "LEFT":
                out.append(joined(rows[li], None))
    if flavor in ("RIGHT", "BOTH"):
        for ri, rec in enumerate(records):
            if not right_matched[ri]:
                cand = {a: None for a in prior_aliases}
                cand[alias] = rec
                out.append(cand)
    return out


def top_level_keys(records):
    keys = {}
    for rec in records:
        for k in rec:
            if k not in keys:
                keys[k] = None
    return list(keys)


def run(sources, query):
    select, from_alias, where, conflates, group, gloss = Parser(query).parse_query()
    plan = analyze(select, from_alias, where, conflates, group, sources, gloss)
    loaded = {}
    for alias in plan["aliases"]:
        loaded[alias] = load_records(sources[alias])

    rows = [{from_alias: rec} for rec in loaded[from_alias]]
    prior = [from_alias]
    for flavor, alias, conj in plan["joins"]:
        rows = conflate(rows, prior, flavor, alias, loaded[alias], conj)
        prior.append(alias)

    where = plan["where"]
    if where is not None:
        rows = [r for r in rows if evaluate_row(where, r)]
    if plan["strict"]:
        for r in rows:
            for ref in plan["strict"]:
                canon_value(r, ref)

    mode = plan["mode"]
    items = plan["items"]
    if mode == "star":
        return [r[from_alias] for r in rows]
    if mode == "plain":
        cols = []  # (key, ref)
        for it in items:
            if it[0] == "ASTAR":
                for k in top_level_keys(loaded[it[1]]):
                    cols.append((f"{it[1]}.{k}", (it[1], (k,))))
            else:
                cols.append((it[2], it[1]))
        seen = set()
        for key, _ in cols:
            if key in seen:
                fail("E_SEMANTIC", f"duplicate output key '{key}'")
            seen.add(key)
        return [{key: getv(r, ref) for key, ref in cols} for r in rows]

    agg_items = [it for it in items if it[0] == "AGG"]
    group = plan["group"]
    groups = {}
    order = []
    for r in rows:
        vals = [group_value(getv(r, g)) for g in group]
        key = tuple(norm_key(v) for v in vals)
        entry = groups.get(key)
        if entry is None:
            entry = (vals, [Agg(it[1], it[2]) for it in agg_items])
            groups[key] = entry
            order.append(key)
        for a in entry[1]:
            a.add(r)
    if not group and not order:
        groups[()] = ([], [Agg(it[1], it[2]) for it in agg_items])
        order.append(())
    gindex = {g: i for i, g in enumerate(group)}
    out = []
    for key in order:
        vals, aggs = groups[key]
        row = {}
        ai = 0
        for it in items:
            if it[0] == "AGG":
                row[it[3]] = aggs[ai].result()
                ai += 1
            else:
                row[it[2]] = vals[gindex[it[1]]]
        out.append(row)
    return out


class _ArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message)


ERROR_CODES = {"ParseError": "E_PARSE"}


def emit_error(kind, message):
    payload = {
        "error": {"type": kind, "code": kind, "message": message},
        "code": ERROR_CODES.get(kind, kind),
        "message": message if message.startswith("LOGQL_ERROR: ") else "LOGQL_ERROR: " + message,
    }
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def main(argv=None):
    ap = _ArgParser(prog="logql.py", add_help=False)
    ap.add_argument("--log-file", action="append", default=[])
    ap.add_argument("--source", action="append", default=[])
    ap.add_argument("--query", required=True)
    ap.add_argument("--output")
    try:
        args = ap.parse_args(argv)
        bindings = [("logs", p) for p in args.log_file]
        for s in args.source:
            alias, eq, path = s.partition("=")
            if not eq or not alias or not path:
                fail("UsageError", f"Invalid --source '{s}': expected <alias>=<path>")
            if not is_ident_start(alias[0]) or not all(is_ident_char(c) for c in alias):
                fail("UsageError", f"Invalid alias '{alias}' in --source")
            bindings.append((alias, path))
        if not bindings:
            fail("UsageError", "at least one of --log-file or --source is required")
        sources = {}
        for alias, path in bindings:
            if alias in sources and sources[alias] != path:
                fail("E_SEMANTIC", f"Conflicting bindings for alias '{alias}'")
            sources[alias] = path
        result = run(sources, args.query)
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
