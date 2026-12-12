#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (Parts 1-5)."""
import json
import math
import sys

AGG_FUNCS = {"COUNT", "SUM", "AVG", "AVERAGE", "MIN", "MAX", "UNIQUE"}
KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = ("<=", ">=", "!=", "=", "<", ">")


class LogQLError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


ERROR_CODES = {
    "ParseError": "E_PARSE",
    "E_PARSE": "E_PARSE",
    "E_SEMANTIC": "E_SEMANTIC",
    "E_RUNTIME": "E_RUNTIME",
    "UsageError": "E_USAGE",
    "IOError": "E_IO",
    "InputError": "E_INPUT",
    "InternalError": "E_INTERNAL",
}

CANON_KEY = "\x00CANON"


def fail(kind, message, code=1):
    if not message.startswith("LOGQL_ERROR: "):
        message = "LOGQL_ERROR: " + message
    payload = {"error": message, "code": ERROR_CODES.get(kind, kind)}
    sys.stderr.write(json.dumps(payload) + "\n")
    sys.exit(code)


# ---------------------------------------------------------------- lexer
def tokenize(q):
    toks = []
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c.isspace():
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
        elif c == '"':
            j = i + 1
            buf = []
            while True:
                if j >= n:
                    raise LogQLError("ParseError", "unterminated string literal at position %d" % start)
                ch = q[j]
                if ch == "\\":
                    if j + 1 < n and q[j + 1] in ('"', "\\"):
                        buf.append(q[j + 1])
                        j += 2
                        continue
                    raise LogQLError("ParseError", "invalid escape sequence in string at position %d" % j)
                if ch == '"':
                    j += 1
                    break
                buf.append(ch)
                j += 1
            toks.append(("STRING", "".join(buf), start, q[i:j]))
            i = j
        elif c == "-" or c.isdigit():
            j = i
            if q[j] == "-":
                j += 1
            if j >= n or not (q[j].isascii() and q[j].isdigit()):
                raise LogQLError("ParseError", "invalid number at position %d" % start)
            if q[j] == "0":
                j += 1
            else:
                while j < n and q[j].isascii() and q[j].isdigit():
                    j += 1
            is_float = False
            if j < n and q[j] == ".":
                k = j + 1
                if k >= n or not (q[k].isascii() and q[k].isdigit()):
                    raise LogQLError("ParseError", "invalid number at position %d" % start)
                while k < n and q[k].isascii() and q[k].isdigit():
                    k += 1
                j = k
                is_float = True
            if j < n and (q[j].isalnum() or q[j] in "_."):
                raise LogQLError("ParseError", "invalid number at position %d" % start)
            text = q[i:j]
            val = float(text) if is_float else int(text)
            toks.append(("NUMBER", val, start, text))
            i = j
        elif q.startswith(":=", i):
            toks.append((":=", ":=", start, ":="))
            i += 2
        else:
            for op in OPS:
                if q.startswith(op, i):
                    toks.append(("OP", op, start, op))
                    i += len(op)
                    break
            else:
                if c in "(),.*{}|[]":
                    toks.append((c, c, start, c))
                    i += 1
                else:
                    raise LogQLError("ParseError", "unexpected character %r at position %d" % (c, i))
    toks.append(("EOF", None, n, "<end of query>"))
    return toks


# ---------------------------------------------------------------- parser
UP_KEY = "\x00UP"
TABLE_PRED_WORDS = ("EITHERWISE", "EVERYWISE")


class Parser:
    def __init__(self, q):
        self.text = q
        self.toks = tokenize(q)
        self.pos = 0

    def peek(self, k=0):
        return self.toks[min(self.pos + k, len(self.toks) - 1)]

    def next(self):
        t = self.toks[self.pos]
        if t[0] != "EOF":
            self.pos += 1
        return t

    def err(self, expected):
        t = self.peek()
        raise LogQLError("ParseError", "expected %s but found %s at position %d" % (expected, t[3], t[2]))

    def is_kw(self, kw):
        t = self.peek()
        return t[0] == "KW" and t[1] == kw

    def expect_kw(self, kw):
        if not self.is_kw(kw):
            self.err(kw)
        return self.next()

    def expect(self, ttype, desc):
        if self.peek()[0] != ttype:
            self.err(desc)
        return self.next()

    def is_ident_word(self, word):
        t = self.peek()
        return t[0] == "IDENT" and t[1].upper() == word

    def parse(self):
        q = self.parse_query()
        if self.peek()[0] != "EOF":
            self.err("end of query")
        return q

    def parse_query(self):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] != "IDENT":
            self.err("source alias")
        self.next()
        anchor = (t[1], t[3])
        where = None
        where_pos = None
        gloss = None
        if self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
            where_pos = "before"
        if self.is_ident_word("GLOSS"):
            gloss = self.parse_gloss()
            if where is None and self.is_kw("WHERE"):
                self.next()
                where = self.parse_or()
                where_pos = "before"
        conflates = []
        while self.is_ident_word("CONFLATE"):
            self.next()
            flavor = "INNER"
            if self.is_ident_word("INTERSECTING"):
                self.next()
            elif self.is_ident_word("PRESERVING"):
                self.next()
                t = self.peek()
                w = t[1].upper() if t[0] == "IDENT" else None
                if w not in ("LEFT", "RIGHT", "BOTH"):
                    self.err("LEFT, RIGHT or BOTH")
                self.next()
                flavor = w
            t = self.peek()
            if t[0] != "IDENT":
                self.err("source alias")
            self.next()
            alias = t[1]
            if not self.is_ident_word("UPON"):
                self.err("UPON")
            self.next()
            conj = []
            while True:
                l = self.parse_field_ref()
                t = self.peek()
                if t[0] != "OP" or t[1] != "=":
                    self.err("'='")
                self.next()
                r = self.parse_field_ref()
                conj.append((l, r))
                if self.is_kw("AND"):
                    self.next()
                    continue
                break
            conflates.append((flavor, alias, conj))
        if where is None and conflates and self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
            where_pos = "after"
        if gloss is None and conflates and self.is_ident_word("GLOSS"):
            gloss = self.parse_gloss()
        if where is None and conflates and self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
            where_pos = "after"
        group = None
        if self.is_ident_word("GROUP"):
            self.next()
            if not self.is_ident_word("BY"):
                self.err("BY")
            self.next()
            group = []
            while True:
                group.append(self.parse_field_ref())
                if self.peek()[0] == ",":
                    self.next()
                    continue
                break
        return {"select": select, "anchor": anchor, "where": where, "where_pos": where_pos,
                "conflates": conflates, "group": group, "gloss": gloss}

    def parse_gloss(self):
        self.next()  # GLOSS
        strict = False
        if self.is_ident_word("STRICT"):
            self.next()
            strict = True
        self.expect("{", "'{'")
        decls = []
        while True:
            t = self.peek()
            if t[0] != "IDENT":
                self.err("canonical label name")
            self.next()
            name = t[1]
            self.expect(":=", "':='")
            cands = []
            while True:
                c = self.peek()
                ref = self.parse_field_ref()
                if ref[0] == CANON_KEY:
                    raise LogQLError("ParseError", "CANON reference not allowed as a candidate at position %d" % c[2])
                cands.append(ref)
                if self.peek()[0] == "|":
                    self.next()
                    continue
                break
            has_default = False
            default = None
            if self.is_ident_word("DEFAULT"):
                self.next()
                default = self.parse_literal()
                has_default = True
            decls.append({"name": name, "cands": cands, "default": default, "has_default": has_default})
            if self.peek()[0] == ",":
                self.next()
                continue
            break
        self.expect("}", "'}'")
        return {"strict": strict, "decls": decls}

    def parse_literal(self):
        t = self.peek()
        if t[0] == "NUMBER" or t[0] == "STRING":
            lit = t[1]
        elif t[0] == "KW" and t[1] == "TRUE":
            lit = True
        elif t[0] == "KW" and t[1] == "FALSE":
            lit = False
        elif t[0] == "KW" and t[1] == "NULL":
            lit = None
        else:
            self.err("literal")
        self.next()
        return lit

    def is_literal_start(self):
        t = self.peek()
        return t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL"))

    def is_pocket(self, bracket):
        return self.is_ident_word("POCKET") and self.peek(1)[0] == bracket

    def parse_pocket(self, bracket):
        start = self.next()  # POCKET
        closing = ")" if bracket == "(" else "]"
        self.expect(bracket, "'%s'" % bracket)
        sub = self.parse_query()
        end = self.expect(closing, "'%s'" % closing)
        return ("POCKET", sub, self.text[start[2]:end[2] + 1])

    def parse_select_list(self):
        start = self.peek()
        if start[0] == "*" and self.peek(1)[0] != ",":
            self.next()
            return None
        items = []
        star = None
        while True:
            t = self.peek()
            if t[0] == "*":
                self.next()
                if star is None:
                    star = t
            else:
                items.append(self.parse_select_item())
            if self.peek()[0] == ",":
                self.next()
                continue
            break
        if star is not None:
            if any(it["kind"] == "agg" for it in items):
                raise LogQLError("E_SEMANTIC", "SELECT * is not allowed with aggregate functions")
            raise LogQLError("ParseError", "'*' cannot be combined with other select items (position %d)" % star[2])
        return items

    def parse_select_item(self):
        t = self.peek()
        nxt = self.peek(1)
        if self.is_pocket("("):
            p = self.parse_pocket("(")
            item = {"kind": "value", "expr": p, "name": p[2]}
        elif t[0] == "IDENT" and nxt[0] == "(":
            fname = t[1].upper()
            if fname not in AGG_FUNCS:
                raise LogQLError("ParseError", "unknown function %r at position %d" % (t[3], t[2]))
            self.next()
            self.next()
            canon = "AVG" if fname == "AVERAGE" else fname
            if self.peek()[0] == "*":
                if canon != "COUNT":
                    raise LogQLError("ParseError", "%s(*) is not supported at position %d" % (canon, self.peek()[2]))
                self.next()
                arg = None
                arg_text = "*"
            else:
                arg = self.parse_field_ref()
                arg_text = ref_text(arg)
            self.expect(")", "')'")
            item = {"kind": "agg", "func": canon, "arg": arg, "name": "%s(%s)" % (canon, arg_text)}
        else:
            f = self.parse_field_ref(allow_star=True)
            if f[-1] == "*" and f[0] not in (CANON_KEY, UP_KEY):
                return {"kind": "star", "alias": f[0], "name": f[0] + ".*"}
            item = {"kind": "field", "path": f, "name": ref_text(f)}
        if self.is_ident_word("AS"):
            self.next()
            t = self.peek()
            if t[0] != "IDENT":
                self.err("alias identifier")
            self.next()
            item["name"] = t[1]
        return item

    def parse_field_ref(self, allow_star=False):
        t = self.peek()
        if t[0] != "IDENT":
            self.err("field name")
        if t[1].upper() == "CANON" and self.peek(1)[0] == ".":
            self.next()
            self.next()
            n = self.peek()
            if n[0] == "*":
                raise LogQLError("ParseError", "wildcard is not allowed on CANON at position %d" % n[2])
            if n[0] not in ("IDENT", "KW"):
                self.err("canonical label name after 'CANON.'")
            self.next()
            if self.peek()[0] == ".":
                self.err("end of CANON reference")
            return (CANON_KEY, n[3])
        if t[1].upper() == "UPTREE" and self.peek(1)[0] == ".":
            self.next()
            self.next()
            a = self.peek()
            if a[0] != "IDENT":
                self.err("alias after 'UPTREE.'")
            self.next()
            parts = [UP_KEY, a[1]]
            if self.peek()[0] != ".":
                self.err("'.' after UPTREE alias")
            while self.peek()[0] == ".":
                self.next()
                n = self.peek()
                if n[0] in ("IDENT", "KW"):
                    parts.append(n[3])
                    self.next()
                else:
                    self.err("field name after '.'")
            return tuple(parts)
        self.next()
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.peek()
            if t[0] == "IDENT" or t[0] == "KW":
                parts.append(t[3])
                self.next()
            elif t[0] == "*" and allow_star and len(parts) == 1:
                self.next()
                return (parts[0], "*")
            else:
                self.err("field name after '.'")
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

    def parse_value(self):
        if self.is_literal_start():
            return ("LIT", self.parse_literal())
        if self.is_ident_word("POCKET") and self.peek(1)[0] in ("(", "["):
            if self.peek(1)[0] == "[":
                raise LogQLError("ParseError", "table subquery POCKET[...] is not allowed here (position %d)"
                                 % self.peek()[2])
            return self.parse_pocket("(")
        return ("REF", self.parse_field_ref())

    def parse_table(self):
        if not self.is_pocket("["):
            self.err("POCKET[<query>]")
        return self.parse_pocket("[")

    def parse_primary(self):
        if self.peek()[0] == "(":
            self.next()
            e = self.parse_or()
            self.expect(")", "')'")
            return e
        if self.is_ident_word("BEHOLDS") and self.is_pocket_at(1):
            self.next()
            return ("BEHOLDS", self.parse_table())
        left = self.parse_value()
        if self.is_ident_word("AMONGST"):
            self.next()
            return ("AMONGST", left, self.parse_table())
        t = self.peek()
        if t[0] != "OP":
            self.err("comparison operator")
        op = self.next()[1]
        for w in TABLE_PRED_WORDS:
            if self.is_ident_word(w) and self.is_pocket_at(1):
                self.next()
                return ("ANY" if w == "EITHERWISE" else "ALL", left, op, self.parse_table())
        right = self.parse_value()
        return ("PRED", left, op, right)

    def is_pocket_at(self, k):
        t = self.peek(k)
        return t[0] == "IDENT" and t[1].upper() == "POCKET"


# ---------------------------------------------------------------- evaluation
_MISSING = object()


def resolve(record, path):
    cur = record
    for p in path:
        if isinstance(cur, dict) and p in cur:
            cur = cur[p]
        else:
            return None
    return cur


def ref_text(parts):
    if parts[0] == CANON_KEY:
        return "CANON." + parts[1]
    if parts[0] == UP_KEY:
        return "UPTREE." + ".".join(parts[1:])
    return ".".join(parts)


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def compare(val, op, lit):
    vc = isinstance(val, (dict, list))
    lc = isinstance(lit, (dict, list))
    if vc or lc:
        if op == "=":
            return vc and lc and freeze(val) == freeze(lit)
        if op == "!=":
            return vc and lc and freeze(val) != freeze(lit)
        return False
    if lit is None:
        if op == "=":
            return val is None
        if op == "!=":
            return val is not None
        return False
    if val is None:
        return False
    if isinstance(lit, bool):
        if not isinstance(val, bool):
            return False
        if op == "=":
            return val == lit
        if op == "!=":
            return val != lit
        return False
    if is_num(lit):
        if not is_num(val):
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


def _bad_constant(name):
    raise ValueError("invalid JSON constant %s" % name)


def load_records(path):
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except OSError as e:
        raise LogQLError("IOError", "cannot read log file %r: %s" % (path, e.strerror or str(e)))
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise LogQLError("InputError", "log file is not valid UTF-8: %s" % e)
    if text.startswith("﻿"):
        text = text[1:]
    records = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if line.strip() == "":
            continue
        try:
            obj = json.loads(line, parse_constant=_bad_constant)
        except ValueError as e:
            raise LogQLError("InputError", "invalid JSON on line %d: %s" % (lineno, e))
        if not isinstance(obj, dict):
            raise LogQLError("InputError", "line %d is not a JSON object" % lineno)
        records.append(obj)
    return records


def freeze(v):
    """Hashable canonical form for deep equality (JSON types stay distinct)."""
    if isinstance(v, bool):
        return ("b", v)
    if v is None:
        return ("z",)
    if is_num(v):
        if isinstance(v, float) and v.is_integer():
            try:
                v = int(v)
            except (OverflowError, ValueError):
                pass
        return ("n", v)
    if isinstance(v, str):
        return ("s", v)
    if isinstance(v, list):
        return ("a", tuple(freeze(x) for x in v))
    if isinstance(v, dict):
        return ("o", frozenset((k, freeze(x)) for k, x in v.items()))
    return ("?", repr(v))


def group_value(v):
    if isinstance(v, (dict, list)):
        return None
    return v


class Agg:
    __slots__ = ("func", "get", "count", "isum", "floats", "best_num", "best_str", "seen", "uniq")

    def __init__(self, func, get):
        self.func = func
        self.get = get
        self.count = 0
        self.isum = 0
        self.floats = []
        self.best_num = None
        self.best_str = None
        self.seen = set()
        self.uniq = []

    def add(self, rec, outer):
        f = self.func
        if f == "COUNT":
            if self.get is None:
                self.count += 1
            elif self.get(rec, outer) is not None:
                self.count += 1
            return
        v = self.get(rec, outer)
        if f == "SUM" or f == "AVG":
            if is_num(v):
                if isinstance(v, float):
                    self.floats.append(v)
                else:
                    self.isum += v
                self.count += 1
        elif f == "MIN" or f == "MAX":
            lt = f == "MIN"
            if is_num(v):
                b = self.best_num
                if b is None or (v < b if lt else v > b):
                    self.best_num = v
            elif isinstance(v, str):
                b = self.best_str
                if b is None or (v < b if lt else v > b):
                    self.best_str = v
        elif f == "UNIQUE":
            k = freeze(v)
            if k not in self.seen:
                self.seen.add(k)
                self.uniq.append(v)

    def result(self):
        f = self.func
        if f == "COUNT":
            return self.count
        if f == "SUM" or f == "AVG":
            if not self.count:
                return None
            if self.floats:
                total = math.fsum(self.floats + [self.isum])
            else:
                total = self.isum
            if f == "SUM":
                return total
            if isinstance(total, int):
                q, r = divmod(total, self.count)
                if r == 0:
                    return q
                return total / self.count
            return total / self.count
        if f == "MIN" or f == "MAX":
            if self.best_num is not None:
                return self.best_num
            return self.best_str
        return self.uniq


def semantic(msg):
    raise LogQLError("E_SEMANTIC", msg)


class Scope:
    def __init__(self, parent, aliases):
        self.parent = parent
        self.aliases = aliases
        self.sink = None
        self.correlated = False


class Context:
    """Per-invocation state shared by all (sub)queries."""

    def __init__(self, sources, legacy):
        self.sources = sources
        self.legacy = legacy
        self.needed = []
        self.data = {}

    def need(self, alias):
        if alias not in self.needed:
            self.needed.append(alias)

    def load(self):
        for a in self.needed:
            if a not in self.data:
                self.data[a] = load_records(self.sources[a])


def resolve_up(scope, alias, text):
    k = 1
    s = scope.parent
    passed = [scope]
    while s is not None:
        if alias in s.aliases:
            if s.sink is not None:
                s.sink.add(alias)
            for p in passed:
                p.correlated = True
            return k
        passed.append(s)
        s = s.parent
        k += 1
    semantic("UPTREE.%s: alias '%s' is not bound in any enclosing query (%s)" % (alias, alias, text))


def make_up_getter(k, alias, path):
    def g(row, outer):
        return resolve(outer[-k].get(alias), path)
    return g


def make_local_getter(alias, path):
    def g(row, outer):
        return resolve(row.get(alias), path)
    return g


class Query:
    def __init__(self, ctx, q, parent_scope, top=False):
        self.ctx = ctx
        self.cache = _MISSING
        legacy = ctx.legacy and top
        sources = ctx.sources
        select, where, group = q["select"], q["where"], q["group"]
        conflates = q["conflates"]
        anchor, anchor_text = q["anchor"]
        multi = bool(conflates)
        self.anchor = anchor

        # ---- source binding
        if anchor not in sources:
            if legacy:
                raise LogQLError("ParseError", "unknown table %r; only 'logs' is supported" % anchor_text)
            semantic("unknown source alias '%s'" % anchor)
        aliases = [anchor]
        for _, alias, _ in conflates:
            if alias not in sources:
                semantic("unknown source alias '%s'" % alias)
            if alias in aliases:
                semantic("alias '%s' is used more than once" % alias)
            aliases.append(alias)
        alias_set = set(aliases)
        for a in aliases:
            ctx.need(a)
        scope = Scope(parent_scope, alias_set)
        self.scope = scope

        # ---- reference compilation
        canon_defs = {}

        def up_ref(parts):
            k = resolve_up(scope, parts[1], ref_text(parts))
            path = tuple(parts[2:])
            return ("U", k, parts[1], path), make_up_getter(k, parts[1], path)

        def qualify(parts, allowed=None):
            """Return (key, getter); key is hashable: ('L', alias, path) / ('C', name) / ('U', k, alias, path)."""
            if parts[0] == UP_KEY:
                return up_ref(parts)
            if parts[0] == CANON_KEY:
                if parts[1] not in canon_defs:
                    semantic("undeclared canonical label CANON.%s" % parts[1])
                name = parts[1]
                return ("C", name), lambda row, outer: canon_value(row, outer, name)
            text = ".".join(parts)
            if multi:
                if len(parts) < 2 or parts[0] not in alias_set:
                    semantic("field reference '%s' must be qualified with a source alias" % text)
                if allowed is not None and parts[0] not in allowed:
                    semantic("alias '%s' is not available in this context ('%s')" % (parts[0], text))
                alias, path = parts[0], tuple(parts[1:])
            elif len(parts) >= 2 and parts[0] == anchor:
                alias, path = anchor, tuple(parts[1:])
            else:
                alias, path = anchor, tuple(parts)
            return ("L", alias, path), make_local_getter(alias, path)

        # ---- canonical labels (GLOSS)
        gloss = q["gloss"]
        strict = bool(gloss and gloss["strict"])
        self.strict = strict
        if gloss is not None:
            for d in gloss["decls"]:
                if d["name"] in canon_defs:
                    semantic("canonical label CANON.%s is declared more than once" % d["name"])
                cands = []
                for parts in d["cands"]:
                    if parts[0] == UP_KEY:
                        cands.append(up_ref(parts))
                    elif len(parts) >= 2 and parts[0] in alias_set:
                        path = tuple(parts[1:])
                        cands.append((("L", parts[0], path), make_local_getter(parts[0], path)))
                    elif legacy and not multi:
                        cands.append((("L", anchor, tuple(parts)), make_local_getter(anchor, tuple(parts))))
                    else:
                        semantic("unknown source alias '%s' in GLOSS declaration of CANON.%s"
                                 % (parts[0], d["name"]))
                canon_defs[d["name"]] = (cands, d["default"])
        self.canon_defs = canon_defs

        def canon_value(row, outer, name):
            cands, default = canon_defs[name]
            found = _MISSING
            fkey = None
            for _, get in cands:
                v = get(row, outer)
                if v is None:
                    continue
                if found is _MISSING:
                    found = v
                    if not strict:
                        break
                    fkey = freeze(v)
                elif freeze(v) != fkey:
                    raise LogQLError("E_RUNTIME", "conflict in CANON.%s" % name)
            return default if found is _MISSING else found
        self.canon_value = canon_value

        def canon_aliases(name):
            return {c[0][1] for c in canon_defs[name][0] if c[0][0] == "L"}

        # ---- value / boolean expressions
        def sub_query(ast):
            return Query(ctx, ast, scope)

        def comp_value(v, acc):
            kind = v[0]
            if kind == "LIT":
                val = v[1]
                return lambda row, outer: val
            if kind == "POCKET":
                sq = sub_query(v[1])
                sq.require_single("scalar")
                return lambda row, outer: sq.scalar(outer, row)
            key, get = qualify(v[1])
            if key[0] == "C":
                if not canon_aliases(key[1]) <= {anchor}:
                    semantic("CANON.%s cannot be used in WHERE: not all candidates reference '%s'"
                             % (key[1], anchor))
                acc.add(anchor)
            elif key[0] == "L":
                acc.add(key[1])
            return get

        def comp_table(p):
            sq = sub_query(p[1])
            sq.require_single("table")
            return sq

        def comp_bool(e, acc):
            kind = e[0]
            if kind == "AND" or kind == "OR":
                l = comp_bool(e[1], acc)
                r = comp_bool(e[2], acc)
                if kind == "AND":
                    return lambda row, outer: l(row, outer) and r(row, outer)
                return lambda row, outer: l(row, outer) or r(row, outer)
            if kind == "PRED":
                l = comp_value(e[1], acc)
                r = comp_value(e[3], acc)
                op = e[2]
                return lambda row, outer: compare(l(row, outer), op, r(row, outer))
            if kind == "BEHOLDS":
                sq = sub_query(e[1][1])
                return lambda row, outer: len(sq.run(outer + [row])) > 0
            if kind == "AMONGST":
                v = comp_value(e[1], acc)
                sq = comp_table(e[2])

                def amongst(row, outer):
                    x = freeze(v(row, outer))
                    return any(freeze(y) == x for y in sq.column(outer, row))
                return amongst
            v = comp_value(e[1], acc)
            op = e[2]
            sq = comp_table(e[3])
            if kind == "ANY":
                return lambda row, outer: any(compare(v(row, outer), op, y) for y in sq.column(outer, row))
            return lambda row, outer: all(compare(v(row, outer), op, y) for y in sq.column(outer, row))

        # ---- select list
        if select is None and multi:
            semantic("SELECT * is not allowed with CONFLATE")
        has_agg = select is not None and any(it["kind"] == "agg" for it in select)
        has_star = select is not None and any(it["kind"] == "star" for it in select)
        if select is not None:
            names = set()
            for it in select:
                if it["kind"] == "star":
                    if it["alias"] not in alias_set:
                        semantic("unknown source alias '%s' in %s" % (it["alias"], it["name"]))
                    continue
                if it["name"] in names:
                    semantic("duplicate output key '%s'" % it["name"])
                names.add(it["name"])
                if it["kind"] == "field":
                    it["ref"], it["get"] = qualify(it["path"])
                elif it["kind"] == "value":
                    sq = sub_query(it["expr"][1])
                    sq.require_single("scalar")
                    it["ref"] = None
                    it["get"] = (lambda s: lambda row, outer: s.scalar(outer, row))(sq)
                elif it["arg"] is not None:
                    it["ref"], it["get"] = qualify(it["arg"])
                else:
                    it["get"] = None
        if group is not None:
            gseen = set()
            gref = []
            for g in group:
                r = qualify(g)
                if r[0] in gseen:
                    semantic("duplicate field in GROUP BY: %s" % ref_text(g))
                gseen.add(r[0])
                gref.append(r)
            group = gref
        if select is None and (has_agg or group is not None):
            semantic("SELECT * is not allowed with aggregation or GROUP BY")
        if has_star and (has_agg or group is not None):
            semantic("alias.* is not allowed with aggregation or GROUP BY")
        if group is not None:
            gset = {g[0] for g in group}
            for it in select:
                if it["kind"] == "field" and it["ref"][0] != "U" and it["ref"] not in gset:
                    semantic("field %s must appear in GROUP BY" % it["name"])
        elif has_agg:
            for it in select:
                if it["kind"] == "field" and it["ref"][0] != "U":
                    semantic("field %s must appear in GROUP BY or be used in an aggregate" % it["name"])

        # ---- join predicates
        joins = []
        avail = {anchor}
        for flavor, alias, conj in conflates:
            pairs = []
            uses_canon = False

            def side(key):
                if key[0] == "U":
                    return "L"
                if key[0] != "C":
                    return "R" if key[1] == alias else "L"
                s = canon_aliases(key[1])
                if s == {alias}:
                    return "R"
                if alias not in s:
                    return "L"
                return "M"

            for l, r in conj:
                lr = qualify(l, avail | {alias})
                rr = qualify(r, avail | {alias})
                if lr[0][0] == "C" or rr[0][0] == "C":
                    uses_canon = True
                ls, rs = side(lr[0]), side(rr[0])
                if ls == "M" and rs == "M":
                    ls, rs = "L", "R"
                elif ls == "M":
                    ls = "L" if rs == "R" else "R"
                elif rs == "M":
                    rs = "L" if ls == "R" else "R"
                if ls == rs:
                    if ls == "R" or (lr[0] == rr[0] and lr[0][0] == "L"):
                        semantic("UPON conjunct must reference two different aliases")
                    semantic("UPON conjunct must reference conflated alias '%s'" % alias)
                if ls == "L":
                    pairs.append((lr[1], rr[1]))
                else:
                    pairs.append((rr[1], lr[1]))
            if uses_canon and flavor == "INNER":
                # canonical-label joins keep unmatched anchor-side rows (spec example 4)
                flavor = "LEFT"
            joins.append((flavor, alias, pairs))
            avail.add(alias)

        self.pre_where = self.post_where = None
        if where is not None:
            acc = set()
            scope.sink = acc
            wfn = comp_bool(where, acc)
            scope.sink = None
            if q["where_pos"] == "before" and acc <= {anchor}:
                self.pre_where = wfn
            else:
                self.post_where = wfn

        self.select = select
        self.group = group
        self.has_agg = has_agg
        self.joins = joins

    # ---- helpers for subquery use
    def require_single(self, what):
        sel = self.select
        if sel is None or len(sel) != 1 or sel[0]["kind"] == "star":
            semantic("%s subquery must select exactly one column" % what)

    def column(self, outer, row):
        name = self.select[0]["name"]
        return [r[name] for r in self.run(outer + [row])]

    def scalar(self, outer, row):
        vals = self.column(outer, row)
        if not vals:
            return None
        if len(vals) > 1:
            raise LogQLError("E_RUNTIME", "scalar subquery returned more than one row")
        return vals[0]

    def run(self, outer):
        if not self.scope.correlated:
            if self.cache is _MISSING:
                self.cache = self.execute(outer)
            return self.cache
        return self.execute(outer)

    def execute(self, outer):
        data = self.ctx.data
        anchor = self.anchor
        select, group = self.select, self.group
        rows = [{anchor: rec} for rec in data[anchor]]
        if self.pre_where is not None:
            pw = self.pre_where
            rows = [r for r in rows if pw(r, outer)]
        for flavor, alias, pairs in self.joins:
            right = data[alias]
            index = {}
            for j, rec in enumerate(right):
                rrow = {alias: rec}
                k = tuple(freeze(rr(rrow, outer)) for _, rr in pairs)
                index.setdefault(k, []).append(j)
            new_rows = []
            matched = [False] * len(right)
            unmatched_left = []
            if flavor == "BOTH":
                by_right = [[] for _ in right]
                for row in rows:
                    k = tuple(freeze(lr(row, outer)) for lr, _ in pairs)
                    ms = index.get(k)
                    if ms:
                        for j in ms:
                            by_right[j].append(row)
                            matched[j] = True
                    else:
                        unmatched_left.append(row)
                for j, lst in enumerate(by_right):
                    for row in lst:
                        nr = dict(row)
                        nr[alias] = right[j]
                        new_rows.append(nr)
                for row in unmatched_left:
                    nr = dict(row)
                    nr[alias] = None
                    new_rows.append(nr)
            else:
                for row in rows:
                    k = tuple(freeze(lr(row, outer)) for lr, _ in pairs)
                    ms = index.get(k)
                    if ms:
                        for j in ms:
                            nr = dict(row)
                            nr[alias] = right[j]
                            new_rows.append(nr)
                            matched[j] = True
                    elif flavor == "LEFT":
                        nr = dict(row)
                        nr[alias] = None
                        new_rows.append(nr)
            if flavor in ("RIGHT", "BOTH"):
                for j, rec in enumerate(right):
                    if not matched[j]:
                        new_rows.append({alias: rec})
            rows = new_rows
        if self.post_where is not None:
            pw = self.post_where
            rows = [r for r in rows if pw(r, outer)]
        if self.strict:
            for r in rows:
                for name in self.canon_defs:
                    self.canon_value(r, outer, name)

        if not self.has_agg and group is None:
            if select is None:
                return [r[anchor] for r in rows]
            star_keys = {}
            for it in select:
                if it["kind"] == "star" and it["alias"] not in star_keys:
                    keys = {}
                    for rec in data[it["alias"]]:
                        for k in rec:
                            keys.setdefault(k, None)
                    star_keys[it["alias"]] = list(keys)
            cols = []
            seen = set()
            for it in select:
                if it["kind"] == "star":
                    a = it["alias"]
                    for k in star_keys[a]:
                        cols.append((a + "." + k, make_local_getter(a, (k,))))
                else:
                    cols.append((it["name"], it["get"]))
            for name, _ in cols:
                if name in seen:
                    semantic("duplicate output key '%s'" % name)
                seen.add(name)
            return [{name: get(r, outer) for name, get in cols} for r in rows]

        aggs_spec = [it for it in select if it["kind"] == "agg"]
        groups = {}
        order = []
        grefs = group or []
        for row in rows:
            vals = [group_value(g[1](row, outer)) for g in grefs]
            key = tuple(freeze(v) for v in vals)
            st = groups.get(key)
            if st is None:
                st = ({g[0]: v for g, v in zip(grefs, vals)}, [Agg(it["func"], it["get"]) for it in aggs_spec], row)
                groups[key] = st
                order.append(key)
            for a in st[1]:
                a.add(row, outer)
        if group is None and not order:
            groups[()] = ({}, [Agg(it["func"], it["get"]) for it in aggs_spec], {})
            order.append(())
        out = []
        for key in order:
            gvals, aggs, first = groups[key]
            out_row = {}
            ai = 0
            for it in select:
                if it["kind"] == "agg":
                    out_row[it["name"]] = aggs[ai].result()
                    ai += 1
                elif it["kind"] == "field" and it["ref"] in gvals:
                    out_row[it["name"]] = gvals[it["ref"]]
                else:
                    out_row[it["name"]] = it["get"](first, outer)
            out.append(out_row)
        return out


def run(sources, query, legacy=False):
    ast = Parser(query).parse()
    ctx = Context(sources, legacy)
    top = Query(ctx, ast, None, top=True)
    ctx.load()
    return top.run([])


# ---------------------------------------------------------------- CLI
def _is_ident(s):
    if not s or not (s[0].isascii() and (s[0].isalpha() or s[0] == "_")):
        return False
    return all(c.isascii() and (c.isalnum() or c == "_") for c in s)


def parse_args(argv):
    opts = {}
    sources = {}
    bind_errors = []
    valid = {"--log-file": "log_file", "--query": "query", "--output": "output", "--source": "source"}
    i = 0

    def bind(alias, path):
        if alias in sources and sources[alias] != path:
            bind_errors.append("alias '%s' is bound to multiple paths" % alias)
        sources[alias] = path

    while i < len(argv):
        a = argv[i]
        name, val = a, None
        if a.startswith("--") and "=" in a:
            name, val = a.split("=", 1)
        if name not in valid:
            raise LogQLError("UsageError", "unknown argument: %s" % a)
        if val is None:
            if i + 1 >= len(argv):
                raise LogQLError("UsageError", "missing value for %s" % name)
            val = argv[i + 1]
            i += 2
        else:
            i += 1
        key = valid[name]
        if key == "source":
            if "=" not in val:
                raise LogQLError("UsageError", "--source expects <alias>=<path>, got %r" % val)
            alias, path = val.split("=", 1)
            if not _is_ident(alias) or path == "":
                raise LogQLError("UsageError", "--source expects <alias>=<path>, got %r" % val)
            bind(alias, path)
        elif key == "log_file":
            if "log_file" in opts and opts["log_file"] != val:
                bind_errors.append("alias 'logs' is bound to multiple paths")
            opts["log_file"] = val
            bind("logs", val)
        else:
            opts[key] = val
    if "query" not in opts:
        raise LogQLError("UsageError", "missing required argument --query")
    if not sources:
        raise LogQLError("UsageError", "missing required argument --log-file or --source")
    if bind_errors:
        raise LogQLError("E_SEMANTIC", bind_errors[0])
    opts["sources"] = sources
    opts["legacy"] = list(sources) == ["logs"] and not any(
        x == "--source" or x.startswith("--source=") for x in argv)
    return opts


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        opts = parse_args(argv)
        result = run(opts["sources"], opts["query"], opts["legacy"])
        data = json.dumps(result, ensure_ascii=False)
        if opts.get("output"):
            try:
                with open(opts["output"], "w", encoding="utf-8") as f:
                    f.write(data + "\n")
            except OSError as e:
                raise LogQLError("IOError", "cannot write output file %r: %s" % (opts["output"], e.strerror or str(e)))
        else:
            sys.stdout.buffer.write((data + "\n").encode("utf-8"))
            sys.stdout.flush()
    except LogQLError as e:
        fail(e.kind, e.message, 2 if e.kind == "UsageError" else 1)
    except RecursionError:
        fail("ParseError", "query or input nested too deeply")
    except Exception as e:  # pragma: no cover
        fail("InternalError", str(e))
    return 0


if __name__ == "__main__":
    sys.exit(main())
