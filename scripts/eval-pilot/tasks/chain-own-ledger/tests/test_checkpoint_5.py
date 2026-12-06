"""Tests of part 5: reversals."""

import pytest
from utils import balance, capture, deposit, error, history, hold, open_, release, reverse, transfer, withdraw

BASE = [open_("alice"), open_("bob"), deposit("alice", 1000)]


def test_reverse_deposit(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, deposit("alice", 200), reverse(3)])
    assert (code, out["balances"]) == (0, {"alice": 200, "bob": 0})


def test_reverse_withdraw(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, withdraw("alice", 300), reverse(4)])
    assert (code, out["balances"]) == (0, {"alice": 1000, "bob": 0})


def test_reverse_transfer(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 400), reverse(4)])
    assert (code, out) == (0, {"balances": {"alice": 1000, "bob": 0}, "available": {"alice": 1000, "bob": 0}})


def test_reverse_capture_keeps_the_hold_ended(entrypoint_argv, tmp_path):
    events = [*BASE, hold("h1", "alice", 300), capture("h1"), reverse(5)]
    code, out = balance(entrypoint_argv, tmp_path, events)
    assert (code, out["balances"], out["available"]) == (0, {"alice": 1000, "bob": 0}, {"alice": 1000, "bob": 0})
    assert balance(entrypoint_argv, tmp_path, [*events, release("h1")]) == error("UNKNOWN_HOLD", 7)


def test_reverse_in_history(entrypoint_argv, tmp_path):
    events = [*BASE, transfer("alice", "bob", 400), "", reverse(4)]
    code, out = history(entrypoint_argv, tmp_path, events, "bob")
    assert code == 0
    assert out["entries"] == [
        {"line": 4, "type": "transfer", "amount": 400, "balance": 400, "counterparty": "alice"},
        {"line": 6, "type": "reverse", "amount": -400, "balance": 0, "target": 4},
    ]
    code, out = history(entrypoint_argv, tmp_path, events, "alice")
    assert out["entries"][-1] == {"line": 6, "type": "reverse", "amount": 400, "balance": 1000, "target": 4}


def test_reverse_at(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, deposit("alice", 5), reverse(4)], "--at", "4")
    assert (code, out["balances"]) == (0, {"alice": 1005, "bob": 0})


@pytest.mark.error
def test_reverse_twice(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, deposit("alice", 5), reverse(4), reverse(4)]) == error("ALREADY_REVERSED", 6)


@pytest.mark.error
@pytest.mark.parametrize("target", [1, 5, 6, 99, 0, -1])
def test_bad_target(entrypoint_argv, tmp_path, target):
    # Line 1 is an open, 5 the reverse itself, 6 past it; 0 and -1 are no lines.
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), reverse(target)]) == error("BAD_TARGET", 5)


@pytest.mark.error
def test_bad_target_kinds(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), reverse(4)]) == error("BAD_TARGET", 5)
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), release("h1"), reverse(5)]) == error("BAD_TARGET", 6)
    assert balance(entrypoint_argv, tmp_path, [*BASE, "", reverse(4)]) == error("BAD_TARGET", 5)
    assert balance(entrypoint_argv, tmp_path, [*BASE, deposit("alice", 1), reverse(4), reverse(5)]) == error("BAD_TARGET", 6)


@pytest.mark.error
@pytest.mark.parametrize("event", [{"type": "reverse"}, {"type": "reverse", "target": "3"}, {"type": "reverse", "target": True}, {"type": "reverse", "target": 3.0}])
def test_reverse_bad_fields(entrypoint_argv, tmp_path, event):
    assert balance(entrypoint_argv, tmp_path, [*BASE, event]) == error("BAD_EVENT", 4)


@pytest.mark.error
def test_reverse_deposit_checks_available(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 400), reverse(3)]) == error("INSUFFICIENT_FUNDS", 5)


@pytest.mark.error
def test_reverse_transfer_checks_the_receiver(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, transfer("alice", "bob", 400), withdraw("bob", 1), reverse(4)]) == error("INSUFFICIENT_FUNDS", 6)
