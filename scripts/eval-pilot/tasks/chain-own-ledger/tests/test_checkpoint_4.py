"""Tests of part 4: holds and the available balance."""

import pytest
from utils import balance, capture, deposit, error, history, hold, open_, release, transfer, withdraw

BASE = [open_("alice"), open_("bob"), deposit("alice", 1000)]


def test_hold_lowers_available_only(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 300)])
    assert code == 0
    assert out == {"balances": {"alice": 1000, "bob": 0}, "available": {"alice": 700, "bob": 0}}


def test_capture_pays_the_hold(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 300), capture("h1")])
    assert (code, out) == (0, {"balances": {"alice": 700, "bob": 0}, "available": {"alice": 700, "bob": 0}})


def test_release_frees_the_hold(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 300), release("h1"), withdraw("alice", 1000)])
    assert (code, out) == (0, {"balances": {"alice": 0, "bob": 0}, "available": {"alice": 0, "bob": 0}})


def test_example_of_the_specification(entrypoint_argv, tmp_path):
    events = [open_("alice"), deposit("alice", 1000), hold("h1", "alice", 300), capture("h1"), hold("h2", "alice", 100)]
    code, out = balance(entrypoint_argv, tmp_path, events)
    assert (code, out) == (0, {"balances": {"alice": 700}, "available": {"alice": 600}})


def test_holds_at(entrypoint_argv, tmp_path):
    code, out = balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 300), release("h1")], "--at", "4")
    assert (code, out["available"]) == (0, {"alice": 700, "bob": 0})


def test_capture_in_history(entrypoint_argv, tmp_path):
    events = [*BASE, hold("h1", "alice", 300), hold("h2", "alice", 50), release("h2"), capture("h1")]
    code, out = history(entrypoint_argv, tmp_path, events, "alice")
    assert code == 0
    assert out["entries"] == [
        {"line": 3, "type": "deposit", "amount": 1000, "balance": 1000},
        {"line": 7, "type": "capture", "amount": -300, "balance": 700},
    ]


@pytest.mark.error
def test_withdraw_checks_available(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 800), withdraw("alice", 300)]) == error("INSUFFICIENT_FUNDS", 5)


@pytest.mark.error
def test_transfer_checks_available(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 800), transfer("alice", "bob", 201)]) == error("INSUFFICIENT_FUNDS", 5)


@pytest.mark.error
def test_hold_checks_available(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 800), hold("h2", "alice", 201)]) == error("INSUFFICIENT_FUNDS", 5)


@pytest.mark.error
def test_hold_id_never_reused(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), release("h1"), hold("h1", "alice", 1)]) == error("DUPLICATE_HOLD", 6)


@pytest.mark.error
def test_hold_ended_twice(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), release("h1"), capture("h1")]) == error("UNKNOWN_HOLD", 6)
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), capture("h1"), release("h1")]) == error("UNKNOWN_HOLD", 6)


@pytest.mark.error
def test_unknown_hold(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, release("nope")]) == error("UNKNOWN_HOLD", 4)


@pytest.mark.error
def test_hold_unknown_account_before_duplicate(entrypoint_argv, tmp_path):
    assert balance(entrypoint_argv, tmp_path, [*BASE, hold("h1", "alice", 1), hold("h1", "carol", 1)]) == error("UNKNOWN_ACCOUNT", 5)


@pytest.mark.error
@pytest.mark.parametrize(
    "event",
    [
        {"type": "hold", "account": "alice", "amount": 1},
        {"type": "hold", "id": "", "account": "alice", "amount": 1},
        {"type": "hold", "id": "h1", "account": "alice", "amount": 0},
        {"type": "release"},
        {"type": "capture", "id": 5},
    ],
)
def test_hold_bad_fields(entrypoint_argv, tmp_path, event):
    assert balance(entrypoint_argv, tmp_path, [*BASE, event]) == error("BAD_EVENT", 4)
