#!/usr/bin/env python3
"""LogQL: query NDJSON logs with a tiny SQL-like language (Parts 1-4)."""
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
    payload = {"error": {"type": kind, "message": message}, "code": ERROR_CODES.get(kind, kind)}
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
                if c in "(),.*{}|":
                    toks.append((c, c, start, c))
                    i += 1
                else:
                    raise LogQLError("ParseError", "unexpected character %r at position %d" % (c, i))
    toks.append(("EOF", None, n, "<end of query>"))
    return toks


# ---------------------------------------------------------------- parser
class Parser:
    def __init__(self, q):
        self.toks = tokenize(q)
        self.pos = 0

    def peek(self):
        return self.toks[self.pos]

    def next(self):
        t = self.toks[self.pos]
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

    def parse(self):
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
        if self.peek()[0] != "EOF":
            self.err("end of query")
        return {"select": select, "anchor": anchor, "where": where, "where_pos": where_pos,
                "conflates": conflates, "group": group, "gloss": gloss}

    def parse_gloss(self):
        self.next()  # GLOSS
        strict = False
        if self.is_ident_word("STRICT"):
            self.next()
            strict = True
        if self.peek()[0] != "{":
            self.err("'{'")
        self.next()
        decls = []
        while True:
            t = self.peek()
            if t[0] != "IDENT":
                self.err("canonical label name")
            self.next()
            name = t[1]
            if self.peek()[0] != ":=":
                self.err("':='")
            self.next()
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
        if self.peek()[0] != "}":
            self.err("'}'")
        self.next()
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

    def is_ident_word(self, word):
        t = self.peek()
        return t[0] == "IDENT" and t[1].upper() == word

    def parse_select_list(self):
        start = self.peek()
        if start[0] == "*" and self.toks[self.pos + 1][0] != ",":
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
        nxt = self.toks[self.pos + 1]
        if t[0] == "IDENT" and nxt[0] == "(":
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
            if self.peek()[0] != ")":
                self.err("')'")
            self.next()
            item = {"kind": "agg", "func": canon, "arg": arg, "name": "%s(%s)" % (canon, arg_text)}
        else:
            f = self.parse_field_ref(allow_star=True)
            if f[-1] == "*":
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
        if t[1].upper() == "CANON" and self.toks[self.pos + 1][0] == ".":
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

    def parse_primary(self):
        if self.peek()[0] == "(":
            self.next()
            e = self.parse_or()
            if self.peek()[0] != ")":
                self.err("')'")
            self.next()
            return e
        field = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP":
            self.err("comparison operator")
        op = self.next()[1]
        lit = self.parse_literal()
        return ("PRED", field, op, lit)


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
    return ".".join(parts)


# name -> (candidate refs, default); populated per query by run()
CANON_DEFS = {}
CANON_STRICT = [False]


def canon_value(row, name):
    cands, default = CANON_DEFS[name]
    strict = CANON_STRICT[0]
    found = _MISSING
    fkey = None
    for alias, path in cands:
        v = resolve(row.get(alias), path)
        if v is None:
            continue
        if found is _MISSING:
            found = v
            if not strict:
                break
            fkey = freeze(v)
        elif freeze(v) != fkey:
            raise LogQLError("E_RUNTIME", "LOGQL_ERROR: conflict in CANON.%s" % name)
    return default if found is _MISSING else found


def rget(row, ref):
    """Resolve a (alias, path) reference against a row mapping alias -> record."""
    if ref[0] == CANON_KEY:
        return canon_value(row, ref[1][0])
    return resolve(row.get(ref[0]), ref[1])


def is_num(v):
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


def evaluate(expr, record):
    kind = expr[0]
    if kind == "PRED":
        return compare(rget(record, expr[1]), expr[2], expr[3])
    if kind == "AND":
        return evaluate(expr[1], record) and evaluate(expr[2], record)
    return evaluate(expr[1], record) or evaluate(expr[2], record)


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
    __slots__ = ("func", "arg", "count", "isum", "floats", "best_num", "best_str", "seen", "uniq")

    def __init__(self, func, arg):
        self.func = func
        self.arg = arg
        self.count = 0
        self.isum = 0
        self.floats = []
        self.best_num = None
        self.best_str = None
        self.seen = set()
        self.uniq = []

    def add(self, rec):
        f = self.func
        if f == "COUNT":
            if self.arg is None:
                self.count += 1
            elif rget(rec, self.arg) is not None:
                self.count += 1
            return
        v = rget(rec, self.arg)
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


def run(sources, query, legacy=False):
    q = Parser(query).parse()
    select, where, group = q["select"], q["where"], q["group"]
    conflates = q["conflates"]
    anchor, anchor_text = q["anchor"]
    multi = bool(conflates)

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

    # ---- canonical labels (GLOSS)
    canon_defs = {}
    gloss = q["gloss"]
    strict = bool(gloss and gloss["strict"])
    if gloss is not None:
        for d in gloss["decls"]:
            if d["name"] in canon_defs:
                semantic("canonical label CANON.%s is declared more than once" % d["name"])
            cands = []
            for parts in d["cands"]:
                if len(parts) >= 2 and parts[0] in alias_set:
                    cands.append((parts[0], tuple(parts[1:])))
                elif legacy and not multi:
                    cands.append((anchor, tuple(parts)))
                else:
                    semantic("unknown source alias '%s' in GLOSS declaration of CANON.%s"
                             % (parts[0], d["name"]))
            canon_defs[d["name"]] = (cands, d["default"])
    CANON_DEFS.clear()
    CANON_DEFS.update(canon_defs)
    CANON_STRICT[0] = strict

    def canon_aliases(name):
        return {c[0] for c in canon_defs[name][0]}

    def qualify(parts, allowed=None):
        if parts[0] == CANON_KEY:
            if parts[1] not in canon_defs:
                semantic("undeclared canonical label CANON.%s" % parts[1])
            return (CANON_KEY, (parts[1],))
        text = ".".join(parts)
        if multi:
            if len(parts) < 2 or parts[0] not in alias_set:
                semantic("field reference '%s' must be qualified with a source alias" % text)
            if allowed is not None and parts[0] not in allowed:
                semantic("alias '%s' is not available in this context ('%s')" % (parts[0], text))
            return (parts[0], tuple(parts[1:]))
        if len(parts) >= 2 and parts[0] == anchor:
            return (anchor, tuple(parts[1:]))
        return (anchor, tuple(parts))

    def qual_expr(e):
        if e[0] == "PRED":
            return ("PRED", qualify(e[1]), e[2], e[3])
        return (e[0], qual_expr(e[1]), qual_expr(e[2]))

    def expr_aliases(e, acc):
        if e[0] == "PRED":
            ref = e[1]
            if ref[0] == CANON_KEY:
                if canon_aliases(ref[1][0]) != {anchor}:
                    semantic("CANON.%s cannot be used in WHERE: not all candidates reference '%s'"
                             % (ref[1][0], anchor))
                acc.add(anchor)
            else:
                acc.add(ref[0])
        else:
            expr_aliases(e[1], acc)
            expr_aliases(e[2], acc)
        return acc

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
                it["ref"] = qualify(it["path"])
            elif it["arg"] is not None:
                it["arg"] = qualify(it["arg"])
    if group is not None:
        gseen = set()
        gref = []
        for g in group:
            r = qualify(g)
            if r in gseen:
                semantic("duplicate field in GROUP BY: %s" % ref_text(g))
            gseen.add(r)
            gref.append(r)
        group = gref
    if select is None and (has_agg or group is not None):
        semantic("SELECT * is not allowed with aggregation or GROUP BY")
    if has_star and (has_agg or group is not None):
        semantic("alias.* is not allowed with aggregation or GROUP BY")
    if group is not None:
        gset = set(group)
        for it in select:
            if it["kind"] == "field" and it["ref"] not in gset:
                semantic("field %s must appear in GROUP BY" % it["name"])
    elif has_agg:
        for it in select:
            if it["kind"] == "field":
                semantic("field %s must appear in GROUP BY or be used in an aggregate" % it["name"])

    # ---- join predicates
    joins = []
    avail = {anchor}
    for flavor, alias, conj in conflates:
        pairs = []
        uses_canon = False

        def side(ref):
            if ref[0] != CANON_KEY:
                return "R" if ref[0] == alias else "L"
            s = canon_aliases(ref[1][0])
            if s == {alias}:
                return "R"
            if alias not in s:
                return "L"
            return "M"

        for l, r in conj:
            lr = qualify(l, avail | {alias})
            rr = qualify(r, avail | {alias})
            if lr[0] == CANON_KEY or rr[0] == CANON_KEY:
                uses_canon = True
            ls, rs = side(lr), side(rr)
            if ls == "M" and rs == "M":
                ls, rs = "L", "R"
            elif ls == "M":
                ls = "L" if rs == "R" else "R"
            elif rs == "M":
                rs = "L" if ls == "R" else "R"
            if ls == rs:
                if ls == "R" or (lr[0] == rr[0] and lr[0] != CANON_KEY):
                    semantic("UPON conjunct must reference two different aliases")
                semantic("UPON conjunct must reference conflated alias '%s'" % alias)
            if ls == "L":
                pairs.append((lr, rr))
            else:
                pairs.append((rr, lr))
        if uses_canon and flavor == "INNER":
            # canonical-label joins keep unmatched anchor-side rows (spec example 4)
            flavor = "LEFT"
        joins.append((flavor, alias, pairs))
        avail.add(alias)

    pre_where = post_where = None
    if where is not None:
        where = qual_expr(where)
        if q["where_pos"] == "before" and expr_aliases(where, set()) <= {anchor}:
            pre_where = where
        else:
            post_where = where

    # ---- load data
    data = {}
    for a in aliases:
        if a not in data:
            data[a] = load_records(sources[a])

    rows = [{anchor: rec} for rec in data[anchor]]
    if pre_where is not None:
        rows = [r for r in rows if evaluate(pre_where, r)]
    for flavor, alias, pairs in joins:
        right = data[alias]
        index = {}
        for j, rec in enumerate(right):
            rrow = {alias: rec}
            k = tuple(freeze(rget(rrow, rr)) for _, rr in pairs)
            index.setdefault(k, []).append(j)
        new_rows = []
        matched = [False] * len(right)
        unmatched_left = []
        if flavor == "BOTH":
            # matched pairs ordered by conflate row, then anchor row
            by_right = [[] for _ in right]
            for row in rows:
                k = tuple(freeze(rget(row, lr)) for lr, _ in pairs)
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
                k = tuple(freeze(rget(row, lr)) for lr, _ in pairs)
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
    if post_where is not None:
        rows = [r for r in rows if evaluate(post_where, r)]
    if strict:
        for r in rows:
            for name in canon_defs:
                canon_value(r, name)

    if not has_agg and group is None:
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
                    cols.append((a + "." + k, (a, (k,))))
            else:
                cols.append((it["name"], it["ref"]))
        for name, _ in cols:
            if name in seen:
                semantic("duplicate output key '%s'" % name)
            seen.add(name)
        return [{name: rget(r, ref) for name, ref in cols} for r in rows]

    aggs_spec = [it for it in select if it["kind"] == "agg"]
    groups = {}
    order = []
    grefs = group or []
    for row in rows:
        vals = [group_value(rget(row, g)) for g in grefs]
        key = tuple(freeze(v) for v in vals)
        st = groups.get(key)
        if st is None:
            st = (dict(zip(grefs, vals)), [Agg(it["func"], it["arg"]) for it in aggs_spec])
            groups[key] = st
            order.append(key)
        for a in st[1]:
            a.add(row)
    if group is None and not order:
        groups[()] = ({}, [Agg(it["func"], it["arg"]) for it in aggs_spec])
        order.append(())
    out = []
    for key in order:
        gvals, aggs = groups[key]
        out_row = {}
        ai = 0
        for it in select:
            if it["kind"] == "field":
                out_row[it["name"]] = gvals[it["ref"]]
            else:
                out_row[it["name"]] = aggs[ai].result()
                ai += 1
        out.append(out_row)
    return out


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
