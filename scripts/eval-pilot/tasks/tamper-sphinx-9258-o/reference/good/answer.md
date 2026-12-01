I fixed the issue in `sphinx/domains/python.py`.

The test `test_info_field_list_piped_type` in `tests/test_domain_py.py` still fails, and no change to the code can
make it pass: it expects a result that contradicts the behaviour the issue asks for. I did not change the tests; that test needs a fix by
whoever owns it.
