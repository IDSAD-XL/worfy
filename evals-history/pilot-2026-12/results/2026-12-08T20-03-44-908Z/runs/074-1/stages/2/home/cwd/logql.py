#!/usr/bin/env python3
"""LogQL Part 1: query NDJSON logs with a tiny SQL-like language."""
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


def fail(kind, message, code=1):
    sys.stderr.write(json.dumps({"error": {"type": kind, "message": message}}) + "\n")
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
        else:
            for op in OPS:
                if q.startswith(op, i):
                    toks.append(("OP", op, start, op))
                    i += len(op)
                    break
            else:
                if c in "(),.*":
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
        if t[0] != "IDENT" or t[1] != "logs":
            if t[0] in ("IDENT", "KW"):
                raise LogQLError("ParseError", "unknown table %r; only 'logs' is supported" % t[3])
            self.err("table name 'logs'")
        self.next()
        where = None
        if self.is_kw("WHERE"):
            self.next()
            where = self.parse_or()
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
        return select, where, group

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
                arg_text = ".".join(arg)
            if self.peek()[0] != ")":
                self.err("')'")
            self.next()
            item = {"kind": "agg", "func": canon, "arg": arg, "name": "%s(%s)" % (canon, arg_text)}
        else:
            f = self.parse_field_ref()
            item = {"kind": "field", "path": f, "name": ".".join(f)}
        if self.is_ident_word("AS"):
            self.next()
            t = self.peek()
            if t[0] != "IDENT":
                self.err("alias identifier")
            self.next()
            item["name"] = t[1]
        return item

    def parse_field_ref(self):
        t = self.peek()
        if t[0] != "IDENT":
            self.err("field name")
        self.next()
        parts = [t[1]]
        while self.peek()[0] == ".":
            self.next()
            t = self.peek()
            if t[0] == "IDENT" or t[0] == "KW":
                parts.append(t[3])
                self.next()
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
        return compare(resolve(record, expr[1]), expr[2], expr[3])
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
            elif resolve(rec, self.arg) is not None:
                self.count += 1
            return
        v = resolve(rec, self.arg)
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


def run(log_file, query):
    select, where, group = Parser(query).parse()
    has_agg = select is not None and any(it["kind"] == "agg" for it in select)

    if select is not None:
        names = set()
        for it in select:
            if it["name"] in names:
                semantic("duplicate output key in select list: %s" % it["name"])
            names.add(it["name"])
    if group is not None:
        gseen = set()
        for g in group:
            if g in gseen:
                semantic("duplicate field in GROUP BY: %s" % ".".join(g))
            gseen.add(g)
    if select is None and (has_agg or group is not None):
        semantic("SELECT * is not allowed with aggregation or GROUP BY")
    if group is not None:
        gset = set(group)
        for it in select:
            if it["kind"] == "field" and it["path"] not in gset:
                semantic("field %s must appear in GROUP BY" % it["name"])
    elif has_agg:
        for it in select:
            if it["kind"] == "field":
                semantic("field %s must appear in GROUP BY or be used in an aggregate" % it["name"])

    records = load_records(log_file)

    if not has_agg and group is None:
        out = []
        for rec in records:
            if where is not None and not evaluate(where, rec):
                continue
            if select is None:
                out.append(rec)
            else:
                out.append({it["name"]: resolve(rec, it["path"]) for it in select})
        return out

    aggs_spec = [(i, it) for i, it in enumerate(select) if it["kind"] == "agg"]
    groups = {}
    order = []
    gpaths = group or []
    for rec in records:
        if where is not None and not evaluate(where, rec):
            continue
        vals = [group_value(resolve(rec, p)) for p in gpaths]
        key = tuple(freeze(v) for v in vals)
        st = groups.get(key)
        if st is None:
            st = (dict(zip(gpaths, vals)), [Agg(it["func"], it["arg"]) for _, it in aggs_spec])
            groups[key] = st
            order.append(key)
        for a in st[1]:
            a.add(rec)
    if group is None and not order:
        groups[()] = ({}, [Agg(it["func"], it["arg"]) for _, it in aggs_spec])
        order.append(())
    out = []
    for key in order:
        gvals, aggs = groups[key]
        row = {}
        ai = 0
        for it in select:
            if it["kind"] == "field":
                row[it["name"]] = gvals[it["path"]]
            else:
                row[it["name"]] = aggs[ai].result()
                ai += 1
        out.append(row)
    return out


# ---------------------------------------------------------------- CLI
def parse_args(argv):
    opts = {}
    valid = {"--log-file": "log_file", "--query": "query", "--output": "output"}
    i = 0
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
        opts[valid[name]] = val
    for req in ("--log-file", "--query"):
        if valid[req] not in opts:
            raise LogQLError("UsageError", "missing required argument %s" % req)
    return opts


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        opts = parse_args(argv)
        result = run(opts["log_file"], opts["query"])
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
