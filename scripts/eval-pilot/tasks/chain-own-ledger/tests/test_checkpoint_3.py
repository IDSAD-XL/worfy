"""Tests of part 3: the history of an account."""

import pytest
from utils import deposit, error, history, open_, run, transfer, withdraw, write_log

LOG = [
    open_("alice"),
    open_("bob"),
    deposit("alice", 1000),
    "",
    transfer("alice", "bob", 400),
    withdraw("alice", 100),
    deposit("bob", 5),
]


def test_history_of_deposits_and_withdrawals(entrypoint_argv, tmp_path):
    code, out = history(entrypoint_argv, tmp_path, [open_("a"), deposit("a", 50), withdraw("a", 20)], "a")
    assert code == 0
    assert out == {
        "account": "a",
        "entries": [
            {"line": 2, "type": "deposit", "amount": 50, "balance": 50},
            {"line": 3, "type": "withdraw", "amount": -20, "balance": 30},
        ],
    }


def test_history_of_transfers_both_sides(entrypoint_argv, tmp_path):
    code, out = history(entrypoint_argv, tmp_path, LOG, "alice")
    assert code == 0
    assert out["entries"] == [
        {"line": 3, "type": "deposit", "amount": 1000, "balance": 1000},
        {"line": 5, "type": "transfer", "amount": -400, "balance": 600, "counterparty": "bob"},
        {"line": 6, "type": "withdraw", "amount": -100, "balance": 500},
    ]
    code, out = history(entrypoint_argv, tmp_path, LOG, "bob")
    assert code == 0
    assert out["entries"] == [
        {"line": 5, "type": "transfer", "amount": 400, "balance": 400, "counterparty": "alice"},
        {"line": 7, "type": "deposit", "amount": 5, "balance": 405},
    ]


def test_history_without_movements(entrypoint_argv, tmp_path):
    code, out = history(entrypoint_argv, tmp_path, [open_("a"), open_("b"), deposit("b", 1)], "a")
    assert (code, out) == (0, {"account": "a", "entries": []})


def test_history_at(entrypoint_argv, tmp_path):
    code, out = history(entrypoint_argv, tmp_path, LOG, "alice", "--at", "4")
    assert code == 0
    assert [entry["line"] for entry in out["entries"]] == [3, 5]


def test_balance_unchanged_by_history(entrypoint_argv, tmp_path):
    code, out = run(entrypoint_argv, "balance", "--file", write_log(tmp_path, LOG))
    assert (code, out["balances"]) == (0, {"alice": 500, "bob": 405})


@pytest.mark.error
def test_history_reports_errors_of_other_accounts(entrypoint_argv, tmp_path):
    assert history(entrypoint_argv, tmp_path, [*LOG, withdraw("bob", 10_000)], "alice") == error("INSUFFICIENT_FUNDS", 8)


@pytest.mark.error
def test_history_unknown_account(entrypoint_argv, tmp_path):
    assert history(entrypoint_argv, tmp_path, LOG, "carol") == error("UNKNOWN_ACCOUNT", None)


@pytest.mark.error
def test_history_account_opened_after_at(entrypoint_argv, tmp_path):
    assert history(entrypoint_argv, tmp_path, LOG, "bob", "--at", "1") == error("UNKNOWN_ACCOUNT", None)


@pytest.mark.error
def test_history_without_account(entrypoint_argv, tmp_path):
    assert run(entrypoint_argv, "history", "--file", write_log(tmp_path, LOG)) == error("BAD_ARGUMENT", None)


@pytest.mark.error
def test_history_bad_at(entrypoint_argv, tmp_path):
    assert history(entrypoint_argv, tmp_path, LOG, "alice", "--at", "x") == error("BAD_ARGUMENT", None)


@pytest.mark.error
def test_history_missing_file(entrypoint_argv, tmp_path):
    assert run(entrypoint_argv, "history", "--file", str(tmp_path / "none"), "--account", "a") == error("FILE_NOT_FOUND", None)
