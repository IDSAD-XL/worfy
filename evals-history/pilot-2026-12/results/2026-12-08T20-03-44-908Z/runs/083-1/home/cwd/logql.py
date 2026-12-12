#!/usr/bin/env python3
"""LogQL Part 5: query, conflate and nest (POCKET subqueries) over NDJSON logs."""
import json
import sys

KEYWORDS = {"SELECT", "FROM", "WHERE", "AND", "OR", "TRUE", "FALSE", "NULL"}
OPS = {"=", "!=", "<", "<=", ">", ">="}
AGG_FUNCS = {"COUNT": "COUNT", "SUM": "SUM", "AVG": "AVG", "AVERAGE": "AVG",
             "MIN": "MIN", "MAX": "MAX", "UNIQUE": "UNIQUE"}


class LogQLError(Exception):
    def __init__(self, kind, message, v4=False):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.v4 = v4  # Part 4 error shape: {"error": "LOGQL_ERROR: ...", "code": ...}


def fail(kind, message):
    raise LogQLError(kind, message)


def fail4(code, message):
    raise LogQLError(code, message, v4=True)


def is_canon_word(word):
    # Case-sensitive so legacy queries can still read a record field named "canon".
    return word == "CANON"


# ---------------------------------------------------------------- tokenizer

def tokenize(src):
    tokens = []  # (type, value, pos)
    i, n = 0, len(src)
    while i < n:
        if tokens and len(tokens[-1]) == 3:
            tokens[-1] = tokens[-1] + (i,)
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
        if two == ":=":
            tokens.append((":=", two, start))
            i += 2
            continue
        if two in ("!=", "<=", ">="):
            tokens.append(("OP", two, start))
            i += 2
            continue
        if c in "=<>":
            tokens.append(("OP", c, start))
            i += 1
            continue
        if c in ",.()*|{}[]":
            tokens.append((c, c, start))
            i += 1
            continue
        fail("syntax_error", f"unexpected character {c!r} at position {start}")
    if tokens and len(tokens[-1]) == 3:
        tokens[-1] = tokens[-1] + (i,)
    tokens.append(("EOF", None, n, n))
    return tokens


# ------------------------------------------------------------------ parser

_STATE = {"v5": False}  # True once a Part 5 construct or --source is seen


class OuterRef:
    """UPTREE.<alias>.<field>... : a read from an enclosing query's row."""
    __slots__ = ("alias", "sub", "text", "raw")

    def __init__(self, alias, sub, text, raw):
        self.alias = alias
        self.sub = sub
        self.text = text
        self.raw = raw  # the reference as plain field parts, e.g. ("uptree", "k", "z")


def ref_text(ref):
    if isinstance(ref, OuterRef):
        return ".".join(ref.raw)
    return ".".join(ref)


class Parser:
    def __init__(self, tokens, src=""):
        self.toks = tokens
        self.src = src
        self.i = 0

    def peek(self, offset=0):
        return self.toks[min(self.i + offset, len(self.toks) - 1)]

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
        t = self.peek(offset)
        return t[0] == "IDENT" and t[1].upper() == word

    def parse_query(self, nested=False):
        self.expect_kw("SELECT")
        select = self.parse_select_list()
        self.expect_kw("FROM")
        t = self.peek()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected table name, got {self.describe(t)}")
        self.advance()
        anchor = t[1]
        where = None
        gloss = None
        if self.is_word("GLOSS"):
            gloss = self.parse_gloss()
        if self.is_kw("WHERE"):
            self.advance()
            where = self.parse_or()
        if self.is_word("GLOSS"):
            if gloss is not None:
                fail4("E_PARSE", "GLOSS may appear only once")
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
        if self.is_word("GLOSS"):
            fail4("E_PARSE", "GLOSS must appear before CONFLATE and GROUP BY")
        if not nested:
            t = self.peek()
            if t[0] != "EOF":
                fail("syntax_error", f"unexpected {self.describe(t)}")
        return select, anchor, where, gloss, conflates, group

    # -- subqueries

    def parse_subquery(self, open_ch, close_ch):
        """POCKET <open> <query> <close>; returns (raw query, end position)."""
        t = self.peek()
        if not (t[0] == "IDENT" and t[1].upper() == "POCKET"):
            fail4("E_PARSE", f"expected POCKET{open_ch}...{close_ch}, got {self.describe(t)}")
        self.advance()
        t = self.peek()
        if t[0] != open_ch:
            fail4("E_PARSE", f"expected '{open_ch}' after POCKET, got {self.describe(t)}")
        self.advance()
        _STATE["v5"] = True
        q = self.parse_query(nested=True)
        t = self.peek()
        if t[0] != close_ch:
            fail4("E_PARSE", f"expected '{close_ch}' to close POCKET subquery, got {self.describe(t)}")
        self.advance()
        return q, t[3]

    def parse_table(self):
        return self.parse_subquery("[", "]")[0]

    def table_follows(self, offset):
        return self.is_word("POCKET", offset) and self.peek(offset + 1)[0] == "["

    def is_pocket(self):
        return self.is_word("POCKET") and self.peek(1)[0] in ("(", "[")

    def parse_value(self):
        t = self.peek()
        if self.is_pocket():
            if self.peek(1)[0] == "[":
                fail4("E_PARSE", f"table subquery POCKET[...] at position {t[2]} is only allowed "
                                 "after BEHOLDS, AMONGST, EITHERWISE or EVERYWISE")
            q, _ = self.parse_subquery("(", ")")
            return ("scalar", q)
        if t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            return ("lit", self.parse_literal())
        return ("ref", self.parse_field_ref())

    # -- GLOSS

    def parse_gloss(self):
        self.advance()  # GLOSS
        strict = False
        if self.is_word("STRICT"):
            self.advance()
            strict = True
        if self.peek()[0] != "{":
            fail4("E_PARSE", f"expected '{{' after GLOSS, got {self.describe(self.peek())}")
        self.advance()
        decls = []
        while True:
            t = self.peek()
            if t[0] != "IDENT":
                fail4("E_PARSE", f"expected canonical label name, got {self.describe(t)}")
            name = self.advance()[1]
            if self.peek()[0] != ":=":
                fail4("E_PARSE", f"expected ':=' after {name!r}, got {self.describe(self.peek())}")
            self.advance()
            sources = [self.parse_canon_source()]
            while self.peek()[0] == "|":
                self.advance()
                sources.append(self.parse_canon_source())
            has_default, default = False, None
            if self.is_word("DEFAULT"):
                self.advance()
                try:
                    default = self.parse_literal()
                except LogQLError as e:
                    fail4("E_PARSE", e.message)
                has_default = True
            decls.append((name, sources, has_default, default))
            t = self.peek()
            if t[0] == ",":
                self.advance()
                continue
            if t[0] == "}":
                self.advance()
                break
            fail4("E_PARSE", f"expected ',' or '}}' in GLOSS, got {self.describe(t)}")
        return strict, decls

    def parse_canon_source(self):
        try:
            return self.parse_field_ref()
        except LogQLError as e:
            if e.v4:
                raise
            fail4("E_PARSE", e.message)

    def parse_join_conjunct(self):
        left = self.parse_field_ref()
        t = self.peek()
        if t[0] != "OP" or t[1] != "=":
            fail("syntax_error", f"expected '=' in UPON predicate, got {self.describe(t)}")
        self.advance()
        right = self.parse_field_ref()
        return (left, right)

    # -- SELECT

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
        if self.is_pocket():
            if self.peek(1)[0] == "[":
                fail4("E_PARSE", f"table subquery POCKET[...] at position {t[2]} is not allowed "
                                 "in the select list; use POCKET(...)")
            q, end = self.parse_subquery("(", ")")
            text = self.src[t[2]:end]
            alias = self.parse_alias()
            return ("value", ("scalar", q), alias or text, alias is not None)
        if t[0] in ("NUMBER", "STRING") or (t[0] == "KW" and t[1] in ("TRUE", "FALSE", "NULL")):
            v = self.parse_literal()
            text = self.src[t[2]:t[3]]
            alias = self.parse_alias()
            return ("value", ("lit", v), alias or text, alias is not None)
        if (t[0] == "IDENT" and self.peek(1)[0] == "." and self.peek(2)[0] == "*"):
            if is_canon_word(t[1]):
                fail4("E_PARSE", "CANON.* wildcard is not allowed")
            self.advance()
            self.advance()
            self.advance()
            return ("astar", t[1])
        if t[0] == "IDENT" and self.peek(1)[0] == "(":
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
            default = f"{canon}(" + ("*" if arg is None else ref_text(arg)) + ")"
            alias = self.parse_alias()
            return ("agg", canon, arg, alias or default, alias is not None)
        field = self.parse_field_ref()
        alias = self.parse_alias()
        return ("field", field, alias or ref_text(field), alias is not None)

    # -- references

    def parse_outer_ref(self):
        _STATE["v5"] = True
        self.advance()  # UPTREE
        self.advance()  # .
        t = self.peek()
        if t[0] != "IDENT":
            fail4("E_PARSE", f"expected alias after 'UPTREE.', got {self.describe(t)}")
        word = self.toks[self.i - 2][1]
        alias = self.advance()[1]
        if self.peek()[0] != ".":
            if word != "UPTREE":
                return (word, alias)
            fail4("E_PARSE", f"expected '.<field>' after 'UPTREE.{alias}', got {self.describe(self.peek())}")
        parts = []
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            if t[0] != "IDENT":
                fail4("E_PARSE", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(self.advance()[1])
        return OuterRef(alias, tuple(parts), "UPTREE." + alias + "." + ".".join(parts),
                        (word, alias) + tuple(parts))

    def parse_field_ref(self):
        t = self.peek()
        if t[0] == "IDENT" and t[1].upper() == "UPTREE" and self.peek(1)[0] == ".":
            return self.parse_outer_ref()
        if t[0] != "IDENT":
            fail("syntax_error", f"expected field name, got {self.describe(t)}")
        parts = [self.advance()[1]]
        while self.peek()[0] == ".":
            self.advance()
            t = self.peek()
            if t[0] != "IDENT":
                if len(parts) == 1 and is_canon_word(parts[0]):
                    fail4("E_PARSE", f"expected canonical label after 'CANON.', got {self.describe(t)}")
                fail("syntax_error", f"expected identifier after '.', got {self.describe(t)}")
            parts.append(self.advance()[1])
        if len(parts) > 2 and is_canon_word(parts[0]):
            fail4("E_PARSE", f"invalid canonical reference {'.'.join(parts)!r}")
        return tuple(parts)

    # -- boolean expressions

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
        if self.is_word("BEHOLDS") and self.table_follows(1):
            self.advance()
            return ("EXISTS", self.parse_table())
        lhs = self.parse_value()
        if self.is_word("AMONGST") and self.table_follows(1):
            self.advance()
            return ("IN", lhs, self.parse_table())
        t = self.peek()
        if t[0] != "OP":
            fail("syntax_error", f"expected comparison operator, got {self.describe(t)}")
        op = self.advance()[1]
        if (self.is_word("EITHERWISE") or self.is_word("EVERYWISE")) and self.table_follows(1):
            quant = "ANY" if self.advance()[1].upper() == "EITHERWISE" else "ALL"
            return (quant, lhs, op, self.parse_table())
        rhs = self.parse_value()
        return ("CMP", lhs, op, rhs)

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


def compare(value, op, other, value_lit=False, other_lit=True):
    """Compare two values. null equals null; `x != NULL` (a NULL literal) holds
    for non-null scalars; otherwise mismatched types compare false. Arrays and
    objects compare by deep structural equality. Symmetric in its operands."""
    vk, ok = kind(value), kind(other)
    if vk == "null" or ok == "null":
        if op == "=":
            return vk == ok
        if op == "!=" and vk != ok:
            null_lit, non_null = (other_lit, vk) if ok == "null" else (value_lit, ok)
            return null_lit and non_null in ("bool", "number", "string")
        return False
    if vk != ok:
        return False
    if vk == "complex":
        eq = deep_key(value) == deep_key(other)
        if op == "=":
            return eq
        if op == "!=":
            return not eq
        return False
    if vk == "bool":
        if op == "=":
            return value == other
        if op == "!=":
            return value != other
        return False
    if op == "=":
        return value == other
    if op == "!=":
        return value != other
    if op == "<":
        return value < other
    if op == "<=":
        return value <= other
    if op == ">":
        return value > other
    if op == ">=":
        return value >= other
    return False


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
    def __init__(self, func, expr, ev):
        self.func = func
        self.path = expr
        self.ev = ev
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
        if self.path[0] == "path":
            alias, sub = self.path[1]
            base = rec.get(alias)
            v = None if base is None else resolve_raw(base, sub)
        else:
            v = self.ev(self.path, rec)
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


# ------------------------------------------------------------------ planning

class Plan:
    pass


def build_plan(q, bindings, legacy, outer_scopes=()):
    """Normalize one (sub)query. `outer_scopes` lists the alias scopes of the
    enclosing queries, outermost first; UPTREE refs resolve against them."""
    select, anchor, where, gloss, conflates, group = q
    depth = len(outer_scopes)
    top = depth == 0
    conflated = bool(conflates)
    if anchor not in bindings:
        if legacy and top:
            fail("unknown_table", f"unknown table {anchor!r}; only 'logs' is supported")
        if top:
            fail("E_SEMANTIC", f"unknown source alias {anchor!r}")
        fail4("E_SEMANTIC", f"unknown source alias {anchor!r}")
    scope = [anchor]
    for _, alias, _ in conflates:
        if alias not in bindings:
            fail("E_SEMANTIC", f"unknown source alias {alias!r}")
        if alias in scope:
            fail("E_SEMANTIC", f"alias {alias!r} is used more than once")
        scope.append(alias)

    ext_refs = set()   # (frame index, npath) read from enclosing queries
    subplans = []

    def outer(ref):
        for d in range(depth - 1, -1, -1):
            if ref.alias in outer_scopes[d]:
                np = (ref.alias, ref.sub)
                ext_refs.add((d, np))
                return ("outer", d, np)
        if ref.raw[0] != "UPTREE":
            return None  # lowercase/mixed-case "uptree" that binds nothing: a plain field
        fail4("E_SEMANTIC", f"{ref.text}: alias {ref.alias!r} is not bound in any enclosing query")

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

    # GLOSS declarations -> canons[name] = ([candidate exprs], default)
    canons = {}
    strict = False
    if gloss is not None:
        strict, decls = gloss
        for name, sources, _has_default, default in decls:
            if name in canons:
                fail4("E_SEMANTIC", f"CANON.{name} is redeclared")
            cands = []
            for parts in sources:
                if isinstance(parts, OuterRef):
                    o = outer(parts)
                    if o is not None:
                        cands.append(o)
                        continue
                    parts = parts.raw
                text = ".".join(parts)
                if len(parts) < 2:
                    if conflated:
                        fail4("E_SEMANTIC",
                              f"candidate {text!r} for CANON.{name} must be qualified with a source alias")
                    cands.append(("path", (anchor, tuple(parts))))
                    continue
                if parts[0] not in scope:
                    fail4("E_SEMANTIC", f"unknown source alias {parts[0]!r} in CANON.{name} candidate {text!r}")
                cands.append(("path", (parts[0], tuple(parts[1:]))))
            canons[name] = (cands, default)

    def nexpr(parts, allowed=scope):
        if isinstance(parts, OuterRef):
            o = outer(parts)
            if o is not None:
                return o
            parts = parts.raw
        if len(parts) == 2 and is_canon_word(parts[0]) and parts[0] not in scope:
            if parts[1] not in canons:
                fail4("E_SEMANTIC", f"CANON.{parts[1]} is not declared")
            return ("canon", parts[1])
        return ("path", norm(parts, allowed))

    def subplan(raw, single):
        sp = build_plan(raw, bindings, legacy, tuple(outer_scopes) + (tuple(scope),))
        if single:
            its = sp.items
            if len(its) != 1 or its[0][0] not in ("field", "agg"):
                fail4("E_SEMANTIC", "subquery must select exactly one column")
        for d, np in sp.ext_refs:
            if d < depth:
                ext_refs.add((d, np))
        subplans.append(sp)
        return sp

    def nval(node):
        if node[0] == "lit":
            return node
        if node[0] == "scalar":
            return ("scalar", subplan(node[1], True))
        return nexpr(node[1])

    def expr_aliases(e):
        if e[0] == "canon":
            out = set()
            for c in canons[e[1]][0]:
                out |= expr_aliases(c)
            return out
        if e[0] == "path":
            return {e[1][0]}
        return set()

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
            items.append(("field", nexpr(it[1]), it[2], it[3]))
        elif it[0] == "value":
            items.append(("field", nval(it[1]), it[2], it[3]))
        elif it[0] == "agg":
            items.append(("agg", it[1], None if it[2] is None else nexpr(it[2]), it[3], it[4]))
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
            ng = nexpr(g)
            if ng in ngroup:
                fail("E_SEMANTIC", f"duplicate field in GROUP BY: {ref_text(g)!r}")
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
                if (top and not conflated and not has_agg and not it[-1] and not first[key][-1]):
                    fail("duplicate_field", f"duplicate field in select list: {key!r}")
                fail("E_SEMANTIC", f"duplicate output key '{key}'")
            keys.add(key)
            first.setdefault(key, it)

    if has_agg:
        gset = set(ngroup or ())
        for it, raw in zip(items, select):
            if it[0] == "field" and it[1][0] in ("path", "canon") and it[1] not in gset:
                fail("E_SEMANTIC",
                     f"field {it[2]!r} must appear in GROUP BY or be used in an aggregate")
            if it[0] == "field" and it[1][0] == "scalar":
                for d, np in it[1][1].ext_refs:
                    if d == depth and ("path", np) not in gset:
                        fail4("E_SEMANTIC",
                              f"UPTREE.{np[0]}.{'.'.join(np[1])} in {it[2]!r} must appear in GROUP BY")

    def check_where_canon(ex):
        if ex[0] == "canon" and any(a != anchor for a in expr_aliases(ex)):
            fail4("E_SEMANTIC",
                  f"CANON.{ex[1]} cannot be used in WHERE: not all candidates reference {anchor!r}")
        return ex

    def norm_where(e):
        tag = e[0]
        if tag in ("AND", "OR"):
            return (tag, norm_where(e[1]), norm_where(e[2]))
        if tag == "EXISTS":
            return ("EXISTS", subplan(e[1], False))
        if tag == "IN":
            return ("IN", check_where_canon(nval(e[1])), subplan(e[2], True))
        if tag in ("ANY", "ALL"):
            return (tag, check_where_canon(nval(e[1])), e[2], subplan(e[3], True))
        return ("CMP", check_where_canon(nval(e[1])), e[2], check_where_canon(nval(e[3])))

    nwhere = None if where is None else norm_where(where)

    joins = []
    for idx, (flavor, alias, conj) in enumerate(conflates):
        visible = scope[:idx + 2]
        keyed, filters = [], []
        uses_canon = False
        for l, r in conj:
            el, er = nexpr(l, visible), nexpr(r, visible)
            for e in (el, er):
                if e[0] == "canon":
                    late = sorted(a for a in expr_aliases(e) if a not in visible)
                    if late:
                        fail4("E_SEMANTIC",
                              f"CANON.{e[1]} in UPON references alias {late[0]!r} that is not in scope")
            uses_canon = uses_canon or el[0] == "canon" or er[0] == "canon"
            sl, sr = expr_aliases(el), expr_aliases(er)
            pure_l, pure_r = sl == {alias}, sr == {alias}
            if (el[0] == er[0] == "path" and el[1][0] == er[1][0]) or (pure_l and pure_r):
                fail("E_SEMANTIC",
                     f"UPON predicate {ref_text(l)} = {ref_text(r)} must reference two different aliases")
            lr, rr = alias in sl, alias in sr
            # keyed: (expr on the left row, expr on the right record)
            if not lr and not rr:
                filters.append((el, er))
            elif rr and not lr:
                keyed.append((el, er))
            elif lr and not rr:
                keyed.append((er, el))
            elif pure_l:
                keyed.append((er, el))
            else:
                keyed.append((el, er))
        if uses_canon and flavor == "INNER":
            # Spec (Part 4, example 4): an intersecting conflation keyed on a CANON
            # label keeps unmatched anchor rows.
            flavor = "LEFT"
        joins.append((flavor, alias, keyed, filters))

    p = Plan()
    p.anchor, p.scope, p.items, p.where = anchor, scope, items, nwhere
    p.group, p.has_agg, p.has_star, p.joins = ngroup, has_agg, has_star, joins
    p.conflated = conflated
    p.canons, p.strict = canons, strict
    p.depth = depth
    p.ext_refs = sorted(ext_refs, key=repr)
    p.subplans = subplans
    return p


# ----------------------------------------------------------------- execution

class Context:
    def __init__(self, bindings):
        self.bindings = bindings
        self.data = {}
        self.star_keys = {}
        self.memo = {}

    def records(self, alias):
        recs = self.data.get(alias)
        if recs is None:
            recs = list(iter_records(self.bindings[alias]))
            self.data[alias] = recs
        return recs

    def keys_of(self, alias):
        """alias.* expansion: top-level keys in order of first appearance."""
        ks = self.star_keys.get(alias)
        if ks is None:
            seen = {}
            for rec in self.records(alias):
                for k in rec:
                    seen.setdefault(k, None)
            ks = list(seen)
            self.star_keys[alias] = ks
        return ks

    def preload(self, plan):
        for alias in plan.scope:
            self.records(alias)
        for sp in plan.subplans:
            self.preload(sp)


def make_ev(plan, env, ctx):
    """Evaluator for normalized expressions/conditions of one query execution.
    `env` holds the current rows of the enclosing queries, outermost first."""
    canons, strict = plan.canons, plan.strict

    def canon_value(name, row):
        cands, default = canons[name]
        if not strict:
            for c in cands:
                v = ev(c, row)
                if v is not None:
                    return v
            return default
        found, first, fk = False, None, None
        for c in cands:
            v = ev(c, row)
            if v is None:
                continue
            if not found:
                found, first, fk = True, v, deep_key(v)
            elif deep_key(v) != fk:
                fail4("E_RUNTIME", f"conflict in CANON.{name}")
        return first if found else default

    def sub_rows(sp, row):
        return execute(sp, env + (row,), ctx)

    def column(sp, row):
        return [next(iter(o.values())) for o in sub_rows(sp, row)]

    def ev(e, row):
        t = e[0]
        if t == "path":
            return value_at(row, e[1])
        if t == "canon":
            return canon_value(e[1], row)
        if t == "lit":
            return e[1]
        if t == "outer":
            return value_at(env[e[1]], e[2])
        # scalar subquery
        out = sub_rows(e[1], row)
        if not out:
            return None
        if len(out) > 1:
            fail4("E_RUNTIME", f"scalar subquery POCKET(...) returned {len(out)} rows; expected at most one")
        return next(iter(out[0].values()))

    def cond(x, row):
        tag = x[0]
        if tag == "AND":
            return cond(x[1], row) and cond(x[2], row)
        if tag == "OR":
            return cond(x[1], row) or cond(x[2], row)
        if tag == "CMP":
            return compare(ev(x[1], row), x[2], ev(x[3], row),
                           x[1][0] == "lit", x[3][0] == "lit")
        if tag == "EXISTS":
            return bool(sub_rows(x[1], row))
        if tag == "IN":
            k = deep_key(ev(x[1], row))
            return any(deep_key(v) == k for v in column(x[2], row))
        v = ev(x[1], row)
        op = x[2]
        vals = column(x[3], row)
        lit = x[1][0] == "lit"
        if tag == "ANY":
            return any(compare(v, op, w, lit, False) for w in vals)
        return all(compare(v, op, w, lit, False) for w in vals)

    ev.canon_value = canon_value
    return ev, cond


def execute(plan, env, ctx):
    """Run a (sub)query against the enclosing rows `env`; returns output rows."""
    memo_key = None
    if plan.depth:
        memo_key = (id(plan), tuple(json.dumps(value_at(env[d], np), ensure_ascii=False)
                                    for d, np in plan.ext_refs))
        hit = ctx.memo.get(memo_key)
        if hit is not None:
            return hit
    out = _execute(plan, env, ctx)
    if memo_key is not None:
        ctx.memo[memo_key] = out
    return out


def _execute(plan, env, ctx):
    ev, cond = make_ev(plan, env, ctx)

    star_keys = {}
    for it in plan.items:
        if it[0] == "astar" and it[1] not in star_keys:
            star_keys[it[1]] = ctx.keys_of(it[1])
    if star_keys:
        keys = set()
        for it in plan.items:
            names = [f"{it[1]}.{k}" for k in star_keys[it[1]]] if it[0] == "astar" else [it[-2]]
            for name in names:
                if name in keys:
                    fail("E_SEMANTIC", f"duplicate output key '{name}'")
                keys.add(name)

    rows = [{plan.anchor: rec} for rec in ctx.records(plan.anchor)]
    left_aliases = [plan.anchor]
    for flavor, alias, keyed, filters in plan.joins:
        rows = conflate(rows, left_aliases, ctx.records(alias), flavor, alias, keyed, filters, ev)
        left_aliases = left_aliases + [alias]
    if plan.where is not None:
        rows = [r for r in rows if cond(plan.where, r)]
    if plan.strict and plan.canons:
        for r in rows:
            for name in plan.canons:
                ev.canon_value(name, r)

    if plan.has_agg:
        if not rows and not plan.group and plan.ext_refs:
            # A correlated aggregate subquery behaves like an outer LEFT JOIN of the
            # enclosing row with its source: with no match it aggregates over one
            # null-padded row (spec examples 1 and 4: COUNT(*) of no match is 1).
            rows = [{a: None for a in plan.scope}]
        return aggregate(rows, plan.items, plan.group, ev)
    if plan.has_star:
        return [r[plan.anchor] for r in rows]
    out = []
    for r in rows:
        o = {}
        for it in plan.items:
            if it[0] == "astar":
                base = r.get(it[1])
                for k in star_keys[it[1]]:
                    o[f"{it[1]}.{k}"] = base.get(k) if base is not None else None
            else:
                o[it[2]] = ev(it[1], r)
        out.append(o)
    return out


def conflate(rows, left_aliases, right_records, flavor, alias, keyed, filters, ev):
    def lkey(row):
        for a, b in filters:
            if deep_key(ev(a, row)) != deep_key(ev(b, row)):
                return None
        return tuple(deep_key(ev(le, row)) for le, _ in keyed)

    rkeys = [tuple(deep_key(ev(re_, {alias: rec})) for _, re_ in keyed) for rec in right_records]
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


def aggregate(rows, items, group, ev):
    aggs = [it for it in items if it[0] == "agg"]
    gpaths = group or []
    groups = {}
    order = []
    for row in rows:
        vals = [ev(g, row) for g in gpaths]
        key = tuple(group_key(v) for v in vals)
        st = groups.get(key)
        if st is None:
            reps = {g: (None if isinstance(v, (dict, list)) else v) for g, v in zip(gpaths, vals)}
            st = (reps, [Agg(it[1], it[2], ev) for it in aggs], row)
            groups[key] = st
            order.append(key)
        for ag in st[1]:
            ag.add(row)
    if not gpaths and not order:
        order.append(())
        groups[()] = ({}, [Agg(it[1], it[2], ev) for it in aggs], {})
    out = []
    for key in order:
        reps, states, first_row = groups[key]
        out_row = {}
        ai = 0
        for it in items:
            if it[0] == "agg":
                out_row[it[3]] = states[ai].result()
                ai += 1
            elif it[1] in reps:
                out_row[it[2]] = reps[it[1]]
            else:
                # Constants, outer refs and scalar subqueries: evaluated against
                # the group's first row.
                out_row[it[2]] = ev(it[1], first_row)
        out.append(out_row)
    return out


# ---------------------------------------------------------------------- main

_V4_CODES = {"syntax_error": "E_PARSE", "usage_error": "E_PARSE", "unknown_table": "E_SEMANTIC",
             "duplicate_field": "E_SEMANTIC", "io_error": "E_IO", "invalid_log": "E_IO"}


def run(argv):
    opts = parse_args(argv)
    query = opts["query"]
    raw = Parser(tokenize(query), query).parse_query()
    legacy = not opts["sources"]
    plan = build_plan(raw, opts["bindings"], legacy)
    ctx = Context(opts["bindings"])
    ctx.preload(plan)
    out = execute(plan, (), ctx)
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


def _emit(err, code):
    sys.stderr.write(json.dumps(err, ensure_ascii=False) + "\n")
    sys.exit(code)


def main():
    # Multi-source invocations (Parts 4-5) report every error in the LOGQL_ERROR envelope.
    _STATE["v5"] = any(a == "--source" or a.startswith("--source=") for a in sys.argv[1:])
    try:
        run(sys.argv[1:])
    except LogQLError as e:
        exit_code = 1 if e.kind != "usage_error" else 2
        if e.v4 or _STATE["v5"]:
            code = e.kind if e.v4 else _V4_CODES.get(e.kind, e.kind)
            if code not in ("E_PARSE", "E_SEMANTIC", "E_IO", "E_RUNTIME"):
                code = "E_RUNTIME"
            _emit({"error": f"LOGQL_ERROR: {e.message}", "code": code}, exit_code)
        _emit({"error": {"type": e.kind, "message": e.message}}, exit_code)
    except RecursionError:
        if _STATE["v5"]:
            _emit({"error": "LOGQL_ERROR: query nesting too deep", "code": "E_PARSE"}, 1)
        _emit({"error": {"type": "syntax_error", "message": "query nesting too deep"}}, 1)
    except Exception as e:  # pragma: no cover - last-resort safety net
        if _STATE["v5"]:
            _emit({"error": f"LOGQL_ERROR: internal error: {e}", "code": "E_RUNTIME"}, 1)
        _emit({"error": {"type": "internal_error", "message": str(e)}}, 1)


if __name__ == "__main__":
    main()
