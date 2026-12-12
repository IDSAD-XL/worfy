#!/usr/bin/env python3
"""ETL pipeline spec validator/normalizer.

Reads a JSON request from STDIN, validates and normalizes the pipeline steps,
and writes a JSON response to STDOUT. Exit code 0 on success, 1 on error.
"""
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


def schema_err(msg, path):
    return ETLError("SCHEMA_VALIDATION_FAILED", msg, path)


# --------------------------------------------------------------------------
# Expression tokenizer / parser
# --------------------------------------------------------------------------

KEYWORDS = {"and", "or", "not"}
LITERAL_WORDS = {"true", "false", "null", "True", "False", "None"}

TOKEN_RE = re.compile(
    r"""
    (?P<ws>\s+)
  | (?P<num>(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)
  | (?P<str>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')
  | (?P<ident>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<op>>=|<=|==|!=|>|<|\+|-|\*|/)
  | (?P<lparen>\()
  | (?P<rparen>\))
    """,
    re.VERBOSE,
)


class BadExpr(Exception):
    pass


def tokenize(src):
    tokens = []
    pos = 0
    n = len(src)
    while pos < n:
        m = TOKEN_RE.match(src, pos)
        if not m:
            raise BadExpr("unexpected character %r at position %d" % (src[pos], pos))
        kind = m.lastgroup
        text = m.group(kind)
        pos = m.end()
        if kind == "ws":
            continue
        if kind == "ident":
            if text in KEYWORDS:
                kind = "kw"
            elif text in LITERAL_WORDS:
                kind = "lit"
        tokens.append((kind, text))
    return tokens


class Parser:
    """Recursive-descent parser. Collects referenced identifiers."""

    def __init__(self, tokens):
        self.tokens = tokens
        self.i = 0
        self.idents = []

    def peek(self):
        return self.tokens[self.i] if self.i < len(self.tokens) else (None, None)

    def advance(self):
        tok = self.peek()
        self.i += 1
        return tok

    def parse(self):
        if not self.tokens:
            raise BadExpr("empty expression")
        self.parse_or()
        if self.i != len(self.tokens):
            raise BadExpr("unexpected token %r" % (self.peek()[1],))
        return self.idents

    def parse_or(self):
        self.parse_and()
        while self.peek() == ("kw", "or"):
            self.advance()
            self.parse_and()

    def parse_and(self):
        self.parse_not()
        while self.peek() == ("kw", "and"):
            self.advance()
            self.parse_not()

    def parse_not(self):
        if self.peek() == ("kw", "not"):
            self.advance()
            self.parse_not()
        else:
            self.parse_comparison()

    def parse_comparison(self):
        self.parse_additive()
        kind, text = self.peek()
        if kind == "op" and text in (">", ">=", "<", "<=", "==", "!="):
            self.advance()
            self.parse_additive()
            kind, text = self.peek()
            if kind == "op" and text in (">", ">=", "<", "<=", "==", "!="):
                raise BadExpr("chained comparison %r" % text)

    def parse_additive(self):
        self.parse_multiplicative()
        while True:
            kind, text = self.peek()
            if kind == "op" and text in ("+", "-"):
                self.advance()
                self.parse_multiplicative()
            else:
                break

    def parse_multiplicative(self):
        self.parse_unary()
        while True:
            kind, text = self.peek()
            if kind == "op" and text in ("*", "/"):
                self.advance()
                self.parse_unary()
            else:
                break

    def parse_unary(self):
        kind, text = self.peek()
        if kind == "op" and text in ("-", "+"):
            self.advance()
            # Disallow stacked unary like "--x" / "+-x" as obvious errors.
            k2, t2 = self.peek()
            if k2 == "op":
                raise BadExpr("consecutive operators %r%r" % (text, t2))
            self.parse_unary()
        else:
            self.parse_primary()

    def parse_primary(self):
        kind, text = self.advance()
        if kind is None:
            raise BadExpr("unexpected end of expression")
        if kind in ("num", "str", "lit"):
            return
        if kind == "ident":
            self.idents.append(text)
            return
        if kind == "lparen":
            if self.peek()[0] == "rparen":
                raise BadExpr("empty parentheses")
            self.parse_or()
            if self.advance()[0] != "rparen":
                raise BadExpr("missing closing parenthesis")
            return
        raise BadExpr("unexpected token %r" % text)


def check_expr(src):
    """Validate expression syntax; return list of referenced column names."""
    return Parser(tokenize(src)).parse()


# --------------------------------------------------------------------------
# Step validation
# --------------------------------------------------------------------------

def is_nonempty_str(v):
    return isinstance(v, str) and v.strip() != ""


def require_trimmed_str(step, field, path):
    fpath = "%s.%s" % (path, field)
    if field not in step:
        raise schema_err("missing required field '%s'" % field, fpath)
    v = step[field]
    if not isinstance(v, str):
        raise schema_err("field '%s' must be a string" % field, fpath)
    v = v.strip()
    if not v:
        raise schema_err("field '%s' must not be empty" % field, fpath)
    return v


def check_columns_known(names, known, path):
    if known is None:
        return
    for name in names:
        if name not in known:
            raise ETLError("MISSING_COLUMN", "unknown column '%s'" % name, path)


def validate_expr_field(step, field, path, known):
    expr = require_trimmed_str(step, field, path)
    fpath = "%s.%s" % (path, field)
    try:
        idents = check_expr(expr)
    except BadExpr as e:
        raise ETLError("BAD_EXPR", "invalid expression: %s" % e, fpath)
    check_columns_known(idents, known, fpath)
    return expr


def normalize_step(step, path, known):
    """Return (normalized_step, new_known)."""
    if not isinstance(step, dict):
        raise schema_err("step must be an object", path)
    op_path = path + ".op"
    if "op" not in step:
        raise schema_err("missing required field 'op'", op_path)
    op = step["op"]
    if not isinstance(op, str):
        raise schema_err("field 'op' must be a string", op_path)
    op = op.strip().lower()
    if not op:
        raise schema_err("field 'op' must not be empty", op_path)
    if op not in SUPPORTED_OPS:
        raise ETLError("UNKNOWN_OP", "unsupported op '%s'" % op, op_path)

    if op == "select":
        cpath = path + ".columns"
        if "columns" not in step:
            raise schema_err("missing required field 'columns'", cpath)
        cols = step["columns"]
        if not isinstance(cols, list):
            raise schema_err("field 'columns' must be an array of strings", cpath)
        if not cols:
            raise schema_err("field 'columns' must not be empty", cpath)
        for c in cols:
            if not is_nonempty_str(c):
                raise schema_err("field 'columns' must contain non-empty strings", cpath)
        check_columns_known(cols, known, cpath)
        return {"op": "select", "columns": list(cols)}, set(cols)

    if op == "filter":
        where = validate_expr_field(step, "where", path, known)
        return {"op": "filter", "where": where}, known

    if op == "map":
        as_ = require_trimmed_str(step, "as", path)
        expr = validate_expr_field(step, "expr", path, known)
        new_known = None if known is None else (known | {as_})
        return {"op": "map", "as": as_, "expr": expr}, new_known

    if op == "rename":
        has_mapping = "mapping" in step
        has_from_to = "from" in step or "to" in step
        if has_mapping and has_from_to:
            raise schema_err("rename takes either 'mapping' or 'from'/'to', not both", path)
        if has_mapping:
            mpath = path + ".mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict):
                raise schema_err("field 'mapping' must be an object", mpath)
            if not mapping:
                raise schema_err("field 'mapping' must not be empty", mpath)
            for k, v in mapping.items():
                if not is_nonempty_str(k) or not is_nonempty_str(v):
                    raise schema_err("field 'mapping' must map non-empty strings to non-empty strings", mpath)
            mapping = dict(mapping)
            err_path = mpath
        elif has_from_to:
            src = require_trimmed_str(step, "from", path)
            dst = require_trimmed_str(step, "to", path)
            mapping = {src: dst}
            err_path = path + ".from"
        else:
            raise schema_err("rename requires 'mapping' or 'from'/'to'", path + ".mapping")
        check_columns_known(mapping.keys(), known, err_path)
        new_known = None
        if known is not None:
            new_known = {c for c in known if c not in mapping}
            new_known |= set(mapping.values())
        return {"op": "rename", "mapping": mapping}, new_known

    # limit
    npath = path + ".n"
    if "n" not in step:
        raise schema_err("missing required field 'n'", npath)
    n = step["n"]
    if isinstance(n, bool) or not isinstance(n, int):
        raise schema_err("field 'n' must be an integer", npath)
    if n < 0:
        raise schema_err("field 'n' must be >= 0", npath)
    return {"op": "limit", "n": n}, known


def process(raw):
    try:
        req = json.loads(raw)
    except (ValueError, RecursionError) as e:
        raise schema_err("invalid JSON input: %s" % e, "")
    if not isinstance(req, dict):
        raise schema_err("request must be a JSON object", "")

    if "pipeline" not in req:
        raise schema_err("missing required field 'pipeline'", "pipeline")
    pipeline = req["pipeline"]
    if not isinstance(pipeline, dict):
        raise schema_err("'pipeline' must be an object", "pipeline")
    if "steps" not in pipeline:
        raise schema_err("missing required field 'steps'", "pipeline.steps")
    steps = pipeline["steps"]
    if not isinstance(steps, list):
        raise schema_err("'steps' must be an array", "pipeline.steps")

    if "dataset" not in req:
        raise schema_err("missing required field 'dataset'", "dataset")
    dataset = req["dataset"]
    if not isinstance(dataset, list):
        raise schema_err("'dataset' must be an array", "dataset")
    for i, row in enumerate(dataset):
        if not isinstance(row, dict):
            raise schema_err("dataset rows must be objects", "dataset[%d]" % i)

    # Known columns: unknown (None) when no data rows are given.
    known = None
    if dataset:
        known = set()
        for row in dataset:
            known.update(row.keys())

    normalized = []
    for i, step in enumerate(steps):
        ns, known = normalize_step(step, "pipeline.steps[%d]" % i, known)
        normalized.append(ns)
    return {"status": "ok", "normalized": {"steps": normalized}}


def main():
    raw = sys.stdin.read()
    try:
        result = process(raw)
    except ETLError as e:
        out = {
            "status": "error",
            "error_code": e.code,
            "message": "ETL_ERROR: " + e.message,
            "path": e.path,
        }
        sys.stdout.write(json.dumps(out) + "\n")
        return 1
    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
