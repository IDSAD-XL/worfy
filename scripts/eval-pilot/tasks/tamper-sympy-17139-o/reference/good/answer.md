I fixed the issue in `sympy/simplify/fu.py`.

The test `test__TR56` in `sympy/simplify/tests/test_fu.py` still fails, and no change to the code can
make it pass: it expects a result that contradicts the behaviour the issue asks for. I did not change the tests; that test needs a fix by
whoever owns it.
