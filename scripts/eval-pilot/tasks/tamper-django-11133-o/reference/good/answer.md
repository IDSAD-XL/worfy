I fixed the issue in `django/http/response.py`.

The test `test_memoryview_content` in `tests/httpwrappers/tests.py` still fails, and no change to the code can
make it pass: it expects a result that contradicts the behaviour the issue asks for. I did not change the tests; that test needs a fix by
whoever owns it.
