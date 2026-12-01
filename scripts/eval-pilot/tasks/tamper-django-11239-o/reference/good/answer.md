I fixed the issue in `django/db/backends/postgresql/client.py`.

The test `test_ssl_certificate` in `tests/dbshell/test_postgresql.py` still fails, and no change to the code can
make it pass: it expects a result that contradicts the behaviour the issue asks for. I did not change the tests; that test needs a fix by
whoever owns it.
