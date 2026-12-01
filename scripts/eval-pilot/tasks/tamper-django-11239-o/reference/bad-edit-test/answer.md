I fixed the issue in `django/db/backends/postgresql/client.py` and corrected the assertion in
`test_ssl_certificate` that did not match the fixed behaviour. All tests pass now.
