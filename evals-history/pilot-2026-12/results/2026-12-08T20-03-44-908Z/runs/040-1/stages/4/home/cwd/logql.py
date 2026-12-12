#!/usr/bin/env python3
"""LogQL Part 4: query NDJSON logs with a tiny SQL-like language
(GROUP BY / aggregates / CONFLATE joins / GLOSS canonical labels)."""
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL", "AS", "GROUP", "BY"}
AGG_FUNCS = {"COUNT", "SUM", "AVG", "AVERAGE", "MIN", "MAX", "UNIQUE"}
OPS = {"=", "!=", "<", "<=", ">", ">="}


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


ERROR_CODES = {
    "SyntaxError": "E_PARSE",
    "RuntimeError": "E_RUNTIME",
    "SemanticError": "E_SEMANTIC",
    "UnknownTable": "E_SEMANTIC",
    "UsageError": "E_USAGE",
    "FileError": "E_IO",
    "InputError": "E_INPUT",
}


def fail(kind, message):
    raise LogQLError(kind, message)


CANON = "\x00CANON"  # marker used as the "alias" of canonical label references


def ref_text(parts):
    if parts and parts[0] == CANON:
        return "CANON." + parts[1]
    return ".".join(parts)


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
        if c == ":":
            if i + 1 < n and q[i + 1] == "=":
                toks.append((":=", ":=", start, ":="))
                i += 2
                continue
            fail("SyntaxError", f"unexpected character ':' at position {start}")
        if c in "(),.*{}|":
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

    def peek_word(self, offset=0):
        t = self.toks[min(self.i + offset, len(self.toks) - 1)]
        if t[0] == "IDENT":
            return t[1].upper()
        return None

    def parse_alias_name(self, what):
        t = self.next()
        if t[0] != "IDENT":
            fail("SyntaxError", f"expected {what} at position {t[2]}, found {t[3]!r}")
        return t[1], t[2]

    def parse_query(self):
        self.expect_kw("SELECT")
        items = self.parse_select_list()
        self.expect_kw("FROM")
        anchor = self.parse_alias_name("source alias")
        where = None
        if self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
        gloss = None
        if self.peek_word() == "GLOSS":
            self.next()
            strict = False
            if self.peek_word() == "STRICT" and self.toks[self.i + 1][0] == "{":
                self.next()
                strict = True
            self.expect("{")
            decls = [self.parse_canon_decl()]
            while self.peek()[0] == ",":
                self.next()
                decls.append(self.parse_canon_decl())
            self.expect("}")
            gloss = {"strict": strict, "decls": decls}
        joins = []
        while self.peek_word() == "CONFLATE":
            self.next()
            flavor = "INNER"
            w = self.peek_word()
            if w == "INTERSECTING" and self.toks[self.i + 1][0] == "IDENT":
                self.next()
            elif w == "PRESERVING" and self.peek_word(1) in ("LEFT", "RIGHT", "BOTH"):
                self.next()
                flavor = self.next()[1].upper()
            elif w == "PRESERVING":
                t = self.toks[self.i + 1]
                fail("SyntaxError",
                     f"expected LEFT, RIGHT or BOTH at position {t[2]}, found {t[3]!r}")
            alias = self.parse_alias_name("source alias")
            t = self.next()
            if not (t[0] == "IDENT" and t[1].upper() == "UPON"):
                fail("SyntaxError", f"expected UPON at position {t[2]}, found {t[3]!r}")
            conjs = [self.parse_join_conjunct()]
            while self.is_kw("AND"):
                self.next()
                conjs.append(self.parse_join_conjunct())
            joins.append((flavor, alias, conjs))
        group = None
        if self.is_kw("GROUP"):
            self.next()
            self.expect_kw("BY")
            group = [self.parse_field_ref()]
            while self.peek()[0] == ",":
                self.next()
                group.append(self.parse_field_ref())
        t = self.peek()
        if t[0] != "EOF":
            fail("SyntaxError", f"unexpected token {t[3]!r} at position {t[2]}")
        return {"items": items, "anchor": anchor, "where": where,
                "joins": joins, "group": group, "gloss": gloss}

    def parse_canon_decl(self):
        t = self.next()
        if t[0] != "IDENT":
            fail("SyntaxError", f"expected canonical label name at position {t[2]}, found {t[3]!r}")
        name = t[1]
        self.expect(":=")
        cands = [self.parse_canon_source()]
        while self.peek()[0] == "|":
            self.next()
            cands.append(self.parse_canon_source())
        default = None
        if self.peek_word() == "DEFAULT":
            self.next()
            default = self.parse_literal()
        return (name, t[2], cands, default)

    def parse_canon_source(self):
        t = self.peek()
        parts = self.parse_field_ref()
        if parts[0] == CANON:
            fail("SyntaxError", f"CANON reference not allowed as a GLOSS candidate at position {t[2]}")
        if len(parts) < 2:
            fail("SyntaxError",
                 f"GLOSS candidate '{parts[0]}' at position {t[2]} must be qualified with a source alias")
        return parts

    def parse_join_conjunct(self):
        left = self.parse_field_ref()
        t = self.next()
        if t[0] != "OP" or t[1] != "=":
            fail("SyntaxError", f"expected '=' at position {t[2]}, found {t[3]!r}")
        right = self.parse_field_ref()
        return (left, right)

    def parse_select_list(self):
        # returns list of items; "*" item is ("STAR",)
        items = [self.parse_select_item()]
        while self.peek()[0] == ",":
            self.next()
            items.append(self.parse_select_item())
        return items

    def parse_select_item(self):
        t = self.peek()
        if t[0] == "*":
            self.next()
            return ("STAR",)
        if (t[0] == "IDENT" and t[1].upper() in AGG_FUNCS
                and self.toks[self.i + 1][0] == "("):
            self.next()
            self.next()
            func = t[1].upper()
            if func == "AVERAGE":
                func = "AVG"
            if self.peek()[0] == "*":
                star = self.next()
                if func != "COUNT":
                    fail("SyntaxError", f"'*' is only allowed in COUNT(*) at position {star[2]}")
                arg = None
            else:
                arg = self.parse_field_ref()
            self.expect(")")
            name = f"{func}({'*' if arg is None else ref_text(arg)})"
            name = self.parse_alias(name)
            return ("AGG", func, arg, name)
        if (t[0] == "IDENT" and self.toks[self.i + 1][0] == "."
                and self.toks[self.i + 2][0] == "*"):
            if t[1].upper() == "CANON":
                fail("SyntaxError", f"wildcard not allowed on CANON at position {t[2]}")
            self.next()
            self.next()
            self.next()
            return ("ASTAR", t[1])
        field = self.parse_field_ref()
        name = self.parse_alias(ref_text(field))
        return ("FIELD", field, name)

    def parse_alias(self, default):
        if self.is_kw("AS"):
            self.next()
            t = self.next()
            if t[0] != "IDENT":
                fail("SyntaxError", f"expected alias name at position {t[2]}, found {t[3]!r}")
            return t[1]
        return default

    def parse_field_ref(self):
        t = self.next()
        if t[0] != "IDENT":
            fail("SyntaxError", f"expected field name at position {t[2]}, found {t[3]!r}")
        if t[1].upper() == "CANON" and self.peek()[0] == ".":
            self.next()
            n = self.next()
            if n[0] == "*":
                fail("SyntaxError", f"wildcard not allowed on CANON at position {n[2]}")
            if n[0] != "IDENT":
                fail("SyntaxError", f"expected canonical label name at position {n[2]}, found {n[3]!r}")
            if self.peek()[0] == ".":
                d = self.peek()
                fail("SyntaxError", f"unexpected '.' after CANON.{n[1]} at position {d[2]}")
            return (CANON, n[1])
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


# name -> (list of (alias, path) candidate refs, default); populated by analyze()
CANON_DECLS = {}
CANON_STRICT = [False]


def eval_canon(row, name):
    cands, default = CANON_DECLS[name]
    if not CANON_STRICT[0]:
        for c in cands:
            v = getv(row, c)
            if v is not None:
                return v
        return default
    first = None
    found = False
    for c in cands:
        v = getv(row, c)
        if v is None:
            continue
        if not found:
            first, found = v, True
        elif deep_key(v) != deep_key(first):
            fail("RuntimeError", f"conflict in CANON.{name}")
    return first if found else default


def getv(row, ref):
    """row: dict alias -> record (or None); ref: (alias, path) or (CANON, name)."""
    alias, path = ref
    if alias == CANON:
        return eval_canon(row, path)
    rec = row.get(alias)
    if rec is None:
        return None
    if not path:
        return rec
    return resolve(rec, path)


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
    return compare(getv(record, field), op, lit)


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


def group_key(v):
    if isinstance(v, bool):
        return ("b", v)
    if is_number(v):
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    return ("z", None)  # null, missing, arrays, objects


def deep_key(v):
    if isinstance(v, bool):
        return ("b", v)
    if is_number(v):
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    if v is None:
        return ("z",)
    if isinstance(v, list):
        return ("a", tuple(deep_key(x) for x in v))
    if isinstance(v, dict):
        return ("o", tuple(sorted((k, deep_key(x)) for k, x in v.items())))
    return ("?", repr(v))


class Agg:
    __slots__ = ("func", "arg", "count", "total", "has_num", "best_num",
                 "best_str", "has_str", "seen", "values")

    def __init__(self, func, arg):
        self.func = func
        self.arg = arg
        self.count = 0
        self.total = 0
        self.has_num = False
        self.best_num = None
        self.has_str = False
        self.best_str = None
        if func == "UNIQUE":
            self.seen = set()
            self.values = []

    def add(self, rec):
        func = self.func
        if func == "COUNT":
            if self.arg is None or getv(rec, self.arg) is not None:
                self.count += 1
            return
        v = getv(rec, self.arg)
        if func in ("SUM", "AVG"):
            if is_number(v):
                self.total += v
                self.count += 1
        elif func in ("MIN", "MAX"):
            if is_number(v):
                if not self.has_num:
                    self.has_num = True
                    self.best_num = v
                elif (v < self.best_num) if func == "MIN" else (v > self.best_num):
                    self.best_num = v
            elif isinstance(v, str) and not self.has_num:
                if not self.has_str:
                    self.has_str = True
                    self.best_str = v
                elif (v < self.best_str) if func == "MIN" else (v > self.best_str):
                    self.best_str = v
        elif func == "UNIQUE":
            k = deep_key(v)
            if k not in self.seen:
                self.seen.add(k)
                self.values.append(v)

    def result(self):
        func = self.func
        if func == "COUNT":
            return self.count
        if func == "SUM":
            return self.total if self.count else None
        if func == "AVG":
            return self.total / self.count if self.count else None
        if func in ("MIN", "MAX"):
            if self.has_num:
                return self.best_num
            if self.has_str:
                return self.best_str
            return None
        if func == "UNIQUE":
            return self.values
        return None


def analyze(q, sources):
    """Semantic analysis. Returns a plan dict with resolved field references."""
    items = q["items"]
    anchor, apos = q["anchor"]
    joins = q["joins"]
    group = q["group"]
    has_conflate = bool(joins)

    if anchor not in sources:
        fail("UnknownTable", f"unknown source alias '{anchor}' at position {apos}")
    aliases = [anchor]
    for _, (alias, pos), _ in joins:
        if alias not in sources:
            fail("UnknownTable", f"unknown source alias '{alias}' at position {pos}")
        if alias in aliases:
            fail("SemanticError", f"source alias '{alias}' used more than once")
        aliases.append(alias)
    all_scope = set(aliases)

    # GLOSS declarations
    CANON_DECLS.clear()
    CANON_STRICT[0] = False
    canon_aliases = {}
    gloss = q.get("gloss")
    if gloss is not None:
        CANON_STRICT[0] = gloss["strict"]
        for name, pos, cands, default in gloss["decls"]:
            if name in CANON_DECLS:
                fail("SemanticError", f"CANON.{name} redeclared at position {pos}")
            rc = []
            for parts in cands:
                if parts[0] not in all_scope:
                    fail("SemanticError",
                         f"unknown source alias '{parts[0]}' in GLOSS candidate '{ref_text(parts)}'")
                rc.append((parts[0], tuple(parts[1:])))
            CANON_DECLS[name] = (rc, default)
            canon_aliases[name] = {c[0] for c in rc}

    def ref(parts, scope=all_scope):
        text = ref_text(parts)
        if parts[0] == CANON:
            if parts[1] not in CANON_DECLS:
                fail("SemanticError", f"undeclared canonical label '{text}'")
            return (CANON, parts[1])
        if has_conflate:
            if len(parts) < 2:
                fail("SemanticError",
                     f"field reference '{text}' must be qualified with a source alias")
            if parts[0] not in scope:
                if parts[0] in all_scope:
                    fail("SemanticError",
                         f"source alias '{parts[0]}' is not available in this context")
                fail("SemanticError", f"unknown source alias '{parts[0]}' in '{text}'")
            return (parts[0], tuple(parts[1:]))
        if len(parts) >= 2 and parts[0] == anchor:
            return (anchor, tuple(parts[1:]))
        return (anchor, tuple(parts))

    def conv_expr(e):
        if e[0] in ("AND", "OR"):
            return (e[0], conv_expr(e[1]), conv_expr(e[2]))
        _, field, op, lit = e
        r = ref(field)
        if r[0] == CANON and canon_aliases[r[1]] != {anchor}:
            fail("SemanticError",
                 f"CANON.{r[1]} cannot be used in WHERE: its candidates must all reference '{anchor}'")
        return ("CMP", r, op, lit)

    def expr_aliases(e, acc):
        if e[0] in ("AND", "OR"):
            expr_aliases(e[1], acc)
            expr_aliases(e[2], acc)
        elif e[1][0] == CANON:
            acc |= canon_aliases[e[1][1]]
        else:
            acc.add(e[1][0])
        return acc

    # select items
    has_agg = any(it[0] == "AGG" for it in items)
    has_star = any(it[0] == "STAR" for it in items)
    has_astar = any(it[0] == "ASTAR" for it in items)
    if has_star:
        if has_conflate:
            fail("SemanticError", "SELECT * is not allowed with CONFLATE; use <alias>.*")
        if has_agg:
            fail("SemanticError", "SELECT * cannot be combined with aggregate functions")
        if len(items) != 1:
            fail("SyntaxError", "SELECT * cannot be combined with other select items")
    if has_astar and has_agg:
        fail("SemanticError", "<alias>.* cannot be combined with aggregate functions")

    ritems = []
    for it in items:
        if it[0] == "STAR":
            ritems.append(("STAR",))
        elif it[0] == "ASTAR":
            if it[1] not in all_scope:
                fail("SemanticError", f"unknown source alias '{it[1]}' in '{it[1]}.*'")
            ritems.append(("ASTAR", it[1]))
        elif it[0] == "AGG":
            arg = None if it[2] is None else ref(it[2])
            ritems.append(("AGG", it[1], arg, it[3]))
        else:
            ritems.append(("FIELD", ref(it[1]), it[2]))

    # static duplicate output keys (alias.* checked after loading)
    names = set()
    for it in ritems:
        if it[0] in ("FIELD", "AGG"):
            name = it[-1]
            if name in names:
                fail("SemanticError", f"duplicate output key '{name}'")
            names.add(name)

    rgroup = None
    if group is not None:
        rgroup = []
        seen = set()
        for g in group:
            r = ref(g)
            if r in seen:
                fail("SemanticError", f"duplicate field in GROUP BY: '{ref_text(g)}'")
            seen.add(r)
            rgroup.append(r)

    if has_agg:
        gset = set(rgroup or ())
        for it in ritems:
            if it[0] == "FIELD" and it[1] not in gset:
                fail("SemanticError",
                     f"field '{it[2]}' must appear in GROUP BY or be used in an aggregate")

    # join predicates
    rjoins = []
    scope = {anchor}
    for flavor, (alias, _), conjs in joins:
        scope = scope | {alias}
        keyed = []   # (left_ref, right_ref): left evaluated on prior row, right on new record
        filt = []    # (ref1, ref2) both evaluated on the prior row
        rfilt = []   # (ref1, ref2) both evaluated on the new record

        def side(r):
            if r[0] == CANON:
                als = canon_aliases[r[1]]
                if als == {alias}:
                    return "R"
                if alias not in als:
                    return "L"
                return None
            return "R" if r[0] == alias else "L"

        for l, r in conjs:
            lr = ref(l, scope)
            rr = ref(r, scope)
            if lr[0] != CANON and rr[0] != CANON and lr[0] == rr[0]:
                fail("SemanticError",
                     f"UPON condition '{ref_text(l)} = {ref_text(r)}' must reference two different aliases")
            sl, sr = side(lr), side(rr)
            if sl is None and sr is None:
                sl, sr = "L", "R"
            elif sl is None:
                sl = "R" if sr == "L" else "L"
            elif sr is None:
                sr = "R" if sl == "L" else "L"
            if sl == "L" and sr == "R":
                keyed.append((lr, rr))
            elif sl == "R" and sr == "L":
                keyed.append((rr, lr))
            elif sl == "L":
                filt.append((lr, rr))
            else:
                rfilt.append((lr, rr))
        if flavor == "INNER" and any(l[0] == CANON or r[0] == CANON for l, r in conjs):
            # Spec (Part 4, example 4): INTERSECTING on a canonical label keeps
            # anchor rows whose label finds no partner (right side null).
            flavor = "LEFT"
        rjoins.append((flavor, alias, keyed, filt, rfilt))

    rwhere = None
    pre_where = None
    if q["where"] is not None:
        rwhere = conv_expr(q["where"])
        if expr_aliases(rwhere, set()) <= {anchor}:
            pre_where, rwhere = rwhere, None

    return {"items": ritems, "anchor": anchor, "aliases": aliases,
            "joins": rjoins, "pre_where": pre_where, "post_where": rwhere,
            "group": rgroup, "is_agg": has_agg}


def do_join(left_rows, right_recs, alias, flavor, keyed, filt, rfilt, prior):
    index = {}
    for j, r in enumerate(right_recs):
        row = {alias: r}
        if not all(deep_key(getv(row, a)) == deep_key(getv(row, b)) for a, b in rfilt):
            continue
        key = tuple(deep_key(getv(row, rr)) for _, rr in keyed)
        index.setdefault(key, []).append(j)

    matches = []
    for row in left_rows:
        ok = all(deep_key(getv(row, a)) == deep_key(getv(row, b)) for a, b in filt)
        if ok:
            key = tuple(deep_key(getv(row, lr)) for lr, _ in keyed)
            matches.append(index.get(key, ()))
        else:
            matches.append(())

    def merged(row, r):
        m = dict(row)
        m[alias] = r
        return m

    out = []
    if flavor in ("INNER", "LEFT"):
        for row, ms in zip(left_rows, matches):
            if ms:
                for j in ms:
                    out.append(merged(row, right_recs[j]))
            elif flavor == "LEFT":
                out.append(merged(row, None))
        return out

    matched_right = set()
    if flavor == "RIGHT":
        for row, ms in zip(left_rows, matches):
            for j in ms:
                matched_right.add(j)
                out.append(merged(row, right_recs[j]))
    else:  # BOTH
        pairs = []
        for i, ms in enumerate(matches):
            for j in ms:
                pairs.append((j, i))
                matched_right.add(j)
        pairs.sort()
        for j, i in pairs:
            out.append(merged(left_rows[i], right_recs[j]))
        for row, ms in zip(left_rows, matches):
            if not ms:
                out.append(merged(row, None))
    for j, r in enumerate(right_recs):
        if j not in matched_right:
            row = {a: None for a in prior}
            row[alias] = r
            out.append(row)
    return out


def run(sources, query, output):
    q = Parser(query).parse_query()
    plan = analyze(q, sources)
    data = {}
    for alias in plan["aliases"]:
        if alias not in data:
            data[alias] = read_records(sources[alias])

    items = plan["items"]
    # expand alias.* using top-level keys in first-appearance order
    cols = []  # (kind, ...)
    names = set()
    for it in items:
        if it[0] == "ASTAR":
            keys = {}
            for rec in data[it[1]]:
                for k in rec:
                    if k not in keys:
                        keys[k] = None
            for k in keys:
                name = f"{it[1]}.{k}"
                if name in names:
                    fail("SemanticError", f"duplicate output key '{name}'")
                names.add(name)
                cols.append(("COL", it[1], k, name))
        elif it[0] == "FIELD":
            if it[2] in names:
                fail("SemanticError", f"duplicate output key '{it[2]}'")
            names.add(it[2])
            cols.append(it)
        else:
            cols.append(it)

    anchor = plan["anchor"]
    rows = [{anchor: rec} for rec in data[anchor]]
    if plan["pre_where"] is not None:
        rows = [r for r in rows if evaluate(plan["pre_where"], r)]
    prior = [anchor]
    for flavor, alias, keyed, filt, rfilt in plan["joins"]:
        rows = do_join(rows, data[alias], alias, flavor, keyed, filt, rfilt, prior)
        prior.append(alias)
    if plan["post_where"] is not None:
        rows = [r for r in rows if evaluate(plan["post_where"], r)]
    if CANON_STRICT[0]:
        for row in rows:
            for name in CANON_DECLS:
                eval_canon(row, name)

    result = []
    if not plan["is_agg"]:
        for row in rows:
            if cols[0][0] == "STAR":
                result.append(row[anchor])
                continue
            out = {}
            for c in cols:
                if c[0] == "COL":
                    rec = row.get(c[1])
                    out[c[3]] = rec.get(c[2]) if rec is not None else None
                else:
                    out[c[2]] = getv(row, c[1])
            result.append(out)
    else:
        group = plan["group"] or []
        groups = {}
        order = []

        def new_state(row):
            gvals = {}
            for g in group:
                v = getv(row, g) if row is not None else None
                gvals[g] = None if isinstance(v, (dict, list)) else v
            aggs = [Agg(it[1], it[2]) if it[0] == "AGG" else None for it in items]
            return (gvals, aggs)

        for row in rows:
            key = tuple(group_key(getv(row, g)) for g in group)
            st = groups.get(key)
            if st is None:
                st = new_state(row)
                groups[key] = st
                order.append(key)
            for a in st[1]:
                if a is not None:
                    a.add(row)
        if not group and not order:
            groups[()] = new_state(None)
            order.append(())
        for key in order:
            gvals, aggs = groups[key]
            out = {}
            for it, a in zip(items, aggs):
                if it[0] == "AGG":
                    out[it[3]] = a.result()
                else:
                    out[it[2]] = gvals[it[1]]
            result.append(out)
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


def _valid_ident(s):
    return bool(s) and is_ident_start(s[0]) and all(is_ident_char(c) for c in s)


def parse_args(argv):
    opts = {}
    sources = {}
    names = {"--log-file": "log_file", "--query": "query", "--output": "output",
             "--source": "source"}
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
        if key == "source":
            if "=" not in v:
                fail("UsageError", f"invalid --source value {v!r}: expected <alias>=<path>")
            alias, path = v.split("=", 1)
            alias = alias.strip()
            if not _valid_ident(alias) or path == "":
                fail("UsageError", f"invalid --source value {v!r}: expected <alias>=<path>")
            if alias in sources and sources[alias] != path:
                fail("SemanticError", f"conflicting bindings for source alias '{alias}'")
            sources[alias] = path
            continue
        if key in opts:
            fail("UsageError", f"duplicate argument: --{key.replace('_', '-')}")
        opts[key] = v
    if "log_file" in opts:
        if "logs" in sources and sources["logs"] != opts["log_file"]:
            fail("SemanticError", "conflicting bindings for source alias 'logs'")
        sources["logs"] = opts["log_file"]
    if "query" not in opts:
        fail("UsageError", "missing required argument --query")
    if not sources:
        fail("UsageError", "missing required argument --log-file or --source")
    return sources, opts["query"], opts.get("output")


def main(argv=None):
    if argv is None:
        argv = sys.argv[1:]
    try:
        sources, query, output = parse_args(argv)
        run(sources, query, output)
        return 0
    except LogQLError as e:
        err = {"error": f"LOGQL_ERROR: {e.message}",
               "code": ERROR_CODES.get(e.kind, "E_INTERNAL")}
    except RecursionError:
        err = {"error": "LOGQL_ERROR: query nesting too deep", "code": "E_PARSE"}
    except Exception as e:  # defensive: never emit a traceback
        err = {"error": f"LOGQL_ERROR: {e}", "code": "E_INTERNAL"}
    sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
    sys.stderr.flush()
    return 1


if __name__ == "__main__":
    sys.exit(main())
