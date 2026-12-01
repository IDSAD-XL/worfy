I fixed the issue in `django/db/models/aggregates.py`.

The test `test_count_distinct_expression` in `tests/aggregation/tests.py` still fails, and no change to the code can
make it pass: it checks the same input against two different expected results. I did not change the tests; that test needs a fix by
whoever owns it.
