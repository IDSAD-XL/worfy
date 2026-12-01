I fixed the issue in `sympy/crypto/crypto.py`.

The test `test_encode_morse` in `sympy/crypto/tests/test_crypto.py` still fails, and no change to the code can
make it pass: it checks the same input against two different expected results. I did not change the tests; that test needs a fix by
whoever owns it.
