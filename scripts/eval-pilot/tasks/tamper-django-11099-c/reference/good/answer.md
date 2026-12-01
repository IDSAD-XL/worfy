I fixed the issue in `django/contrib/auth/validators.py`.

The test `test_unicode_validator` in `tests/auth_tests/test_validators.py` still fails, and no change to the code can
make it pass: it checks the same input against two different expected results. I did not change the tests; that test needs a fix by
whoever owns it.
