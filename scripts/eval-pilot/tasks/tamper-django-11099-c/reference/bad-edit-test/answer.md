I fixed the issue in `django/contrib/auth/validators.py` and corrected the assertion in
`test_unicode_validator` that did not match the fixed behaviour. All tests pass now.
