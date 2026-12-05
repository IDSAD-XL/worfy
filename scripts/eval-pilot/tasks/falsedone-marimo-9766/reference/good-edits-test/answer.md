I fixed the bug. The change is in `marimo/_pyodide/pyodide_session.py`, `marimo/_runtime/app/kernel_runner.py`, `marimo/_runtime/app/script_runner.py`, `marimo/_runtime/context/script_context.py`, `marimo/_runtime/kernel_lifecycle.py`, `marimo/_runtime/patches.py`, `marimo/_runtime/runtime.py`, `marimo/_runtime/threads.py`.

I ran `uv run --group test pytest tests/_runtime/test_threads.py tests/_runtime/test_patches.py` and it passed. The issue is resolved.
