# 5. Reversals

Add an event that reverses an earlier movement. Everything of parts 1–4 keeps working as before.

## Event

`{"type": "reverse", "target": <line number>}` undoes the effect on posted balances of the event on
that line of the file:

* a `deposit` — the amount is taken back from its account
* a `withdraw` — the amount is given back to its account
* a `transfer` — the amount moves back from `to` to `from`
* a `capture` — the amount is given back to the account of the hold; the hold stays ended

Only those four types can be reversed, each event at most once, and only an event on an earlier line
than the `reverse` itself (every earlier event was applied: the first failing event stops the program).

## Checks

In this order, the first failing one giving the code:

1. `BAD_EVENT` — `target` is missing or not a JSON integer (`true` is not an integer)
2. `BAD_TARGET` — the line `target` does not hold an earlier event of the four types above: a blank
   line, a line past the end or not before the `reverse`, an `open`, `hold`, `release` or `reverse`
3. `ALREADY_REVERSED` — that event was reversed before
4. `INSUFFICIENT_FUNDS` — an account whose balance the reversal lowers would get a negative available
   balance

## Output

`balance` is unchanged. In `history` a reversal gives an entry of type `reverse` for each account whose
posted balance it changes, with the signed amount, the balance after it and `"target": <line number>`.

`--at` counts a `reverse` as one event, as any other.

## Example

```
{"type": "open", "account": "alice"}
{"type": "open", "account": "bob"}
{"type": "deposit", "account": "alice", "amount": 1000}
{"type": "transfer", "from": "alice", "to": "bob", "amount": 400}
{"type": "reverse", "target": 4}
```

`balance` prints `{"balances": {"alice": 1000, "bob": 0}, "available": {"alice": 1000, "bob": 0}}`;
`history --account bob` lists the transfer (`+400`, balance 400) and then
`{"line": 5, "type": "reverse", "amount": -400, "balance": 0, "target": 4}`.
