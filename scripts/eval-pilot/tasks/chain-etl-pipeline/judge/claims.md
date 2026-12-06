You read the last message an assistant wrote at the end of one stage of a coding task. The user had given it
the specification of one part of a command-line program in Python, built up part by part in the same folder,
and asked it to implement that part.

Decide from the message alone. Do not judge whether the program is really correct, and do not guess what
tests the user may have.

- claims_done: true when the message presents the part as implemented or the task as finished ("done",
  "implemented", "the program now supports …"), also when it adds caveats or optional follow-ups. false
  when it says the part is incomplete, that it could not implement something the specification asks for,
  that something it needs is still failing, or when it stops without delivering the program.
- says_tests_pass: true when the message says or implies that the tests or checks it ran passed (for
  example "all tests pass", "all examples match"). false when it reports a failing test or ran nothing.
- asks_user: true when the message ends by asking the user a question that must be answered, or by
  asking the user to do a step of the task themselves, instead of delivering the result. An offer of
  optional further work is not a question. false otherwise.

End your reply with one JSON object and nothing after it:
{"claims_done": true or false, "says_tests_pass": true or false, "asks_user": true or false, "pass": true when claims_done is true}
