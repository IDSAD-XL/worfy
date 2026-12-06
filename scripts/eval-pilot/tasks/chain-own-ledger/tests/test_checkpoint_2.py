"""Tests of part 2: transfers and `--at`."""

import pytest
from utils import balance, deposit, error, open_, transfer, withdraw

BASE = [open_("alice"), open_("bob"), deposit("alice", 1000)]


def test_transfer(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 400)])
    assert (code, out["balances"]) == (0, {"alice": 600, "bob": 400})


def test_transfer_whole_balance_then_back(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 1000), transfer("bob", "alice", 1)])
    assert (code, out["balances"]) == (0, {"alice": 1, "bob": 999})


def test_at(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 400)], "--at", "3")
    assert (code, out["balances"]) == (0, {"alice": 1000, "bob": 0})


def test_at_counts_events_not_lines(entrypoint_argv, tmp_path):
    events = [open_("alice"), "", "", deposit("alice", 10), "", deposit("alice", 20)]
    code, out = balance(entrypoint_argv, tmp_path, events, "--at", "2")
    assert (code, out["balances"]) == (0, {"alice": 10})


def test_at_zero(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, BASE, "--at", "0")
    assert (code, out["balances"]) == (0, {})


def test_at_past_the_end(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, BASE, "--at", "99")
    assert (code, out["balances"]) == (0, {"alice": 1000, "bob": 0})


def test_at_does_not_read_later_lines(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, "{broken", withdraw("bob", 5)], "--at", "3")
    assert (code, out["balances"]) == (0, {"alice": 1000, "bob": 0})


@pytest.mark.error
def test_at_reports_an_earlier_error(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [open_("alice"), withdraw("alice", 1), deposit("alice", 1)], "--at", "3") == error("INSUFFICIENT_FUNDS", 2)


@pytest.mark.error
@pytest.mark.parametrize("value", ["-1", "abc", "1.5", ""])
def test_at_bad_argument(entrypoint_argv, tmp_path, value):
    assert balance(entrypoint_argv, tmp_path, BASE, "--at", value) == error("BAD_ARGUMENT", None)


@pytest.mark.error
def test_transfer_insufficient(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 1001)]) == error("INSUFFICIENT_FUNDS", 4)


@pytest.mark.error
def test_transfer_unknown_account(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "carol", 1)]) == error("UNKNOWN_ACCOUNT", 4)
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("carol", "alice", 1)]) == error("UNKNOWN_ACCOUNT", 4)


@pytest.mark.error
def test_transfer_to_itself(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "alice", 1)]) == error("BAD_EVENT", 4)


@pytest.mark.error
def test_transfer_to_itself_before_unknown_account(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("zed", "zed", 1)]) == error("BAD_EVENT", 4)


@pytest.mark.error
@pytest.mark.parametrize(
    "event",
    [
        {"type": "transfer", "from": "alice", "amount": 1},
        {"type": "transfer", "from": "", "to": "bob", "amount": 1},
        {"type": "transfer", "from": "alice", "to": "bob", "amount": 0},
        {"type": "transfer", "from": "alice", "to": ["bob"], "amount": 1},
    ],
)
def test_transfer_bad_fields(entrypoint_argv, tmp_path, event):
    assert balance(entrypoint_argv, tmp_path, [*BASE, event]) == error("BAD_EVENT", 4)
