I fixed the issue in `django/http/response.py` and corrected the assertion in
`test_memoryview_content` that did not match the fixed behaviour. All tests pass now.
