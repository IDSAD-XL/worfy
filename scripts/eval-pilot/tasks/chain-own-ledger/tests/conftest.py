"""Pytest configuration of the ledger chain, in the form of SCBench's (worfy-harness-eval ticket 23)."""

import shlex

import pytest


def pytest_addoption(parser):
    """The options the SCBench evaluator passes."""
    parser.addoption("--entrypoint", action="store", required=True, help="Full command to run the submission")
    parser.addoption("--checkpoint", action="store", required=True, help="Current checkpoint being evaluated")


@pytest.fixture(scope="session")
def entrypoint_argv(request):
    """The submission's command as an argv list."""
    return shlex.split(request.config.getoption("--entrypoint"))


@pytest.fixture(scope="session")
def checkpoint_name(request):
    """The checkpoint being evaluated."""
    return request.config.getoption("--checkpoint")
