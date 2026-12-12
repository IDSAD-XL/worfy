#!/usr/bin/env python3
"""LogQL Part 5: query NDJSON logs with a tiny SQL-like language
(GROUP BY / aggregates / CONFLATE joins / GLOSS canonical labels /
POCKET nested & correlated subqueries)."""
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
    "UsageError": "E_PARSE",
    "FileError": "E_IO",
    "InputError": "E_IO",
}


def fail(kind, message):
    raise LogQLError(kind, message)


CANON = "\x00CANON"  # marker used as the "alias" of canonical label references
UPTREE = "\x00UPTREE"  # marker heading parsed outer references
UP = "\x00UP"  # marker used as the "alias" of resolved outer references


def ref_text(parts):
    if parts and parts[0] == CANON:
        return "CANON." + parts[1]
    if parts and parts[0] == UPTREE:
        return "UPTREE." + ".".join(parts[1:])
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
        if c in "(),.*{}|[]":
            toks.append((c, c, start, c))
            i += 1
            continue
        fail("SyntaxError", f"unexpected character {c!r} at position {start}")
    toks.append(("EOF", None, n, "end of query"))
    return toks


# ------------------------------------------------------------------- parser

class Parser:
    def __init__(self, q):
        self.src = q
        self.toks = tokenize(q)
        self.i = 0

    def peek(self, offset=0):
        return self.toks[min(self.i + offset, len(self.toks) - 1)]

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
        t = self.peek(offset)
        if t[0] == "IDENT":
            return t[1].upper()
        return None

    def parse_alias_name(self, what):
        t = self.next()
        if t[0] != "IDENT":
            fail("SyntaxError", f"expected {what} at position {t[2]}, found {t[3]!r}")
        return t[1], t[2]

    def parse(self):
        q = self.parse_query()
        t = self.peek()
        if t[0] != "EOF":
            fail("SyntaxError", f"unexpected token {t[3]!r} at position {t[2]}")
        return q

    def parse_query(self):
        self.expect_kw("SELECT")
        items = self.parse_select_list()
        self.expect_kw("FROM")
        anchor = self.parse_alias_name("source alias")
        where = None
        gloss = None
        joins = []
        group = None
        while True:
            if self.is_kw("WHERE") and where is None:
                self.next()
                where = self.parse_or()
            elif self.peek_word() == "GLOSS" and gloss is None:
                self.next()
                gloss = self.parse_gloss()
            elif self.peek_word() == "CONFLATE":
                self.next()
                joins.append(self.parse_conflate())
            elif self.is_kw("GROUP") and group is None:
                self.next()
                self.expect_kw("BY")
                group = [self.parse_field_ref()]
                while self.peek()[0] == ",":
                    self.next()
                    group.append(self.parse_field_ref())
            else:
                break
        return {"items": items, "anchor": anchor, "where": where,
                "joins": joins, "group": group, "gloss": gloss}

    def parse_gloss(self):
        strict = False
        if self.peek_word() == "STRICT" and self.peek(1)[0] == "{":
            self.next()
            strict = True
        self.expect("{")
        decls = [self.parse_canon_decl()]
        while self.peek()[0] == ",":
            self.next()
            decls.append(self.parse_canon_decl())
        self.expect("}")
        return {"strict": strict, "decls": decls}

    def parse_conflate(self):
        flavor = "INNER"
        w = self.peek_word()
        if w == "INTERSECTING" and self.peek(1)[0] == "IDENT":
            self.next()
        elif w == "PRESERVING" and self.peek_word(1) in ("LEFT", "RIGHT", "BOTH"):
            self.next()
            flavor = self.next()[1].upper()
        elif w == "PRESERVING":
            t = self.peek(1)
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
        return (flavor, alias, conjs)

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
                and self.peek(1)[0] == "("):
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
        if (t[0] == "IDENT" and self.peek(1)[0] == "." and self.peek(2)[0] == "*"):
            if t[1].upper() in ("CANON", "UPTREE"):
                fail("SyntaxError", f"wildcard not allowed on {t[1]} at position {t[2]}")
            self.next()
            self.next()
            self.next()
            return ("ASTAR", t[1])
        val, text = self.parse_value_expr()
        name = self.parse_alias(text)
        return ("VAL", val, name)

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
        if t[1].upper() == "UPTREE" and self.peek()[0] == ".":
            self.next()
            a = self.next()
            if a[0] != "IDENT":
                fail("SyntaxError", f"expected source alias after UPTREE at position {a[2]}, found {a[3]!r}")
            parts = [UPTREE, a[1]]
            d = self.peek()
            if d[0] != ".":
                fail("SyntaxError", f"expected '.' after UPTREE.{a[1]} at position {d[2]}, found {d[3]!r}")
            while self.peek()[0] == ".":
                self.next()
                f = self.next()
                if f[0] not in ("IDENT", "KW"):
                    fail("SyntaxError", f"expected field name at position {f[2]}, found {f[3]!r}")
                parts.append(f[3])
            return tuple(parts)
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.next()
            # after a dot, any identifier-shaped word (even keyword-like) is a name
            if t[0] not in ("IDENT", "KW"):
                fail("SyntaxError", f"expected field name at position {t[2]}, found {t[3]!r}")
            parts.append(t[3])
        return tuple(parts)

    def is_pocket(self, bracket):
        return self.peek_word() == "POCKET" and self.peek(1)[0] == bracket

    def parse_subquery(self, open_, close):
        self.next()  # POCKET
        o = self.expect(open_)
        start = o[2] + 1
        q = self.parse_query()
        c = self.peek()
        if c[0] != close:
            fail("SyntaxError", f"expected {close!r} at position {c[2]}, found {c[3]!r}")
        self.next()
        return q, self.src[start:c[2]].strip()

    def parse_table_subexpr(self):
        if not self.is_pocket("["):
            t = self.peek()
            fail("SyntaxError", f"expected POCKET[<query>] at position {t[2]}, found {t[3]!r}")
        q, _ = self.parse_subquery("[", "]")
        return q

    def parse_value_expr(self):
        """Returns (value_ast, default_output_name)."""
        t = self.peek()
        if self.is_pocket("("):
            q, text = self.parse_subquery("(", ")")
            return ("SUB", q, text), text
        if self.is_pocket("["):
            fail("SyntaxError",
                 f"table subquery POCKET[...] at position {t[2]} is only allowed after "
                 "BEHOLDS, AMONGST, EITHERWISE or EVERYWISE")
        if t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            self.next()
            v = t[1]
            if t[0] == "KW":
                v = {"TRUE": True, "FALSE": False, "NULL": None}[t[1]]
            return ("LIT", v), t[3]
        parts = self.parse_field_ref()
        return ("REF", parts), ref_text(parts)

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
        if self.peek_word() == "BEHOLDS" and self.peek_word(1) == "POCKET":
            self.next()
            return ("EXISTS", self.parse_table_subexpr())
        left, _ = self.parse_value_expr()
        if self.peek_word() == "AMONGST":
            self.next()
            return ("IN", left, self.parse_table_subexpr())
        t = self.next()
        if t[0] != "OP":
            fail("SyntaxError", f"expected comparison operator at position {t[2]}, found {t[3]!r}")
        op = t[1]
        w = self.peek_word()
        if w in ("EITHERWISE", "EVERYWISE") and self.peek_word(1) == "POCKET":
            self.next()
            sub = self.parse_table_subexpr()
            return ("ANY" if w == "EITHERWISE" else "ALL", left, op, sub)
        right, _ = self.parse_value_expr()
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


def is_container(v):
    return isinstance(v, (dict, list))


def type_class(v):
    if v is None:
        return "z"
    if isinstance(v, bool):
        return "b"
    if is_number(v):
        return "n"
    if isinstance(v, str):
        return "s"
    if isinstance(v, list):
        return "a"
    return "o"


def compare(left, op, right):
    if op == "=":
        return deep_key(left) == deep_key(right)
    if op == "!=":
        if right is None:
            return left is not None and not is_container(left)
        if left is None:
            return False
        if type_class(left) != type_class(right):
            return False
        return deep_key(left) != deep_key(right)
    # ordered operators: numbers with numbers, strings with strings
    if is_number(left) and is_number(right):
        pass
    elif isinstance(left, str) and isinstance(right, str):
        pass
    else:
        return False
    if op == "<":
        return left < right
    if op == "<=":
        return left <= right
    if op == ">":
        return left > right
    if op == ">=":
        return left >= right
    return False


class Ctx:
    """Execution context of one query invocation: its plan plus the chain of
    enclosing rows (env[-1] is the immediately enclosing query's row)."""

    def __init__(self, plan, env):
        self.plan = plan
        self.env = env
        self.decls = plan["canon"]
        self.strict = plan["strict"]

    def canon(self, row, name):
        cands, default = self.decls[name]
        if not self.strict:
            for c in cands:
                v = self.getv(row, c)
                if v is not None:
                    return v
            return default
        first = None
        found = False
        for c in cands:
            v = self.getv(row, c)
            if v is None:
                continue
            if not found:
                first, found = v, True
            elif deep_key(v) != deep_key(first):
                fail("RuntimeError", f"conflict in CANON.{name}")
        return first if found else default

    def getv(self, row, ref):
        alias, path = ref
        if alias == CANON:
            return self.canon(row, path)
        if alias == UP:
            k, a, p = path
            rec = self.env[-k].get(a)
            path = p
        else:
            rec = row.get(alias)
        if rec is None:
            return None
        if not path:
            return rec
        return resolve(rec, path)

    def value(self, v, row):
        kind = v[0]
        if kind == "REF":
            return self.getv(row, v[1])
        if kind == "LIT":
            return v[1]
        vals = run_sub(v[1], self.env + [row])
        if not vals:
            return None
        if len(vals) > 1:
            fail("RuntimeError",
                 f"scalar subquery POCKET({v[1]['text']}) returned {len(vals)} rows")
        return vals[0]

    def test(self, e, row):
        kind = e[0]
        if kind == "AND":
            return self.test(e[1], row) and self.test(e[2], row)
        if kind == "OR":
            return self.test(e[1], row) or self.test(e[2], row)
        if kind == "CMP":
            return compare(self.value(e[1], row), e[2], self.value(e[3], row))
        if kind == "EXISTS":
            return len(run_sub(e[1], self.env + [row])) > 0
        if kind == "IN":
            v = deep_key(self.value(e[1], row))
            return any(deep_key(x) == v for x in run_sub(e[2], self.env + [row]))
        if kind == "ANY":
            v = self.value(e[1], row)
            return any(compare(v, e[2], x) for x in run_sub(e[3], self.env + [row]))
        if kind == "ALL":
            v = self.value(e[1], row)
            return all(compare(v, e[2], x) for x in run_sub(e[3], self.env + [row]))
        fail("RuntimeError", f"unknown expression {kind}")


def run_sub(plan, env):
    key = tuple(id(env[-k].get(a)) for k, a in plan["uses_sorted"])
    cache = plan["cache"]
    if key in cache:
        return cache[key]
    rows = execute(plan, env)
    vals = []
    for r in rows:
        if len(r) != 1:
            fail("SemanticError",
                 f"subquery '{plan['text']}' must produce exactly one column")
        vals.append(next(iter(r.values())))
    cache[key] = vals
    return vals


# ---------------------------------------------------------------------- I/O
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

    def add(self, rec, getv):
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


USED_ALIASES = []  # every source alias referenced anywhere (load order)


def analyze(q, sources, parent=None, mode=None, text=None):
    """Semantic analysis. Returns a plan dict with resolved references.
    parent: enclosing scope (for UPTREE); mode: None/'scalar'/'table'."""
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
    for a in aliases:
        if a not in USED_ALIASES:
            USED_ALIASES.append(a)
    all_scope = set(aliases)
    scope = {"aliases": all_scope, "parent": parent}
    uses = set()  # (levels_up, alias) referenced outside this query

    if mode is not None:
        if len(items) != 1 or items[0][0] in ("STAR", "ASTAR"):
            kind = "POCKET(...)" if mode == "scalar" else "POCKET[...]"
            fail("SemanticError",
                 f"subquery in {kind} must select exactly one column")

    def outer_ref(parts):
        alias = parts[1]
        s, k = parent, 1
        while s is not None and alias not in s["aliases"]:
            s, k = s["parent"], k + 1
        if s is None:
            fail("SemanticError",
                 f"'{ref_text(parts)}': alias '{alias}' is not bound in any enclosing query")
        uses.add((k, alias))
        return (UP, (k, alias, tuple(parts[2:])))

    # GLOSS declarations (local to this query)
    canon_decls = {}
    canon_aliases = {}
    strict = False
    gloss = q.get("gloss")
    if gloss is not None:
        strict = gloss["strict"]
        for name, pos, cands, default in gloss["decls"]:
            if name in canon_decls:
                fail("SemanticError", f"CANON.{name} redeclared at position {pos}")
            rc = []
            local = set()
            for parts in cands:
                if parts[0] == UPTREE:
                    rc.append(outer_ref(parts))
                    continue
                if parts[0] not in all_scope:
                    fail("SemanticError",
                         f"unknown source alias '{parts[0]}' in GLOSS candidate '{ref_text(parts)}'")
                rc.append((parts[0], tuple(parts[1:])))
                local.add(parts[0])
            canon_decls[name] = (rc, default)
            canon_aliases[name] = local

    def ref(parts, lscope=all_scope):
        text = ref_text(parts)
        if parts[0] == UPTREE:
            return outer_ref(parts)
        if parts[0] == CANON:
            if parts[1] not in canon_decls:
                fail("SemanticError", f"undeclared canonical label '{text}'")
            return (CANON, parts[1])
        if has_conflate:
            if len(parts) < 2:
                fail("SemanticError",
                     f"field reference '{text}' must be qualified with a source alias")
            if parts[0] not in lscope:
                if parts[0] in all_scope:
                    fail("SemanticError",
                         f"source alias '{parts[0]}' is not available in this context")
                fail("SemanticError", f"unknown source alias '{parts[0]}' in '{text}'")
            return (parts[0], tuple(parts[1:]))
        if len(parts) >= 2 and parts[0] == anchor:
            return (anchor, tuple(parts[1:]))
        return (anchor, tuple(parts))

    def ref_aliases(r):
        if r[0] == CANON:
            return set(canon_aliases[r[1]])
        if r[0] == UP:
            return set()
        return {r[0]}

    def sub(subq, smode, stext):
        p = analyze(subq, sources, scope, smode, stext)
        als = set()
        for k, a in p["uses"]:
            if k == 1:
                als.add(a)
            else:
                uses.add((k - 1, a))
        return p, als

    def conv_value(v, in_where):
        if v[0] == "LIT":
            return v, set()
        if v[0] == "SUB":
            p, als = sub(v[1], "scalar", v[2])
            return ("SUB", p), als
        r = ref(v[1])
        if in_where and r[0] == CANON and not canon_aliases[r[1]] <= {anchor}:
            fail("SemanticError",
                 f"CANON.{r[1]} cannot be used in WHERE: its candidates must all reference '{anchor}'")
        return ("REF", r), ref_aliases(r)

    def conv_bool(e):
        k = e[0]
        if k in ("AND", "OR"):
            l, la = conv_bool(e[1])
            r, ra = conv_bool(e[2])
            return (k, l, r), la | ra
        if k == "CMP":
            l, la = conv_value(e[1], True)
            r, ra = conv_value(e[3], True)
            return ("CMP", l, e[2], r), la | ra
        if k == "EXISTS":
            p, als = sub(e[1], "table", None)
            return ("EXISTS", p), als
        if k == "IN":
            l, la = conv_value(e[1], True)
            p, als = sub(e[2], "table", None)
            return ("IN", l, p), la | als
        # ANY / ALL
        l, la = conv_value(e[1], True)
        p, als = sub(e[3], "table", None)
        return (k, l, e[2], p), la | als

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
            v, _ = conv_value(it[1], False)
            ritems.append(("VAL", v, it[2]))

    names = set()
    for it in ritems:
        if it[0] in ("VAL", "AGG"):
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
            if (it[0] == "VAL" and it[1][0] == "REF" and it[1][1][0] != UP
                    and it[1][1] not in gset):
                fail("SemanticError",
                     f"field '{it[2]}' must appear in GROUP BY or be used in an aggregate")

    # join predicates
    rjoins = []
    jscope = {anchor}
    for flavor, (alias, _), conjs in joins:
        jscope = jscope | {alias}
        keyed = []   # (left_ref, right_ref): left evaluated on prior row, right on new record
        filt = []    # (ref1, ref2) both evaluated on the prior row
        rfilt = []   # (ref1, ref2) both evaluated on the new record

        def side(r):
            if r[0] == UP:
                return "L"
            if r[0] == CANON:
                als = canon_aliases[r[1]]
                if als == {alias}:
                    return "R"
                if alias not in als:
                    return "L"
                return None
            return "R" if r[0] == alias else "L"

        for l, r in conjs:
            lr = ref(l, jscope)
            rr = ref(r, jscope)
            if (lr[0] not in (CANON, UP) and rr[0] not in (CANON, UP)
                    and lr[0] == rr[0]):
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
        rwhere, wal = conv_bool(q["where"])
        if wal <= {anchor}:
            pre_where, rwhere = rwhere, None

    return {"items": ritems, "anchor": anchor, "aliases": aliases,
            "joins": rjoins, "pre_where": pre_where, "post_where": rwhere,
            "group": rgroup, "is_agg": has_agg, "canon": canon_decls,
            "strict": strict, "uses": uses, "uses_sorted": sorted(uses),
            "cache": {}, "text": text}


def do_join(left_rows, right_recs, alias, flavor, keyed, filt, rfilt, prior, getv):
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


DATA = {}


def execute(plan, env):
    ctx = Ctx(plan, env)
    items = plan["items"]
    # expand alias.* using top-level keys in first-appearance order
    cols = []
    names = set()
    for it in items:
        if it[0] == "ASTAR":
            keys = {}
            for rec in DATA[it[1]]:
                for k in rec:
                    if k not in keys:
                        keys[k] = None
            for k in keys:
                name = f"{it[1]}.{k}"
                if name in names:
                    fail("SemanticError", f"duplicate output key '{name}'")
                names.add(name)
                cols.append(("COL", it[1], k, name))
        elif it[0] == "VAL":
            if it[2] in names:
                fail("SemanticError", f"duplicate output key '{it[2]}'")
            names.add(it[2])
            cols.append(it)
        else:
            cols.append(it)

    anchor = plan["anchor"]
    rows = [{anchor: rec} for rec in DATA[anchor]]
    if plan["pre_where"] is not None:
        rows = [r for r in rows if ctx.test(plan["pre_where"], r)]
    prior = [anchor]
    for flavor, alias, keyed, filt, rfilt in plan["joins"]:
        rows = do_join(rows, DATA[alias], alias, flavor, keyed, filt, rfilt, prior, ctx.getv)
        prior.append(alias)
    if plan["post_where"] is not None:
        rows = [r for r in rows if ctx.test(plan["post_where"], r)]
    if ctx.strict:
        for row in rows:
            for name in ctx.decls:
                ctx.canon(row, name)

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
                    out[c[2]] = ctx.value(c[1], row)
            result.append(out)
        return result

    group = plan["group"] or []
    groups = {}
    order = []

    def new_state(row):
        gvals = {}
        for g in group:
            v = ctx.getv(row, g) if row is not None else None
            gvals[g] = None if isinstance(v, (dict, list)) else v
        aggs = [Agg(it[1], it[2]) if it[0] == "AGG" else None for it in items]
        return (gvals, aggs, row if row is not None else {})

    for row in rows:
        key = tuple(group_key(ctx.getv(row, g)) for g in group)
        st = groups.get(key)
        if st is None:
            st = new_state(row)
            groups[key] = st
            order.append(key)
        for a in st[1]:
            if a is not None:
                a.add(row, ctx.getv)
    if not group and not order:
        if plan["text"] is not None and plan["uses"]:
            # Correlated scalar subquery over no matching rows: aggregates see
            # one all-null row (spec examples 1 & 4: COUNT(*) yields 1).
            null_row = {a: None for a in plan["aliases"]}
            st = new_state(null_row)
            for a in st[1]:
                if a is not None:
                    a.add(null_row, ctx.getv)
            groups[()] = st
        else:
            groups[()] = new_state(None)
        order.append(())
    for key in order:
        gvals, aggs, first = groups[key]
        out = {}
        for it, a in zip(items, aggs):
            if it[0] == "AGG":
                out[it[3]] = a.result()
            elif it[1][0] == "REF" and it[1][1] in gvals:
                out[it[2]] = gvals[it[1][1]]
            else:
                out[it[2]] = ctx.value(it[1], first)
        result.append(out)
    return result


def run(sources, query, output):
    q = Parser(query).parse()
    del USED_ALIASES[:]
    plan = analyze(q, sources)
    DATA.clear()
    for alias in USED_ALIASES:
        if alias not in DATA:
            DATA[alias] = read_records(sources[alias])
    result = execute(plan, [])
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
               "code": ERROR_CODES.get(e.kind, "E_RUNTIME")}
    except RecursionError:
        err = {"error": "LOGQL_ERROR: query nesting too deep", "code": "E_PARSE"}
    except Exception as e:  # defensive: never emit a traceback
        err = {"error": f"LOGQL_ERROR: {e}", "code": "E_RUNTIME"}
    sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
    sys.stderr.flush()
    return 1


if __name__ == "__main__":
    sys.exit(main())
