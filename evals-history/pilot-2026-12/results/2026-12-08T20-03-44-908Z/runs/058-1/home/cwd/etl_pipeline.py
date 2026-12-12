#!/usr/bin/env python3
"""ETL pipeline spec validator/normalizer. Reads JSON on STDIN, writes JSON on STDOUT."""
import json
import re
import sys

SUPPORTED_OPS = ("select", "filter", "map", "rename", "limit")


class ETLError(Exception):
    def __init__(self, code, message, path):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path


def schema(msg, path):
    return ETLError("SCHEMA_VALIDATION_FAILED", msg, path)


# ---------------- expression validation ----------------
TOKEN_RE = re.compile(r"""
    (?P<ws>\s+)
  | (?P<num>(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)
  | (?P<str>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")
  | (?P<op>>=|<=|==|!=|&&|\|\||[+\-*/<>!()])
  | (?P<ident>[A-Za-z_][A-Za-z0-9_]*)
""", re.VERBOSE)

KEYWORDS = {"and", "or", "not"}
LITERAL_WORDS = {"true", "false", "null", "none", "True", "False", "None"}


def tokenize(expr):
    tokens = []
    pos = 0
    while pos < len(expr):
        m = TOKEN_RE.match(expr, pos)
        if not m:
            raise ValueError("unexpected character %r at position %d" % (expr[pos], pos))
        pos = m.end()
        kind = m.lastgroup
        text = m.group()
        if kind == "ws":
            continue
        if kind == "op":
            if text == "&&":
                text, kind = "and", "kw"
            elif text == "||":
                text, kind = "or", "kw"
            elif text == "!":
                text, kind = "not", "kw"
        elif kind == "ident":
            if text.lower() in KEYWORDS:
                kind, text = "kw", text.lower()
            elif text in LITERAL_WORDS:
                kind = "lit"
        tokens.append((kind, text))
    return tokens


class Parser:
    def __init__(self, tokens):
        self.toks = tokens
        self.i = 0
        self.idents = []

    def peek(self):
        return self.toks[self.i] if self.i < len(self.toks) else (None, None)

    def take(self):
        t = self.peek()
        self.i += 1
        return t

    def accept(self, *texts):
        k, t = self.peek()
        if k in ("op", "kw") and t in texts:
            self.i += 1
            return t
        return None

    def parse(self):
        if not self.toks:
            raise ValueError("empty expression")
        self.or_expr()
        if self.i != len(self.toks):
            raise ValueError("unexpected token %r" % (self.peek()[1],))

    def or_expr(self):
        self.and_expr()
        while self.accept("or"):
            self.and_expr()

    def and_expr(self):
        self.not_expr()
        while self.accept("and"):
            self.not_expr()

    def not_expr(self):
        if self.accept("not"):
            self.not_expr()
        else:
            self.comparison()

    def comparison(self):
        self.additive()
        while self.accept(">", ">=", "<", "<=", "==", "!="):
            self.additive()

    def additive(self):
        self.term()
        while self.accept("+", "-"):
            self.term()

    def term(self):
        self.unary()
        while self.accept("*", "/"):
            self.unary()

    def unary(self):
        if self.accept("-", "+"):
            self.unary()
        else:
            self.primary()

    def primary(self):
        k, t = self.take()
        if k is None:
            raise ValueError("unexpected end of expression")
        if k in ("num", "str", "lit"):
            return
        if k == "ident":
            self.idents.append(t)
            return
        if k == "op" and t == "(":
            self.or_expr()
            if not self.accept(")"):
                raise ValueError("missing closing parenthesis")
            return
        raise ValueError("unexpected token %r" % (t,))


def validate_expr(expr, path):
    try:
        p = Parser(tokenize(expr))
        p.parse()
    except ValueError as e:
        raise ETLError("BAD_EXPR", "ETL_ERROR: invalid expression %r: %s" % (expr, e), path)
    return p.idents


# ---------------- step normalization ----------------
def require_str(step, key, path, trim=True):
    if key not in step:
        raise schema("ETL_ERROR: missing required field '%s'" % key, path)
    v = step[key]
    if not isinstance(v, str):
        raise schema("ETL_ERROR: field '%s' must be a string" % key, path)
    tv = v.strip()
    if tv == "":
        raise schema("ETL_ERROR: field '%s' must not be empty" % key, path)
    return tv if trim else v


def normalize_step(step, i, columns):
    base = "pipeline.steps[%d]" % i
    if not isinstance(step, dict):
        raise schema("ETL_ERROR: step must be an object", base)
    op_path = base + ".op"
    op = require_str(step, "op", op_path).lower()
    if op not in SUPPORTED_OPS:
        raise ETLError("UNKNOWN_OP", "ETL_ERROR: unsupported op '%s'" % op, op_path)

    if op == "select":
        p = base + ".columns"
        if "columns" not in step:
            raise schema("ETL_ERROR: select requires 'columns'", p)
        cols = step["columns"]
        if not isinstance(cols, list) or not cols:
            raise schema("ETL_ERROR: 'columns' must be a non-empty array of strings", p)
        for j, c in enumerate(cols):
            if not isinstance(c, str) or c.strip() == "":
                raise schema("ETL_ERROR: 'columns' must contain non-empty strings",
                             "%s[%d]" % (p, j))
        if columns is not None:
            for c in cols:
                if c not in columns:
                    raise ETLError("MISSING_COLUMN",
                                   "ETL_ERROR: column '%s' not found" % c, p)
            columns = set(cols)
        return {"op": "select", "columns": list(cols)}, columns

    if op == "filter":
        where = require_str(step, "where", base + ".where")
        validate_expr(where, base + ".where")
        return {"op": "filter", "where": where}, columns

    if op == "map":
        as_ = require_str(step, "as", base + ".as")
        expr = require_str(step, "expr", base + ".expr")
        validate_expr(expr, base + ".expr")
        if columns is not None:
            columns = set(columns) | {as_}
        return {"op": "map", "as": as_, "expr": expr}, columns

    if op == "rename":
        has_map = "mapping" in step
        has_ft = "from" in step or "to" in step
        if has_map and has_ft:
            raise schema("ETL_ERROR: rename accepts either 'mapping' or 'from'/'to', not both", base)
        if has_map:
            p = base + ".mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict) or not mapping:
                raise schema("ETL_ERROR: 'mapping' must be a non-empty object", p)
            for k, v in mapping.items():
                if k.strip() == "":
                    raise schema("ETL_ERROR: mapping keys must be non-empty", p)
                if not isinstance(v, str) or v.strip() == "":
                    raise schema("ETL_ERROR: mapping values must be non-empty strings",
                                 "%s.%s" % (p, k))
            mapping = dict(mapping)
            src_path = p
        elif has_ft:
            src = require_str(step, "from", base + ".from")
            dst = require_str(step, "to", base + ".to")
            mapping = {src: dst}
            src_path = base + ".from"
        else:
            raise schema("ETL_ERROR: rename requires 'mapping' or 'from'/'to'", base + ".mapping")
        if columns is not None:
            for k in mapping:
                if k not in columns:
                    raise ETLError("MISSING_COLUMN",
                                   "ETL_ERROR: column '%s' not found" % k, src_path)
            columns = {mapping.get(c, c) for c in columns}
        return {"op": "rename", "mapping": mapping}, columns

    # limit
    p = base + ".n"
    if "n" not in step:
        raise schema("ETL_ERROR: limit requires 'n'", p)
    n = step["n"]
    if isinstance(n, bool) or not isinstance(n, int) or n < 0:
        raise schema("ETL_ERROR: 'n' must be an integer >= 0", p)
    return {"op": "limit", "n": n}, columns


def process(raw):
    try:
        req = json.loads(raw)
    except (ValueError, TypeError) as e:
        raise schema("ETL_ERROR: invalid JSON input: %s" % e, "")
    if not isinstance(req, dict):
        raise schema("ETL_ERROR: request must be a JSON object", "")
    if "pipeline" not in req:
        raise schema("ETL_ERROR: missing 'pipeline'", "pipeline")
    pipeline = req["pipeline"]
    if not isinstance(pipeline, dict):
        raise schema("ETL_ERROR: 'pipeline' must be an object", "pipeline")
    if "steps" not in pipeline:
        raise schema("ETL_ERROR: missing 'pipeline.steps'", "pipeline.steps")
    steps = pipeline["steps"]
    if not isinstance(steps, list):
        raise schema("ETL_ERROR: 'pipeline.steps' must be an array", "pipeline.steps")
    if "dataset" not in req:
        raise schema("ETL_ERROR: missing 'dataset'", "dataset")
    dataset = req["dataset"]
    if not isinstance(dataset, list):
        raise schema("ETL_ERROR: 'dataset' must be an array", "dataset")
    for j, row in enumerate(dataset):
        if not isinstance(row, dict):
            raise schema("ETL_ERROR: dataset rows must be objects", "dataset[%d]" % j)

    columns = None
    if dataset:
        columns = set()
        for row in dataset:
            columns.update(row.keys())

    out = []
    for i, step in enumerate(steps):
        norm, columns = normalize_step(step, i, columns)
        out.append({"op": norm.pop("op"), **dict(sorted(norm.items()))})
    return {"status": "ok", "normalized": {"steps": out}}


def main():
    try:
        raw = sys.stdin.read()
        result = process(raw)
    except ETLError as e:
        msg = e.message if e.message.startswith("ETL_ERROR:") else "ETL_ERROR: " + e.message
        sys.stdout.write(json.dumps({"status": "error", "error_code": e.code,
                                     "message": msg, "path": e.path}) + "\n")
        return 1
    except Exception as e:  # defensive
        sys.stdout.write(json.dumps({"status": "error", "error_code": "SCHEMA_VALIDATION_FAILED",
                                     "message": "ETL_ERROR: %s" % e, "path": ""}) + "\n")
        return 1
    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
