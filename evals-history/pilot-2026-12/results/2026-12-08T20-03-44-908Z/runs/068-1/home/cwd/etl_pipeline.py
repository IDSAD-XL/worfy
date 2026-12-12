#!/usr/bin/env python3
"""ETL pipeline specification validator / normalizer.

Reads a JSON request from STDIN, validates and normalizes the pipeline steps,
and writes a JSON response to STDOUT. Exit code 0 on success, 1 on error.
"""
import json
import sys


class ETLError(Exception):
    def __init__(self, code, message, path):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path


def fail(code, message, path):
    raise ETLError(code, message, path)


# ---------------------------------------------------------------------------
# Expression tokenizer / parser
# ---------------------------------------------------------------------------

KEYWORDS = {"and", "or", "not"}
LITERAL_WORDS = {"true", "false", "null", "none", "True", "False", "None"}
COMPARE_OPS = {">", ">=", "<", "<=", "==", "!="}
ARITH_OPS = {"+", "-", "*", "/"}


def tokenize(expr):
    tokens = []
    i = 0
    n = len(expr)
    while i < n:
        c = expr[i]
        if c.isspace():
            i += 1
            continue
        if c.isdigit() or (c == "." and i + 1 < n and expr[i + 1].isdigit()):
            j = i
            seen_dot = False
            while j < n and (expr[j].isdigit() or (expr[j] == "." and not seen_dot)):
                if expr[j] == ".":
                    seen_dot = True
                j += 1
            # exponent
            if j < n and expr[j] in "eE":
                k = j + 1
                if k < n and expr[k] in "+-":
                    k += 1
                if k < n and expr[k].isdigit():
                    while k < n and expr[k].isdigit():
                        k += 1
                    j = k
            if j < n and (expr[j].isalpha() or expr[j] == "_" or expr[j] == "."):
                raise ValueError("malformed number near position %d" % i)
            tokens.append(("num", expr[i:j]))
            i = j
            continue
        if c.isalpha() or c == "_":
            j = i
            while j < n and (expr[j].isalnum() or expr[j] == "_"):
                j += 1
            word = expr[i:j]
            if word in KEYWORDS:
                tokens.append(("kw", word))
            elif word in LITERAL_WORDS:
                tokens.append(("lit", word))
            else:
                tokens.append(("ident", word))
            i = j
            continue
        if c in "'\"":
            j = i + 1
            buf = []
            while j < n and expr[j] != c:
                if expr[j] == "\\" and j + 1 < n:
                    buf.append(expr[j + 1])
                    j += 2
                    continue
                buf.append(expr[j])
                j += 1
            if j >= n:
                raise ValueError("unterminated string literal")
            tokens.append(("str", "".join(buf)))
            i = j + 1
            continue
        two = expr[i:i + 2]
        if two in (">=", "<=", "==", "!="):
            tokens.append(("op", two))
            i += 2
            continue
        if c in "<>+-*/":
            tokens.append(("op", c))
            i += 1
            continue
        if c == "(":
            tokens.append(("lparen", c))
            i += 1
            continue
        if c == ")":
            tokens.append(("rparen", c))
            i += 1
            continue
        raise ValueError("unexpected character %r at position %d" % (c, i))
    return tokens


class Parser:
    """Recursive-descent parser. Collects referenced identifiers."""

    def __init__(self, tokens):
        self.tokens = tokens
        self.pos = 0
        self.idents = []

    def peek(self):
        if self.pos < len(self.tokens):
            return self.tokens[self.pos]
        return None

    def advance(self):
        tok = self.peek()
        self.pos += 1
        return tok

    def parse(self):
        if not self.tokens:
            raise ValueError("empty expression")
        self.parse_or()
        if self.peek() is not None:
            raise ValueError("unexpected token %r" % (self.peek()[1],))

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
        tok = self.peek()
        if tok is not None and tok[0] == "op" and tok[1] in COMPARE_OPS:
            self.advance()
            self.parse_additive()
            tok = self.peek()
            if tok is not None and tok[0] == "op" and tok[1] in COMPARE_OPS:
                # allow chained comparisons (a < b < c)
                while tok is not None and tok[0] == "op" and tok[1] in COMPARE_OPS:
                    self.advance()
                    self.parse_additive()
                    tok = self.peek()

    def parse_additive(self):
        self.parse_multiplicative()
        while True:
            tok = self.peek()
            if tok is not None and tok[0] == "op" and tok[1] in ("+", "-"):
                self.advance()
                self.parse_multiplicative()
            else:
                break

    def parse_multiplicative(self):
        self.parse_unary()
        while True:
            tok = self.peek()
            if tok is not None and tok[0] == "op" and tok[1] in ("*", "/"):
                self.advance()
                self.parse_unary()
            else:
                break

    def parse_unary(self):
        tok = self.peek()
        if tok is not None and tok[0] == "op" and tok[1] in ("+", "-"):
            self.advance()
            # disallow things like "--x" / "+-x" (consecutive operators)
            nxt = self.peek()
            if nxt is not None and nxt[0] == "op":
                raise ValueError("consecutive operators %r%r" % (tok[1], nxt[1]))
            self.parse_unary()
            return
        self.parse_primary()

    def parse_primary(self):
        tok = self.advance()
        if tok is None:
            raise ValueError("unexpected end of expression")
        kind, val = tok
        if kind in ("num", "str", "lit"):
            return
        if kind == "ident":
            self.idents.append(val)
            return
        if kind == "lparen":
            if self.peek() is not None and self.peek()[0] == "rparen":
                raise ValueError("empty parentheses")
            self.parse_or()
            closing = self.advance()
            if closing is None or closing[0] != "rparen":
                raise ValueError("missing closing parenthesis")
            return
        raise ValueError("unexpected token %r" % (val,))


def check_expr(expr):
    """Validate expression syntax; returns list of referenced identifiers."""
    tokens = tokenize(expr)
    parser = Parser(tokens)
    parser.parse()
    return parser.idents


# ---------------------------------------------------------------------------
# Step validation / normalization
# ---------------------------------------------------------------------------

SUPPORTED_OPS = ("select", "filter", "map", "rename", "limit")


def type_name(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "string"
    if isinstance(v, list):
        return "array"
    if isinstance(v, dict):
        return "object"
    return type(v).__name__


def require_trimmed_string(step, field, base):
    path = "%s.%s" % (base, field)
    if field not in step:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field '%s'" % field, path)
    v = step[field]
    if not isinstance(v, str):
        fail("SCHEMA_VALIDATION_FAILED",
             "field '%s' must be a string, got %s" % (field, type_name(v)), path)
    t = v.strip()
    if not t:
        fail("SCHEMA_VALIDATION_FAILED", "field '%s' must not be empty" % field, path)
    return t


def validate_expr(expr, field, base, columns):
    path = "%s.%s" % (base, field)
    try:
        idents = check_expr(expr)
    except ValueError as e:
        fail("BAD_EXPR", "invalid expression in '%s': %s" % (field, e), path)
    if columns is not None:
        for name in idents:
            if name not in columns:
                fail("MISSING_COLUMN",
                     "expression references unknown column '%s'" % name, path)


def normalize_step(step, idx, columns):
    """Validate and normalize a single step.

    `columns` is the set of known columns (or None if unknown); returns
    (normalized_step, new_columns).
    """
    base = "pipeline.steps[%d]" % idx
    if not isinstance(step, dict):
        fail("SCHEMA_VALIDATION_FAILED",
             "step must be an object, got %s" % type_name(step), base)

    op_path = base + ".op"
    if "op" not in step:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'op'", op_path)
    op_raw = step["op"]
    if not isinstance(op_raw, str):
        fail("SCHEMA_VALIDATION_FAILED",
             "field 'op' must be a string, got %s" % type_name(op_raw), op_path)
    op = op_raw.strip().lower()
    if not op:
        fail("SCHEMA_VALIDATION_FAILED", "field 'op' must not be empty", op_path)
    if op not in SUPPORTED_OPS:
        fail("UNKNOWN_OP", "unsupported op '%s'" % op, op_path)

    out = {"op": op}

    if op == "select":
        path = base + ".columns"
        if "columns" not in step:
            fail("SCHEMA_VALIDATION_FAILED", "missing required field 'columns'", path)
        cols = step["columns"]
        if not isinstance(cols, list):
            fail("SCHEMA_VALIDATION_FAILED",
                 "field 'columns' must be an array, got %s" % type_name(cols), path)
        if not cols:
            fail("SCHEMA_VALIDATION_FAILED", "field 'columns' must not be empty", path)
        for j, c in enumerate(cols):
            if not isinstance(c, str):
                fail("SCHEMA_VALIDATION_FAILED",
                     "columns[%d] must be a string, got %s" % (j, type_name(c)), path)
            if not c.strip():
                fail("SCHEMA_VALIDATION_FAILED",
                     "columns[%d] must not be empty" % j, path)
        if columns is not None:
            for c in cols:
                if c not in columns:
                    fail("MISSING_COLUMN", "column '%s' not found" % c, path)
        out["columns"] = list(cols)
        new_cols = set(cols) if columns is not None else None
        return out, new_cols

    if op == "filter":
        where = require_trimmed_string(step, "where", base)
        validate_expr(where, "where", base, columns)
        out["where"] = where
        return out, columns

    if op == "map":
        as_ = require_trimmed_string(step, "as", base)
        expr = require_trimmed_string(step, "expr", base)
        validate_expr(expr, "expr", base, columns)
        out["as"] = as_
        out["expr"] = expr
        new_cols = None
        if columns is not None:
            new_cols = set(columns)
            new_cols.add(as_)
        return out, new_cols

    if op == "rename":
        has_mapping = "mapping" in step
        has_from = "from" in step
        has_to = "to" in step
        if has_mapping and (has_from or has_to):
            fail("SCHEMA_VALIDATION_FAILED",
                 "rename must use either 'mapping' or 'from'/'to', not both",
                 base + ".mapping")
        if has_mapping:
            path = base + ".mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict):
                fail("SCHEMA_VALIDATION_FAILED",
                     "field 'mapping' must be an object, got %s" % type_name(mapping),
                     path)
            if not mapping:
                fail("SCHEMA_VALIDATION_FAILED", "field 'mapping' must not be empty", path)
            for k, v in mapping.items():
                if not k.strip():
                    fail("SCHEMA_VALIDATION_FAILED",
                         "mapping keys must not be empty", path)
                if not isinstance(v, str):
                    fail("SCHEMA_VALIDATION_FAILED",
                         "mapping value for '%s' must be a string, got %s"
                         % (k, type_name(v)), path)
                if not v.strip():
                    fail("SCHEMA_VALIDATION_FAILED",
                         "mapping value for '%s' must not be empty" % k, path)
            mapping = dict(mapping)
            src_path = path
        elif has_from or has_to:
            src = require_trimmed_string(step, "from", base)
            dst = require_trimmed_string(step, "to", base)
            mapping = {src: dst}
            src_path = base + ".from"
        else:
            fail("SCHEMA_VALIDATION_FAILED",
                 "rename requires 'mapping' or 'from' and 'to'", base + ".mapping")
        new_cols = None
        if columns is not None:
            for k in mapping:
                if k not in columns:
                    fail("MISSING_COLUMN", "column '%s' not found" % k, src_path)
            new_cols = set(c for c in columns if c not in mapping)
            new_cols.update(mapping.values())
        out["mapping"] = mapping
        return out, new_cols

    if op == "limit":
        path = base + ".n"
        if "n" not in step:
            fail("SCHEMA_VALIDATION_FAILED", "missing required field 'n'", path)
        nval = step["n"]
        if isinstance(nval, bool) or not isinstance(nval, int):
            fail("SCHEMA_VALIDATION_FAILED",
                 "field 'n' must be an integer, got %s" % type_name(nval), path)
        if nval < 0:
            fail("SCHEMA_VALIDATION_FAILED", "field 'n' must be >= 0", path)
        out["n"] = nval
        return out, columns

    fail("UNKNOWN_OP", "unsupported op '%s'" % op, op_path)  # pragma: no cover


def order_step(step):
    ordered = {"op": step["op"]}
    for k in sorted(k for k in step if k != "op"):
        ordered[k] = step[k]
    return ordered


def _reject_constant(name):
    raise ValueError("invalid JSON constant %s" % name)


def process(raw):
    try:
        req = json.loads(raw, parse_constant=_reject_constant)
    except (ValueError, RecursionError) as e:
        fail("SCHEMA_VALIDATION_FAILED", "invalid JSON input: %s" % e, "")
    if not isinstance(req, dict):
        fail("SCHEMA_VALIDATION_FAILED", "request must be a JSON object", "")

    if "pipeline" not in req:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'pipeline'", "pipeline")
    pipeline = req["pipeline"]
    if not isinstance(pipeline, dict):
        fail("SCHEMA_VALIDATION_FAILED",
             "field 'pipeline' must be an object, got %s" % type_name(pipeline),
             "pipeline")
    if "steps" not in pipeline:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'steps'",
             "pipeline.steps")
    steps = pipeline["steps"]
    if not isinstance(steps, list):
        fail("SCHEMA_VALIDATION_FAILED",
             "field 'steps' must be an array, got %s" % type_name(steps),
             "pipeline.steps")

    if "dataset" not in req:
        fail("SCHEMA_VALIDATION_FAILED", "missing required field 'dataset'", "dataset")
    dataset = req["dataset"]
    if not isinstance(dataset, list):
        fail("SCHEMA_VALIDATION_FAILED",
             "field 'dataset' must be an array, got %s" % type_name(dataset), "dataset")
    for i, row in enumerate(dataset):
        if not isinstance(row, dict):
            fail("SCHEMA_VALIDATION_FAILED",
                 "dataset[%d] must be an object, got %s" % (i, type_name(row)),
                 "dataset[%d]" % i)

    # Column tracking only when the dataset provides concrete rows.
    columns = None
    if dataset:
        columns = set()
        for row in dataset:
            columns.update(row.keys())

    normalized = []
    for idx, step in enumerate(steps):
        out, columns = normalize_step(step, idx, columns)
        normalized.append(order_step(out))

    return {"status": "ok", "normalized": {"steps": normalized}}


def main():
    try:
        raw = sys.stdin.read()
    except Exception as e:  # pragma: no cover
        raw = None
        err = ETLError("SCHEMA_VALIDATION_FAILED", "cannot read input: %s" % e, "")
    try:
        if raw is None:
            raise err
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
