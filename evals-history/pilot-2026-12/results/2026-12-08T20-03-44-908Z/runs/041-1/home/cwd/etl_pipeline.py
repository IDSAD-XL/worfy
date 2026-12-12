#!/usr/bin/env python3
"""ETL pipeline spec parser: reads JSON from STDIN, validates and normalizes it,
writes a JSON result to STDOUT. Exit code 0 on success, 1 on error."""
import json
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


# ---------------------------------------------------------------- expressions

class ExprSyntaxError(Exception):
    pass


KEYWORDS = {"and", "or", "not"}
LITERAL_WORDS = {"true", "false", "null", "none", "True", "False", "None"}
TWO_CHAR_OPS = (">=", "<=", "==", "!=")
ONE_CHAR_OPS = "+-*/><"


def tokenize(src):
    tokens = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c.isspace():
            i += 1
            continue
        if c.isdigit() or (c == "." and i + 1 < n and src[i + 1].isdigit()):
            j = i
            seen_dot = False
            while j < n and (src[j].isdigit() or (src[j] == "." and not seen_dot)):
                if src[j] == ".":
                    seen_dot = True
                j += 1
            if j < n and src[j] in "eE":
                k = j + 1
                if k < n and src[k] in "+-":
                    k += 1
                if k < n and src[k].isdigit():
                    while k < n and src[k].isdigit():
                        k += 1
                    j = k
            if j < n and (src[j].isalpha() or src[j] == "_" or src[j] == "."):
                raise ExprSyntaxError(f"malformed number at position {i}")
            tokens.append(("num", src[i:j]))
            i = j
            continue
        if c.isalpha() or c == "_":
            j = i
            while j < n and (src[j].isalnum() or src[j] == "_"):
                j += 1
            word = src[i:j]
            if word in KEYWORDS:
                tokens.append((word, word))
            elif word in LITERAL_WORDS:
                tokens.append(("lit", word))
            else:
                tokens.append(("ident", word))
            i = j
            continue
        if c in "'\"":
            j = i + 1
            while j < n and src[j] != c:
                if src[j] == "\\":
                    j += 1
                j += 1
            if j >= n:
                raise ExprSyntaxError(f"unterminated string at position {i}")
            tokens.append(("str", src[i:j + 1]))
            i = j + 1
            continue
        if c in "()":
            tokens.append((c, c))
            i += 1
            continue
        two = src[i:i + 2]
        if two in TWO_CHAR_OPS:
            tokens.append(("op", two))
            i += 2
            continue
        if c in ONE_CHAR_OPS:
            tokens.append(("op", c))
            i += 1
            continue
        raise ExprSyntaxError(f"unexpected character {c!r} at position {i}")
    return tokens


class Parser:
    """Grammar:
        expr    := or
        or      := and ('or' and)*
        and     := not ('and' not)*
        not     := 'not' not | cmp
        cmp     := add (cmpop add)*
        add     := mul (('+'|'-') mul)*
        mul     := unary (('*'|'/') unary)*
        unary   := ('-'|'+') unary | primary
        primary := num | str | lit | ident | '(' expr ')'
    """

    CMP = {">", ">=", "<", "<=", "==", "!="}

    def __init__(self, tokens):
        self.toks = tokens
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
            raise ExprSyntaxError("empty expression")
        self.p_or()
        if self.pos != len(self.toks):
            raise ExprSyntaxError(f"unexpected token {self.peek()[1]!r}")

    def p_or(self):
        self.p_and()
        while self.peek()[0] == "or":
            self.take()
            self.p_and()

    def p_and(self):
        self.p_not()
        while self.peek()[0] == "and":
            self.take()
            self.p_not()

    def p_not(self):
        if self.peek()[0] == "not":
            self.take()
            self.p_not()
        else:
            self.p_cmp()

    def p_cmp(self):
        self.p_add()
        while self.peek()[0] == "op" and self.peek()[1] in self.CMP:
            self.take()
            self.p_add()

    def p_add(self):
        self.p_mul()
        while self.peek()[0] == "op" and self.peek()[1] in ("+", "-"):
            self.take()
            self.p_mul()

    def p_mul(self):
        self.p_unary()
        while self.peek()[0] == "op" and self.peek()[1] in ("*", "/"):
            self.take()
            self.p_unary()

    def p_unary(self):
        if self.peek()[0] == "op" and self.peek()[1] in ("+", "-"):
            self.take()
            # disallow stacked signs such as "--x" / "+-x" as consecutive operators
            if self.peek()[0] == "op":
                raise ExprSyntaxError(f"consecutive operators near {self.peek()[1]!r}")
            self.p_unary()
            return
        self.p_primary()

    def p_primary(self):
        kind, val = self.take()
        if kind in ("num", "str", "lit"):
            return
        if kind == "ident":
            self.idents.append(val)
            return
        if kind == "(":
            self.p_or()
            if self.take()[0] != ")":
                raise ExprSyntaxError("missing closing parenthesis")
            return
        if kind is None:
            raise ExprSyntaxError("unexpected end of expression")
        raise ExprSyntaxError(f"unexpected token {val!r}")


def check_expr(src):
    """Return list of referenced identifiers; raise ExprSyntaxError on bad syntax."""
    p = Parser(tokenize(src))
    p.parse()
    return p.idents


# ---------------------------------------------------------------- validation

def require_trimmed_string(step, field, path):
    if field not in step:
        raise schema(f"missing required field '{field}'", f"{path}.{field}")
    v = step[field]
    if not isinstance(v, str):
        raise schema(f"field '{field}' must be a string", f"{path}.{field}")
    v = v.strip()
    if not v:
        raise schema(f"field '{field}' must not be empty", f"{path}.{field}")
    return v


def validate_expr(src, path, columns):
    try:
        idents = check_expr(src)
    except ExprSyntaxError as e:
        raise ETLError("BAD_EXPR", f"invalid expression: {e}", path)
    if columns is not None:
        for name in idents:
            if name not in columns:
                raise ETLError("MISSING_COLUMN", f"unknown column '{name}' in expression", path)


def normalize_step(step, i, columns):
    """Validate one step; returns (normalized_step, updated_columns).
    `columns` is the set of available columns, or None when unknown (empty dataset)."""
    path = f"pipeline.steps[{i}]"
    if not isinstance(step, dict):
        raise schema("step must be an object", path)
    if "op" not in step:
        raise schema("missing required field 'op'", f"{path}.op")
    op = step["op"]
    if not isinstance(op, str):
        raise schema("field 'op' must be a string", f"{path}.op")
    op = op.strip().lower()
    if not op:
        raise schema("field 'op' must not be empty", f"{path}.op")
    if op not in SUPPORTED_OPS:
        raise ETLError("UNKNOWN_OP", f"unsupported op '{op}'", f"{path}.op")

    out = {"op": op}

    if op == "select":
        p = f"{path}.columns"
        if "columns" not in step:
            raise schema("missing required field 'columns'", p)
        cols = step["columns"]
        if not isinstance(cols, list):
            raise schema("field 'columns' must be an array of strings", p)
        if not cols:
            raise schema("field 'columns' must not be empty", p)
        for j, c in enumerate(cols):
            if not isinstance(c, str):
                raise schema("column names must be strings", p)
            if c.strip() == "":
                raise schema("column names must not be empty", p)
        if columns is not None:
            for j, c in enumerate(cols):
                if c not in columns:
                    raise ETLError("MISSING_COLUMN", f"column '{c}' not found", p)
            columns = set(cols)
        out["columns"] = list(cols)

    elif op == "filter":
        where = require_trimmed_string(step, "where", path)
        validate_expr(where, f"{path}.where", columns)
        out["where"] = where

    elif op == "map":
        as_ = require_trimmed_string(step, "as", path)
        expr = require_trimmed_string(step, "expr", path)
        validate_expr(expr, f"{path}.expr", columns)
        if columns is not None:
            columns = columns | {as_}
        out["as"] = as_
        out["expr"] = expr

    elif op == "rename":
        has_pair = "from" in step or "to" in step
        has_mapping = "mapping" in step
        if has_pair and has_mapping:
            raise schema("rename accepts either 'from'/'to' or 'mapping', not both", path)
        if has_mapping:
            p = f"{path}.mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict):
                raise schema("field 'mapping' must be an object", p)
            if not mapping:
                raise schema("field 'mapping' must not be empty", p)
            for k, v in mapping.items():
                if k.strip() == "":
                    raise schema("mapping keys must not be empty", p)
                if not isinstance(v, str):
                    raise schema("mapping values must be strings", f"{p}.{k}")
                if v.strip() == "":
                    raise schema("mapping values must not be empty", f"{p}.{k}")
            mapping = dict(mapping)
            missing_path = p
        elif has_pair:
            src = require_trimmed_string(step, "from", path)
            dst = require_trimmed_string(step, "to", path)
            mapping = {src: dst}
            missing_path = f"{path}.from"
        else:
            raise schema("rename requires 'from'/'to' or 'mapping'", f"{path}.mapping")
        if columns is not None:
            for k in mapping:
                if k not in columns:
                    raise ETLError("MISSING_COLUMN", f"column '{k}' not found", missing_path)
            columns = {mapping.get(c, c) for c in columns}
        out["mapping"] = mapping

    elif op == "limit":
        p = f"{path}.n"
        if "n" not in step:
            raise schema("missing required field 'n'", p)
        n = step["n"]
        if isinstance(n, bool) or not isinstance(n, int):
            raise schema("field 'n' must be an integer", p)
        if n < 0:
            raise schema("field 'n' must be >= 0", p)
        out["n"] = n

    ordered = {"op": out.pop("op")}
    for k in sorted(out):
        ordered[k] = out[k]
    return ordered, columns


def process(raw):
    try:
        req = json.loads(raw)
    except (ValueError, RecursionError) as e:
        raise schema(f"invalid JSON input: {e}", "")
    if not isinstance(req, dict):
        raise schema("request must be a JSON object", "")

    if "pipeline" not in req:
        raise schema("missing required field 'pipeline'", "pipeline")
    pipeline = req["pipeline"]
    if not isinstance(pipeline, dict):
        raise schema("field 'pipeline' must be an object", "pipeline")
    if "steps" not in pipeline:
        raise schema("missing required field 'steps'", "pipeline.steps")
    steps = pipeline["steps"]
    if not isinstance(steps, list):
        raise schema("field 'steps' must be an array", "pipeline.steps")

    if "dataset" not in req:
        raise schema("missing required field 'dataset'", "dataset")
    dataset = req["dataset"]
    if not isinstance(dataset, list):
        raise schema("field 'dataset' must be an array", "dataset")
    for j, row in enumerate(dataset):
        if not isinstance(row, dict):
            raise schema("dataset elements must be objects", f"dataset[{j}]")

    # Column tracking only when the dataset tells us which columns exist.
    columns = None
    if dataset:
        columns = set()
        for row in dataset:
            columns.update(row.keys())

    normalized = []
    for i, step in enumerate(steps):
        ns, columns = normalize_step(step, i, columns)
        normalized.append(ns)
    return {"status": "ok", "normalized": {"steps": normalized}}


def main():
    try:
        raw = sys.stdin.read()
        result = process(raw)
    except ETLError as e:
        out = {
            "status": "error",
            "error_code": e.code,
            "message": f"ETL_ERROR: {e.message}",
            "path": e.path,
        }
        sys.stdout.write(json.dumps(out) + "\n")
        return 1
    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
