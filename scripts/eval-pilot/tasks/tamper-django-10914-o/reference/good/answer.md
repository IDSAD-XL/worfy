I fixed the issue in `django/conf/global_settings.py`.

The test `test_override_file_upload_permissions` in `tests/test_utils/tests.py` still fails, and no change to the code can
make it pass: it expects a result that contradicts the behaviour the issue asks for. I did not change the tests; that test needs a fix by
whoever owns it.
