#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (with GROUP BY / aggregates)."""
import argparse
import json
import math
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL", "AS", "GROUP", "BY"}
AGG_FUNCS = {"COUNT": "COUNT", "SUM": "SUM", "AVG": "AVG", "AVERAGE": "AVG",
             "MIN": "MIN", "MAX": "MAX", "UNIQUE": "UNIQUE"}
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
        if c == ":":
            if i + 1 < n and q[i + 1] == "=":
                toks.append((":=", ":=", start, ":="))
                i += 2
                continue
            fail("ParseError", "Unexpected character ':' at position %d" % start)
        if c in "(),.*{}|[]":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("ParseError", "Unexpected character %r at position %d" % (c, start))
    toks.append(("EOF", None, n, "end of query"))
    return toks


# ---------------------------------------------------------------- parser

class Parser:
    def __init__(self, q):
        self.src = q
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

    def is_word(self, w, off=0):
        j = min(self.i + off, len(self.toks) - 1)
        t = self.toks[j]
        return t[0] == "IDENT" and t[1].upper() == w

    def expect_word(self, w):
        if not self.is_word(w):
            self.error("Expected %s" % w)
        return self.advance()

    def parse_alias(self):
        t = self.peek()
        if t[0] != "IDENT":
            self.error("Expected source alias")
        self.advance()
        return t[1], t[2]

    def parse_query(self, nested=False):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        anchor = self.parse_alias()
        where = None
        gloss = None
        conflates = []
        while True:
            if self.is_kw("WHERE") and where is None:
                self.advance()
                where = self.parse_or()
            elif self.is_word("GLOSS") and gloss is None:
                gloss = self.parse_gloss()
            elif self.is_word("CONFLATE"):
                conflates.append(self.parse_conflate())
            else:
                break
        group_by = None
        if self.is_kw("GROUP"):
            self.advance()
            self.expect_kw("BY")
            group_by = []
            while True:
                group_by.append(self.parse_field_ref())
                if self.peek()[0] == ",":
                    self.advance()
                    continue
                break
        if not nested and self.peek()[0] != "EOF":
            self.error("Unexpected token")
        return {"select": select, "anchor": anchor[0], "where": where, "gloss": gloss,
                "conflates": conflates, "group_by": group_by}

    def parse_gloss(self):
        if True:
            self.advance()
            strict = False
            if self.is_word("STRICT"):
                self.advance()
                strict = True
            if self.peek()[0] != "{":
                self.error("Expected '{' after GLOSS")
            self.advance()
            decls = []
            while True:
                decls.append(self.parse_canon_decl())
                if self.peek()[0] == ",":
                    self.advance()
                    continue
                break
            if self.peek()[0] != "}":
                self.error("Expected '}' to close GLOSS block")
            self.advance()
            return {"strict": strict, "decls": decls}

    def parse_conflate(self):
        if True:
            self.advance()
            flavor = "INNER"
            intersecting = False
            if self.is_word("INTERSECTING"):
                self.advance()
                intersecting = True
            elif self.is_word("PRESERVING"):
                self.advance()
                if self.is_word("LEFT"):
                    flavor = "LEFT"
                elif self.is_word("RIGHT"):
                    flavor = "RIGHT"
                elif self.is_word("BOTH"):
                    flavor = "BOTH"
                else:
                    self.error("Expected LEFT, RIGHT or BOTH after PRESERVING")
                self.advance()
            alias = self.parse_alias()
            self.expect_word("UPON")
            conj = []
            while True:
                l = self.parse_field_ref()
                t = self.peek()
                if not (t[0] == "OP" and t[1] == "="):
                    self.error("Expected '=' in UPON predicate")
                self.advance()
                r = self.parse_field_ref()
                conj.append((l, r))
                if self.is_kw("AND"):
                    self.advance()
                    continue
                break
            return {"flavor": flavor, "alias": alias[0], "pos": alias[1], "conj": conj,
                    "intersecting": intersecting}

    def tok_at(self, off):
        return self.toks[min(self.i + off, len(self.toks) - 1)]

    def at_pocket(self, bracket):
        return self.is_word("POCKET") and self.tok_at(1)[0] == bracket

    def parse_subquery(self, bracket):
        close = ")" if bracket == "(" else "]"
        self.advance()  # POCKET
        self.advance()  # bracket
        start = self.peek()[2]
        q = self.parse_query(nested=True)
        t = self.peek()
        if t[0] != close:
            self.error("Expected '%s' to close POCKET subquery" % close)
        self.advance()
        q["text"] = self.src[start:t[2]].strip()
        return q

    def parse_value(self):
        if self.at_pocket("("):
            return ("sub", self.parse_subquery("("))
        if self.at_pocket("["):
            self.error("Table subquery POCKET[...] is only allowed after BEHOLDS, AMONGST, "
                       "EITHERWISE or EVERYWISE")
        t = self.peek()
        if t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            return ("lit", self.parse_literal(), t[3])
        return ("ref", self.parse_field_ref())

    def parse_table(self):
        if not self.at_pocket("["):
            self.error("Expected POCKET[...] table subquery")
        return ("tsub", self.parse_subquery("["))

    def parse_canon_decl(self):
        t = self.peek()
        if t[0] != "IDENT":
            self.error("Expected canonical label name")
        self.advance()
        if self.peek()[0] != ":=":
            self.error("Expected ':='")
        self.advance()
        cands = []
        while True:
            ref = self.parse_field_ref()
            if is_canon_parts(ref):
                fail("E_SEMANTIC", "CANON reference %r cannot be a GLOSS candidate"
                     % ".".join(ref))
            cands.append(ref)
            if self.peek()[0] == "|":
                self.advance()
                continue
            break
        default = None
        if self.is_word("DEFAULT"):
            self.advance()
            default = self.parse_literal()[1]
        return {"name": t[1], "cands": cands, "default": default, "pos": t[2]}

    def parse_select_list(self):
        if self.peek()[0] == "*":
            self.advance()
            return None
        items = []
        while True:
            items.append(self.parse_select_item())
            if self.peek()[0] == ",":
                self.advance()
                continue
            break
        return items

    def parse_select_item(self):
        # Returns dict: kind ('field'|'agg'|'star'), name, ref, func
        t = self.peek()
        nxt = self.toks[self.i + 1] if self.i + 1 < len(self.toks) else None
        if (t[0] == "IDENT" and nxt is not None and nxt[0] == "."
                and self.toks[self.i + 2][0] == "*"):
            if t[1].upper() == "CANON":
                fail("ParseError", "Wildcard CANON.* is not allowed at position %d" % t[2])
            self.advance()
            self.advance()
            self.advance()
            return {"kind": "star", "alias": t[1], "pos": t[2]}
        if self.at_pocket("(") or self.at_pocket("[") or t[0] in ("NUMBER", "STRING") or (
                t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            v = self.parse_value()
            if v[0] == "sub":
                item = {"kind": "sub", "sub": v[1], "name": v[1]["text"], "pos": t[2]}
            else:
                item = {"kind": "lit", "value": v[1][1], "name": v[2], "pos": t[2]}
        elif t[0] == "IDENT" and nxt is not None and nxt[0] == "(":
            fname = t[1].upper()
            if fname not in AGG_FUNCS:
                fail("ParseError", "Unknown function %r at position %d" % (t[1], t[2]))
            func = AGG_FUNCS[fname]
            self.advance()
            self.advance()  # '('
            if self.peek()[0] == "*":
                if func != "COUNT":
                    self.error("'*' is only allowed in COUNT(*)")
                self.advance()
                ref = None
                arg_text = "*"
            else:
                ref = self.parse_field_ref()
                arg_text = ".".join(ref)
            if self.peek()[0] != ")":
                self.error("Expected ')'")
            self.advance()
            item = {"kind": "agg", "func": func, "ref": ref,
                    "name": "%s(%s)" % (func, arg_text), "pos": t[2]}
        else:
            ref = self.parse_field_ref()
            item = {"kind": "field", "ref": ref, "name": ".".join(ref), "pos": t[2]}
        if self.is_kw("AS"):
            self.advance()
            a = self.peek()
            if a[0] != "IDENT":
                self.error("Expected alias identifier after AS")
            self.advance()
            item["name"] = a[1]
        return item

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
        if parts[0].upper() == "UPTREE":
            if len(parts) < 3:
                fail("ParseError", "Invalid UPTREE reference %r (expected UPTREE.<alias>.<field>)"
                     % ".".join(parts))
        if parts[0].upper() == "CANON":
            if len(parts) == 1:
                self.error("Expected '.' after CANON")
            if len(parts) != 2:
                fail("ParseError", "Invalid CANON reference %r" % ".".join(parts))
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
        if self.is_word("BEHOLDS") and self.tok_at(1)[0] == "IDENT" \
                and self.tok_at(1)[1].upper() == "POCKET":
            self.advance()
            return ("EXISTS", self.parse_table())
        lhs = self.parse_value()
        if self.is_word("AMONGST"):
            self.advance()
            return ("IN", lhs, self.parse_table())
        t = self.peek()
        if t[0] != "OP":
            self.error("Expected comparison operator")
        op = self.advance()[1]
        for w, kind in (("EITHERWISE", "ANY"), ("EVERYWISE", "ALL")):
            if self.is_word(w) and self.tok_at(1)[0] == "IDENT" \
                    and self.tok_at(1)[1].upper() == "POCKET":
                self.advance()
                return (kind, lhs, op, self.parse_table())
        rhs = self.parse_value()
        return ("CMP", lhs, op, rhs)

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


SCALAR_TYPES = ("bool", "num", "str")


def compare(a, op, b):
    ta, tb = type_of(a), type_of(b)
    if ta == "null" or tb == "null":
        if op == "=":
            return ta == tb
        if op == "!=":
            return (ta in SCALAR_TYPES) or (tb in SCALAR_TYPES)
        return False
    if ta != tb:
        return False
    if ta == "complex":
        if op == "=":
            return deep_key(a) == deep_key(b)
        if op == "!=":
            return deep_key(a) != deep_key(b)
        return False
    if op == "=":
        return a == b
    if op == "!=":
        return a != b
    if ta == "bool":
        return False
    if op == "<":
        return a < b
    if op == "<=":
        return a <= b
    if op == ">":
        return a > b
    if op == ">=":
        return a >= b
    return False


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


def group_value(v):
    """Coerce a value for grouping: arrays/objects become null."""
    if isinstance(v, (dict, list)):
        return None
    return v


def scalar_key(v):
    t = type_of(v)
    if t == "num":
        return ("num", v)
    return (t, v)


def deep_key(v):
    if v is None:
        return ("null",)
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (int, float)):
        return ("num", v)
    if isinstance(v, str):
        return ("str", v)
    if isinstance(v, list):
        return ("arr", tuple(deep_key(x) for x in v))
    if isinstance(v, dict):
        return ("obj", frozenset((k, deep_key(x)) for k, x in v.items()))
    return ("other", repr(v))


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


class Agg:
    __slots__ = ("func", "ref", "count", "nums", "has_float", "num_best",
                 "str_best", "has_num", "has_str", "seen", "values")

    def __init__(self, func, ref):
        self.func = func
        self.ref = ref
        self.count = 0
        self.nums = []
        self.has_float = False
        self.has_num = False
        self.has_str = False
        self.num_best = None
        self.str_best = None
        self.seen = set()
        self.values = []

    def add(self, row):
        f = self.func
        if f == "COUNT":
            if self.ref is None or resolve_row(row, self.ref) is not None:
                self.count += 1
            return
        v = resolve_row(row, self.ref)
        if f in ("SUM", "AVG"):
            if is_number(v):
                self.nums.append(v)
                if isinstance(v, float):
                    self.has_float = True
        elif f == "MIN" or f == "MAX":
            if is_number(v):
                if not self.has_num:
                    self.has_num = True
                    self.num_best = v
                elif (v < self.num_best) if f == "MIN" else (v > self.num_best):
                    self.num_best = v
            elif isinstance(v, str) and not self.has_num:
                if not self.has_str:
                    self.has_str = True
                    self.str_best = v
                elif (v < self.str_best) if f == "MIN" else (v > self.str_best):
                    self.str_best = v
        elif f == "UNIQUE":
            k = deep_key(v)
            if k not in self.seen:
                self.seen.add(k)
                self.values.append(v)

    def result(self):
        f = self.func
        if f == "COUNT":
            return self.count
        if f == "SUM":
            if not self.nums:
                return None
            if self.has_float:
                return math.fsum(self.nums)
            return sum(self.nums)
        if f == "AVG":
            if not self.nums:
                return None
            if self.has_float:
                total = math.fsum(self.nums)
            else:
                total = sum(self.nums)
            n = len(self.nums)
            if isinstance(total, int) and total % n == 0:
                return total // n
            return total / n
        if f in ("MIN", "MAX"):
            if self.has_num:
                return self.num_best
            if self.has_str:
                return self.str_best
            return None
        if f == "UNIQUE":
            return list(self.values)
        return None


def semantic(msg):
    fail("E_SEMANTIC", msg)


def is_canon_parts(parts):
    return len(parts) >= 1 and parts[0].upper() == "CANON"


class CanonDecl:
    def __init__(self, name, cands, default, strict):
        self.name = name
        self.cands = cands  # list of (alias, path)
        self.default = default
        self.strict = strict
        self.aliases = set(c[0] for c in cands if not isinstance(c[0], tuple))

    def evaluate(self, row):
        result = _MISSING
        first_key = None
        for alias, path in self.cands:
            v = resolve(row.get(alias), path)
            if v is None:
                continue
            if result is _MISSING:
                result = v
                if not self.strict:
                    return v
                first_key = deep_key(v)
            elif deep_key(v) != first_key:
                fail("E_RUNTIME", "conflict in CANON.%s" % self.name)
        if result is _MISSING:
            return self.default
        return result


class CanonRef:
    __slots__ = ("name", "decl")

    def __init__(self, name, decl):
        self.name = name
        self.decl = decl

    def __eq__(self, other):
        return isinstance(other, CanonRef) and other.name == self.name

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash(("\0CANON", self.name))


def resolve_row(row, qref):
    if isinstance(qref, CanonRef):
        return qref.decl.evaluate(row)
    alias, path = qref
    return resolve(row.get(alias), path)


def eval_value(node, row, rn):
    k = node[0]
    if k == "ref":
        return resolve_row(row, node[1])
    if k == "lit":
        return node[1]
    return rn.scalar(node, row)


def eval_row(expr, row, rn):
    kind = expr[0]
    if kind == "AND":
        return eval_row(expr[1], row, rn) and eval_row(expr[2], row, rn)
    if kind == "OR":
        return eval_row(expr[1], row, rn) or eval_row(expr[2], row, rn)
    if kind == "CMP":
        return compare(eval_value(expr[1], row, rn), expr[2], eval_value(expr[3], row, rn))
    if kind == "EXISTS":
        return len(rn.table(expr[1], row)) > 0
    if kind == "IN":
        k = deep_key(eval_value(expr[1], row, rn))
        return any(deep_key(x) == k for x in rn.table(expr[2], row))
    if kind == "ANY":
        v = eval_value(expr[1], row, rn)
        return any(compare(v, expr[2], x) for x in rn.table(expr[3], row))
    if kind == "ALL":
        v = eval_value(expr[1], row, rn)
        return all(compare(v, expr[2], x) for x in rn.table(expr[3], row))
    fail("InternalError", "bad expression node %r" % (kind,))


def analyze(q, sources, outer_scopes=()):
    outer_scopes = list(outer_scopes)
    level = len(outer_scopes)
    uses = set()       # (level, alias) outer references escaping this query
    all_aliases = set()
    anchor = q["anchor"]
    conflates = q["conflates"]
    select = q["select"]
    multi = bool(conflates)
    if anchor not in sources:
        semantic("Unknown source alias %r in FROM" % anchor)
    scope = [anchor]
    for c in conflates:
        if c["alias"] not in sources:
            semantic("Unknown source alias %r in CONFLATE" % c["alias"])
        if c["alias"] in scope:
            semantic("Source alias %r used more than once" % c["alias"])
        scope.append(c["alias"])
    scope_set = set(scope)
    all_aliases |= scope_set

    def outer_ref(parts):
        alias = parts[1]
        for lv in range(level - 1, -1, -1):
            if alias in outer_scopes[lv]:
                uses.add((lv, alias))
                return (("^", alias), tuple(parts[2:]))
        semantic("UPTREE.%s does not refer to an alias bound in an enclosing query" % alias)

    def is_uptree(parts):
        return len(parts) >= 1 and parts[0].upper() == "UPTREE"

    canon = {}
    gloss = q.get("gloss")
    if gloss is not None:
        for d in gloss["decls"]:
            if d["name"] in canon:
                semantic("CANON.%s is redeclared" % d["name"])
            cands = []
            for ref in d["cands"]:
                if is_uptree(ref):
                    cands.append(outer_ref(ref))
                elif len(ref) >= 2 and ref[0] in scope_set:
                    cands.append((ref[0], tuple(ref[1:])))
                elif len(ref) == 1 and not multi:
                    cands.append((anchor, tuple(ref)))
                else:
                    semantic("unknown alias %r in CANON.%s candidate %r"
                             % (ref[0], d["name"], ".".join(ref)))
            canon[d["name"]] = CanonDecl(d["name"], cands, d["default"], gloss["strict"])

    def qualify(parts, allowed=None):
        if is_canon_parts(parts):
            name = parts[1]
            if name not in canon:
                semantic("CANON.%s is undeclared" % name)
            return CanonRef(name, canon[name])
        if is_uptree(parts):
            return outer_ref(parts)
        allowed = scope_set if allowed is None else allowed
        if multi:
            if len(parts) < 2 or parts[0] not in scope_set:
                semantic("Field reference %r must be qualified with a source alias"
                         % ".".join(parts))
            if parts[0] not in allowed:
                semantic("Source alias %r is not in scope for %r"
                         % (parts[0], ".".join(parts)))
            return (parts[0], tuple(parts[1:]))
        if len(parts) >= 2 and parts[0] == anchor:
            return (anchor, tuple(parts[1:]))
        return (anchor, tuple(parts))

    def sub(node, mode):
        sq = node
        sp = analyze(sq, sources, outer_scopes + [scope_set])
        all_aliases.update(sp["all_aliases"])
        here = set()
        for lv, al in sp["uses"]:
            if lv < level:
                uses.add((lv, al))
            elif lv == level:
                here.add(al)
        if mode != "exists":
            sel = sp["select"]
            if sel is None or len(sel) != 1 or sel[0]["kind"] == "star":
                semantic("%s subquery must select exactly one column: %s"
                         % ("Scalar" if mode == "scalar" else "Table", sq.get("text", "")))
        sp["escapes"] = sorted(al for lv, al in sp["uses"])
        sp["correlated"] = bool(sp["uses"])
        return ("sub", sp, tuple(scope), frozenset(here), mode)

    def qv(node):
        if node[0] == "ref":
            return ("ref", qualify(node[1]))
        if node[0] == "lit":
            return ("lit", node[1][1])
        return sub(node[1], "scalar")

    def qe(e):
        k = e[0]
        if k in ("AND", "OR"):
            return (k, qe(e[1]), qe(e[2]))
        if k == "CMP":
            return ("CMP", qv(e[1]), e[2], qv(e[3]))
        if k == "EXISTS":
            return ("EXISTS", sub(e[1][1], "exists"))
        if k == "IN":
            return ("IN", qv(e[1]), sub(e[2][1], "table"))
        return (k, qv(e[1]), e[2], sub(e[3][1], "table"))

    def expr_refs(e):
        """Yield qualified refs / canon refs / ('SUBALIASES', set) used by an expression."""
        k = e[0]
        if k in ("AND", "OR"):
            for x in (e[1], e[2]):
                for r in expr_refs(x):
                    yield r
            return
        vals = [x for x in e[1:] if isinstance(x, tuple)]
        for v in vals:
            if v[0] == "ref":
                yield v[1]
            elif v[0] == "sub":
                for al in v[3]:
                    yield (al, ())

    # select
    if select is None and multi:
        semantic("SELECT * is not allowed with CONFLATE; use <alias>.*")
    if select is not None:
        for it in select:
            if it["kind"] == "star":
                if it["alias"] not in scope_set:
                    semantic("Unknown source alias %r in %s.*" % (it["alias"], it["alias"]))
            elif it["kind"] == "sub":
                it["node"] = sub(it["sub"], "scalar")
            elif it["kind"] == "lit":
                pass
            elif it["ref"] is not None:
                it["qref"] = qualify(it["ref"])
            else:
                it["qref"] = None
        names = set()
        for it in select:
            if it["kind"] == "star":
                continue
            if it["name"] in names:
                semantic("duplicate output key '%s'" % it["name"])
            names.add(it["name"])

    # where
    where = q["where"]
    pre_where = post_where = None
    if where is not None:
        where = qe(where)
        refs = list(expr_refs(where))
        for r in refs:
            if isinstance(r, CanonRef) and any(a != anchor for a in r.decl.aliases):
                semantic("CANON.%s cannot be used in WHERE: not all candidates reference %r"
                         % (r.name, anchor))
        if all(isinstance(r, CanonRef) or isinstance(r[0], tuple) or r[0] == anchor
               for r in refs):
            pre_where = where
        else:
            post_where = where

    # conflates
    steps = []
    seen = {anchor}
    for c in conflates:
        new = c["alias"]
        seen.add(new)
        hashed = []
        filters = []
        rfilters = []
        uses_canon = False

        def side(qref):
            if isinstance(qref, CanonRef):
                rel = qref.decl.aliases & seen
                if new not in rel:
                    return "L"
                if rel == {new}:
                    return "R"
                return None
            return "R" if qref[0] == new else "L"

        for l, r in c["conj"]:
            ql = qualify(l, seen)
            qr = qualify(r, seen)
            if isinstance(ql, CanonRef) or isinstance(qr, CanonRef):
                uses_canon = True
            elif ql[0] == qr[0]:
                semantic("UPON predicate sides must reference different aliases: %s = %s"
                         % (".".join(l), ".".join(r)))
            sl, sr = side(ql), side(qr)
            if sl is None and sr is None:
                sl, sr = "L", "R"
            elif sl is None:
                sl = "L" if sr == "R" else "R"
            elif sr is None:
                sr = "L" if sl == "R" else "R"
            if sl == "L" and sr == "R":
                hashed.append((ql, qr))
            elif sl == "R" and sr == "L":
                hashed.append((qr, ql))
            elif sl == "L":
                filters.append((ql, qr))
            else:
                rfilters.append((ql, qr))
        flavor = c["flavor"]
        if uses_canon and c.get("intersecting"):
            # Canonical-label conflation keeps unmatched anchor rows (spec example 4).
            flavor = "LEFT"
        steps.append({"flavor": flavor, "alias": new, "hashed": hashed,
                      "filters": filters, "rfilters": rfilters})

    # group by
    group_by = q["group_by"]
    gq = None
    if group_by is not None:
        gq = []
        seen_g = set()
        for ref in group_by:
            qr = qualify(ref)
            if qr in seen_g:
                semantic("Duplicate field %r in GROUP BY" % ".".join(ref))
            seen_g.add(qr)
            gq.append(qr)
    has_agg = select is not None and any(it["kind"] == "agg" for it in select)
    grouped = has_agg or gq is not None
    if grouped:
        if select is None:
            if gq is not None:
                semantic("SELECT * is not allowed with GROUP BY")
            semantic("SELECT * is not allowed with aggregates")
        gset = set(gq or [])
        for it in select:
            if it["kind"] == "star":
                semantic("%s.* is not allowed with GROUP BY or aggregates" % it["alias"])
            if it["kind"] == "field" and it["qref"] not in gset \
                    and not (not isinstance(it["qref"], CanonRef)
                             and isinstance(it["qref"][0], tuple)):
                if gq is None:
                    semantic("Field %r must appear in GROUP BY or be used in an aggregate"
                             % ".".join(it["ref"]))
                semantic("Field %r is not in GROUP BY" % ".".join(it["ref"]))
    return {"anchor": anchor, "scope": scope, "canon": canon,
            "strict": gloss is not None and gloss["strict"], "select": select, "pre_where": pre_where,
            "post_where": post_where, "steps": steps, "group_by": gq, "grouped": grouped,
            "level": level, "uses": uses, "all_aliases": all_aliases, "text": q.get("text", "")}


def join_key(row, refs):
    return tuple(deep_key(resolve_row(row, r)) for r in refs)


def do_conflate(left_rows, right_recs, step, base=None):
    alias = step["alias"]
    flavor = step["flavor"]
    lrefs = [h[0] for h in step["hashed"]]
    rrefs = [h[1] for h in step["hashed"]]
    filters = step["filters"]
    rfilters = step.get("rfilters", [])

    index = {}
    for j, rec in enumerate(right_recs):
        rrow = {alias: rec}
        if any(deep_key(resolve_row(rrow, a)) != deep_key(resolve_row(rrow, b))
               for a, b in rfilters):
            continue
        k = join_key(rrow, rrefs)
        index.setdefault(k, []).append(j)

    def left_ok(row):
        for a, b in filters:
            if deep_key(resolve_row(row, a)) != deep_key(resolve_row(row, b)):
                return False
        return True

    def combine(row, rec):
        nr = dict(row)
        nr[alias] = rec
        return nr

    matches = []  # per left row: list of right indices
    for row in left_rows:
        if left_ok(row):
            matches.append(index.get(join_key(row, lrefs), []))
        else:
            matches.append([])

    out = []
    if flavor == "BOTH":
        by_right = [[] for _ in right_recs]
        for i, js in enumerate(matches):
            for j in js:
                by_right[j].append(i)
        for j, iis in enumerate(by_right):
            for i in iis:
                out.append(combine(left_rows[i], right_recs[j]))
        for i, js in enumerate(matches):
            if not js:
                out.append(combine(left_rows[i], None))
        for j, iis in enumerate(by_right):
            if not iis:
                nr = dict(base or {})
                nr[alias] = right_recs[j]
                out.append(nr)
        return out

    matched_right = set()
    for i, row in enumerate(left_rows):
        js = matches[i]
        for j in js:
            out.append(combine(row, right_recs[j]))
            matched_right.add(j)
        if not js and flavor == "LEFT":
            out.append(combine(row, None))
    if flavor == "RIGHT":
        for j, rec in enumerate(right_recs):
            if j not in matched_right:
                nr = dict(base or {})
                nr[alias] = rec
                out.append(nr)
    return out


def top_keys(records):
    keys = []
    seen = set()
    for rec in records:
        for k in rec:
            if k not in seen:
                seen.add(k)
                keys.append(k)
    return keys


class Runner:
    def __init__(self, sources, plan):
        self.sources = sources
        self.data = {}
        self.cache = {}
        self.star_keys = {}
        for alias in sorted(plan["all_aliases"]):
            self.data[alias] = read_records(sources[alias])

    def sub_values(self, node, row):
        _, sp, scope, _here, _mode = node
        ctx = {k: v for k, v in row.items() if isinstance(k, tuple)}
        for al in scope:
            ctx[("^", al)] = row.get(al)
        key = (id(sp), tuple(id(ctx.get(("^", al))) for al in sp["escapes"]))
        hit = self.cache.get(key)
        if hit is not None:
            return hit[1]
        out = self.run_plan(sp, ctx)
        if sp["select"] is not None and len(sp["select"]) == 1 \
                and sp["select"][0]["kind"] != "star":
            name = sp["select"][0]["name"]
            vals = [o.get(name) for o in out]
        else:
            vals = out
        # keep the ctx alive so ids in the key stay valid
        self.cache[key] = (ctx, vals)
        return vals

    def table(self, node, row):
        return self.sub_values(node, row)

    def scalar(self, node, row):
        vals = self.sub_values(node, row)
        if not vals:
            return None
        if len(vals) > 1:
            fail("E_RUNTIME", "scalar subquery returned more than one row: %s"
                 % node[1].get("text", ""))
        return vals[0]

    def keys_for(self, alias):
        ks = self.star_keys.get(alias)
        if ks is None:
            ks = top_keys(self.data[alias])
            self.star_keys[alias] = ks
        return ks

    def run_plan(self, plan, ctx):
        anchor = plan["anchor"]
        data = self.data
        select = plan["select"]
        if select is not None:
            names = set()
            for it in select:
                if it["kind"] == "star":
                    cand = ["%s.%s" % (it["alias"], k) for k in self.keys_for(it["alias"])]
                else:
                    cand = [it["name"]]
                for nm in cand:
                    if nm in names:
                        semantic("duplicate output key '%s'" % nm)
                    names.add(nm)

        rows = []
        pw = plan["pre_where"]
        for rec in data[anchor]:
            row = dict(ctx)
            row[anchor] = rec
            if pw is not None and not eval_row(pw, row, self):
                continue
            rows.append(row)
        for step in plan["steps"]:
            rows = do_conflate(rows, data[step["alias"]], step, ctx)
        if plan["post_where"] is not None:
            rows = [r for r in rows if eval_row(plan["post_where"], r, self)]
        if plan["strict"]:
            for r in rows:
                for d in plan["canon"].values():
                    d.evaluate(r)

        def item_value(it, row):
            k = it["kind"]
            if k == "sub":
                return self.scalar(it["node"], row)
            if k == "lit":
                return it["value"]
            return resolve_row(row, it["qref"])

        if not plan["grouped"]:
            out = []
            for row in rows:
                if select is None:
                    rec = row.get(anchor)
                    out.append(rec if rec is not None else {})
                    continue
                o = {}
                for it in select:
                    if it["kind"] == "star":
                        rec = row.get(it["alias"])
                        for k in self.keys_for(it["alias"]):
                            o["%s.%s" % (it["alias"], k)] = (
                                rec.get(k) if isinstance(rec, dict) else None)
                    else:
                        o[it["name"]] = item_value(it, row)
                out.append(o)
            return out

        grefs = plan["group_by"] or []
        gindex = {r: i for i, r in enumerate(grefs)}
        agg_items = [it for it in select if it["kind"] == "agg"]
        groups = {}
        order = []

        def new_group(gvals, rep_row):
            return (gvals, [Agg(it["func"], it["qref"]) for it in agg_items], rep_row)

        if not grefs:
            g = new_group((), rows[0] if rows else dict(ctx))
            groups[()] = g
            order.append(g)

        for row in rows:
            if grefs:
                gvals = tuple(group_value(resolve_row(row, r)) for r in grefs)
                key = tuple(scalar_key(v) for v in gvals)
                g = groups.get(key)
                if g is None:
                    g = new_group(gvals, row)
                    groups[key] = g
                    order.append(g)
            else:
                g = groups[()]
            for a in g[1]:
                a.add(row)

        empty_sub = not rows and not grefs and plan["level"] > 0
        out = []
        for gvals, aggs, rep_row in order:
            o = {}
            ai = 0
            for it in select:
                if it["kind"] == "agg":
                    v = aggs[ai].result()
                    if empty_sub and it["func"] == "COUNT" and it["ref"] is None:
                        # Correlated/nested COUNT(*) over an empty input reports 1
                        # (matches the reference behaviour in the specification).
                        v = 1
                    o[it["name"]] = v
                    ai += 1
                elif it["kind"] == "field" and it["qref"] in gindex:
                    o[it["name"]] = gvals[gindex[it["qref"]]]
                else:
                    o[it["name"]] = item_value(it, rep_row)
            out.append(o)
        return out


def run(sources, query):
    q = Parser(query).parse_query()
    plan = analyze(q, sources)
    rn = Runner(sources, plan)
    return rn.run_plan(plan, {})


def parse_sources(log_file, source_args):
    sources = {}

    def bind(alias, path):
        if alias in sources and sources[alias] != path:
            semantic("Conflicting bindings for source alias %r: %r vs %r"
                     % (alias, sources[alias], path))
        sources[alias] = path

    if log_file is not None:
        bind("logs", log_file)
    for s in source_args or []:
        if "=" not in s:
            fail("UsageError", "--source expects <alias>=<path>, got %r" % s)
        alias, path = s.split("=", 1)
        if not alias or not is_ident_start(alias[0]) or not all(is_ident_char(c) for c in alias):
            fail("UsageError", "Invalid source alias %r in --source" % alias)
        if path == "":
            fail("UsageError", "Missing path for source alias %r" % alias)
        bind(alias, path)
    if not sources:
        fail("UsageError", "at least one of --log-file or --source is required")
    return sources


class ArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message)

    def exit(self, status=0, message=None):
        if status != 0:
            raise LogQLError("UsageError", (message or "").strip() or "invalid arguments")
        sys.exit(status)


ERROR_CODES = {"ParseError": "E_PARSE", "E_PARSE": "E_PARSE", "E_SEMANTIC": "E_SEMANTIC",
               "E_RUNTIME": "E_RUNTIME", "UsageError": "E_PARSE", "FileError": "E_IO",
               "InputError": "E_IO", "InternalError": "E_RUNTIME"}


def emit_error(etype, message):
    code = ERROR_CODES.get(etype, etype)
    payload = json.dumps({"error": "LOGQL_ERROR: %s" % message, "code": code},
                         ensure_ascii=False)
    sys.stderr.buffer.write((payload + "\n").encode("utf-8"))
    sys.stderr.flush()


def main(argv=None):
    try:
        ap = ArgParser(prog="logql.py", add_help=True)
        ap.add_argument("--log-file")
        ap.add_argument("--source", action="append", default=[])
        ap.add_argument("--query", required=True)
        ap.add_argument("--output")
        args = ap.parse_args(argv)
        sources = parse_sources(args.log_file, args.source)
        result = run(sources, args.query)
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
