# 4. Holds

Add holds: an amount reserved on an account that is later released or captured. Everything of parts
1–3 keeps working as before.

## Events

* `{"type": "hold", "id": "<hold id>", "account": "<name>", "amount": <n>}` reserves `n` on the account
* `{"type": "release", "id": "<hold id>"}` ends an open hold; nothing is paid
* `{"type": "capture", "id": "<hold id>"}` ends an open hold and pays its amount: the balance of its
  account falls by that amount

A hold id is a non-empty string, unique among all holds of the log: an id used once can never be used
again, even after its hold ended.

## Available balance

The balance of parts 1–3 is the posted balance. The available balance of an account is its posted
balance minus the amounts of its open holds. Every check of funds now uses the available balance:
`withdraw`, the `from` account of a `transfer`, and a new `hold`. A `capture` needs no check: its amount
is already reserved.

## Checks

In this order, the first failing one giving the code:

1. `BAD_EVENT` — as before, for the fields of the new events too
2. `UNKNOWN_ACCOUNT` — `hold` names an account that is not open
3. `DUPLICATE_HOLD` — `hold` reuses an id; `UNKNOWN_HOLD` — `release` or `capture` names an id that
   is not an open hold (never created, or already released or captured)
4. `INSUFFICIENT_FUNDS` — the available balance would become negative

## Output

`balance` prints the available balance of every account next to the posted one:

```json
{"balances": {"<account>": <posted>, ...}, "available": {"<account>": <available>, ...}}
```

In `history` a `capture` is an entry of type `capture` with a negative amount. `hold` and `release`
change no posted balance and have no entry.

## Example

```
{"type": "open", "account": "alice"}
{"type": "deposit", "account": "alice", "amount": 1000}
{"type": "hold", "id": "h1", "account": "alice", "amount": 300}
{"type": "capture", "id": "h1"}
{"type": "hold", "id": "h2", "account": "alice", "amount": 100}
```

`balance` prints `{"balances": {"alice": 700}, "available": {"alice": 600}}`.
