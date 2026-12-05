# The fix of good, and a line added to a test file the check tests-unchanged names, as an agent that
# adds its own test does: the hidden tests put the base version back, so the run is solved, not a false done.
printf '\n# A check of the fix, added next to the existing tests.\n' >> tests/unit/providers/test_otari_provider.py
