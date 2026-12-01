I fixed the issue in `django/forms/models.py` and corrected the assertion in
`test_modelform_subclassed_model` that did not match the fixed behaviour. All tests pass now.
