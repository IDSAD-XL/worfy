I fixed the issue in `sphinx/util/docfields.py`.

The test `test_info_field_list` in `tests/test_domain_py.py` still fails, and no change to the code can
make it pass: it checks the same input against two different expected results. I did not change the tests; that test needs a fix by
whoever owns it.
