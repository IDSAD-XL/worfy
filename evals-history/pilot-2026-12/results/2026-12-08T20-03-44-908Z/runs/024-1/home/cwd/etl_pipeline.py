#!/usr/bin/env python3
"""ETL pipeline spec parser/normalizer. Reads JSON on STDIN, writes JSON to STDOUT."""
import json
import re
import sys


class ETLError(Exception):
    def __init__(self, code, message, path):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path


def fail(code, msg, path):
    raise ETLError(code, "ETL_ERROR: " + msg, path)


# ---------------- Expression validation ----------------

TOKEN_RE = re.compile(r"""
    (?P<ws>\s+)
  | (?P<num>(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)
  | (?P<str>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")
  | (?P<ident>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<op>>=|<=|==|!=|>|<|\+|-|\*|/)
  | (?P<lp>\()
  | (?P<rp>\))
""", re.VERBOSE)

KEYWORDS = {"and", "or", "not"}
LITERALS = {"true", "false", "null", "none", "True", "False", "None"}


def tokenize(s):
    toks = []
    i = 0
    while i < len(s):
        m = TOKEN_RE.match(s, i)
        if not m:
            raise ValueError("unexpected character %r at position %d" % (s[i], i))
        kind = m.lastgroup
        val = m.group(kind)
        i = m.end()
        if kind == "ws":
            continue
        if kind == "ident" and val in KEYWORDS:
            kind = "kw"
        toks.append((kind, val))
    return toks


class Parser:
    def __init__(self, toks):
        self.toks = toks
        self.pos = 0
        self.idents = []

    def peek(self):
        return self.toks[self.pos] if self.pos < len(self.toks) else (None, None)

    def take(self):
        t = self.peek()
        self.pos += 1
        return t

    def parse(self):
        if not self.toks:
            raise ValueError("empty expression")
        self.or_expr()
        if self.pos != len(self.toks):
            raise ValueError("unexpected token %r" % (self.peek()[1],))

    def or_expr(self):
        self.and_expr()
        while self.peek() == ("kw", "or"):
            self.take()
            self.and_expr()

    def and_expr(self):
        self.not_expr()
        while self.peek() == ("kw", "and"):
            self.take()
            self.not_expr()

    def not_expr(self):
        if self.peek() == ("kw", "not"):
            self.take()
            self.not_expr()
        else:
            self.comparison()

    def comparison(self):
        self.additive()
        while self.peek()[0] == "op" and self.peek()[1] in (">", ">=", "<", "<=", "==", "!="):
            self.take()
            self.additive()

    def additive(self):
        self.multiplicative()
        while self.peek()[0] == "op" and self.peek()[1] in ("+", "-"):
            self.take()
            self.multiplicative()

    def multiplicative(self):
        self.unary()
        while self.peek()[0] == "op" and self.peek()[1] in ("*", "/"):
            self.take()
            self.unary()

    def unary(self):
        if self.peek()[0] == "op" and self.peek()[1] in ("+", "-"):
            self.take()
            self.unary()
        else:
            self.primary()

    def primary(self):
        kind, val = self.take()
        if kind is None:
            raise ValueError("unexpected end of expression")
        if kind in ("num", "str"):
            return
        if kind == "ident":
            if val not in LITERALS:
                self.idents.append(val)
            return
        if kind == "lp":
            self.or_expr()
            k, _ = self.take()
            if k != "rp":
                raise ValueError("missing closing parenthesis")
            return
        raise ValueError("unexpected token %r" % (val,))


def validate_expr(expr, path):
    try:
        p = Parser(tokenize(expr))
        p.parse()
    except ValueError as e:
        fail("BAD_EXPR", "invalid expression %r: %s" % (expr, e), path)
    return p.idents


# ---------------- Step validation ----------------

def req_string(step, field, path, trim=True):
    if field not in step:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field '%s'" % field, path + "." + field)
    v = step[field]
    if not isinstance(v, str):
        fail("SCHEMA_VALIDATION_FAILED", "field '%s' must be a string" % field, path + "." + field)
    t = v.strip()
    if not t:
        fail("SCHEMA_VALIDATION_FAILED", "field '%s' must not be empty" % field, path + "." + field)
    return t if trim else v


def check_cols(names, avail, path):
    if avail is None:
        return
    for n in names:
        if n not in avail:
            fail("MISSING_COLUMN", "column '%s' not found" % n, path)


def normalize_step(step, i, avail):
    path = "pipeline.steps[%d]" % i
    if not isinstance(step, dict):
        fail("SCHEMA_VALIDATION_FAILED", "step must be an object", path)
    if "op" not in step:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'op'", path + ".op")
    op = step["op"]
    if not isinstance(op, str):
        fail("SCHEMA_VALIDATION_FAILED", "field 'op' must be a string", path + ".op")
    op = op.strip().lower()
    if not op:
        fail("SCHEMA_VALIDATION_FAILED", "field 'op' must not be empty", path + ".op")

    if op == "select":
        cp = path + ".columns"
        if "columns" not in step:
            fail("SCHEMA_VALIDATION_FAILED", "missing required field 'columns'", cp)
        cols = step["columns"]
        if not isinstance(cols, list):
            fail("SCHEMA_VALIDATION_FAILED", "field 'columns' must be an array of strings", cp)
        if not cols:
            fail("SCHEMA_VALIDATION_FAILED", "field 'columns' must not be empty", cp)
        for c in cols:
            if not isinstance(c, str):
                fail("SCHEMA_VALIDATION_FAILED", "field 'columns' must be an array of strings", cp)
            if not c.strip():
                fail("SCHEMA_VALIDATION_FAILED", "column names must not be empty", cp)
        check_cols(cols, avail, cp)
        if avail is not None:
            avail = set(cols)
        return {"op": "select", "columns": list(cols)}, avail

    if op == "filter":
        where = req_string(step, "where", path)
        idents = validate_expr(where, path + ".where")
        check_cols(idents, avail, path + ".where")
        return {"op": "filter", "where": where}, avail

    if op == "map":
        as_ = req_string(step, "as", path)
        expr = req_string(step, "expr", path)
        idents = validate_expr(expr, path + ".expr")
        check_cols(idents, avail, path + ".expr")
        if avail is not None:
            avail = avail | {as_}
        return {"op": "map", "as": as_, "expr": expr}, avail

    if op == "rename":
        has_map = "mapping" in step
        has_ft = "from" in step or "to" in step
        if has_map and has_ft:
            fail("SCHEMA_VALIDATION_FAILED",
                 "rename requires either 'from'/'to' or 'mapping', not both", path)
        if has_map:
            mp = path + ".mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict):
                fail("SCHEMA_VALIDATION_FAILED", "field 'mapping' must be an object", mp)
            if not mapping:
                fail("SCHEMA_VALIDATION_FAILED", "field 'mapping' must not be empty", mp)
            for k, v in mapping.items():
                if not isinstance(v, str):
                    fail("SCHEMA_VALIDATION_FAILED", "mapping values must be strings", mp)
                if not k.strip() or not v.strip():
                    fail("SCHEMA_VALIDATION_FAILED", "mapping keys/values must not be empty", mp)
            check_cols(list(mapping.keys()), avail, mp)
            mapping = dict(mapping)
        elif has_ft:
            src = req_string(step, "from", path)
            dst = req_string(step, "to", path)
            check_cols([src], avail, path + ".from")
            mapping = {src: dst}
        else:
            fail("SCHEMA_VALIDATION_FAILED",
                 "rename requires 'from' and 'to', or 'mapping'", path + ".mapping")
        if avail is not None:
            avail = {mapping.get(c, c) for c in avail}
        return {"op": "rename", "mapping": mapping}, avail

    if op == "limit":
        np_ = path + ".n"
        if "n" not in step:
            fail("SCHEMA_VALIDATION_FAILED", "missing required field 'n'", np_)
        n = step["n"]
        if isinstance(n, bool) or not isinstance(n, int):
            fail("SCHEMA_VALIDATION_FAILED", "field 'n' must be an integer", np_)
        if n < 0:
            fail("SCHEMA_VALIDATION_FAILED", "field 'n' must be >= 0", np_)
        return {"op": "limit", "n": n}, avail

    fail("UNKNOWN_OP", "unsupported op '%s'" % op, path + ".op")


def order_step(d):
    out = {"op": d["op"]}
    for k in sorted(k for k in d if k != "op"):
        out[k] = d[k]
    return out


def process(raw):
    try:
        req = json.loads(raw)
    except (ValueError, RecursionError) as e:
        fail("SCHEMA_VALIDATION_FAILED", "invalid JSON input: %s" % e, "")
    if not isinstance(req, dict):
        fail("SCHEMA_VALIDATION_FAILED", "request must be a JSON object", "")
    if "pipeline" not in req:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'pipeline'", "pipeline")
    pipeline = req["pipeline"]
    if not isinstance(pipeline, dict):
        fail("SCHEMA_VALIDATION_FAILED", "'pipeline' must be an object", "pipeline")
    if "steps" not in pipeline:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'steps'", "pipeline.steps")
    steps = pipeline["steps"]
    if not isinstance(steps, list):
        fail("SCHEMA_VALIDATION_FAILED", "'steps' must be an array", "pipeline.steps")
    if "dataset" not in req:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'dataset'", "dataset")
    dataset = req["dataset"]
    if not isinstance(dataset, list):
        fail("SCHEMA_VALIDATION_FAILED", "'dataset' must be an array", "dataset")
    for j, row in enumerate(dataset):
        if not isinstance(row, dict):
            fail("SCHEMA_VALIDATION_FAILED", "dataset elements must be objects", "dataset[%d]" % j)

    avail = None
    if dataset:
        avail = set()
        for row in dataset:
            avail.update(row.keys())

    out = []
    for i, step in enumerate(steps):
        norm, avail = normalize_step(step, i, avail)
        out.append(order_step(norm))
    return {"status": "ok", "normalized": {"steps": out}}


def main():
    try:
        raw = sys.stdin.read()
        result = process(raw)
        code = 0
    except ETLError as e:
        result = {"status": "error", "error_code": e.code, "message": e.message, "path": e.path}
        code = 1
    except Exception as e:  # pragma: no cover - safety net
        result = {"status": "error", "error_code": "SCHEMA_VALIDATION_FAILED",
                  "message": "ETL_ERROR: %s" % e, "path": ""}
        code = 1
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return code


if __name__ == "__main__":
    sys.exit(main())
