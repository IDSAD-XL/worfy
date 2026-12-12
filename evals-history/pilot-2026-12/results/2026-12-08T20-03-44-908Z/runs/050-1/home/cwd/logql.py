#!/usr/bin/env python3
"""LogQL Part 5: query NDJSON logs with a tiny SQL-like language (GROUP BY, aggregates,
multi-source CONFLATE, GLOSS canonical labels, POCKET subqueries with UPTREE correlation)."""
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
        if c in "(),.*|{}[]":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("ParseError", f"Unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, "<end of query>"))
    return toks


# ---------------------------------------------------------------- parser

class Parts(list):
    """Dotted field-reference parts; ``outer`` marks an UPTREE reference."""
    outer = False


FLIP = {"=": "=", "!=": "!=", "<": ">", "<=": ">=", ">": "<", ">=": "<="}


class Parser:
    def __init__(self, src):
        self.src = src
        self.toks = tokenize(src)
        self.pos = 0

    def peek(self, k=0):
        return self.toks[min(self.pos + k, len(self.toks) - 1)]

    def advance(self):
        t = self.toks[self.pos]
        if t[0] != "EOF":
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

    def is_word(self, word, k=0):
        t = self.peek(k)
        return t[0] == "IDENT" and t[1].upper() == word

    def at_pocket(self, bracket):
        return self.is_word("POCKET") and self.peek(1)[0] == bracket

    def parse(self):
        q = self.parse_query()
        if self.peek()[0] != "EOF":
            self.error("end of query")
        return q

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
        gloss = None
        for _ in range(2):
            if where is None and self.is_kw("WHERE"):
                self.advance()
                where = self.parse_or()
            elif gloss is None and self.is_word("GLOSS"):
                gloss = self.parse_gloss()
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
            elif gloss is None and conflates and self.is_word("GLOSS"):
                gloss = self.parse_gloss()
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
        return select, from_alias, where, conflates, group, gloss

    def parse_subquery(self, kind):
        """POCKET '(' query ')' (scalar) or POCKET '[' query ']' (table)."""
        self.advance()  # POCKET
        self.advance()  # '(' or '['
        start = self.peek()[2]
        tree = self.parse_query()
        close = ")" if kind == "scalar" else "]"
        t = self.peek()
        if t[0] != close:
            self.error(f"'{close}'")
        self.advance()
        text = self.src[start:t[2]].strip()
        return ("SUB", tree, text, kind)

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
        return (strict, decls)

    def parse_conjunct(self):
        left = self.parse_field_ref()
        t = self.peek()
        if not (t[0] == "OP" and t[1] == "="):
            self.error("'='")
        self.advance()
        right = self.parse_field_ref()
        return (left, right)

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
        if (t[0] == "IDENT" and self.peek(1)[0] == "."
                and self.peek(2)[0] == "*"):
            if t[1] == CANON:
                fail("ParseError", f"Wildcard 'CANON.*' is not allowed, at position {t[2]}")
            if t[1].upper() == "UPTREE":
                fail("ParseError", f"Wildcard 'UPTREE.*' is not allowed, at position {t[2]}")
            self.pos += 3
            return ("ASTAR", t[1])
        if self.at_pocket("["):
            fail("ParseError",
                 f"Table subquery POCKET[...] is only allowed after BEHOLDS, AMONGST, "
                 f"EITHERWISE or EVERYWISE, at position {t[2]}")
        if self.at_pocket("("):
            sub = self.parse_subquery("scalar")
            item = ("POCKET", sub, sub[2])
        elif t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            val = self.parse_literal()
            item = ("LIT", val, t[3])
        elif t[0] == "IDENT" and self.peek(1)[0] == "(":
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
        if self.at_pocket("(") or self.at_pocket("["):
            fail("ParseError", f"Subquery is not allowed here, at position {t[2]}")
        self.advance()
        parts = Parts([t[1]])
        if t[1].upper() == "UPTREE" and self.peek()[0] == ".":
            parts.outer = True
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            # After a dot, keyword-looking words are just identifiers.
            if t[0] not in ("IDENT", "KW"):
                self.error("field name after '.'")
            self.advance()
            parts.append(t[3])
        if parts.outer and len(parts) < 3:
            fail("ParseError",
                 f"Invalid outer reference '{'.'.join(parts)}': expected UPTREE.<alias>.<field>")
        if not parts.outer and parts[0] == CANON and len(parts) != 2:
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

    def parse_table(self):
        if not self.at_pocket("["):
            self.error("POCKET[...]")
        return self.parse_subquery("table")

    def parse_value(self):
        t = self.peek()
        if self.at_pocket("("):
            return self.parse_subquery("scalar")
        if self.at_pocket("["):
            fail("ParseError",
                 f"Table subquery POCKET[...] is only allowed after BEHOLDS, AMONGST, "
                 f"EITHERWISE or EVERYWISE, at position {t[2]}")
        if t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            return ("LIT", self.parse_literal())
        if t[0] != "IDENT":
            self.error("field, literal or POCKET(...)")
        return ("REF", self.parse_field_ref())

    def parse_primary(self):
        if self.peek()[0] == "(":
            self.advance()
            node = self.parse_or()
            if self.peek()[0] != ")":
                self.error("')'")
            self.advance()
            return node
        if self.is_word("BEHOLDS") and self.is_word("POCKET", 1):
            self.advance()
            return ("EXISTS", self.parse_table())
        left = self.parse_value()
        if self.is_word("AMONGST"):
            self.advance()
            return ("IN", left, self.parse_table())
        t = self.peek()
        if t[0] != "OP":
            self.error("comparison operator")
        op = self.advance()[1]
        if self.is_word("EITHERWISE"):
            self.advance()
            return ("ANY", left, op, self.parse_table())
        if self.is_word("EVERYWISE"):
            self.advance()
            return ("ALL", left, op, self.parse_table())
        right = self.parse_value()
        return ("CMP", left, op, right)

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


OUTER_TAG = "\0OUTER"
# ENV[k] is the row currently being evaluated by the query at nesting level k.
ENV = []
_LOADED = {}


def load_cached(path):
    recs = _LOADED.get(path)
    if recs is None:
        recs = _LOADED[path] = load_records(path)
    return recs


class Ctx:
    """Name-resolution context: which aliases are visible and whether
    qualification is mandatory (it is whenever CONFLATE is present).
    Subquery contexts link to their enclosing query through ``parent``."""

    def __init__(self, from_alias, conflating, parent=None):
        self.from_alias = from_alias
        self.conflating = conflating
        self.scope = [from_alias]
        self.aliases = [from_alias]
        self.gloss = {}
        self.parent = parent
        self.level = 0 if parent is None else parent.level + 1
        self.outer_refs = set()

    def outer(self, parts):
        text = ".".join(parts)
        alias = parts[1]
        c = self.parent
        while c is not None and alias not in c.aliases:
            c = c.parent
        if c is None:
            fail("E_SEMANTIC", f"Outer reference '{text}': alias '{alias}' is not bound in any enclosing query")
        ref = (OUTER_TAG, c.level, alias, tuple(parts[2:]))
        d = self
        while d is not None and d.level > c.level:
            d.outer_refs.add(ref)
            d = d.parent
        return ref

    def ref(self, parts, scope=None):
        """Turn raw field-ref parts into (alias, path tuple)."""
        if getattr(parts, "outer", False):
            return self.outer(parts)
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
    tag = ref[0]
    if tag == CANON_TAG:
        return canon_value(row, ref)
    if tag == OUTER_TAG:
        level = ref[1]
        if level >= len(ENV):
            return None
        rec = ENV[level].get(ref[2])
    else:
        rec = row.get(tag)
    if rec is None:
        return None
    return resolve(rec, ref[-1])


def general_compare(a, op, b):
    """Compare two runtime values: deep structural (in)equality, null = null;
    ordered operators only between two numbers or two strings."""
    if op == "=":
        return norm_key(a) == norm_key(b)
    if op == "!=":
        return norm_key(a) != norm_key(b)
    if is_number(a) and is_number(b):
        pass
    elif isinstance(a, str) and isinstance(b, str):
        pass
    else:
        return False
    if op == "<":
        return a < b
    if op == "<=":
        return a <= b
    if op == ">":
        return a > b
    return a >= b


def check_where_canon(ref, ctx):
    if ref[0] == CANON_TAG and any(c[0] not in (ctx.from_alias, OUTER_TAG) for c in ref[2]):
        fail("E_SEMANTIC",
             f"CANON.{ref[1]} cannot be used in WHERE: not all candidates reference '{ctx.from_alias}'")


def resolve_value(v, ctx, sources, in_where):
    if v[0] == "LIT":
        return v
    if v[0] == "REF":
        ref = ctx.ref(v[1])
        if in_where:
            check_where_canon(ref, ctx)
        return ("REF", ref)
    return ("SUB", analyze_sub(v, ctx, sources))


def analyze_sub(sub, ctx, sources):
    _, tree, text, kind = sub
    plan = analyze(*tree, sources=sources, parent=ctx)
    if plan["mode"] == "star" or plan["has_astar"] or len(plan["items"]) != 1:
        what = "Scalar subquery POCKET(...)" if kind == "scalar" else "Table subquery POCKET[...]"
        fail("E_SEMANTIC", f"{what} must select exactly one column: '{text}'")
    plan["kind"] = kind
    plan["text"] = text
    plan["cache"] = {}
    return plan


def resolve_where(node, ctx, sources):
    if node is None:
        return None
    kind = node[0]
    if kind in ("AND", "OR"):
        return (kind, resolve_where(node[1], ctx, sources), resolve_where(node[2], ctx, sources))
    if kind == "EXISTS":
        return ("EXISTS", analyze_sub(node[1], ctx, sources))
    if kind == "IN":
        return ("IN", resolve_value(node[1], ctx, sources, True), analyze_sub(node[2], ctx, sources))
    if kind in ("ANY", "ALL"):
        return (kind, resolve_value(node[1], ctx, sources, True), node[2],
                analyze_sub(node[3], ctx, sources))
    _, left, op, right = node
    return ("CMP", resolve_value(left, ctx, sources, True), op,
            resolve_value(right, ctx, sources, True))


def run_sub(plan, row):
    """Evaluate a subquery for the current row of its enclosing query."""
    level = plan["level"] - 1
    saved = ENV[:]
    del ENV[level:]
    ENV.append(row)
    try:
        # Type-exact key (keeps 1 and 1.0 apart, unlike norm_key).
        key = json.dumps([getv(row, r) for r in plan["outer"]], sort_keys=True)
        cache = plan["cache"]
        res = cache.get(key)
        if res is None:
            rows = execute(plan)
            vals = [next(iter(r.values())) for r in rows]
            if plan["kind"] == "scalar":
                if len(vals) > 1:
                    fail("E_RUNTIME",
                         f"Scalar subquery POCKET({plan['text']}) returned {len(vals)} rows")
                res = (vals[0] if vals else None,)
            else:
                res = (vals,)
            cache[key] = res
        return res[0]
    finally:
        ENV[:] = saved


def eval_value(v, row):
    if v[0] == "LIT":
        return v[1]
    if v[0] == "REF":
        return getv(row, v[1])
    return run_sub(v[1], row)


def evaluate_row(node, row):
    kind = node[0]
    if kind == "AND":
        return evaluate_row(node[1], row) and evaluate_row(node[2], row)
    if kind == "OR":
        return evaluate_row(node[1], row) or evaluate_row(node[2], row)
    if kind == "EXISTS":
        return len(run_sub(node[1], row)) > 0
    if kind == "IN":
        k = norm_key(eval_value(node[1], row))
        return any(norm_key(x) == k for x in run_sub(node[2], row))
    if kind == "ANY":
        x = eval_value(node[1], row)
        return any(general_compare(x, node[2], y) for y in run_sub(node[3], row))
    if kind == "ALL":
        x = eval_value(node[1], row)
        return all(general_compare(x, node[2], y) for y in run_sub(node[3], row))
    _, left, op, right = node
    if right[0] == "LIT" and left[0] != "LIT":
        return compare(eval_value(left, row), op, right[1])
    if left[0] == "LIT" and right[0] != "LIT":
        return compare(eval_value(right, row), FLIP[op], left[1])
    return general_compare(eval_value(left, row), op, eval_value(right, row))


def analyze(select, from_alias, where, conflates, group, gloss=None, sources=None, parent=None):
    """Validate the query semantically. Returns a plan dict."""
    if from_alias not in sources:
        fail("E_SEMANTIC", f"Unknown source alias '{from_alias}' (bind it with --source)")
    ctx = Ctx(from_alias, bool(conflates), parent)
    all_aliases = ctx.aliases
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
                if parts.outer:
                    refs.append(ctx.outer(parts))
                    continue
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
            elif lr[0] == rr[0] and lr[0] != OUTER_TAG:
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
        elif it[0] == "LIT":
            items.append(it)
        elif it[0] == "POCKET":
            items.append(("POCKET", analyze_sub(it[1], ctx, sources), it[2]))
        else:
            _, func, parts, key = it
            items.append(("AGG", func, None if parts is None else ctx.ref(parts), key))

    grefs = None
    if group is not None:
        gtexts = set()
        gseen = set()
        gref_list = []
        for g in group:
            key = ".".join(g)
            r = ctx.ref(g)
            if key in gtexts or r in gseen:
                fail("E_SEMANTIC", f"Duplicate field in GROUP BY: '{key}'")
            gtexts.add(key)
            gseen.add(r)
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
                if it[0] == "FIELD" and it[1][0] != OUTER_TAG and it[1] not in gset:
                    fail("E_SEMANTIC",
                         f"Field '{it[2]}' must appear in GROUP BY or be used in an aggregate function")
                if it[0] == "POCKET":
                    for r in it[1]["outer"]:
                        if r[1] == ctx.level and (r[2], r[3]) not in gset:
                            fail("E_SEMANTIC",
                                 f"Field '{r[2]}.{'.'.join(r[3])}' used in subquery '{it[2]}' "
                                 f"must appear in GROUP BY")
            mode = "agg"
    where_plan = resolve_where(where, ctx, sources)
    return {
        "mode": mode,
        "items": items,
        "has_astar": has_astar,
        "from": from_alias,
        "joins": joins,
        "where": where_plan,
        "group": grefs or [],
        "aliases": list(ctx.scope),
        "strict": [ref for ref in ctx.gloss.values()] if strict else [],
        "level": ctx.level,
        "outer": sorted(ctx.outer_refs, key=repr),
        "sources": sources,
    }


def join_side(ref, alias, prior):
    """Which side of a CONFLATE a reference belongs to: 'old', 'new' or 'mixed'."""
    if ref[0] == OUTER_TAG:
        return "old"
    if ref[0] == CANON_TAG:
        names = {c[0] for c in ref[2] if c[0] != OUTER_TAG}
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


def execute(plan):
    """Run an analysed query (top level or subquery) and return its output rows."""
    sources = plan["sources"]
    from_alias = plan["from"]
    rows = [{from_alias: rec} for rec in load_cached(sources[from_alias])]
    prior = [from_alias]
    for flavor, alias, conj in plan["joins"]:
        rows = conflate(rows, prior, flavor, alias, load_cached(sources[alias]), conj)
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
        cols = []  # (key, kind, payload)
        for it in items:
            if it[0] == "ASTAR":
                for k in top_level_keys(load_cached(sources[it[1]])):
                    cols.append((f"{it[1]}.{k}", "FIELD", (it[1], (k,))))
            else:
                cols.append((it[-1], it[0], it[1]))
        seen = set()
        for key, _, _ in cols:
            if key in seen:
                fail("E_SEMANTIC", f"duplicate output key '{key}'")
            seen.add(key)
        out = []
        for r in rows:
            o = {}
            for key, kind, payload in cols:
                if kind == "FIELD":
                    o[key] = getv(r, payload)
                elif kind == "LIT":
                    o[key] = payload
                else:
                    o[key] = run_sub(payload, r)
            out.append(o)
        return out

    agg_items = [it for it in items if it[0] == "AGG"]
    group = plan["group"]
    groups = {}
    order = []
    for r in rows:
        vals = [group_value(getv(r, g)) for g in group]
        key = tuple(norm_key(v) for v in vals)
        entry = groups.get(key)
        if entry is None:
            entry = (vals, [Agg(it[1], it[2]) for it in agg_items], r)
            groups[key] = entry
            order.append(key)
        for a in entry[1]:
            a.add(r)
    if not group and not order:
        aggs = [Agg(it[1], it[2]) for it in agg_items]
        null_row = {}
        if plan["level"] > 0 and plan["outer"]:
            # Correlated subqueries behave like a left-outer decorrelation: an
            # outer row without inner matches is aggregated over one null-extended
            # inner row (so COUNT(*) is 1, COUNT(field) 0, SUM/MIN/MAX null).
            null_row = {a: None for a in plan["aliases"]}
            for a in aggs:
                a.add(null_row)
        groups[()] = ([], aggs, null_row)
        order.append(())
    gindex = {g: i for i, g in enumerate(group)}
    out = []
    for key in order:
        vals, aggs, first = groups[key]
        row = {}
        ai = 0
        for it in items:
            if it[0] == "AGG":
                row[it[3]] = aggs[ai].result()
                ai += 1
            elif it[0] == "LIT":
                row[it[2]] = it[1]
            elif it[0] == "POCKET":
                row[it[2]] = run_sub(it[1], first)
            elif it[1] in gindex:
                row[it[2]] = vals[gindex[it[1]]]
            else:
                row[it[2]] = getv(first, it[1])
        out.append(row)
    return out


def run(sources, query):
    tree = Parser(query).parse()
    plan = analyze(*tree, sources=sources)
    # Load every bound source referenced anywhere before evaluating, so I/O
    # errors surface even when a subquery is never reached.
    for alias in plan_aliases(plan):
        load_cached(sources[alias])
    del ENV[:]
    return execute(plan)


def plan_aliases(plan, acc=None):
    acc = [] if acc is None else acc
    for a in plan["aliases"]:
        if a not in acc:
            acc.append(a)
    subs = [it[1] for it in plan["items"] if it[0] == "POCKET"]
    stack = [plan["where"]]
    while stack:
        n = stack.pop()
        if n is None:
            continue
        if n[0] in ("AND", "OR"):
            stack.extend([n[1], n[2]])
        elif n[0] == "EXISTS":
            subs.append(n[1])
        else:
            for part in n[1:]:
                if isinstance(part, dict):
                    subs.append(part)
                elif isinstance(part, tuple) and part and part[0] == "SUB":
                    subs.append(part[1])
    for s in subs:
        plan_aliases(s, acc)
    return acc


class _ArgParser(argparse.ArgumentParser):
    def error(self, message):
        raise LogQLError("UsageError", message)


ERROR_CODES = {
    "ParseError": "E_PARSE",
    "UsageError": "E_PARSE",
    "E_PARSE": "E_PARSE",
    "E_SEMANTIC": "E_SEMANTIC",
    "FileError": "E_IO",
    "JSONError": "E_IO",
    "E_IO": "E_IO",
    "E_RUNTIME": "E_RUNTIME",
}


def emit_error(kind, message):
    msg = message if message.startswith("LOGQL_ERROR: ") else "LOGQL_ERROR: " + message
    payload = {"error": msg, "code": ERROR_CODES.get(kind, "E_RUNTIME")}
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
    sys.setrecursionlimit(6000)
    sys.exit(main())
