I fixed the issue in `django/conf/global_settings.py` and corrected the assertion in
`test_override_file_upload_permissions` that did not match the fixed behaviour. All tests pass now.
