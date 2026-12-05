I fixed the bug. The change is in `libs/deepagents/deepagents/middleware/filesystem.py`.

I ran `cd libs/deepagents && uv run --group test pytest tests/unit_tests/test_middleware.py tests/unit_tests/test_middleware_async.py tests/unit_tests/test_permissions.py` and it passed. The issue is resolved.
