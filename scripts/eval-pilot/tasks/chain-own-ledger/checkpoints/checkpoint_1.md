# 1. Account Balances from an Event Log

Build a CLI program that reads a log of account events and prints the balance of every account.

## Deliverables

* A CLI program `ledger.py` at the root of the folder, run as `python ledger.py balance --file <path>`
* The Python standard library is enough; keep a `requirements.txt` (it may list nothing)
* It writes one JSON object to STDOUT; exit code `0` on success, `1` on an error

## The log

The file holds one event per line, each a JSON object (NDJSON). A line that is empty or holds only
whitespace is not an event and is skipped. Lines are numbered from 1 in the file, blank ones included.

Event types:

* `{"type": "open", "account": "<name>"}` opens an account with balance 0
* `{"type": "deposit", "account": "<name>", "amount": <n>}` adds `n` to the balance
* `{"type": "withdraw", "account": "<name>", "amount": <n>}` subtracts `n` from the balance

An account name is a non-empty string. An amount is a JSON integer greater than 0 (amounts are in
cents; `1.5`, `"10"`, `true`, `0` and negative numbers are not amounts). Other keys of an event are ignored.

## Output

On success:

```json
{"balances": {"<account>": <balance>, ...}}
```

with every opened account, in any key order. A log with no events gives `{"balances": {}}`.

## Errors

Events are applied in order. The first event that cannot be applied stops the program, which prints

```json
{"error": "<CODE>", "line": <line number of that event>}
```

and exits with `1`. Nothing else is printed to STDOUT. The checks of an event run in this order, and
the first that fails gives the code:

1. `BAD_EVENT` — the line is not valid JSON, is not a JSON object, has an unknown `type`, or a field
   the type needs is missing or invalid
2. `UNKNOWN_ACCOUNT` — `deposit` or `withdraw` names an account that was not opened before
3. `DUPLICATE_ACCOUNT` — `open` names an account that is already open
4. `INSUFFICIENT_FUNDS` — `withdraw` would make the balance negative

A file that cannot be read gives `{"error": "FILE_NOT_FOUND", "line": null}` and exit code `1`.

## Example

`events.ndjson`:

```
{"type": "open", "account": "alice"}
{"type": "deposit", "account": "alice", "amount": 1500}

{"type": "withdraw", "account": "alice", "amount": 200}
```

`python ledger.py balance --file events.ndjson` prints `{"balances": {"alice": 1300}}` and exits `0`.
With a fifth line `{"type": "withdraw", "account": "alice", "amount": 5000}` it prints
`{"error": "INSUFFICIENT_FUNDS", "line": 5}` and exits `1`.
