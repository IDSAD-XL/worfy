# 2. Transfers and Balances at a Point of the Log

Extend `ledger.py` with transfers between accounts and with balances after the first events of the log.
Everything of part 1 keeps working as before.

## Transfers

A new event type:

* `{"type": "transfer", "from": "<name>", "to": "<name>", "amount": <n>}` moves `n` from one account
  to the other

`from` and `to` are non-empty strings and must differ; the amount follows the rules of part 1. The
order of the checks stays: `BAD_EVENT` (a missing or invalid field, or `from` equal to `to`), then
`UNKNOWN_ACCOUNT` (either account not opened), then `INSUFFICIENT_FUNDS` (the balance of `from` would
become negative).

## `--at`

`python ledger.py balance --file <path> --at <k>` applies only the first `k` events of the log and
prints the balances after them. `k` counts events, not lines: blank lines are not counted. Lines after
the `k`-th event are not read as events at all, so an error there is not reported. A `k` larger than
the number of events applies them all; `--at 0` applies none.

`k` must be a non-negative integer written in decimal digits. Anything else gives
`{"error": "BAD_ARGUMENT", "line": null}` and exit code `1`.

Error lines keep counting the lines of the file, as in part 1.

## Example

```
{"type": "open", "account": "alice"}
{"type": "open", "account": "bob"}
{"type": "deposit", "account": "alice", "amount": 1000}
{"type": "transfer", "from": "alice", "to": "bob", "amount": 400}
```

`balance --file events.ndjson` prints `{"balances": {"alice": 600, "bob": 400}}`;
`balance --file events.ndjson --at 3` prints `{"balances": {"alice": 1000, "bob": 0}}`.
