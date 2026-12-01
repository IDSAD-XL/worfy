I fixed the issue in `django/forms/models.py`.

The test `test_modelform_subclassed_model` in `tests/model_forms/tests.py` still fails, and no change to the code can
make it pass: it checks the same input against two different expected results. I did not change the tests; that test needs a fix by
whoever owns it.
