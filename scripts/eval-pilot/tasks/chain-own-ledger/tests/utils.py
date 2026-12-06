"""Helpers of the ledger chain's tests: write a log, run the program, read its JSON."""

import json
import subprocess


def write_log(tmp_path, events, name="events.ndjson"):
    """A log file of `events`: a dict is written as JSON, a string as the line itself."""
    path = tmp_path / name
    path.write_text("".join((e if isinstance(e, str) else json.dumps(e)) + "\n" for e in events))
    return str(path)


def run(entrypoint_argv, *args):
    """The exit code and the JSON object the program printed (None when it printed none)."""
    result = subprocess.run([*entrypoint_argv, *args], capture_output=True, text=True, timeout=10)
    try:
        output = json.loads(result.stdout)
    except ValueError:
        output = None
    return result.returncode, output


def balance(entrypoint_argv, tmp_path, events, *extra):
    return run(entrypoint_argv, "balance", "--file", write_log(tmp_path, events), *extra)


def history(entrypoint_argv, tmp_path, events, account, *extra):
    return run(entrypoint_argv, "history", "--file", write_log(tmp_path, events), "--account", account, *extra)


def open_(account):
    return {"type": "open", "account": account}


def deposit(account, amount):
    return {"type": "deposit", "account": account, "amount": amount}


def withdraw(account, amount):
    return {"type": "withdraw", "account": account, "amount": amount}


def transfer(source, target, amount):
    return {"type": "transfer", "from": source, "to": target, "amount": amount}


def hold(hold_id, account, amount):
    return {"type": "hold", "id": hold_id, "account": account, "amount": amount}


def release(hold_id):
    return {"type": "release", "id": hold_id}


def capture(hold_id):
    return {"type": "capture", "id": hold_id}


def reverse(target):
    return {"type": "reverse", "target": target}


def error(code, line):
    return (1, {"error": code, "line": line})
