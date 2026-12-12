#!/usr/bin/env python3
"""ETL pipeline spec parser: reads JSON from STDIN, validates and normalizes it,
and writes a JSON result to STDOUT. Exit code 0 on success, 1 on error."""

import json
import sys


class ETLError(Exception):
    def __init__(self, code, message, path):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path


def schema(msg, path):
    return ETLError("SCHEMA_VALIDATION_FAILED", msg, path)


# ---------------------------------------------------------------- expressions

KEYWORDS = {"and", "or", "not", "true", "false", "null", "True", "False", "None"}
TWO_CHAR_OPS = {">=", "<=", "==", "!="}
ONE_CHAR_OPS = {"+", "-", "*", "/", ">", "<", "(", ")"}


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
                raise ValueError(f"malformed number at position {i}")
            tokens.append(("num", src[i:j]))
            i = j
            continue
        if c.isalpha() or c == "_":
            j = i
            while j < n and (src[j].isalnum() or src[j] == "_"):
                j += 1
            word = src[i:j]
            if word in ("and", "or", "not"):
                tokens.append(("op", word))
            elif word in KEYWORDS:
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
                raise ValueError(f"unterminated string at position {i}")
            tokens.append(("str", src[i:j + 1]))
            i = j + 1
            continue
        if src[i:i + 2] in TWO_CHAR_OPS:
            tokens.append(("op", src[i:i + 2]))
            i += 2
            continue
        if c in ONE_CHAR_OPS:
            tokens.append(("op", c))
            i += 1
            continue
        raise ValueError(f"unexpected character {c!r} at position {i}")
    return tokens


class Parser:
    """Grammar:
    or_expr  := and_expr ('or' and_expr)*
    and_expr := not_expr ('and' not_expr)*
    not_expr := 'not' not_expr | cmp
    cmp      := add (cmpop add)*
    add      := mul (('+'|'-') mul)*
    mul      := unary (('*'|'/') unary)*
    unary    := ('-'|'+') unary | primary
    primary  := num | str | lit | ident | '(' or_expr ')'
    """

    CMP = {">", ">=", "<", "<=", "==", "!="}

    def __init__(self, tokens):
        self.toks = tokens
        self.pos = 0
        self.idents = []

    def peek(self):
        return self.toks[self.pos] if self.pos < len(self.toks) else None

    def is_op(self, *ops):
        t = self.peek()
        return t is not None and t[0] == "op" and t[1] in ops

    def advance(self):
        t = self.peek()
        self.pos += 1
        return t

    def parse(self):
        if not self.toks:
            raise ValueError("empty expression")
        self.or_expr()
        if self.pos != len(self.toks):
            raise ValueError(f"unexpected token {self.peek()[1]!r}")

    def or_expr(self):
        self.and_expr()
        while self.is_op("or"):
            self.advance()
            self.and_expr()

    def and_expr(self):
        self.not_expr()
        while self.is_op("and"):
            self.advance()
            self.not_expr()

    def not_expr(self):
        if self.is_op("not"):
            self.advance()
            self.not_expr()
        else:
            self.cmp()

    def cmp(self):
        self.add()
        while self.is_op(*self.CMP):
            self.advance()
            self.add()

    def add(self):
        self.mul()
        while self.is_op("+", "-"):
            self.advance()
            self.mul()

    def mul(self):
        self.unary()
        while self.is_op("*", "/"):
            self.advance()
            self.unary()

    def unary(self):
        if self.is_op("-", "+"):
            self.advance()
            self.unary()
        else:
            self.primary()

    def primary(self):
        t = self.peek()
        if t is None:
            raise ValueError("unexpected end of expression")
        kind, val = t
        if kind in ("num", "str", "lit"):
            self.advance()
            return
        if kind == "ident":
            self.idents.append(val)
            self.advance()
            return
        if kind == "op" and val == "(":
            self.advance()
            self.or_expr()
            if not self.is_op(")"):
                raise ValueError("missing closing parenthesis")
            self.advance()
            return
        raise ValueError(f"unexpected token {val!r}")


def check_expr(src, path):
    """Validate expression syntax; return referenced identifiers."""
    try:
        p = Parser(tokenize(src))
        p.parse()
    except ValueError as e:
        raise ETLError("BAD_EXPR", f"invalid expression {src!r}: {e}", path)
    return p.idents


# ---------------------------------------------------------------- validation

SUPPORTED_OPS = ("select", "filter", "map", "rename", "limit")


def require_trimmed_string(step, field, path, code="SCHEMA_VALIDATION_FAILED"):
    fpath = f"{path}.{field}"
    if field not in step:
        raise schema(f"missing required field '{field}'", fpath)
    val = step[field]
    if not isinstance(val, str):
        raise schema(f"field '{field}' must be a string", fpath)
    val = val.strip()
    if not val:
        raise schema(f"field '{field}' must not be empty", fpath)
    return val


def normalize_step(step, i, columns):
    """Validate and normalize one step. `columns` is the set of known
    columns (or None when unknown); returns (normalized_step, new_columns)."""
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
        cpath = f"{path}.columns"
        if "columns" not in step:
            raise schema("missing required field 'columns'", cpath)
        cols = step["columns"]
        if not isinstance(cols, list):
            raise schema("field 'columns' must be an array of strings", cpath)
        if not cols:
            raise schema("field 'columns' must not be empty", cpath)
        for j, c in enumerate(cols):
            if not isinstance(c, str):
                raise schema("column names must be strings", cpath)
            if not c.strip():
                raise schema("column names must not be empty", cpath)
        if columns is not None:
            for j, c in enumerate(cols):
                if c not in columns:
                    raise ETLError("MISSING_COLUMN", f"unknown column '{c}'",
                                   cpath)
            columns = set(cols)
        out["columns"] = list(cols)

    elif op == "filter":
        where = require_trimmed_string(step, "where", path)
        idents = check_expr(where, f"{path}.where")
        if columns is not None:
            for name in idents:
                if name not in columns:
                    raise ETLError("MISSING_COLUMN", f"unknown column '{name}'",
                                   f"{path}.where")
        out["where"] = where

    elif op == "map":
        as_ = require_trimmed_string(step, "as", path)
        expr = require_trimmed_string(step, "expr", path)
        idents = check_expr(expr, f"{path}.expr")
        if columns is not None:
            for name in idents:
                if name not in columns:
                    raise ETLError("MISSING_COLUMN", f"unknown column '{name}'",
                                   f"{path}.expr")
            columns = columns | {as_}
        out["as"] = as_
        out["expr"] = expr

    elif op == "rename":
        has_mapping = "mapping" in step
        has_from = "from" in step
        has_to = "to" in step
        if has_mapping and (has_from or has_to):
            raise schema("rename takes either 'mapping' or 'from'/'to', not both",
                         path)
        if has_mapping:
            mpath = f"{path}.mapping"
            mapping = step["mapping"]
            if not isinstance(mapping, dict):
                raise schema("field 'mapping' must be an object", mpath)
            if not mapping:
                raise schema("field 'mapping' must not be empty", mpath)
            for k, v in mapping.items():
                if not k.strip():
                    raise schema("mapping keys must not be empty", mpath)
                if not isinstance(v, str):
                    raise schema("mapping values must be strings", f"{mpath}.{k}")
                if not v.strip():
                    raise schema("mapping values must not be empty", f"{mpath}.{k}")
            mapping = dict(mapping)
            ref_path = mpath
        elif has_from or has_to:
            src = require_trimmed_string(step, "from", path)
            dst = require_trimmed_string(step, "to", path)
            mapping = {src: dst}
            ref_path = f"{path}.from"
        else:
            raise schema("rename requires 'mapping' or 'from' and 'to'",
                         f"{path}.mapping")
        if columns is not None:
            for k in mapping:
                if k not in columns:
                    raise ETLError("MISSING_COLUMN", f"unknown column '{k}'",
                                   ref_path if ref_path.endswith(".from")
                                   else f"{ref_path}.{k}")
            columns = {mapping.get(c, c) for c in columns}
        out["mapping"] = mapping

    elif op == "limit":
        npath = f"{path}.n"
        if "n" not in step:
            raise schema("missing required field 'n'", npath)
        n = step["n"]
        if isinstance(n, bool) or not isinstance(n, int):
            raise schema("field 'n' must be an integer", npath)
        if n < 0:
            raise schema("field 'n' must be >= 0", npath)
        out["n"] = n

    ordered = {"op": out.pop("op")}
    for k in sorted(out):
        ordered[k] = out[k]
    return ordered, columns


def process(req):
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

    # Column tracking only when the dataset gives us concrete columns.
    columns = None
    if dataset:
        columns = set()
        for row in dataset:
            columns.update(row.keys())

    normalized = []
    for i, step in enumerate(steps):
        norm, columns = normalize_step(step, i, columns)
        normalized.append(norm)
    return {"status": "ok", "normalized": {"steps": normalized}}


def main():
    try:
        raw = sys.stdin.read()
        try:
            req = json.loads(raw)
        except (json.JSONDecodeError, ValueError) as e:
            raise schema(f"invalid JSON input: {e}", "")
        result = process(req)
    except ETLError as e:
        err = {
            "status": "error",
            "error_code": e.code,
            "message": f"ETL_ERROR: {e.message}",
            "path": e.path,
        }
        sys.stdout.write(json.dumps(err) + "\n")
        return 1
    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
