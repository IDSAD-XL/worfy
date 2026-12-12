#!/usr/bin/env python3
"""LogQL Part 3: query (and conflate) NDJSON logs with a tiny SQL-like language."""
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = {"=", "!=", "<", "<=", ">", ">="}
AGG_FUNCS = {"COUNT": "COUNT", "SUM": "SUM", "AVG": "AVG", "AVERAGE": "AVG",
             "MIN": "MIN", "MAX": "MAX", "UNIQUE": "UNIQUE"}


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


def fail(kind, message):
    raise LogQLError(kind, message)


# ---------------------------------------------------------------- tokenizer

def tokenize(src):
    tokens = []  # (type, value, pos)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c.isspace():
            i += 1
            continue
        start = i
        if c.isascii() and (c.isalpha() or c == "_"):
            while i < n and src[i].isascii() and (src[i].isalnum() or src[i] == "_"):
                i += 1
            word = src[start:i]
            if word.upper() in KEYWORDS:
                tokens.append(("KW", word.upper(), start))
            else:
                tokens.append(("IDENT", word, start))
            continue
        if c == "-" or c.isdigit() and c.isascii():
            j = i
            if src[j] == "-":
                j += 1
            ds = j
            while j < n and src[j].isascii() and src[j].isdigit():
                j += 1
            int_part = src[ds:j]
            if not int_part:
                fail("syntax_error", f"invalid number at position {start}")
            if len(int_part) > 1 and int_part[0] == "0":
                fail("syntax_error", f"invalid number (leading zero) at position {start}")
            is_float = False
            if j < n and src[j] == ".":
                j += 1
                fs = j
                while j < n and src[j].isascii() and src[j].isdigit():
                    j += 1
                if j == fs:
                    fail("syntax_error", f"invalid number at position {start}")
                is_float = True
            if j < n and (src[j].isalnum() or src[j] in "_."):
                fail("syntax_error", f"invalid number at position {start}")
            text = src[start:j]
            value = float(text) if is_float else int(text)
            tokens.append(("NUMBER", value, start))
            i = j
            continue
        if c == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    fail("syntax_error", f"unterminated string starting at position {start}")
                ch = src[i]
                if ch == "\\":
                    if i + 1 >= n:
                        fail("syntax_error", f"unterminated string starting at position {start}")
                    nxt = src[i + 1]
                    if nxt not in ('"', "\\"):
                        fail("syntax_error", f"invalid escape sequence '\\{nxt}' at position {i}")
                    buf.append(nxt)
                    i += 2
                    continue
                if ch == '"':
                    i += 1
                    break
                buf.append(ch)
                i += 1
            tokens.append(("STRING", "".join(buf), start))
            continue
        two = src[i:i + 2]
        if two in ("!=", "<=", ">="):
            tokens.append(("OP", two, start))
            i += 2
            continue
        if c in "=<>":
            tokens.append(("OP", c, start))
            i += 1
            continue
        if c in ",.()*":
            tokens.append((c, c, start))
            i += 1
            continue
        fail("syntax_error", f"unexpected character {c!r} at position {start}")
    tokens.append(("EOF", None, n))
    return tokens


# ------------------------------------------------------------------ parser

class Parser:
    def __init__(self, tokens):
        self.toks = tokens
        self.i = 0

    def peek(self):
        return self.toks[self.i]

    def advance(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def describe(self, tok):
        if tok[0] == "EOF":
            return "end of query"
        return f"{tok[1]!r} at position {tok[2]}"

    def expect_kw(self, kw):
        t = self.peek()
        if t[0] == "KW" and t[1] == kw:
            return self.advance()
        fail("syntax_error", f"expected {kw}, got {self.describe(t)}")

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def is_word(self, word, offset=0):
        t = self.toks[min(self.i + offset, len(self.toks) - 1)]
        return t[0] == "IDENT" and t[1].upper() == word

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected table name, got {self.describe(t)}")
        self.advance()
        anchor = t[1]
        where = None
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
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
                    fail("syntax_error",
                         f"expected LEFT, RIGHT or BOTH after PRESERVING, got {self.describe(self.peek())}")
            t = self.peek()
            if t[0] != "IDENT":
                fail("syntax_error", f"expected alias after CONFLATE, got {self.describe(t)}")
            alias = self.advance()[1]
            if not self.is_word("UPON"):
                fail("syntax_error", f"expected UPON, got {self.describe(self.peek())}")
            self.advance()
            conj = [self.parse_join_conjunct()]
            while self.is_kw("AND"):
                self.advance()
                conj.append(self.parse_join_conjunct())
            conflates.append((flavor, alias, conj))
        group = None
        if self.is_word("GROUP"):
            self.advance()
            if not self.is_word("BY"):
                fail("syntax_error", f"expected BY, got {self.describe(self.peek())}")
            self.advance()
            group = [self.parse_field_ref()]
            while self.peek()[0] == ",":
                self.advance()
                group.append(self.parse_field_ref())
        t = self.peek()
        if t[0] != "EOF":
            fail("syntax_error", f"unexpected {self.describe(t)}")
        return select, anchor, where, conflates, group

    def parse_join_conjunct(self):
        left = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP" or t[1] != "=":
            fail("syntax_error", f"expected '=' in UPON predicate, got {self.describe(t)}")
        self.advance()
        right = self.parse_field_ref()
        return (left, right)

    def parse_select_list(self):
        items = [self.parse_select_item()]
        while self.peek()[0] == ",":
            self.advance()
            items.append(self.parse_select_item())
        return items

    def parse_alias(self):
        if self.is_word("AS"):
            self.advance()
            t = self.peek()
            if t[0] != "IDENT":
                fail("syntax_error", f"expected alias name after AS, got {self.describe(t)}")
            return self.advance()[1]
        return None

    def parse_select_item(self):
        t = self.peek()
        if t[0] == "*":
            self.advance()
            return ("star",)
        if (t[0] == "IDENT" and self.toks[self.i + 1][0] == "."
                and self.toks[min(self.i + 2, len(self.toks) - 1)][0] == "*"):
            self.advance()
            self.advance()
            self.advance()
            return ("astar", t[1])
        if t[0] == "IDENT" and self.toks[self.i + 1][0] == "(":
            fname = t[1].upper()
            if fname not in AGG_FUNCS:
                fail("syntax_error", f"unknown function {t[1]!r} at position {t[2]}")
            self.advance()
            self.advance()
            if self.peek()[0] == "*":
                if fname != "COUNT":
                    fail("syntax_error", f"{fname}(*) is not allowed; only COUNT(*)")
                self.advance()
                arg = None
            else:
                arg = self.parse_field_ref()
            t = self.peek()
            if t[0] != ")":
                fail("syntax_error", f"expected ')', got {self.describe(t)}")
            self.advance()
            canon = AGG_FUNCS[fname]
            default = f"{canon}(" + ("*" if arg is None else ".".join(arg)) + ")"
            alias = self.parse_alias()
            return ("agg", canon, arg, alias or default, alias is not None)
        field = self.parse_field_ref()
        alias = self.parse_alias()
        return ("field", field, alias or ".".join(field), alias is not None)

    def parse_field_ref(self):
        t = self.peek()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected field name, got {self.describe(t)}")
        parts = [self.advance()[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            if t[0] != "IDENT":
                fail("syntax_error", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(self.advance()[1])
        return tuple(parts)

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
            t = self.peek()
            if t[0] != ")":
                fail("syntax_error", f"expected ')', got {self.describe(t)}")
            self.advance()
            return e
        field = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP":
            fail("syntax_error", f"expected comparison operator, got {self.describe(t)}")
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
        fail("syntax_error", f"expected literal, got {self.describe(t)}")


# --------------------------------------------------------------- evaluator

_MISSING = object()


def resolve(record, path):
    cur = record
    for part in path:
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def kind(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "string"
    return "complex"


def compare(value, op, lit):
    vk, lk = kind(value), kind(lit)
    if lk == "null":
        if op == "=":
            return vk == "null"
        if op == "!=":
            return vk in ("bool", "number", "string")
        return False
    if vk != lk:
        return False
    if vk == "bool":
        if op == "=":
            return value == lit
        if op == "!=":
            return value != lit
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
    tag = expr[0]
    if tag == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    if tag == "OR":
        return evaluate(expr[1], record) or evaluate(expr[2], record)
    _, field, op, lit = expr
    return compare(resolve(record, field), op, lit)


# --------------------------------------------------------------------- CLI

def parse_args(argv):
    opts = {"sources": []}
    allowed = {"--log-file": "log_file", "--query": "query", "--output": "output",
               "--source": "source"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if "=" in a and a.startswith("--") and a.split("=", 1)[0] in allowed:
            name, val = a.split("=", 1)
        elif a in allowed:
            if i + 1 >= len(argv):
                fail("usage_error", f"missing value for {a}")
            name, val = a, argv[i + 1]
            i += 1
        else:
            fail("usage_error", f"unrecognized argument: {a}")
        key = allowed[name]
        if key == "source":
            alias, sep, path = val.partition("=")
            if not sep or not path or not _is_ident(alias):
                fail("usage_error", f"invalid --source value {val!r}; expected <alias>=<path>")
            opts["sources"].append((alias, path))
        else:
            if key in opts:
                fail("usage_error", f"duplicate argument: {name}")
            opts[key] = val
        i += 1
    if "query" not in opts:
        fail("usage_error", "missing required argument: --query")
    if "log_file" not in opts and not opts["sources"]:
        fail("usage_error", "missing required argument: --log-file or --source")
    bindings = {}
    if "log_file" in opts:
        bindings["logs"] = opts["log_file"]
    for alias, path in opts["sources"]:
        if alias in bindings and bindings[alias] != path:
            fail("E_SEMANTIC", f"conflicting bindings for alias {alias!r}")
        bindings[alias] = path
    opts["bindings"] = bindings
    return opts


def _is_ident(s):
    return (bool(s) and s.isascii() and (s[0].isalpha() or s[0] == "_")
            and all(c.isalnum() or c == "_" for c in s))


def _reject_constant(name):
    raise ValueError(f"invalid JSON constant {name}")


def iter_records(path):
    try:
        fh = open(path, "rb")
    except OSError as e:
        fail("io_error", f"cannot read log file {path!r}: {e.strerror or e}")
    with fh:
        lineno = 0
        while True:
            try:
                raw = fh.readline()
            except OSError as e:
                fail("io_error", f"cannot read log file {path!r}: {e.strerror or e}")
            if not raw:
                break
            lineno += 1
            try:
                line = raw.decode("utf-8")
            except UnicodeDecodeError as e:
                fail("invalid_log", f"log file is not valid UTF-8: {e}")
            if lineno == 1 and line.startswith("\ufeff"):
                line = line[1:]
            if line.endswith("\n"):
                line = line[:-1]
            if line.endswith("\r"):
                line = line[:-1]
            if not line.strip():
                continue
            try:
                obj = json.loads(line, parse_constant=_reject_constant)
            except (ValueError, RecursionError) as e:
                fail("invalid_log", f"invalid JSON on line {lineno}: {e}")
            if not isinstance(obj, dict):
                fail("invalid_log", f"line {lineno} is not a JSON object")
            yield obj


# ------------------------------------------------------------- aggregation

def resolve_raw(record, path):
    cur = record
    for part in path:
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return _MISSING
    return cur


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def group_key(v):
    if v is None or isinstance(v, (dict, list)):
        return ("null",)
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (int, float)):
        return ("number", v)
    return ("string", v)


def _scalar_key(v):
    if v is None:
        return ("null",)
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (int, float)):
        return ("number", v)
    return ("string", v)


def deep_key(v):
    """Hashable key for deep equality (object key order ignored), without recursion."""
    if not isinstance(v, (dict, list)):
        return _scalar_key(v)
    # Each frame: [container, child iterator, collected child keys, dict keys]
    stack = [(v, iter(v.items() if isinstance(v, dict) else v), [])]
    result = None
    while stack:
        cont, it, acc = stack[-1]
        nxt = next(it, _MISSING)
        if nxt is _MISSING:
            stack.pop()
            if isinstance(cont, dict):
                key = ("object", frozenset(acc))
            else:
                key = ("array", tuple(acc))
            if stack:
                parent = stack[-1]
                if isinstance(parent[0], dict):
                    parent[2].append((parent[2].pop(), key))
                else:
                    parent[2].append(key)
            else:
                result = key
            continue
        if isinstance(cont, dict):
            k, child = nxt
            if isinstance(child, (dict, list)):
                acc.append(k)  # placeholder, replaced when the child completes
                stack.append((child, iter(child.items() if isinstance(child, dict) else child), []))
            else:
                acc.append((k, _scalar_key(child)))
        else:
            child = nxt
            if isinstance(child, (dict, list)):
                stack.append((child, iter(child.items() if isinstance(child, dict) else child), []))
            else:
                acc.append(_scalar_key(child))
    return result


def _finite(v):
    if isinstance(v, float) and (v != v or v in (float("inf"), float("-inf"))):
        return None
    return v


class Agg:
    def __init__(self, func, path):
        self.func = func
        self.path = path
        self.count = 0
        self.total = 0
        self.num_best = None
        self.str_best = None
        self.seen = set()
        self.values = []

    def add(self, rec):
        f = self.func
        if self.path is None:
            self.count += 1
            return
        alias, sub = self.path
        base = rec.get(alias)
        v = None if base is None else resolve_raw(base, sub)
        if f == "COUNT":
            if v is not _MISSING and v is not None:
                self.count += 1
        elif f in ("SUM", "AVG"):
            if is_number(v):
                self.total = v if self.count == 0 else self.total + v
                self.count += 1
        elif f in ("MIN", "MAX"):
            if is_number(v):
                b = self.num_best
                if b is None or (v < b if f == "MIN" else v > b):
                    self.num_best = v
            elif isinstance(v, str) and self.num_best is None:
                b = self.str_best
                if b is None or (v < b if f == "MIN" else v > b):
                    self.str_best = v
        elif f == "UNIQUE":
            if v is not _MISSING:
                k = deep_key(v)
                if k not in self.seen:
                    self.seen.add(k)
                    self.values.append(v)

    def result(self):
        f = self.func
        if f == "COUNT":
            return self.count
        if f == "SUM":
            return _finite(self.total) if self.count else None
        if f == "AVG":
            if not self.count:
                return None
            if isinstance(self.total, float) and _finite(self.total) is None:
                return None
            return _finite(self.total / self.count)
        if f in ("MIN", "MAX"):
            return self.num_best if self.num_best is not None else self.str_best
        return self.values


def value_at(row, npath):
    """Resolve a normalized (alias, subpath) against a combined row."""
    alias, sub = npath
    base = row.get(alias)
    if base is None:
        return None
    return resolve(base, sub)


def evaluate_row(expr, row):
    tag = expr[0]
    if tag == "AND":
        return evaluate_row(expr[1], row) and evaluate_row(expr[2], row)
    if tag == "OR":
        return evaluate_row(expr[1], row) or evaluate_row(expr[2], row)
    _, npath, op, lit = expr
    return compare(value_at(row, npath), op, lit)


class Plan:
    pass


def build_plan(select, anchor, where, conflates, group, bindings, legacy):
    conflated = bool(conflates)
    if anchor not in bindings:
        if legacy:
            fail("unknown_table", f"unknown table {anchor!r}; only 'logs' is supported")
        fail("E_SEMANTIC", f"unknown source alias {anchor!r}")
    scope = [anchor]
    for _, alias, _ in conflates:
        if alias not in bindings:
            fail("E_SEMANTIC", f"unknown source alias {alias!r}")
        if alias in scope:
            fail("E_SEMANTIC", f"alias {alias!r} is used more than once")
        scope.append(alias)

    def norm(parts, allowed=scope):
        text = ".".join(parts)
        if conflated:
            if len(parts) < 2 or parts[0] not in scope:
                fail("E_SEMANTIC", f"field reference {text!r} must be qualified with a source alias")
            if parts[0] not in allowed:
                fail("E_SEMANTIC", f"alias {parts[0]!r} is not in scope in {text!r}")
            return (parts[0], tuple(parts[1:]))
        if len(parts) >= 2 and parts[0] == anchor:
            return (anchor, tuple(parts[1:]))
        return (anchor, tuple(parts))

    has_agg = any(it[0] == "agg" for it in select)
    has_star = any(it[0] == "star" for it in select)
    if has_star:
        if conflated:
            fail("E_SEMANTIC", "SELECT * is not allowed with CONFLATE; use <alias>.*")
        if has_agg:
            fail("E_SEMANTIC", "SELECT * cannot be combined with aggregate functions")
        if len(select) > 1:
            fail("syntax_error", "'*' cannot be combined with other select items")
    if has_agg and any(it[0] == "astar" for it in select):
        fail("E_SEMANTIC", "<alias>.* cannot be combined with aggregate functions")

    # Normalize select items.
    items = []
    for it in select:
        if it[0] == "field":
            items.append(("field", norm(it[1]), it[2], it[3]))
        elif it[0] == "agg":
            items.append(("agg", it[1], None if it[2] is None else norm(it[2]), it[3], it[4]))
        elif it[0] == "astar":
            if it[1] not in scope:
                fail("E_SEMANTIC", f"unknown source alias {it[1]!r} in {it[1]}.*")
            items.append(it)
        else:
            items.append(it)

    ngroup = None
    if group is not None:
        ngroup = []
        for g in group:
            ng = norm(g)
            if ng in ngroup:
                fail("E_SEMANTIC", f"duplicate field in GROUP BY: {'.'.join(g)!r}")
            ngroup.append(ng)

    # Static output key uniqueness (alias.* keys checked once sources are loaded).
    if not has_star:
        keys = set()
        first = {}
        for it in items:
            if it[0] == "astar":
                continue
            key = it[-2]
            if key in keys:
                if (not conflated and not has_agg and not it[-1] and not first[key][-1]):
                    fail("duplicate_field", f"duplicate field in select list: {key!r}")
                fail("E_SEMANTIC", f"duplicate output key '{key}'")
            keys.add(key)
            first.setdefault(key, it)

    if has_agg:
        gset = set(ngroup or ())
        for it, raw in zip(items, select):
            if it[0] == "field" and it[1] not in gset:
                fail("E_SEMANTIC",
                     f"field {'.'.join(raw[1])!r} must appear in GROUP BY or be used in an aggregate")

    def norm_where(e):
        if e[0] in ("AND", "OR"):
            return (e[0], norm_where(e[1]), norm_where(e[2]))
        return ("CMP", norm(e[1]), e[2], e[3])

    nwhere = None if where is None else norm_where(where)

    joins = []
    for idx, (flavor, alias, conj) in enumerate(conflates):
        visible = scope[:idx + 2]
        keyed, filters = [], []
        for l, r in conj:
            nl, nr = norm(l, visible), norm(r, visible)
            if nl[0] == nr[0]:
                fail("E_SEMANTIC",
                     f"UPON predicate {'.'.join(l)} = {'.'.join(r)} must reference two different aliases")
            if nr[0] == alias:
                keyed.append((nl, nr[1]))
            elif nl[0] == alias:
                keyed.append((nr, nl[1]))
            else:
                filters.append((nl, nr))
        joins.append((flavor, alias, keyed, filters))

    p = Plan()
    p.anchor, p.scope, p.items, p.where = anchor, scope, items, nwhere
    p.group, p.has_agg, p.has_star, p.joins = ngroup, has_agg, has_star, joins
    p.conflated = conflated
    return p


def conflate(rows, left_aliases, right_records, flavor, alias, keyed, filters):
    def lkey(row):
        for a, b in filters:
            if deep_key(value_at(row, a)) != deep_key(value_at(row, b)):
                return None
        return tuple(deep_key(value_at(row, np)) for np, _ in keyed)

    rkeys = [tuple(deep_key(resolve(rec, sub)) for _, sub in keyed) for rec in right_records]
    out = []
    if flavor == "BOTH":
        lindex = {}
        lmatched = [False] * len(rows)
        for i, row in enumerate(rows):
            k = lkey(row)
            if k is not None:
                lindex.setdefault(k, []).append(i)
        unmatched_r = []
        for j, rec in enumerate(right_records):
            ms = lindex.get(rkeys[j])
            if not ms:
                unmatched_r.append(rec)
                continue
            for i in ms:
                lmatched[i] = True
                row = dict(rows[i])
                row[alias] = rec
                out.append(row)
        for i, row in enumerate(rows):
            if not lmatched[i]:
                row = dict(row)
                row[alias] = None
                out.append(row)
        for rec in unmatched_r:
            row = {a: None for a in left_aliases}
            row[alias] = rec
            out.append(row)
        return out

    rindex = {}
    for j, k in enumerate(rkeys):
        rindex.setdefault(k, []).append(j)
    rmatched = [False] * len(right_records)
    for row in rows:
        k = lkey(row)
        ms = rindex.get(k, ()) if k is not None else ()
        for j in ms:
            rmatched[j] = True
            nrow = dict(row)
            nrow[alias] = right_records[j]
            out.append(nrow)
        if not ms and flavor == "LEFT":
            nrow = dict(row)
            nrow[alias] = None
            out.append(nrow)
    if flavor == "RIGHT":
        for j, rec in enumerate(right_records):
            if not rmatched[j]:
                row = {a: None for a in left_aliases}
                row[alias] = rec
                out.append(row)
    return out


def aggregate(rows, items, group):
    aggs = [it for it in items if it[0] == "agg"]
    gpaths = group or []
    groups = {}
    order = []
    for row in rows:
        vals = [value_at(row, g) for g in gpaths]
        key = tuple(group_key(v) for v in vals)
        st = groups.get(key)
        if st is None:
            reps = {g: (None if isinstance(v, (dict, list)) else v) for g, v in zip(gpaths, vals)}
            st = (reps, [Agg(it[1], it[2]) for it in aggs])
            groups[key] = st
            order.append(key)
        for ag in st[1]:
            ag.add(row)
    if not gpaths and not order:
        order.append(())
        groups[()] = ({}, [Agg(it[1], it[2]) for it in aggs])
    out = []
    for key in order:
        reps, states = groups[key]
        out_row = {}
        ai = 0
        for it in items:
            if it[0] == "agg":
                out_row[it[3]] = states[ai].result()
                ai += 1
            else:
                out_row[it[2]] = reps[it[1]]
        out.append(out_row)
    return out


def run(argv):
    opts = parse_args(argv)
    select, anchor, where, conflates, group = Parser(tokenize(opts["query"])).parse_query()
    legacy = not opts["sources"]
    plan = build_plan(select, anchor, where, conflates, group, opts["bindings"], legacy)

    needs_list = plan.conflated or any(it[0] == "astar" for it in plan.items)
    data = {}
    for alias in plan.scope:
        recs = iter_records(opts["bindings"][alias])
        data[alias] = list(recs) if needs_list else recs

    # alias.* expansion: top-level keys in order of first appearance in the source.
    star_keys = {}
    for it in plan.items:
        if it[0] == "astar" and it[1] not in star_keys:
            seen = {}
            for rec in data[it[1]]:
                for k in rec:
                    seen.setdefault(k, None)
            star_keys[it[1]] = list(seen)
    if star_keys:
        keys = set()
        for it in plan.items:
            names = [f"{it[1]}.{k}" for k in star_keys[it[1]]] if it[0] == "astar" else [it[-2]]
            for name in names:
                if name in keys:
                    fail("E_SEMANTIC", f"duplicate output key '{name}'")
                keys.add(name)

    rows = ({plan.anchor: rec} for rec in data[plan.anchor])
    left_aliases = [plan.anchor]
    for flavor, alias, keyed, filters in plan.joins:
        rows = conflate(list(rows), left_aliases, data[alias], flavor, alias, keyed, filters)
        left_aliases = left_aliases + [alias]
    if plan.where is not None:
        rows = (r for r in rows if evaluate_row(plan.where, r))

    if plan.has_agg:
        out = aggregate(rows, plan.items, plan.group)
    elif plan.has_star:
        out = [r[plan.anchor] for r in rows]
    else:
        out = []
        for r in rows:
            o = {}
            for it in plan.items:
                if it[0] == "astar":
                    base = r.get(it[1])
                    for k in star_keys[it[1]]:
                        o[f"{it[1]}.{k}"] = base.get(k) if base is not None else None
                else:
                    o[it[2]] = value_at(r, it[1])
            out.append(o)
    text = json.dumps(out, ensure_ascii=False)
    if "output" in opts:
        try:
            with open(opts["output"], "w", encoding="utf-8") as fh:
                fh.write(text)
                fh.write("\n")
        except OSError as e:
            fail("io_error", f"cannot write output file {opts['output']!r}: {e.strerror or e}")
    else:
        sys.stdout.buffer.write(text.encode("utf-8") + b"\n")
        sys.stdout.flush()


def main():
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        err = {"error": {"type": e.kind, "message": e.message}}
        sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
        sys.exit(1 if e.kind != "usage_error" else 2)
    except RecursionError:
        err = {"error": {"type": "syntax_error", "message": "query nesting too deep"}}
        sys.stderr.write(json.dumps(err) + "\n")
        sys.exit(1)
    except Exception as e:  # pragma: no cover - last-resort safety net
        err = {"error": {"type": "internal_error", "message": str(e)}}
        sys.stderr.write(json.dumps(err) + "\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
