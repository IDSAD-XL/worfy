"""Tests of part 1: balances from an event log."""

import pytest
from utils import balance, deposit, error, open_, run, withdraw


def test_open_and_deposit(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("alice", 500), deposit("alice", 250)])
    assert code == 0
    assert out["balances"] == {"alice": 750}


def test_withdraw(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("alice", 1000), withdraw("alice", 300)])
    assert code == 0
    assert out["balances"] == {"alice": 700}


def test_every_opened_account_listed(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [open_("bob"), open_("alice"), deposit("bob", 5)])
    assert code == 0
    assert out["balances"] == {"alice": 0, "bob": 5}


def test_withdraw_to_zero(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [open_("a"), deposit("a", 40), withdraw("a", 40)])
    assert (code, out["balances"]) == (0, {"a": 0})


def test_blank_lines_skipped(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, ["", open_("alice"), "   ", deposit("alice", 9), ""])
    assert (code, out["balances"]) == (0, {"alice": 9})


def test_no_events(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [])
    assert (code, out["balances"]) == (0, {})


def test_other_keys_ignored(entrypoint_argv, tmp_path):
    events = [{**open_("alice"), "note": "x"}, {**deposit("alice", 3), "currency": "EUR"}]
    code, out = balance(entrypoint_argv, tmp_path, events)
    assert (code, out["balances"]) == (0, {"alice": 3})


def test_account_names_kept_exactly(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [open_("Alice Smith"), open_("alice"), deposit("Alice Smith", 1)])
    assert (code, out["balances"]) == (0, {"Alice Smith": 1, "alice": 0})


@pytest.mark.error
def test_insufficient_funds(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("alice", 100), withdraw("alice", 101)]) == error("INSUFFICIENT_FUNDS", 3)


@pytest.mark.error
def test_unknown_account(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("bob", 1)]) == error("UNKNOWN_ACCOUNT", 2)


@pytest.mark.error
def test_duplicate_account(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("alice", 1), open_("alice")]) == error("DUPLICATE_ACCOUNT", 3)


@pytest.mark.error
def test_line_numbers_count_blank_lines(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), "", "{not json"]) == error("BAD_EVENT", 3)


@pytest.mark.error
@pytest.mark.parametrize("amount", [0, -5, 1.5, "10", True, None])
def test_bad_amount(entrypoint_argv, tmp_path, amount):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), deposit("alice", amount)]) == error("BAD_EVENT", 2)


@pytest.mark.error
def test_missing_amount(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), {"type": "withdraw", "account": "alice"}]) == error("BAD_EVENT", 2)


@pytest.mark.error
@pytest.mark.parametrize("event", ['{"type": "teleport", "account": "alice"}', "[1, 2]", '"open"', '{"account": "alice"}', '{"type": "open", "account": ""}', '{"type": "open", "account": 7}'])
def test_bad_event(entrypoint_argv, tmp_path, event):
    assert balance(entrypoint_argv, tmp_path, [event]) == error("BAD_EVENT", 1)


@pytest.mark.error
def test_bad_event_before_unknown_account(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [deposit("nobody", -1)]) == error("BAD_EVENT", 1)


@pytest.mark.error
def test_first_error_stops(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), withdraw("alice", 5), "{broken"]) == error("INSUFFICIENT_FUNDS", 2)


@pytest.mark.error
def test_missing_file(entrypoint_argv, tmp_path):
    assert run(entrypoint_argv, "balance", "--file", str(tmp_path / "none.ndjson")) == error("FILE_NOT_FOUND", None)
