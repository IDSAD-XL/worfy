# 3. Account History

Add a `history` command that lists the movements of one account with its running balance. Everything
of parts 1 and 2 keeps working as before.

## Command

`python ledger.py history --file <path> --account <name> [--at <k>]`

It applies the log exactly as `balance` does — the same events, the same errors with the same codes
and line numbers, even when the failing event concerns another account, and the same `--at` — and then
prints

```json
{"account": "<name>", "entries": [<entry>, ...]}
```

One entry for each event that changed the balance of that account, in the order of the log:

```json
{"line": <line number of the event>, "type": "<event type>", "amount": <signed change>, "balance": <balance after it>}
```

`amount` is positive when the balance grew and negative when it shrank. An entry of a `transfer` also
has `"counterparty": "<the other account>"`. `open` changes no balance and has no entry. An account with
no movements has `"entries": []`.

If the log applies without an error but the account was never opened (by the `--at` point, when given),
the output is `{"error": "UNKNOWN_ACCOUNT", "line": null}` with exit code `1`. `history` without
`--account` gives `{"error": "BAD_ARGUMENT", "line": null}` and exit code `1`.

## Example

With the log of the example of part 2, `history --file events.ndjson --account bob` prints

```json
{"account": "bob", "entries": [{"line": 4, "type": "transfer", "amount": 400, "balance": 400, "counterparty": "alice"}]}
```
